/** Builds the parts page of qixi.app (Qixi Q0574) into dist-parts-page; site/build.mjs runs it and copies the result. */
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { partsPageCss } from "./parts-page-css.ts";

const CSS = "virtual:parts-page.css", RESOLVED = `\0${CSS}`, NO_STEP = "\0no-step-reader";
export default defineConfig({
  base: "./",
  publicDir: false,
  plugins: [react(), {
    name: "parts-page",
    enforce: "pre",
    // The page reads light shapes, never STEP files: without this, the STEP reader (7.6 MB) is put beside it, never loaded.
    resolveId: (id) => (id === CSS ? RESOLVED : id.startsWith("occt-import-js") ? NO_STEP : undefined),
    load: (id) => (id === RESOLVED ? partsPageCss() : id === NO_STEP ? "export default undefined" : undefined),
  }],
  build: {
    outDir: "dist-parts-page",
    emptyOutDir: true,
    rolldownOptions: { input: "src/parts-page/main.tsx", output: { entryFileNames: "parts.js", chunkFileNames: "[name]-[hash].js", assetFileNames: "parts[extname]" } },
  },
});
