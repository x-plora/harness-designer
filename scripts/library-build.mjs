import { fileURLToPath } from "node:url";
import { buildLibrary } from "../shared/component-library.mjs";

const source = fileURLToPath(new URL("../libs/x-components/", import.meta.url));
const output = fileURLToPath(new URL("../dist-library/x-components.hdlib", import.meta.url));
try {
  const args = process.argv.slice(2);
  if (args.length !== 0 && args.length !== 2)
    throw new Error("Usage: library-build.mjs [source-directory output.hdlib]");
  const library = await buildLibrary(args[0] ?? source, args[1] ?? output);
  process.stdout.write(
    `Built ${library.manifest.name} version ${library.manifest.version} (${library.components.length} components)\n`,
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
