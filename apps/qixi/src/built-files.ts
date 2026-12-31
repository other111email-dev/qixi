/** The two apps' built pages as files (Q0051): used by the Qixi server and by the front process of one with several knowledge bases (Q0112), which loads nothing else of the server. */
import { createReadStream, existsSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { extname, join, normalize, relative, resolve, sep } from "node:path";

export const REPO = resolve(import.meta.dirname, "../../..");
export const NIULANG_BASE = "/niulang/";

/** Where each app's built pages are in this checkout (`pnpm --filter @qixi/server-app build:pages`). */
export const BUILT = { zhinu: resolve(REPO, "apps/zhinu/web/dist"), niulang: resolve(REPO, "apps/niulang/dist") };

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf",
  ".png": "image/png", ".ico": "image/x-icon", ".wasm": "application/wasm", ".map": "application/json", ".txt": "text/plain; charset=utf-8",
};

/**
 * A file of a built app for a path under its base, or its index.html (a single-page app: deep links like
 * /niulang/item/x load the page, which routes itself). Never a file outside `dist` (`..`, encoded or not).
 */
export function builtFile(dist: string, rel: string): string | undefined {
  let p: string;
  try {
    p = decodeURIComponent(rel);
  } catch {
    return undefined;
  }
  const root = resolve(dist);
  const file = normalize(join(root, p));
  if (file !== root && !file.startsWith(root + sep)) return undefined;
  if (existsSync(file) && statSync(file).isFile()) return file;
  // A missing asset is a 404, not the page (a stale page asking for last build's chunk would otherwise get HTML as JS).
  if (/\.[a-z0-9]+$/i.test(p) && !p.endsWith(".html")) return undefined;
  const index = join(root, "index.html");
  return existsSync(index) ? index : undefined;
}

/** Vite's content-hashed files: `assets/<name>-<8-character hash>.<ext>` (rolldown's default `[name]-[hash]`). */
const HASHED_ASSET = /^assets\/[^/]+-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/i;

/**
 * How long a browser may keep a built file (F27, Q0053):
 *  - a page (index.html, popout.html): never kept without asking (`no-cache`), so a new build's page finds its chunks;
 *  - a content-hashed asset: kept for a year and never asked again (`immutable`). A changed file gets a new name, so
 *    it can never be stale. "For a year" means until the browser's cache evicts it: Chromium bounds its own disk
 *    cache, and the installed Qixi sets its size (apps/zhinu/desktop/app.mjs, the cache rule);
 *  - anything else (the icon, the manifest, pdf.js's files): an hour, as before.
 */
export function cacheControl(rel: string): string {
  if (rel.endsWith(".html")) return "no-cache";
  if (HASHED_ASSET.test(rel.replace(/^\/+/, ""))) return "public, max-age=31536000, immutable";
  return "max-age=3600";
}

export function sendFile(res: ServerResponse, file: string, dist: string) {
  const rel = relative(resolve(dist), file).split(sep).join("/");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size, "cache-control": cacheControl(rel) });
  createReadStream(file).pipe(res);
}

/**
 * What a Vite dev server answers at /sw.js (batch 41 d1). Zhinü's built pages register a service worker at / (its PWA,
 * D0020), which keeps answering from its own cache. Ben's 5173 now serves the built pages by default and Vite's dev
 * pages only with QIXI_DEV=1, on the same address: without this, the built pages' worker would keep serving the last
 * build's page in dev mode (Vite has no /sw.js, so the browser's update check fails and the old worker stays). This
 * worker replaces it, empties its caches, unregisters itself and reloads the open pages, which then come from Vite.
 */
export const SW_UNREGISTER = `// Qixi dev mode (QIXI_DEV=1): removes the built pages' service worker.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== "qixi-share") await caches.delete(k);
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: "window" })) c.navigate(c.url);
})()));
`;

