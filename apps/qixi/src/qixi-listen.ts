/**
 * Listen first (Q0053, batch 41 s1): the Qixi server's port answers as soon as Node is up, before the server's own
 * code is loaded (seconds from source, still a second or so pre-built) and before the session's start-up work
 * (migrations, add-ons). Until the server is ready:
 *  - a page someone opens (a GET asking for HTML) gets a small "Qixi is starting" page that reloads itself, with
 *    503 and Retry-After: it says honestly what is happening instead of a refused connection;
 *  - every other request (the API, /kb-file, assets) and every WebSocket upgrade (/rpc: the pages, the MCP bridge)
 *    waits and is answered by the server once it is ready, as if it had arrived then.
 * Only Node's built-in modules here, so it loads in milliseconds.
 *
 * The port: as before (Q0051), `port`, and with `portFallback` any free port when that one is taken or refused.
 */
import { createServer, type IncomingMessage, type RequestListener, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";

/** Listen errors after which `portFallback` takes a free port instead (taken; reserved or not allowed; not here). */
export const PORT_FALLBACK_CODES = ["EADDRINUSE", "EACCES", "EADDRNOTAVAIL"];

export interface EarlyServer {
  http: Server;
  port: number;
  /** The server is ready: requests go to `handler` from now on, and the waiting ones are answered. */
  ready(handler: RequestListener): void;
  /** Start failed: waiting requests get a 503, waiting upgrades are closed, and new ones keep the starting page. */
  failed(why: string): void;
  /** True once ready() was called. */
  readonly isReady: boolean;
}

/** A request for a page (a browser navigating), as opposed to a script, an asset, the API or a WebSocket. */
export function wantsPage(req: IncomingMessage): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  let path: string;
  try {
    path = new URL(req.url ?? "/", "http://localhost").pathname;
  } catch {
    return false; // "//" and the like: waits, and the gate answers 400
  }
  if (path.startsWith("/api/") || path.startsWith("/kb-file/") || path.startsWith("/rpc")) return false;
  if (/\.[a-z0-9]+$/i.test(path) && !path.endsWith(".html")) return false;
  return /text\/html/.test(String(req.headers.accept ?? ""));
}

const STARTING_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="1"><title>Qixi is starting</title>
<style>body{font:15px system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;color:#555;background:#fafafa}@media (prefers-color-scheme:dark){body{color:#bbb;background:#1e1e1e}}</style>
</head><body><p>Qixi is starting…</p></body></html>`;

/** The "Qixi is starting" page, or why it can't. `again`: it only has to wait, so the page tries once more after so many seconds. */
export function starting(res: ServerResponse, why?: string, again?: number) {
  res.writeHead(503, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": String(again ?? 1), "x-qixi-server": "1" });
  if (why && again) return void res.end(STARTING_PAGE.replace(`content="1"`, `content="${again}"`).replace("Qixi is starting…", `${why.replace(/[<&>]/g, " ")}. This page tries again by itself.`));
  res.end(why ? STARTING_PAGE.replace("Qixi is starting…", `Qixi couldn't start: ${why.replace(/[<&>]/g, " ")}</p><p><a href="">Try again</a>`).replace(/<meta http-equiv="refresh"[^>]*>/, "") : STARTING_PAGE);
}

/**
 * A request from this computer under a name that isn't its own (a page of another site whose name points at
 * 127.0.0.1): what the server refuses (packages/server isLocal / localHost), repeated here with Node's built-ins only.
 */
export function rebound(req: IncomingMessage): boolean {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket?.remoteAddress ?? "")) return false;
  const host = req.headers.host;
  if (host === undefined) return false;
  try {
    return !["localhost", "127.0.0.1", "[::1]"].includes(new URL(`http://${host}`).hostname);
  } catch {
    return true;
  }
}

/** A Host header names this host ("name" or "name:port"; 443 is https's own). */
function isHost(header: string | undefined, host: string): boolean {
  try {
    return new URL(`https://${header ?? ""}`).host === host;
  } catch {
    return false;
  }
}

/** Creates the HTTP server and listens on the port before anything else (see the top). */
export async function listenEarly(o: { port: number; portFallback?: boolean; host?: string; quiet?: boolean; only?: string; socket?: string }): Promise<EarlyServer> {
  let handler: RequestListener | undefined;
  let failure: string | undefined;
  const waiting: [IncomingMessage, ServerResponse][] = [];
  const upgrades: [IncomingMessage, Duplex, Buffer][] = [];
  const http = createServer((req, res) => {
    if (handler) return handler(req, res);
    // DNS rebinding (batch 40 review rq), as the server's own handler: from this computer, only under its own names.
    // The starting page (and a failed start's reason, which may name folders) is not for another site's page.
    // With sign-in on (`quiet`) a proxy's visitors come under its public name, and nothing here says anything.
    // `only` (server mode, Q0059): a page is answered under the public name alone, from the first moment.
    if (o.only !== undefined && wantsPage(req) && !isHost(req.headers.host, o.only)) {
      res.writeHead(421, { "content-type": "text/plain", "x-qixi-server": "1" });
      return res.end("Refused: this Qixi answers only under its own address\n");
    }
    if (!o.quiet && rebound(req)) {
      res.writeHead(403, { "content-type": "text/plain" });
      return res.end("Refused: Qixi answers only under localhost / 127.0.0.1 on this computer\n");
    }
    // `quiet` (sign-in on, Q0058): nobody is signed in yet, so why it failed (it may name folders) stays in the log.
    if (failure !== undefined || wantsPage(req)) return starting(res, failure === undefined ? undefined : o.quiet ? "its log says why" : failure);
    waiting.push([req, res]);
  });
  const holdUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    // Someone listens for upgrades already (the session is attached; in dev mode Vite's setup still runs before
    // ready): they take it now. Holding it too would hand the same socket over twice at ready, and `ws` throws on a
    // socket it has already taken (batch 41 review rs).
    if (http.listenerCount("upgrade") > 1) return;
    // Closed while waiting: forgotten (no error thrown for a socket nobody reads yet).
    socket.on("error", () => undefined);
    if (failure !== undefined) return socket.destroy();
    upgrades.push([req, socket, head]);
  };
  http.on("upgrade", holdUpgrade);

  // A Unix socket instead of a port, for a server's front alone (Q0144). Who comes in there is a program of this machine, and that is what
  // a connection says of itself from here on, as on a port of 127.0.0.1: such a socket has no address of its own.
  if (o.socket) http.on("connection", (s: Duplex) => void Object.defineProperty(s, "remoteAddress", { value: "127.0.0.1" }));
  const host = o.host ?? "127.0.0.1";
  const listen = (p: number) => new Promise<void>((ok, fail) => {
    const onError = (e: Error) => fail(e);
    http.once("error", onError);
    const listening = () => {
      http.off("error", onError);
      ok();
    };
    if (o.socket) http.listen(o.socket, listening);
    else http.listen(p, host, listening);
  });
  try {
    await listen(o.port);
  } catch (e) {
    // Port taken (another program, or a Qixi of someone else on this computer): any free port (Q0051). Also when the
    // port may not be used: Windows refuses ports in its reserved ranges (Hyper-V, WinNAT; `netsh int ipv4 show
    // excludedportrange`) with EACCES, not EADDRINUSE (batch 40 q4, the first Windows run).
    if (!o.portFallback || !PORT_FALLBACK_CODES.includes(String((e as NodeJS.ErrnoException).code)) || o.port === 0) throw e;
    await listen(0);
  }
  return {
    http,
    port: o.socket ? 0 : (http.address() as AddressInfo).port,
    get isReady() {
      return !!handler;
    },
    ready(h) {
      handler = h;
      // The session's WebSocket server (and Vite's) listen for upgrades now: replay the ones that waited.
      http.off("upgrade", holdUpgrade);
      for (const [req, socket, head] of upgrades.splice(0)) if (!socket.destroyed && !http.emit("upgrade", req, socket, head)) socket.destroy();
      for (const [req, res] of waiting.splice(0)) if (!res.writableEnded && !req.destroyed) h(req, res);
    },
    failed(why) {
      failure = why;
      for (const [, res] of waiting.splice(0)) if (!res.writableEnded) starting(res, o.quiet ? "its log says why" : why);
      for (const [, socket] of upgrades.splice(0)) socket.destroy();
    },
  };
}
