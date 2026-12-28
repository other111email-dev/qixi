/**
 * Development server plugin:
 * - /rpc       live session (WebSocket): shared design, overlays, presence, agents (D0004)
 * - /api/...   designs for the offline in-browser mode, and who the local user is
 * The same handlers serve the desktop app (packages/server/src/http.ts, D0045).
 */
import { resolve } from "node:path";
import { attachSession, defaultRoots, handleApi } from "@zhinu/server";
import type { Plugin } from "vite";

const REPO = resolve(import.meta.dirname, "../../..");

export function devDesigns(): Plugin {
  const roots = defaultRoots(REPO);
  return {
    name: "zhinu-dev-server",
    apply: "serve",
    configureServer(server) {
      if (server.httpServer) attachSession(server.httpServer as never, roots, { mcp: () => import("@zhinu/mcp/http").then((m) => m.mcpHttp) });
      server.middlewares.use((req, res, next) => {
        if (!handleApi(roots, req, res)) next();
      });
    },
  };
}
