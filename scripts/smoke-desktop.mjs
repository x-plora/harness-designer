import { spawn } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TIMEOUT_MS = 45000;
const SMOKE_MARKER = "HARNESS_SMOKE_OK";

function installedExecutable(project) {
  if (process.platform === "darwin" && process.arch === "arm64") {
    return path.join(
      project,
      "dist-desktop",
      "Harness Designer-darwin-arm64",
      "Harness Designer.app",
      "Contents",
      "MacOS",
      "Harness Designer",
    );
  }
  if (process.platform === "win32" && process.arch === "x64") {
    return path.join(project, "dist-desktop", "Harness Designer-win32-x64", "Harness Designer.exe");
  }
  throw new Error(`Unsupported smoke-check platform: ${process.platform} ${process.arch}`);
}

function executableArgument(args) {
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--exe") {
      if (!args[index + 1]) throw new Error("Missing value for --exe");
      return path.resolve(args[index + 1]);
    }
    if (argument.startsWith("--exe=")) {
      const value = argument.slice("--exe=".length);
      if (!value) throw new Error("Missing value for --exe");
      return path.resolve(value);
    }
  }
  return undefined;
}

function runSmoke(executable, userData) {
  return new Promise((resolve) => {
    const child = spawn(executable, ["--harness-smoke", `--harness-smoke-user-data=${userData}`], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, TIMEOUT_MS);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      resolve({ code: null, signal: null, stdout, stderr, timedOut, error });
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut, error: undefined });
    });
  });
}

async function main() {
  const project = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
  const executable = executableArgument(process.argv.slice(2)) ?? installedExecutable(project);
  const info = await stat(executable).catch(() => null);
  if (!info?.isFile()) throw new Error(`Installed executable not found: ${executable}`);
  const userData = await mkdtemp(path.join(tmpdir(), "harness-smoke-"));
  let captured;
  try {
    const result = await runSmoke(executable, userData);
    captured = [result.stdout, result.stderr]
      .filter((part) => part.trim())
      .join("\n")
      .trim();
    const suffix = captured ? `\n${captured}` : "";
    if (result.error) throw new Error(`${result.error.message}${suffix}`);
    if (result.timedOut) {
      throw new Error(`Smoke check timed out after ${TIMEOUT_MS / 1000} seconds${suffix}`);
    }
    if (result.code !== 0) {
      const signal = result.signal ? ` (${result.signal})` : "";
      throw new Error(`Smoke check exited with code ${result.code}${signal}${suffix}`);
    }
    const output = `${result.stdout}${result.stderr}`;
    const marker = output.split(/\r?\n/).find((line) => line.startsWith(`${SMOKE_MARKER} `));
    if (!output.includes(SMOKE_MARKER) || !marker) {
      throw new Error(`Smoke check did not report ${SMOKE_MARKER}${suffix}`);
    }
    process.stdout.write(`Installed application: ${executable}\n`);
    process.stdout.write(`${marker.trim()}\n`);
    process.stdout.write("Desktop smoke check passed.\n");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Desktop smoke check failed: ${detail}\n`);
    process.exitCode = 1;
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
}

await main().catch((error) => {
  process.stderr.write(`Desktop smoke check failed: ${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
});
