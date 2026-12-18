import { lstat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { readLibraryFile, readLibrarySource } from "../shared/component-library.mjs";

const output = fileURLToPath(new URL("../dist-library/x-components.hdlib", import.meta.url));
try {
  const args = process.argv.slice(2);
  if (args.length > 1) throw new Error("Usage: library-verify.mjs [source-directory|library.hdlib]");
  const location = args[0] ?? output;
  const library = (await lstat(location)).isDirectory()
    ? await readLibrarySource(location)
    : await readLibraryFile(location);
  process.stdout.write(
    `Verified ${library.manifest.name} version ${library.manifest.version} (${library.components.length} components)\n`,
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
