#!/usr/bin/env node
/**
 * Niulang's small HTTP server (Niulang D0008, Node `http`, no framework):
 *   POST /rpc            { method, params } → { result } | { error: { message } }
 *   GET  /kb-file/<path> a file under the knowledge base root (STEP files for the viewer)
 *
 * Root from NIULANG_KB (default: the fixture), port from NIULANG_PORT (default
 * 5184), localhost only. `niulangRequestHandler` is the same thing as a
 * Connect-style middleware, for the app's Vite dev server.
 */
import { closeSync, createReadStream, existsSync, fstatSync, openSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isAbsolute, join, normalize, resolve } from "node:path";
import { call, type HandlerOptions, makeHandlers, NotFound } from "./handlers.ts";
import { fileStamp, refuseNewerKb, relKey } from "@zhinu/kb-host";
import { meshFileHeader } from "@zhinu/server/step-mesh";

const MAX_BODY = 1 << 20;
const TYPES: Record<string, string> = { step: "model/step", stp: "model/step", json: "application/json", md: "text/markdown; charset=utf-8", kicad_pcb: "text/plain; charset=utf-8" };

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        fail(new Error("request too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => ok(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** A file under root by its relative path; undefined for anything outside root, hidden (dot) paths or the index. */
export function kbFile(root: string, rel: string): string | undefined {
  let p: string;
  try {
    p = decodeURIComponent(rel);
  } catch {
    return undefined;
  }
  const abs = resolve(root, normalize(p));
  const r = relKey(resolve(root), abs);
  if (!r || r.startsWith("..") || isAbsolute(r) || r.split("/").some((s) => s.startsWith(".")) || r.startsWith("_kb/index")) return undefined;
  return existsSync(abs) && statSync(abs).isFile() ? abs : undefined;
}

/**
 * Answer GET /kb-file/<path> with a file of the knowledge base (batch 41 m1, F27). Every file carries an ETag (its size,
 * times and inode; one never matched again while it is racy, fx4), so asking again answers 304 Not Modified. A mesh asked for by its STEP hash (`?v=<hash>`,
 * Niulang 0238) is cacheable for good when the file is that hash's mesh: a changed STEP has another hash, so another
 * address, and an old shape can never be shown from the cache. Anything else (`no-cache`) is checked again each time.
 */
export function sendKbFile(req: IncomingMessage, res: ServerResponse, abs: string): void {
  // Opened first, and everything about it asked of the open file: a file that changes meanwhile is still sent with the
  // length announced (batch 46). With the size read before the opening, one that grew broke the connection.
  const fd = openSync(abs, "r");
  try {
    answer(req, res, abs, fd);
  } catch (e) {
    closeSync(fd);
    throw e;
  }
}

/** Closes `fd` once the answer is done. */
function answer(req: IncomingMessage, res: ServerResponse, abs: string, fd: number): void {
  const st = fstatSync(fd);
  const ext = abs.slice(abs.lastIndexOf(".") + 1).toLowerCase();
  // Size, modification and change times, inode (batch 41 rn: the change time can't be set back), with git's racy rule
  // (batch 41 fx4, kb-host's `fileStamp`): file times move in clock ticks (4 ms on the development laptop, HZ=250, ext4 and
  // eCryptfs alike), so a same-size rewrite within one tick kept every time and answered a stale 304. A file changed
  // in the last 2 s gets an ETag that never matches again, so it is sent whole until it has settled.
  const etag = `W/"${fileStamp(st, Date.now())}"`;
  const v = new URL(req.url ?? "/", "http://localhost").searchParams.get("v");
  const forGood = !!v && ext === "mesh" && meshFileHeader(abs)?.stepHash === v;
  const head = { etag, "cache-control": forGood ? "private, max-age=31536000, immutable" : "no-cache" };
  const tags = String(req.headers["if-none-match"] ?? "").split(",").map((t) => t.trim());
  if (tags.includes(etag)) {
    res.writeHead(304, head);
    closeSync(fd);
    return void res.end();
  }
  res.writeHead(200, { ...head, "content-type": TYPES[ext] ?? "application/octet-stream", "content-length": st.size });
  if (req.method === "HEAD" || !st.size) {
    closeSync(fd);
    return void res.end();
  }
  const file = createReadStream(abs, { fd, end: st.size - 1 });
  // Shorter than announced (cut off meanwhile), or unreadable: end the connection, the rest will never come.
  file.on("end", () => { if (file.bytesRead < st.size) res.destroy(); });
  file.on("error", () => res.destroy());
  res.on("close", () => file.destroy()); // someone who left: the file is closed
  file.pipe(res);
}

/** Handles /rpc and /kb-file/…; calls `next` (if given) for anything else. */
export function niulangRequestHandler(rootArg: string, opts: HandlerOptions = {}) {
  const root = resolve(rootArg);
  refuseNewerKb(root); // Q0111
  const h = makeHandlers(root, opts);
  return async (req: IncomingMessage, res: ServerResponse, next?: () => void) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/rpc") {
      if (req.method !== "POST") return send(res, 405, { error: { message: "POST { method, params } to /rpc" } });
      let msg: { method?: unknown; params?: unknown };
      try {
        msg = JSON.parse(await readBody(req)) as typeof msg;
      } catch (e) {
        return send(res, 400, { error: { message: `not JSON: ${(e as Error).message}` } });
      }
      if (typeof msg?.method !== "string") return send(res, 400, { error: { message: "missing method" } });
      try {
        return send(res, 200, { result: await call(h, msg.method, msg.params) });
      } catch (e) {
        return send(res, e instanceof NotFound ? 404 : 400, { error: { message: (e as Error).message } });
      }
    }
    if (url.pathname.startsWith("/kb-file/")) {
      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: { message: "GET only" } });
      const abs = kbFile(root, url.pathname.slice("/kb-file/".length));
      if (!abs) return send(res, 404, { error: { message: "no such file in the knowledge base" } });
      return sendKbFile(req, res, abs);
    }
    if (next) return next();
    send(res, 404, { error: { message: "This server answers POST /rpc and GET /kb-file/<path>" } });
  };
}

export const DEFAULT_KB = join(import.meta.dirname, "../../../fixtures/niulang/ecc83-kb");

export function startServer(opts: { root?: string; port?: number; host?: string } = {}): Promise<Server> {
  const root = opts.root ?? process.env.NIULANG_KB ?? DEFAULT_KB;
  const port = opts.port ?? Number(process.env.NIULANG_PORT ?? 5184);
  const handle = niulangRequestHandler(root);
  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => send(res, 500, { error: { message: (e as Error).message } }));
  });
  return new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(port, opts.host ?? "127.0.0.1", () => ok(server));
  });
}

if (import.meta.main) {
  const s = await startServer();
  const a = s.address();
  console.log(`Qixi 3D server on http://127.0.0.1:${typeof a === "object" && a ? a.port : "?"} (knowledge base ${resolve(process.env.NIULANG_KB ?? DEFAULT_KB)})`);
  const stop = () => s.close(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
