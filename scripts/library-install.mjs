import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readdir, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readLibraryFile } from "../shared/component-library.mjs";

/** An explicit replacement may repair a damaged archive, but never overwrite another library. */
async function checkExistingLibrary(directory, target, id) {
  const filename = path.basename(target);
  const key = filename.normalize("NFC").toLowerCase();
  for (const name of await readdir(directory)) {
    if (name !== filename && name.normalize("NFC").toLowerCase() === key) {
      throw new Error(`Conflicting library file name: ${name}`);
    }
  }
  const previous = await lstat(target).catch((error) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!previous) return;
  if (!previous.isFile()) {
    throw new Error(`Refusing to replace a non-file library destination: ${target}`);
  }

  let library;
  try {
    library = await readLibraryFile(target);
  } catch (error) {
    // Archive validation errors can be repaired. Filesystem failures must be
    // reported instead of treating an unreadable library as corrupt.
    if (typeof error.syscall === "string") throw error;
  }
  if (library && library.manifest.id !== id) {
    throw new Error(`Refusing to overwrite a different library: ${library.manifest.id}`);
  }
  const current = await lstat(target);
  if (
    ["dev", "ino", "size", "mtimeMs", "ctimeMs"].some((property) => previous[property] !== current[property])
  ) {
    throw new Error(`Installed library changed during validation: ${target}`);
  }
}

/** Validate the actual staged bytes before atomically replacing the installed file. */
export async function installLibrary(source, destinationDirectory) {
  const selected = await readLibraryFile(source);
  await mkdir(destinationDirectory, { recursive: true });
  const directory = await realpath(destinationDirectory);
  // An exclusive staging directory serializes installers, including filenames
  // that differ in case. A process interrupted here leaves the target intact.
  const work = path.join(directory, ".install-library.lock");
  try {
    await mkdir(work);
  } catch (error) {
    if (error.code === "EEXIST") {
      throw new Error(
        `Another library installation may be in progress. Remove ${work} only after confirming that no installation is running.`,
        { cause: error },
      );
    }
    throw error;
  }
  try {
    const staged = path.join(work, "incoming.hdlib");
    await copyFile(source, staged, constants.COPYFILE_EXCL);
    const library = await readLibraryFile(staged);
    if (library.digest !== selected.digest) {
      throw new Error("Component library changed during installation");
    }
    const target = path.join(directory, `${library.manifest.id}.hdlib`);
    await checkExistingLibrary(directory, target, library.manifest.id);
    // Both paths are on the destination filesystem. On a replacement error
    // the old target is still there; watchers only see complete .hdlib files.
    await rename(staged, target);
    return { target, library };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const invokedPath = process.argv[1] && (await realpath(process.argv[1]).catch(() => undefined));
if (invokedPath && invokedPath === (await realpath(fileURLToPath(import.meta.url)))) {
  const [source, directory] = process.argv.slice(2);
  if (!source || !directory || process.argv.length !== 4) {
    console.error("Usage: node scripts/library-install.mjs <file.hdlib> <destination-directory>");
    process.exitCode = 1;
  } else {
    try {
      const { target } = await installLibrary(source, directory);
      process.stdout.write(`Installed verified component library: ${target}\n`);
    } catch (error) {
      console.error(`Library installation failed: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
