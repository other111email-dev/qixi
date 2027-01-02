import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { devDesigns } from "./dev-designs.ts";
import { answerPageVisit, isPageVisit } from "./page-visits.ts";
import { pdfjsAssets } from "./pdfjs-assets.ts";
import { bundleReport } from "../../../scripts/bundle-report.ts";
import { words } from "../../../scripts/words/plugin.ts";
import { answerOrAway, isOtherVisit } from "../../qixi/src/away.ts";
import { keepWasmCode } from "../../qixi/src/keep-wasm-code.ts";

keepWasmCode(); // before any thread starts

export default defineConfig({
  plugins: [
    words(),
    react(),
    devDesigns(),
    pdfjsAssets(),
    bundleReport(),
    // Installable web app for phones and tablets (D0020, D0045): the app itself works offline once loaded.
    VitePWA({
      registerType: "autoUpdate",
      // The manifest is asked for with the sign-in cookie (Q0058), or installing the app fails where people sign in.
      useCredentials: true,
      includeAssets: ["icon.svg", "popout.html"],
      manifest: {
        name: "Qixi",
        short_name: "Qixi",
        description: "Schematic editor and mechanical CAD on one knowledge base",
        theme_color: "#7c4ddb",
        background_color: "#17142a",
        id: "/",
        display: "standalone",
        icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }, { src: "icon-512.png", sizes: "512x512", type: "image/png" }, { src: "icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" }, { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
        // Android: "Share → Qixi" from a shop page opens it in the browser tile with its part bar (D0092, D0104).
        // Files, and links as before (Q0260): a worker of its own takes them (server: access/share-worker.ts). A copy installed
        // before that goes on sending links to `/?share-url=…` until Chrome has fetched this anew.
        share_target: { action: "/share/", method: "POST", enctype: "multipart/form-data", params: { title: "share-title", text: "share-text", url: "share-url", files: [{ name: "files", accept: ["image/*", "application/*", "text/*", "model/*"] }] } },
      },
      workbox: {
        // pdf.js data (D0088) too, so datasheets open offline: character maps, standard fonts, decoders.
        globPatterns: ["**/*.{js,mjs,css,html,svg,woff2,woff,ttf,bcmap,pfb,wasm,icc}"],
        maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
        // A visit asks the server first and opens the kept page without one (page-visits.ts): neither Workbox's fallback
        // nor its "/" as index.html, which both answer from the cache.
        navigateFallback: null,
        directoryIndex: null,
        runtimeCaching: [{ urlPattern: isPageVisit, handler: answerPageVisit }, { urlPattern: isOtherVisit, handler: answerOrAway }],
      },
    }),
  ],
  server: { port: 5173, strictPort: true },
  // React and React DOM in a chunk of their own (batch 41 p2): with the windows loaded on first use, a chunk shared by
  // the first screen and a lazy window ended up importing React DOM's CommonJS wrapper from a chunk that imports it
  // back, and the built page stopped with "n is not a function" before drawing. Libraries in their own chunk are
  // never part of such a cycle.
  build: { rolldownOptions: { output: { codeSplitting: { groups: [{ name: "react", test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ }] } } } },
  // Loaded lazily by the board viewer (D0066); listed so the dev server doesn't discover them late and reload the page.
  optimizeDeps: { include: ["three", "three/examples/jsm/controls/OrbitControls.js", "three/examples/jsm/lines/LineMaterial.js", "three/examples/jsm/lines/LineSegments2.js", "three/examples/jsm/lines/LineSegmentsGeometry.js", "occt-import-js"] },
});
