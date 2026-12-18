/**
 * pdf.js's data files (D0088): character maps (CJK datasheets), the standard
 * fonts (PDFs that don't embed theirs), image decoders (wasm) and colour
 * profiles. Bundled with the app under /pdfjs/ so PDFs open offline (D0009),
 * never fetched from a CDN. Served from node_modules in development, copied
 * into dist on build.
 */
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, normalize } from "node:path";
import type { Plugin } from "vite";

const DIRS = ["cmaps", "standard_fonts", "wasm", "iccs"];
const ROOT = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));

export function pdfjsAssets(): Plugin {
  return {
    name: "zhinu-pdfjs-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = req.url?.split("?")[0]!.match(/^\/pdfjs\/([a-z_]+)\/([^/]+)$/);
        if (!m || !DIRS.includes(m[1]!)) return next();
        const file = normalize(join(ROOT, m[1]!, decodeURIComponent(m[2]!)));
        if (!file.startsWith(join(ROOT, m[1]!)) || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader("content-type", file.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
        createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const d of DIRS) {
        const dir = join(ROOT, d);
        if (!existsSync(dir)) continue;
        for (const f of readdirSync(dir)) {
          const full = join(dir, f);
          if (statSync(full).isFile()) this.emitFile({ type: "asset", fileName: `pdfjs/${d}/${f}`, source: readFileSync(full) });
        }
      }
    },
  };
}
