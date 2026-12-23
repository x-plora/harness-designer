import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readlink,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { extractFile, listPackage, statFile } from "@electron/asar";
import { flipFuses, FuseState, FuseV1Options, FuseVersion, getCurrentFuseWire } from "@electron/fuses";

const runtimeDependencies = ["@noble/hashes", "@xmldom/xmldom", "ajv", "fflate", "yauzl", "yazl"];

const fuseConfig = {
  version: FuseVersion.V1,
  resetAdHocDarwinSignature: true,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
};

const expectedFuses = {
  [FuseV1Options.RunAsNode]: FuseState.DISABLE,
  [FuseV1Options.EnableCookieEncryption]: FuseState.ENABLE,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: FuseState.DISABLE,
  [FuseV1Options.EnableNodeCliInspectArguments]: FuseState.DISABLE,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: FuseState.ENABLE,
  [FuseV1Options.OnlyLoadAppFromAsar]: FuseState.ENABLE,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: FuseState.DISABLE,
};

function hasValue(value) {
  return typeof value === "string" && value.trim() !== "";
}

/** Signing stays opt-in; incomplete credentials fail instead of producing an unsigned release. */
export function signingOptions(platform, env = process.env) {
  if (platform === "darwin") {
    const identity = hasValue(env.APPLE_SIGNING_IDENTITY)
      ? env.APPLE_SIGNING_IDENTITY.trim()
      : hasValue(env.CSC_NAME)
        ? env.CSC_NAME.trim()
        : undefined;
    const notarizeKeys = ["APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID"];
    const provided = notarizeKeys.filter((key) => hasValue(env[key]));
    if (!identity) {
      if (provided.length > 0) {
        throw new Error("macOS notarization credentials require APPLE_SIGNING_IDENTITY (or CSC_NAME)");
      }
      return {
        options: {},
        warning: "macOS package is unsigned/ad-hoc (no APPLE_SIGNING_IDENTITY or CSC_NAME); not for release",
      };
    }
    if (provided.length !== notarizeKeys.length) {
      throw new Error(
        "Incomplete macOS notarization credentials: set APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID, or omit all of them for a local build",
      );
    }
    return {
      options: {
        osxSign: { identity, continueOnError: false, hardenedRuntime: true },
        osxNotarize: {
          appleId: env.APPLE_ID.trim(),
          appleIdPassword: env.APPLE_APP_SPECIFIC_PASSWORD,
          teamId: env.APPLE_TEAM_ID.trim(),
        },
      },
      warning: undefined,
    };
  }
  if (platform === "win32") {
    const certificateFile = hasValue(env.WINDOWS_CERTIFICATE_FILE)
      ? env.WINDOWS_CERTIFICATE_FILE.trim()
      : undefined;
    const certificatePassword = hasValue(env.WINDOWS_CERTIFICATE_PASSWORD)
      ? env.WINDOWS_CERTIFICATE_PASSWORD
      : undefined;
    const timestampServer = hasValue(env.WINDOWS_TIMESTAMP_SERVER)
      ? env.WINDOWS_TIMESTAMP_SERVER.trim()
      : undefined;
    if (!certificateFile && !certificatePassword) {
      if (timestampServer) {
        throw new Error(
          "WINDOWS_TIMESTAMP_SERVER requires WINDOWS_CERTIFICATE_FILE and WINDOWS_CERTIFICATE_PASSWORD",
        );
      }
      return {
        options: {},
        warning:
          "Windows package is unsigned (no WINDOWS_CERTIFICATE_FILE and WINDOWS_CERTIFICATE_PASSWORD); not for release",
      };
    }
    if (!certificateFile || !certificatePassword) {
      throw new Error(
        "Incomplete Windows signing credentials: set both WINDOWS_CERTIFICATE_FILE and WINDOWS_CERTIFICATE_PASSWORD",
      );
    }
    return {
      options: {
        windowsSign: {
          certificateFile,
          certificatePassword,
          continueOnError: false,
          ...(timestampServer ? { timestampServer } : {}),
        },
      },
      warning: undefined,
    };
  }
  return { options: {}, warning: undefined };
}

function assertWithin(parent, target) {
  const relative = path.relative(parent, target);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Unexpected packaging path: ${target}`);
  }
}

async function exists(file) {
  return lstat(file).catch((err) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
}

async function checkedDirectory(directory, parent) {
  if (!(await lstat(directory)).isDirectory() || (await realpath(directory)) !== directory) {
    throw new Error(`Expected an ordinary packaging directory: ${directory}`);
  }
  assertWithin(parent, directory);
}

async function hashFile(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/** Preserve Node's dependency resolution layout while copying just the library runtime closure. */
async function stageDependency(stage, dependency, from, copied, project) {
  let directory = from;
  let source;
  for (;;) {
    if (path.basename(directory) !== "node_modules") {
      const candidate = path.join(directory, "node_modules", dependency);
      if (await exists(path.join(candidate, "package.json"))) {
        source = candidate;
        break;
      }
    }
    if (directory === project) throw new Error(`Missing desktop runtime dependency: ${dependency}`);
    directory = path.dirname(directory);
  }
  if (copied.has(source)) return;
  await checkedDirectory(source, project);
  copied.add(source);
  const destination = path.join(stage, path.relative(project, source));
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(source, destination, {
    recursive: true,
    filter: (file) =>
      !path.relative(source, file).split(path.sep).includes("node_modules") && !file.endsWith(".map"),
  });
  const manifest = JSON.parse(await readFile(path.join(source, "package.json"), "utf8"));
  for (const child of Object.keys(manifest.dependencies ?? {})) {
    await stageDependency(stage, child, source, copied, project);
  }
}

/** Stage the built editor, Electron modules, validator schema and runtime dependencies. */
async function stageApp(stage, project, pkg) {
  const { name, productName, version, type, main } = pkg;
  await mkdir(stage);
  await writeFile(
    path.join(stage, "package.json"),
    `${JSON.stringify({ name, productName, version, type, main }, null, 2)}\n`,
  );
  const dist = path.join(project, "dist");
  await cp(dist, path.join(stage, "dist"), {
    recursive: true,
    filter: (source) => {
      const relative = path.relative(dist, source);
      if (!relative) return true;
      // A renderer built before documentation was removed may still have this directory.
      if (relative.split(path.sep).includes("docs")) return false;
      return !source.endsWith(".map");
    },
  });
  await cp(path.join(project, "electron"), path.join(stage, "electron"), {
    recursive: true,
    filter: (source) => !source.endsWith(".test.mjs"),
  });
  await mkdir(path.join(stage, "shared"));
  for (const file of [
    "print-document.mjs",
    "component-library.mjs",
    "component-rules.mjs",
    "component-svg.mjs",
    "drawing-archive.mjs",
    "limits.mjs",
    "production-export.mjs",
    "production-table.mjs",
    "revision-checksum.mjs",
  ]) {
    await copyFile(path.join(project, "shared", file), path.join(stage, "shared", file));
  }
  await cp(path.join(project, "dist-native"), path.join(stage, "dist-native"), { recursive: true });
  const schema = "libs/x-components/component.schema.json";
  await mkdir(path.join(stage, path.dirname(schema)), { recursive: true });
  await copyFile(path.join(project, schema), path.join(stage, schema));
  const copied = new Set();
  for (const dependency of runtimeDependencies) {
    await stageDependency(stage, dependency, project, copied, project);
  }
  const required = [
    "dist/index.html",
    "dist/popup.html",
    main,
    "electron/preload.cjs",
    "electron/popup-preload.cjs",
    "electron/popup-windows.mjs",
    "electron/tabs-preload.cjs",
    "electron/tabs.html",
    "electron/tabs.css",
    "electron/tabs.mjs",
    "electron/files.mjs",
    "electron/menus.mjs",
    "electron/print.mjs",
    "electron/production.mjs",
    "electron/revision-path.mjs",
    "electron/protocol.mjs",
    "electron/tabs-state.mjs",
    "shared/print-document.mjs",
    "shared/component-library.mjs",
    "shared/component-rules.mjs",
    "shared/component-svg.mjs",
    "shared/drawing-archive.mjs",
    "shared/limits.mjs",
    "shared/production-export.mjs",
    "shared/production-table.mjs",
    "shared/revision-checksum.mjs",
    "dist-native/production-native.mjs",
    schema,
  ];
  for (const relative of required) {
    const info = await stat(path.join(stage, relative));
    if (!info.isFile() || !info.size) throw new Error(`Missing desktop payload: ${relative}`);
  }
}

/** Verify the downloaded runtime against Electron's bundled official release checksums. */
async function getRuntime(work, { project, zipName, electronVersion, platform, arch }) {
  const { downloadArtifact } = await import("@electron/get");
  const checksums = JSON.parse(
    await readFile(path.join(project, "node_modules", "electron", "checksums.json"), "utf8"),
  );
  const expected = checksums[zipName];
  if (!/^[a-f0-9]{64}$/.test(expected ?? "")) throw new Error(`Missing Electron checksum: ${zipName}`);
  const downloaded = await downloadArtifact({
    version: electronVersion,
    artifactName: "electron",
    platform,
    arch,
    checksums: { [zipName]: expected },
  });
  const archive = path.join(work, zipName);
  await copyFile(downloaded, archive);
  if ((await hashFile(archive)) !== expected) throw new Error(`Electron checksum mismatch: ${zipName}`);
  return archive;
}

async function fileTree(directory, root = directory, files = new Map()) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await fileTree(file, root, files);
    else if (entry.isFile()) {
      files.set(path.relative(root, file).split(path.sep).join("/"), await hashFile(file));
    } else throw new Error(`Unexpected non-file in app payload: ${file}`);
  }
  return files;
}

function assertPayloadName(name) {
  if (name.endsWith(".map")) {
    throw new Error(`Unexpected source map in the packaged application: ${name}`);
  }
  if (name.endsWith(".test.mjs")) {
    throw new Error(`Unexpected test file in the packaged application: ${name}`);
  }
  if (name === "dist/docs" || name.startsWith("dist/docs/")) {
    throw new Error("Unexpected project documentation in the packaged renderer");
  }
}

async function verifyPayload(stage, resources) {
  if (await exists(path.join(resources, "app"))) {
    throw new Error("Unexpected unpacked resources/app directory in the packaged application");
  }
  if (await exists(path.join(resources, "app.asar.unpacked"))) {
    throw new Error("Unexpected resources/app.asar.unpacked directory in the packaged application");
  }
  const archive = path.join(resources, "app.asar");
  const archiveInfo = await exists(archive);
  if (!archiveInfo?.isFile() || !archiveInfo.size) {
    throw new Error(`Missing packaged application archive: ${archive}`);
  }
  const expected = await fileTree(stage);
  for (const file of expected.keys()) assertPayloadName(file);
  const actual = new Map();
  for (const entry of listPackage(archive, { isPack: false })) {
    const raw = entry.replace(/^[\\/]+/, "");
    if (!raw) continue;
    const name = raw.split("\\").join("/");
    assertPayloadName(name);
    const stats = statFile(archive, raw, false);
    if ("files" in stats) continue;
    if ("link" in stats) throw new Error(`Unexpected link in packaged app payload: ${name}`);
    if (actual.has(name)) throw new Error(`Duplicate packaged app payload entry: ${name}`);
    actual.set(name, createHash("sha256").update(extractFile(archive, raw)).digest("hex"));
  }
  if (actual.size !== expected.size) {
    throw new Error(
      `Packaged app payload has an unexpected file count: expected ${expected.size}, found ${actual.size}`,
    );
  }
  for (const [file, hash] of expected) {
    if (actual.get(file) !== hash) throw new Error(`Packaged app payload mismatch: ${file}`);
  }
}

async function verifyWindowsExecutable(executable) {
  const file = await open(executable, "r");
  try {
    const dos = Buffer.alloc(64);
    if (
      (await file.read(dos, 0, dos.length, 0)).bytesRead !== dos.length ||
      dos.toString("ascii", 0, 2) !== "MZ"
    ) {
      throw new Error("Packaged Windows executable lacks a DOS header");
    }
    const coff = Buffer.alloc(6);
    if (
      (await file.read(coff, 0, coff.length, dos.readUInt32LE(60))).bytesRead !== coff.length ||
      coff.toString("binary", 0, 4) !== "PE\0\0" ||
      coff.readUInt16LE(4) !== 0x8664
    ) {
      throw new Error("Packaged Windows executable is not x64 PE");
    }
  } finally {
    await file.close();
  }
}

class MacMetadataError extends Error {}

async function verifyMacExecutable(executable) {
  const file = await open(executable, "r");
  try {
    const header = Buffer.alloc(8);
    if (
      (await file.read(header, 0, header.length, 0)).bytesRead !== header.length ||
      header.readUInt32LE(0) !== 0xfeedfacf ||
      header.readUInt32LE(4) !== 0x0100000c
    ) {
      throw new Error(`Expected an executable arm64 Mach-O: ${executable}`);
    }
    if (((await file.stat()).mode & 0o111) === 0) {
      throw new MacMetadataError(`Missing macOS executable mode: ${executable}`);
    }
  } finally {
    await file.close();
  }
}

async function verifyMacLinks(bundle, directory = bundle) {
  let count = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      try {
        if (path.isAbsolute(await readlink(file))) throw new Error("Absolute link");
        assertWithin(bundle, await realpath(file));
      } catch {
        throw new MacMetadataError(`Invalid macOS bundle link: ${file}`);
      }
      count++;
    } else if (entry.isDirectory()) {
      count += await verifyMacLinks(bundle, file);
    }
  }
  return count;
}

async function verifyPackagedLibrary(library, target) {
  if (!(await stat(target)).isFile() || (await hashFile(target)) !== (await hashFile(library))) {
    throw new Error(`Packaged component library mismatch: ${target}`);
  }
}

async function verifyFuses(executable) {
  const wire = await getCurrentFuseWire(executable);
  for (const [option, state] of Object.entries(expectedFuses)) {
    if (wire[option] !== state) {
      const name = FuseV1Options[option];
      const expected = FuseState[state];
      const actual = FuseState[wire[option]] ?? String(wire[option]);
      throw new Error(`Unexpected Electron fuse ${name}: expected ${expected}, found ${actual}`);
    }
  }
}

async function verifyNativePackage(stage, artifact, library, platform, name) {
  if (platform === "win32") {
    const executable = path.join(artifact, `${name}.exe`);
    await verifyWindowsExecutable(executable);
    await verifyPayload(stage, path.join(artifact, "resources"));
    await verifyFuses(executable);
    await verifyPackagedLibrary(library, path.join(artifact, path.basename(library)));
    return;
  }
  const bundle = path.join(artifact, `${name}.app`);
  const contents = path.join(bundle, "Contents");
  const frameworks = path.join(contents, "Frameworks");
  const executable = path.join(contents, "MacOS", name);
  await verifyMacExecutable(executable);
  for (const suffix of ["", " (GPU)", " (Plugin)", " (Renderer)"]) {
    const helper = `${name} Helper${suffix}`;
    await verifyMacExecutable(path.join(frameworks, `${helper}.app`, "Contents", "MacOS", helper));
  }
  await verifyMacExecutable(
    path.join(frameworks, "Electron Framework.framework", "Versions", "A", "Electron Framework"),
  );
  if (!(await verifyMacLinks(bundle)))
    throw new MacMetadataError("Packaged macOS bundle is missing framework links");
  await verifyPayload(stage, path.join(contents, "Resources"));
  await verifyFuses(executable);
  await verifyPackagedLibrary(library, path.join(contents, "Resources", path.basename(library)));
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code}`));
    });
  });
}

async function packageMacZip(stage, archive, work, library, { project, basename, name, icon }) {
  const artifact = path.join(work, `${basename}.zip`);
  const script = path.join(project, "scripts", "package-mac-zip.py");
  const args = [script, archive, stage, artifact, name, icon, library];
  try {
    await run("python", args);
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    await run("py", ["-3", ...args]);
  }
  if (!(await stat(artifact)).isFile()) throw new Error("Expected a macOS application ZIP");
  return artifact;
}

const renameDelays = [100, 250, 500];

const isRenameLock = (error, hostPlatform) =>
  error?.code === "EBUSY" || (hostPlatform === "win32" && error?.code === "EPERM");

async function renameWithRetry(from, to, { renamePath, pause, hostPlatform, directory }, failure) {
  for (let attempt = 0; ; attempt++) {
    try {
      await renamePath(from, to);
      return;
    } catch (error) {
      if (!isRenameLock(error, hostPlatform)) throw error;
      if (attempt >= renameDelays.length) {
        const type = directory ? "directory" : "file";
        const guidance =
          hostPlatform === "win32"
            ? `Windows could not rename this ${type}. Close Harness Designer and any File Explorer windows or terminals opened in the package directory, then retry.`
            : `The operating system could not rename this ${type}. Close the running app and any file managers or terminals opened in the package directory, then retry.`;
        throw Object.assign(
          new Error(`${failure} (${error.code}): ${from} -> ${to}. ${guidance}`, {
            cause: error,
          }),
          { code: error.code },
        );
      }
      await pause(renameDelays[attempt]);
    }
  }
}

/** Leave any previous verified artifact in place until the new package is ready. */
async function publishAt(artifact, work, destination, io) {
  const backup = path.join(work, "previous-artifact");
  if (await exists(backup)) throw new Error(`Unexpected packaging backup: ${backup}`);
  const previous = await exists(destination);
  if (previous) {
    if (previous.isSymbolicLink() || (await realpath(destination)) !== destination) {
      throw new Error(`Refusing to replace a redirected artifact: ${destination}`);
    }
    if (io.directory ? !previous.isDirectory() : !previous.isFile()) {
      throw new Error(`Refusing to replace an unexpected artifact type: ${destination}`);
    }
    await renameWithRetry(destination, backup, io, "Previous desktop package is locked");
  }
  try {
    await renameWithRetry(artifact, destination, io, "Desktop package installation is locked");
  } catch (error) {
    if (previous) {
      try {
        await renameWithRetry(backup, destination, io, "Desktop package restoration is locked");
      } catch (restoreError) {
        throw new Error(
          `Could not install desktop package (${error.message}) or restore the previous package (${restoreError.message}); previous artifact preserved at ${backup}`,
          { cause: restoreError },
        );
      }
    }
    throw error;
  }
}

/** Publish an already verified artifact; the optional I/O hooks exercise lock
 * and rollback scenarios using real temporary directories without packaging. */
export async function publishDesktopArtifact({
  artifact,
  work,
  output,
  platform,
  renamePath = rename,
  pause = delay,
  hostPlatform = process.platform,
}) {
  await checkedDirectory(work, output);
  const resolved = await realpath(artifact);
  assertWithin(work, resolved);
  const info = await lstat(artifact);
  if (resolved !== artifact || info.isSymbolicLink()) {
    throw new Error(`Refusing to publish a redirected artifact: ${artifact}`);
  }
  const directory = info.isDirectory();
  if (!directory && !(platform === "darwin" && info.isFile() && path.extname(artifact) === ".zip")) {
    throw new Error(`Unexpected packaging artifact type: ${artifact}`);
  }
  const destination = path.join(output, path.basename(artifact));
  await publishAt(artifact, work, destination, { renamePath, pause, hostPlatform, directory });
  return { destination };
}

async function packageDesktop(args) {
  const [platform, arch] = args;
  if (
    args.length !== 2 ||
    (!(platform === "win32" && arch === "x64") && !(platform === "darwin" && arch === "arm64"))
  ) {
    throw new Error("Usage: node scripts/package-desktop.mjs win32 x64 | darwin arm64");
  }
  const project = await realpath(fileURLToPath(new URL("../", import.meta.url)));
  const pkg = JSON.parse(await readFile(path.join(project, "package.json"), "utf8"));
  const electronVersion = pkg.devDependencies.electron;
  const name = pkg.productName;
  if (!name || name === "." || name === ".." || /[\\/]/.test(name)) {
    throw new Error("Invalid product name for a desktop package");
  }
  const basename = `${name}-${platform}-${arch}`;
  const zipName = `electron-v${electronVersion}-${platform}-${arch}.zip`;
  const output = path.join(project, "dist-desktop");
  const standardLibrary = path.join(project, "dist-library", "x-components.hdlib");
  const icon = path.join(
    project,
    "icon",
    platform === "win32" ? "HarnessDesigner.ico" : "macOS/HarnessDesigner.icns",
  );
  const iconInfo = await stat(icon);
  if (!iconInfo.isFile() || !iconInfo.size) throw new Error(`Missing desktop icon: ${icon}`);
  const { packager } = await import("@electron/packager");
  const { installLibrary } = await import("./library-install.mjs");
  const packageOptions = { project, basename, name, icon };

  await mkdir(output, { recursive: true });
  await checkedDirectory(output, project);
  const work = await mkdtemp(path.join(output, ".package-"));
  let published;
  try {
    await checkedDirectory(work, output);
    if (!(await exists(standardLibrary))) {
      throw new Error("Missing standard component library. Run npm run library:build first.");
    }
    const { target: library, library: validated } = await installLibrary(standardLibrary, work);
    if (validated.manifest.id !== "x-components") {
      throw new Error("Expected the X-Components standard library");
    }
    const stage = path.join(work, "app");
    await stageApp(stage, project, pkg);
    const archive = await getRuntime(work, { project, zipName, electronVersion, platform, arch });
    const signing = signingOptions(platform);
    if (signing.warning) console.warn(`Warning: ${signing.warning}`);
    const bundles = await packager({
      dir: stage,
      out: path.join(work, "bundles"),
      tmpdir: path.join(work, "packager"),
      electronZipDir: path.dirname(archive),
      platform,
      arch,
      electronVersion,
      appVersion: pkg.version,
      name,
      icon,
      // macOS places this file in Contents/Resources before signing the bundle.
      ...(platform === "darwin" ? { extraResource: [library] } : {}),
      ...signing.options,
      afterExtract: [
        async ({ buildPath, platform: targetPlatform }) => {
          const executable =
            targetPlatform === "darwin"
              ? path.join(buildPath, "Electron.app")
              : targetPlatform === "win32"
                ? path.join(buildPath, "electron.exe")
                : null;
          if (!executable) return;
          if (!(await exists(executable))) {
            throw new Error(`Missing Electron runtime for fuses: ${executable}`);
          }
          await flipFuses(executable, fuseConfig);
        },
      ],
      asar: true,
      prune: false,
    });
    let artifact;
    if (bundles.length === 1) {
      artifact = bundles[0];
      if (path.basename(artifact) !== basename) throw new Error(`Unexpected package: ${artifact}`);
      assertWithin(work, await realpath(artifact));
      if (platform === "win32") await installLibrary(library, artifact);
      try {
        await verifyNativePackage(stage, artifact, library, platform, name);
      } catch (err) {
        if (!(err instanceof MacMetadataError) || platform !== "darwin" || process.platform !== "win32")
          throw err;
        console.warn(
          "Windows could not preserve macOS filesystem metadata; creating the fallback ZIP (unsigned, without Electron fuses; local inspection only, not for release)",
        );
        artifact = await packageMacZip(stage, archive, work, library, packageOptions);
      }
    } else if (!bundles.length && platform === "darwin" && process.platform === "win32") {
      // Packager skips the macOS target on Windows hosts without symlink privileges.
      // Repack the verified archive without extracting its POSIX metadata onto Windows.
      console.warn(
        "Packager skipped the macOS target on Windows without symlink support; creating the fallback ZIP (unsigned, without Electron fuses; local inspection only, not for release)",
      );
      artifact = await packageMacZip(stage, archive, work, library, packageOptions);
    } else {
      throw new Error("Electron Packager did not produce the requested target");
    }
    published = await publishDesktopArtifact({ artifact, work, output, platform });
  } finally {
    await checkedDirectory(work, output);
    if (published || !(await exists(path.join(work, "previous-artifact")))) {
      await rm(work, { recursive: true, force: true });
    }
  }
  process.stdout.write(`Verified desktop package: ${published.destination}\n`);
  if (platform === "win32") {
    process.stdout.write(`Executable: ${path.join(published.destination, `${name}.exe`)}\n`);
  }
}

function reportPackagingError(error) {
  const message = (error instanceof Error ? error.message : String(error)).replace(
    /[\r\n\u2028\u2029]+/g,
    " ",
  );
  const diagnostic = `scripts/package-desktop.mjs:1:1: error: ${message}`;
  const color = process.stderr.isTTY && process.env.NO_COLOR === undefined && process.stderr.hasColors?.();
  process.stderr.write(color ? `\u001b[31m${diagnostic}\u001b[0m\n` : `${diagnostic}\n`);
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await packageDesktop(process.argv.slice(2));
  } catch (error) {
    reportPackagingError(error);
  }
}
