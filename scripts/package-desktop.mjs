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
import { downloadArtifact } from "@electron/get";
import { packager } from "@electron/packager";
import { installLibrary } from "./library-install.mjs";

const project = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const pkg = JSON.parse(await readFile(path.join(project, "package.json"), "utf8"));
const [platform, arch] = process.argv.slice(2);
if (
  process.argv.length !== 4 ||
  (!(platform === "win32" && arch === "x64") && !(platform === "darwin" && arch === "arm64"))
) {
  throw new Error("Usage: node scripts/package-desktop.mjs win32 x64 | darwin arm64");
}

const electronVersion = pkg.devDependencies.electron;
const name = pkg.productName;
if (!name || name === "." || name === ".." || /[\\/]/.test(name)) {
  throw new Error("Invalid product name for a desktop package");
}
const basename = `${name}-${platform}-${arch}`;
const zipName = `electron-v${electronVersion}-${platform}-${arch}.zip`;
const output = path.join(project, "dist-desktop");
const standardLibrary = path.join(project, "dist-library", "x-components.hdlib");
const runtimeDependencies = ["@xmldom/xmldom", "ajv", "yauzl", "yazl"];
const icon = path.join(
  project,
  "icon",
  platform === "win32" ? "HarnessDesigner.ico" : "macOS/HarnessDesigner.icns",
);
const iconInfo = await stat(icon);
if (!iconInfo.isFile() || !iconInfo.size) throw new Error(`Missing desktop icon: ${icon}`);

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
async function stageDependency(stage, dependency, from, copied) {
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
    filter: (file) => !path.relative(source, file).split(path.sep).includes("node_modules"),
  });
  const manifest = JSON.parse(await readFile(path.join(source, "package.json"), "utf8"));
  for (const child of Object.keys(manifest.dependencies ?? {})) {
    await stageDependency(stage, child, source, copied);
  }
}

/** Stage the built editor, Electron modules, validator schema and runtime dependencies. */
async function stageApp(stage) {
  const { name, productName, version, type, main } = pkg;
  await mkdir(stage);
  await writeFile(
    path.join(stage, "package.json"),
    `${JSON.stringify({ name, productName, version, type, main }, null, 2)}\n`,
  );
  const dist = path.join(project, "dist");
  await cp(dist, path.join(stage, "dist"), {
    recursive: true,
    // A renderer built before documentation was removed may still have this directory.
    filter: (source) => source !== path.join(dist, "docs"),
  });
  await cp(path.join(project, "electron"), path.join(stage, "electron"), {
    recursive: true,
    filter: (source) => !source.endsWith(".test.mjs"),
  });
  await mkdir(path.join(stage, "shared"));
  for (const file of ["print-document.mjs", "component-library.mjs", "component-svg.mjs"]) {
    await copyFile(path.join(project, "shared", file), path.join(stage, "shared", file));
  }
  const schema = "libs/x-components/component.schema.json";
  await mkdir(path.join(stage, path.dirname(schema)), { recursive: true });
  await copyFile(path.join(project, schema), path.join(stage, schema));
  const copied = new Set();
  for (const dependency of runtimeDependencies) {
    await stageDependency(stage, dependency, project, copied);
  }
  const required = [
    "dist/index.html",
    main,
    "electron/preload.cjs",
    "electron/tabs-preload.cjs",
    "electron/tabs.html",
    "electron/tabs.css",
    "electron/tabs.mjs",
    "electron/files.mjs",
    "electron/menus.mjs",
    "electron/print.mjs",
    "electron/protocol.mjs",
    "electron/tabs-state.mjs",
    "shared/print-document.mjs",
    "shared/component-library.mjs",
    "shared/component-svg.mjs",
    schema,
  ];
  for (const relative of required) {
    const info = await stat(path.join(stage, relative));
    if (!info.isFile() || !info.size) throw new Error(`Missing desktop payload: ${relative}`);
  }
}

/** Verify the downloaded runtime against Electron's bundled official release checksums. */
async function getRuntime(work) {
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
    else if (entry.isFile()) files.set(path.relative(root, file), await hashFile(file));
    else throw new Error(`Unexpected non-file in app payload: ${file}`);
  }
  return files;
}

async function verifyPayload(stage, destination) {
  if (await exists(path.join(destination, "dist", "docs"))) {
    throw new Error("Unexpected project documentation in the packaged renderer");
  }
  const expected = await fileTree(stage);
  const actual = await fileTree(destination);
  if (actual.size !== expected.size) throw new Error("Packaged app payload has an unexpected file count");
  for (const [file, hash] of expected) {
    if (actual.get(file) !== hash || file.endsWith(".test.mjs")) {
      throw new Error(`Packaged app payload mismatch: ${file}`);
    }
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

async function verifyNativePackage(stage, artifact, library) {
  if (platform === "win32") {
    await verifyWindowsExecutable(path.join(artifact, `${name}.exe`));
    await verifyPayload(stage, path.join(artifact, "resources", "app"));
    await verifyPackagedLibrary(library, path.join(artifact, path.basename(library)));
    return;
  }
  const bundle = path.join(artifact, `${name}.app`);
  const contents = path.join(bundle, "Contents");
  const frameworks = path.join(contents, "Frameworks");
  await verifyMacExecutable(path.join(contents, "MacOS", name));
  for (const suffix of ["", " (GPU)", " (Plugin)", " (Renderer)"]) {
    const helper = `${name} Helper${suffix}`;
    await verifyMacExecutable(path.join(frameworks, `${helper}.app`, "Contents", "MacOS", helper));
  }
  await verifyMacExecutable(
    path.join(frameworks, "Electron Framework.framework", "Versions", "A", "Electron Framework"),
  );
  if (!(await verifyMacLinks(bundle)))
    throw new MacMetadataError("Packaged macOS bundle is missing framework links");
  await verifyPayload(stage, path.join(contents, "Resources", "app"));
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

async function packageMacZip(stage, archive, work, library) {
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

/** Leave any previous verified artifact in place until the new package is ready. */
async function publish(artifact, work) {
  assertWithin(work, await realpath(artifact));
  const destination = path.join(output, path.basename(artifact));
  const backup = path.join(work, "previous-artifact");
  const previous = await exists(destination);
  if (previous) {
    if (previous.isSymbolicLink() || (await realpath(destination)) !== destination) {
      throw new Error(`Refusing to replace a redirected artifact: ${destination}`);
    }
    await rename(destination, backup);
  }
  try {
    await rename(artifact, destination);
  } catch (err) {
    if (previous) await rename(backup, destination);
    throw err;
  }
  process.stdout.write(`Verified desktop package: ${destination}\n`);
}

await mkdir(output, { recursive: true });
await checkedDirectory(output, project);
const work = await mkdtemp(path.join(output, ".package-"));
let published = false;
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
  await stageApp(stage);
  const archive = await getRuntime(work);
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
    asar: false,
    prune: false,
  });
  let artifact;
  if (bundles.length === 1) {
    artifact = bundles[0];
    if (path.basename(artifact) !== basename) throw new Error(`Unexpected package: ${artifact}`);
    assertWithin(work, await realpath(artifact));
    if (platform === "win32") await installLibrary(library, artifact);
    try {
      await verifyNativePackage(stage, artifact, library);
    } catch (err) {
      if (!(err instanceof MacMetadataError) || platform !== "darwin" || process.platform !== "win32")
        throw err;
      console.warn("Windows could not preserve macOS filesystem metadata; creating the verified ZIP");
      artifact = await packageMacZip(stage, archive, work, library);
    }
  } else if (!bundles.length && platform === "darwin" && process.platform === "win32") {
    // Packager skips the macOS target on Windows hosts without symlink privileges.
    // Repack the verified archive without extracting its POSIX metadata onto Windows.
    artifact = await packageMacZip(stage, archive, work, library);
  } else {
    throw new Error("Electron Packager did not produce the requested target");
  }
  await publish(artifact, work);
  published = true;
} finally {
  await checkedDirectory(work, output);
  if (!published && (await exists(path.join(work, "previous-artifact")))) {
    console.error(`Previous artifact preserved at ${path.join(work, "previous-artifact")}`);
  } else {
    await rm(work, { recursive: true, force: true });
  }
}
