/**
 * The Qixi server (Zhinü D0251): one process per workspace for both apps.
 *
 *   /            Zhinü's pages (its Vite config, middleware mode)
 *   /niulang/    Niulang's pages (its Vite config, base /niulang/)
 *   /rpc         one session over the workspace, with Niulang's add-on (Niulang D0017), so one history,
 *                one chat agent with both tool sets, one session map
 *   /api/*       Zhinü's HTTP API (designs for the offline page, who is at this computer)
 *   /kb-file/*   the workspace's files for Niulang's 3D view (STEP)
 *
 * Heavy work (ngspice, later Niulang's engine) runs in worker processes through the job runner
 * (packages/server/src/jobs.ts). Each app's Vite keeps its own HMR socket on the one HTTP server (Vite
 * tells them apart by base path).
 *
 * `pages: false` serves only the session (tests, `zhinu serve`-like use without a UI). `pages: "built"` serves both
 * apps' built pages (`vite build`, Niulang with base /niulang/) from their `dist/` folders, with the same routes and
 * the same session: what the installed Qixi runs (Q0051), with no Vite in the process.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { extname, join, normalize, relative, resolve, sep } from "node:path";
import { kbFile, sendKbFile } from "@niulang/kb";
import { niulangAddon } from "@niulang/kb/session-addon";
import { pruneCacheFolders } from "./cache-folders.ts";
import { APP_POLICY, attachSession, mayReadKbFile, isInside, defaultRoots, defaultKb, handleApi, type HostOptions, type Session } from "@zhinu/server";
import { serverMode, type ServerMode } from "@zhinu/server/server-mode";
import { type EarlyServer, listenEarly, PORT_FALLBACK_CODES } from "./qixi-listen.ts";

export { PORT_FALLBACK_CODES };

export const REPO = resolve(import.meta.dirname, "../../..");
export const NIULANG_BASE = "/niulang/";

export interface QixiOptions {
  /** Default $QIXI_PORT, else 5173 (where Zhinü always was, so bookmarks and the desktop app keep working). 0: any free port. */
  port?: number;
  /** The workspace (a knowledge base folder): default $ZHINU_KB, else Zhinü's (D0040). */
  workspace?: string;
  /** Serve the two apps' pages (default true: their Vite dev servers); "built": their `dist/` folders (Q0051). */
  pages?: boolean | "built";
  /** With pages "built": the two apps' build folders (default each app's `dist/` in this checkout). */
  dist?: { zhinu?: string; niulang?: string };
  /** When `port` is taken: listen on a free port instead of failing (the installed Qixi, Q0051: 5173 first). */
  portFallback?: boolean;
  /**
   * Everyone signs in (Q0058): the installed Qixi, a Qixi behind a proxy. Default: $QIXI_SIGN_IN=1. `session.gate` then
   * has the token for `server.json` and the one-time link for this computer's own window.
   */
  signIn?: boolean;
  /** Server mode (Q0059): settings of `serverMode()`; default: read from the environment (QIXI_SERVER=1). */
  server?: ServerMode;
  /** Passed to the session (the desktop app's OS keychain for distributor keys, D0101). */
  host?: Omit<HostOptions, "addons" | "workspace">;
  /**
   * The port already listening (qixi-listen.ts, Q0053): the program listened before it loaded this module, and
   * requests have been waiting for the server since. Without it the server listens first thing (port, portFallback).
   */
  early?: EarlyServer;
}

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
  if (!isInside(file, root, { orSame: true })) return undefined;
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

function sendFile(res: ServerResponse, file: string, dist: string) {
  const rel = relative(resolve(dist), file).split(sep).join("/");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size, "cache-control": cacheControl(rel) });
  createReadStream(file).pipe(res);
}

/** The built pages (pages: "built"): Zhinü at /, Niulang under /niulang/, the workspace's files at /kb-file/, Zhinü's /api/*. */
function builtPages(dist: { zhinu: string; niulang: string }, workspace: string, roots: ReturnType<typeof defaultRoots>): { zhinu: Middleware; niulang: Middleware } {
  for (const [app, d] of Object.entries(dist))
    if (!existsSync(join(d, "index.html"))) throw new Error(`${app}'s built pages aren't in ${d} (run pnpm --filter @qixi/server-app build:pages)`);
  const notFound = (res: ServerResponse) => {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found\n");
  };
  return {
    zhinu: (req, res) => {
      if (handleApi(roots, req, res)) return;
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      const f = builtFile(dist.zhinu, path);
      return f ? sendFile(res, f, dist.zhinu) : notFound(res);
    },
    niulang: (req, res) => {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (path.startsWith("/kb-file/")) {
        // The workspace's files (STEP for the 3D view), for whom the gate let in; mayReadKbFile has checked the path.
        const abs = kbFile(workspace, path.slice("/kb-file/".length));
        if (!abs) return notFound(res);
        return sendKbFile(req, res, abs); // ETag / 304, a mesh by its STEP hash cacheable for good (batch 41 m1)
      }
      const f = builtFile(dist.niulang, path.slice(NIULANG_BASE.length - 1));
      return f ? sendFile(res, f, dist.niulang) : notFound(res);
    },
  };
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
  for (const k of await caches.keys()) await caches.delete(k);
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: "window" })) c.navigate(c.url);
})()));
`;

/** Which pages a server serves: "built" (dist/), "dev" (Vite) or "none" (the session only). Sent as x-qixi-pages. */
export type PagesMode = "built" | "dev" | "none";

export interface QixiServer {
  http: Server;
  session: Session;
  port: number;
  workspace: string;
  /** Which pages it serves (also the x-qixi-pages header, read by scripts/qixi-server.sh status). */
  pages: PagesMode;
  close(): Promise<void>;
}

type Middleware = (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => void;

/** Which app a request is for: Niulang's base and its knowledge-base files, else Zhinü. */
/** A Niulang page itself (its HTML: `/niulang/`, `/niulang/item/x`), not one of its assets or a /kb-file/. */
export function niulangPage(pathname: string): boolean {
  if (!pathname.startsWith(NIULANG_BASE)) return false;
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return !last.includes(".") || last.endsWith(".html");
}

export function appFor(pathname: string): "zhinu" | "niulang" {
  return pathname === "/niulang" || pathname.startsWith(NIULANG_BASE) || pathname.startsWith("/kb-file/") ? "niulang" : "zhinu";
}

export async function startQixiServer(opts: QixiOptions = {}): Promise<QixiServer> {
  const server = opts.server ?? serverMode(process.env, { program: REPO });
  if (server && opts.signIn === false) throw new Error("A Qixi server never runs without sign-in (QIXI_SERVER=1, Q0059)");
  if (server && (opts.pages ?? true) === true) throw new Error("A server serves built pages only (QIXI_PAGES=built), never Vite's dev mode (Q0059)");
  const workspace = opts.workspace ?? (process.env["ZHINU_KB"] || process.env["ZHINU_WORKSPACE"]) ?? defaultKb();
  // Both apps' configs read the workspace from here (Niulang's vite.config, its /kb-file).
  process.env["ZHINU_KB"] = workspace;
  const roots = defaultRoots(REPO);
  let zhinu: Middleware | undefined, niulang: Middleware | undefined;
  const closers: (() => Promise<void>)[] = [];
  const mode: PagesMode = opts.pages === "built" ? "built" : (opts.pages ?? true) ? "dev" : "none";

  const signIn = !!server || (opts.signIn ?? process.env["QIXI_SIGN_IN"] === "1");

  // Listen first (Q0053): the port answers now; requests wait in `early` until the server is ready below.
  const early = opts.early ?? (await listenEarly({ port: opts.port ?? Number(process.env["QIXI_PORT"] ?? 5173), ...(opts.portFallback ? { portFallback: true } : {}), ...(signIn ? { quiet: true } : {}), ...(server ? { only: server.host } : {}) }));
  const http = early.http;
  const handler = (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    // So scripts/qixi-server.sh can tell this from an older Zhinü-only server on the same port.
    res.setHeader("x-qixi-server", "1");
    res.setHeader("x-qixi-pages", mode);
    res.setHeader("content-security-policy", APP_POLICY);
    // Who may connect (Q0058). The gate has answered for the others already, except for requests that waited for the
    // server to be ready (qixi-listen.ts hands those over directly).
    if (session!.gate!.answers(req, res)) return;
    const notFound = () => {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found\n");
    };
    if (path === "/niulang") {
      res.writeHead(302, { location: NIULANG_BASE });
      return res.end();
    }
    if (path.startsWith("/kb-file/") && !mayReadKbFile(workspace, req, path)) return notFound();
    if (!zhinu && !niulang) {
      // No pages: the session's API only.
      if (handleApi(roots, req, res)) return;
      res.writeHead(200, { "content-type": "text/plain" });
      return res.end("Qixi server. Connect a WebSocket to /rpc.\n");
    }
    // Answered here in dev mode too, not by Vite's own middleware: its config loads @zhinu/server from source, and while
    // this program runs its pre-built JavaScript (Q0053) that is a second copy, which knows neither who asks nor a
    // backup's one-time address.
    if (path.startsWith("/api/") && handleApi(roots, req, res)) return;
    if (mode === "dev" && path === "/sw.js") {
      res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" });
      return res.end(SW_UNREGISTER);
    }
    const app = appFor(path);
    // A Niulang page is coming (its HTML, ~1 s before its first call): start Niulang's helpers in the background
    // (Qixi Q0055, batch 41 s3: they run only while Niulang is used, not from every server start).
    if (app === "niulang" && niulangPage(path)) nl.warm();
    const target = app === "niulang" ? niulang : zhinu;
    if (!target) return notFound();
    target(req, res, (err) => {
      if (err) {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end(String((err as Error).message ?? err));
      } else notFound();
    });
  };

  let session: Session | undefined;
  const nl = niulangAddon();
  try {
    // One session for both apps, with Niulang's add-on (gated like any add-on, D0127).
    session = attachSession(http, roots, { mcp: () => import("@zhinu/mcp/http").then((m) => m.mcpHttp), ...opts.host, workspace, addons: [nl], signIn, ...(server ? { server } : {}) });
    session.gate!.headers = { "x-qixi-server": "1", "x-qixi-pages": mode };

    if (opts.pages === "built") {
      const built = builtPages({ zhinu: opts.dist?.zhinu ?? BUILT.zhinu, niulang: opts.dist?.niulang ?? BUILT.niulang }, workspace, roots);
      zhinu = built.zhinu;
      niulang = built.niulang;
    } else if (opts.pages ?? true) {
      const { createServer: vite } = await import("vite");
      const z = await vite({
        configFile: resolve(REPO, "apps/zhinu/web/vite.config.ts"),
        root: resolve(REPO, "apps/zhinu/web"),
        server: { middlewareMode: true, ws: { server: http } },
        appType: "spa",
        clearScreen: false,
      });
      const n = await vite({
        configFile: resolve(REPO, "apps/niulang/vite.config.ts"),
        root: resolve(REPO, "apps/niulang"),
        base: NIULANG_BASE,
        server: { middlewareMode: true, ws: { server: http } },
        appType: "spa",
        clearScreen: false,
      });
      zhinu = z.middlewares as unknown as Middleware;
      niulang = n.middlewares as unknown as Middleware;
      closers.push(() => z.close(), () => n.close());
    }
  } catch (e) {
    // Couldn't start (built pages missing, …): what waited is told so, and a port this call opened is closed again.
    session?.jobs.close();
    for (const c of closers) await c().catch(() => undefined);
    early.failed((e as Error).message ?? String(e));
    if (!opts.early) {
      http.closeAllConnections();
      await new Promise<void>((ok) => http.close(() => ok()));
    }
    throw e;
  }

  early.ready(handler);
  // The disk caches' bounds (batch 41 s3), after the port answers; not in tests (they'd check the person's folders).
  if (!process.env["VITEST"]) setTimeout(() => pruneCacheFolders(), 5000).unref();
  const s = session;
  return {
    http, session: s, workspace,
    port: early.port,
    pages: mode,
    async close() {
      for (const c of closers) await c().catch(() => undefined);
      http.closeAllConnections();
      await new Promise<void>((ok) => http.close(() => ok()));
      s.jobs.close();
    },
  };
}
