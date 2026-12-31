/**
 * Zhinü's HTTP side, shared by the dev server (Vite plugin) and the desktop
 * app (D0045): a small API for the offline in-browser mode and the local
 * user's name, plus (desktop) the built web app as static files.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { type DesignRoots, listDesigns } from "./designs.ts";
import { gitUserName } from "./git-user.ts";
import { requestAccess } from "./access/gate.ts";
import { pagesPolicy } from "./access/page.ts";
import { attachSession, type HostOptions } from "./index.ts";
import { handleBackup } from "./backups/download.ts";
import { handleAbout } from "./about.ts";
import { handleLicences } from "./licenses.ts";
import { isInside } from "@zhinu/kb-host";

/** Handle /api/*; returns false for anything else. */
export function handleApi(roots: DesignRoots, req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (!url.pathname.startsWith("/api/")) return false;
  // Like the session, the API answers only this computer and signed-in devices (Q0058): designs and the user's name
  // stay off the LAN. The gate has refused the others already; without one, only this computer under its own names.
  const who = requestAccess(req);
  const refuse = () => {
    res.statusCode = 403;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ refused: true }));
    return true;
  };
  if (!who) return refuse();
  if (url.pathname === "/api/whoami") {
    // A signed-in device is the person its link was for; this computer's own page is its user.
    void (who.standing.person !== undefined ? Promise.resolve(who.standing.person) : gitUserName()).then((name) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ name, level: who.standing.level, ...(who.standing.person !== undefined ? { signedIn: true } : {}) }));
    });
    return true;
  }
  // A backup, at the one-time address its owner was given (Q0065).
  if (handleBackup(url.pathname, req, res)) return true;
  // The licence list (batch 39 n3): About in both apps opens it, offline.
  if (handleLicences(url.pathname, res)) return true;
  // Qixi's own licence and source (Q0056): About in both apps links them, offline.
  if (handleAbout(url.pathname, res)) return true;
  // Folders of this computer (the test designs, KiCad's demos): the owner's.
  if ((url.pathname === "/api/designs" || url.pathname === "/api/file") && who.standing.level !== "owner") return refuse();
  if (url.pathname === "/api/designs") {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(listDesigns(roots).map(({ id, label, root }) => ({ id, label, root }))));
    return true;
  }
  if (url.pathname === "/api/file") {
    const d = listDesigns(roots).find((x) => x.id === url.searchParams.get("d"));
    const file = d ? normalize(join(d.dir, url.searchParams.get("p") ?? "")) : "";
    if (!d || !isInside(file, d.dir) || !file.endsWith(".kicad_sch") || !existsSync(file)) {
      res.statusCode = 404;
      res.end("not found");
      return true;
    }
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.end(readFileSync(file, "utf8"));
    return true;
  }
  return false;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".png": "image/png", ".ico": "image/x-icon",
};

/** The built web app + API + live session on 127.0.0.1 (the desktop app's server). */
export function serveApp(port: number, distDir: string, roots: DesignRoots, opts: HostOptions = {}): Promise<Server> {
  const http = createServer((req, res) => {
    if (handleApi(roots, req, res)) return;
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    let file = normalize(join(distDir, path));
    if (!file.startsWith(distDir) || !existsSync(file) || statSync(file).isDirectory()) file = join(distDir, "index.html"); // single-page app
    res.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    res.setHeader("content-security-policy", pagesPolicy(req.headers["user-agent"]));
    res.end(readFileSync(file));
  });
  attachSession(http, roots, opts);
  return new Promise((resolve) => http.listen(port, "127.0.0.1", () => resolve(http)));
}
