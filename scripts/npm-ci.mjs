import { spawn } from "node:child_process";

/** npm run forwards allow-scripts from the global npmrc as npm_config_allow_scripts and npm ci rejects that env layer. */
function environmentWithoutAllowScripts(env) {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => key.toLowerCase() !== "npm_config_allow_scripts"),
  );
}

/** Run npm ci with the given arguments, preferring the npm that started us and forwarding exit code and signal. */
function runNpmCi(args) {
  const npmExecPath = process.env.npm_execpath;
  const command = npmExecPath ? process.env.npm_node_execpath || process.execPath : "npm";
  const commandArgs = npmExecPath ? [npmExecPath, "ci", ...args] : ["ci", ...args];
  const child = spawn(command, commandArgs, {
    env: environmentWithoutAllowScripts(process.env),
    // npm is a .cmd shim on Windows, which needs a shell only when there is no npm_execpath.
    shell: !npmExecPath && process.platform === "win32",
    stdio: "inherit",
  });
  child.once("error", (error) => {
    console.error(`scripts/npm-ci.mjs: error: ${error.message}`);
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exitCode = code ?? 1;
  });
}

runNpmCi(process.argv.slice(2));
