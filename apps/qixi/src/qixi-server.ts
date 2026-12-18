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
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, resolve, sep } from "node:path";
import { kbFile } from "@niulang/kb";
import { niulangAddon } from "@niulang/kb/session-addon";
import { attachSession, defaultRoots, defaultKb, handleApi, type HostOptions, isLocal, localHost, type Session } from "@zhinu/server";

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
  /** Passed to the session (the desktop app's OS keychain for distributor keys, D0101). */
  host?: Omit<HostOptions, "addons" | "workspace">;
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
  if (file !== root && !file.startsWith(root + sep)) return undefined;
  if (existsSync(file) && statSync(file).isFile()) return file;
  // A missing asset is a 404, not the page (a stale page asking for last build's chunk would otherwise get HTML as JS).
  if (/\.[a-z0-9]+$/i.test(p) && !p.endsWith(".html")) return undefined;
  const index = join(root, "index.html");
  return existsSync(index) ? index : undefined;
}

function sendFile(res: ServerResponse, file: string) {
  // index.html is never cached (a new build's page finds its new chunks); hashed assets may be.
  const page = file.endsWith(".html");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size, "cache-control": page ? "no-cache" : "max-age=3600" });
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
      return f ? sendFile(res, f) : notFound(res);
    },
    niulang: (req, res) => {
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      if (path.startsWith("/kb-file/")) {
        // The workspace's files (STEP for the 3D view), for this computer only, like the session and its API.
        if (!isLocal(req)) return notFound(res);
        const abs = kbFile(workspace, path.slice("/kb-file/".length));
        if (!abs) return notFound(res);
        res.writeHead(200, { "content-type": "application/octet-stream", "content-length": statSync(abs).size, "cache-control": "no-cache" });
        return void createReadStream(abs).pipe(res);
      }
      const f = builtFile(dist.niulang, path.slice(NIULANG_BASE.length - 1));
      return f ? sendFile(res, f) : notFound(res);
    },
  };
}

export interface QixiServer {
  http: Server;
  session: Session;
  port: number;
  workspace: string;
  close(): Promise<void>;
}

type Middleware = (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => void;

/** Which app a request is for: Niulang's base and its knowledge-base files, else Zhinü. */
export function appFor(pathname: string): "zhinu" | "niulang" {
  return pathname === "/niulang" || pathname.startsWith(NIULANG_BASE) || pathname.startsWith("/kb-file/") ? "niulang" : "zhinu";
}

/** Listen errors after which `portFallback` takes a free port instead (taken; reserved or not allowed; not here). */
export const PORT_FALLBACK_CODES = ["EADDRINUSE", "EACCES", "EADDRNOTAVAIL"];

export async function startQixiServer(opts: QixiOptions = {}): Promise<QixiServer> {
  const workspace = opts.workspace ?? (process.env["ZHINU_KB"] || process.env["ZHINU_WORKSPACE"]) ?? defaultKb();
  // Both apps' configs read the workspace from here (Niulang's vite.config, its /kb-file).
  process.env["ZHINU_KB"] = workspace;
  const roots = defaultRoots(REPO);
  let zhinu: Middleware | undefined, niulang: Middleware | undefined;
  const closers: (() => Promise<void>)[] = [];

  const http = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    // So scripts/qixi-server.sh can tell this from an older Zhinü-only server on the same port.
    res.setHeader("x-qixi-server", "1");
    // DNS rebinding (batch 40 review rq): from this computer, only under its own names (localhost, 127.0.0.1, [::1]).
    // A page of another site whose name points at 127.0.0.1 could otherwise read /api/*, /kb-file/* and the pages.
    if (isLocal(req) && !localHost(req.headers.host)) {
      res.writeHead(403, { "content-type": "text/plain" });
      return res.end("Refused: Qixi answers only under localhost / 127.0.0.1 on this computer\n");
    }
    const notFound = () => {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found\n");
    };
    if (path === "/niulang") {
      res.writeHead(302, { location: NIULANG_BASE });
      return res.end();
    }
    if (!zhinu && !niulang) {
      // No pages: the session's API only.
      if (handleApi(roots, req, res)) return;
      res.writeHead(200, { "content-type": "text/plain" });
      return res.end("Qixi server. Connect a WebSocket to /rpc.\n");
    }
    const target = appFor(path) === "niulang" ? niulang : zhinu;
    if (!target) return notFound();
    target(req, res, (err) => {
      if (err) {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end(String((err as Error).message ?? err));
      } else notFound();
    });
  });

  // One session for both apps, with Niulang's add-on (gated like any add-on, D0127).
  const session = attachSession(http, roots, { ...opts.host, workspace, addons: [niulangAddon()] });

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

  const port = opts.port ?? Number(process.env["QIXI_PORT"] ?? 5173);
  const listen = (p: number) => new Promise<void>((ok, fail) => {
    const onError = (e: Error) => fail(e);
    http.once("error", onError);
    http.listen(p, "127.0.0.1", () => {
      http.off("error", onError);
      ok();
    });
  });
  try {
    await listen(port);
  } catch (e) {
    // Port taken (another program, or a Qixi of someone else on this computer): any free port (Q0051). Also when the
    // port may not be used: Windows refuses ports in its reserved ranges (Hyper-V, WinNAT; `netsh int ipv4 show
    // excludedportrange`) with EACCES, not EADDRINUSE (batch 40 q4, the first Windows run).
    if (!opts.portFallback || !PORT_FALLBACK_CODES.includes(String((e as NodeJS.ErrnoException).code)) || port === 0) {
      session.jobs.close();
      for (const c of closers) await c().catch(() => undefined);
      throw e;
    }
    await listen(0);
  }
  return {
    http, session, workspace,
    port: (http.address() as AddressInfo).port,
    async close() {
      for (const c of closers) await c().catch(() => undefined);
      http.closeAllConnections();
      await new Promise<void>((ok) => http.close(() => ok()));
      session.jobs.close();
    },
  };
}
