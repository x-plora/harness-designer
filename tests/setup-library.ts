import { fileURLToPath } from "node:url";
import { readLibrarySource } from "../shared/component-library.mjs";
import { setLibraryComponents } from "@/core/component-library";

const source = fileURLToPath(new URL("../libs/x-components/", import.meta.url));
const library = await readLibrarySource(source);
setLibraryComponents(library.components);
