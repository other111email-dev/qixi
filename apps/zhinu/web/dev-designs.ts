/**
 * Development server plugin:
 * - /rpc       live session (WebSocket): shared design, overlays, presence, agents (D0004)
 * - /api/...   designs for the offline in-browser mode, and who the local user is
 * The same handlers serve the desktop app (packages/server/src/http.ts, D0045).
 */
import { resolve } from "node:path";
import type { AddressInfo } from "node:net";
import { attachSession, defaultRoots, handleApi, startLan } from "@zhinu/server";
import type { Plugin } from "vite";

const REPO = resolve(import.meta.dirname, "../../..");

export function devDesigns(): Plugin {
  const roots = defaultRoots(REPO);
  return {
    name: "zhinu-dev-server",
    apply: "serve",
    configureServer(server) {
      if (server.httpServer) attachSession(server.httpServer as never, roots);
      // Phones on the Wi-Fi (D0145): HTTPS on the LAN with a pairing link, only when asked for.
      const http = server.httpServer;
      if (process.env.ZHINU_LAN === "1" && http)
        http.once("listening", () => startLan(http as never, Number(process.env.ZHINU_LAN_PORT ?? (http.address() as AddressInfo).port + 1000)));
      server.middlewares.use((req, res, next) => {
        if (!handleApi(roots, req, res)) next();
      });
    },
  };
}
