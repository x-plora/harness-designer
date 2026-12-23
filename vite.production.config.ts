import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

/** Use the renderer's production model in the trusted Electron main process. */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: {
    ssr: fileURLToPath(new URL("./src/production/production-native.ts", import.meta.url)),
    target: "node22",
    outDir: "dist-native",
    emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: "production-native.mjs" } },
  },
  ssr: { noExternal: ["@noble/hashes"] },
});
