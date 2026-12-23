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
import { attachSession, type HostOptions, isLocal, localHost } from "./index.ts";
import { lan, trustedRemote } from "./lan.ts";
import { handleAbout } from "./about.ts";
import { handleLicences } from "./licenses.ts";
import { qrSvg } from "@zhinu/core";
import { isInside } from "@zhinu/kb-host";

const refuse = (res: ServerResponse) => {
  res.statusCode = 403;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ refused: true }));
  return true;
};

/** Handle /api/*; returns false for anything else. */
export function handleApi(roots: DesignRoots, req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (!url.pathname.startsWith("/api/")) return false;
  // Like the session, the API answers only this computer: designs and the user's name stay off the LAN.
  // Another machine is told it was refused, so its page can say how to connect instead (D0076).
  const paired = !isLocal(req) && trustedRemote(req);
  // From this computer, only under its own names (DNS rebinding, batch 40 review rq: see localHost).
  if ((!isLocal(req) && !paired) || (isLocal(req) && !localHost(req.headers.host))) {
    res.statusCode = 403;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ refused: true }));
    return true;
  }
  // Phones on the LAN (D0145): the pairing link and its QR code, for this computer only.
  if (url.pathname === "/api/lan") {
    if (paired) return refuse(res);
    res.setHeader("content-type", "application/json");
    const i = lan.info();
    res.end(JSON.stringify({ ...i, ...(i.pairUrl ? { qrSvg: qrSvg(i.pairUrl, 5) } : {}) }));
    return true;
  }
  if (url.pathname === "/api/whoami") {
    let name = "";
    // A paired phone isn't this computer's user: it joins as a guest and says who it is in the app.
    if (paired) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ name: "" }));
      return true;
    }
    void gitUserName().then((n) => {
      name = n;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ name }));
    });
    return true;
  }
  // The licence list (batch 39 n3): About in both apps opens it, offline.
  if (handleLicences(url.pathname, res)) return true;
  // Qixi's own licence and source (Q0056): About in both apps links them, offline.
  if (handleAbout(url.pathname, res)) return true;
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
    res.end(readFileSync(file));
  });
  attachSession(http, roots, opts);
  return new Promise((resolve) => http.listen(port, "127.0.0.1", () => resolve(http)));
}
