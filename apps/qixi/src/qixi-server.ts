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
 * `pages: false` serves only the session (tests, `zhinu serve`-like use without a UI).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { niulangAddon } from "@niulang/kb/session-addon";
import { attachSession, defaultRoots, defaultKb, handleApi, type Session } from "@zhinu/server";

export const REPO = resolve(import.meta.dirname, "../../..");
export const NIULANG_BASE = "/niulang/";

export interface QixiOptions {
  /** Default $QIXI_PORT, else 5173 (where Zhinü always was, so bookmarks and the desktop app keep working). 0: any free port. */
  port?: number;
  /** The workspace (a knowledge base folder): default $ZHINU_KB, else Zhinü's (D0040). */
  workspace?: string;
  /** Serve the two apps' pages (default true). */
  pages?: boolean;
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
  const session = attachSession(http, roots, { workspace, addons: [niulangAddon()] });

  if (opts.pages ?? true) {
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
  await new Promise<void>((ok, fail) => {
    http.once("error", fail);
    http.listen(port, "127.0.0.1", () => ok());
  });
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
