import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { iconNotices, THIRD_PARTY_NOTICES_FILE, webAwesomeAssets } from "./vite.webawesome.ts";

/**
 * Build the local renderer for Electron's harness://app/ protocol.
 * All resources use relative references within the packaged application.
 */
export default defineConfig({
  base: "./",
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  plugins: [webAwesomeAssets(), iconNotices()],
  build: {
    target: "es2022",
    outDir: "dist",
    assetsDir: "assets",
    sourcemap: true,
    chunkSizeWarningLimit: 700,
    license: { fileName: THIRD_PARTY_NOTICES_FILE },
    rolldownOptions: {
      input: {
        index: fileURLToPath(new URL("./index.html", import.meta.url)),
        popup: fileURLToPath(new URL("./popup.html", import.meta.url)),
      },
    },
  },
});
