import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { devDesigns } from "./dev-designs.ts";
import { pdfjsAssets } from "./pdfjs-assets.ts";
import { bundleReport } from "../../../scripts/bundle-report.ts";
import { keepWasmCode } from "../../qixi/src/keep-wasm-code.ts";

keepWasmCode(); // before any thread starts

export default defineConfig({
  plugins: [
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
        name: "织女 Zhinü",
        short_name: "Zhinü",
        description: "Schematic editor you can talk to",
        theme_color: "#7c4ddb",
        background_color: "#17142a",
        display: "standalone",
        icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
        // Android: "Share → Zhinü" from a shop page opens it in the browser tile with its part bar (D0092, D0104).
        share_target: { action: "/", method: "GET", params: { title: "share-title", text: "share-text", url: "share-url" } },
      },
      workbox: {
        // pdf.js data (D0088) too, so datasheets open offline: character maps, standard fonts, decoders.
        globPatterns: ["**/*.{js,mjs,css,html,svg,woff2,woff,ttf,bcmap,pfb,wasm,icc}"],
        maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
        // The live session and the server API are never answered from the cache; nor Niulang's pages and the workspace's
        // files, which the Qixi server serves beside Zhinü's (Q0051): Zhinü's page must not answer a visit to /niulang/. Nor the sign-in page (Q0058).
        navigateFallbackDenylist: [/^\/api\//, /^\/rpc/, /^\/niulang(\/|$)/, /^\/kb-file\//, /^\/sign-in/],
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
