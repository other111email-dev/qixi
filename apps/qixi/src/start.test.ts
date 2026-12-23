/**
 * Fast start (Q0053, batch 41 s1): listen first, the compile cache and its bound, the pre-built bundle (used only
 * while current, the same answers as the source), and the cache header of hashed page assets.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import type { Duplex } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { buildNode, NODE_DIST, NODE_ENTRIES, rewriteImportMeta } from "./build-node.ts";
import { builtIsCurrent, chooseEntry, COMPILE_CACHE_BOUND_BYTES, compileCacheDir, folderBytes, pruneCompileCache } from "./node-start.ts";
import { listenEarly, wantsPage } from "./qixi-listen.ts";
import { cacheControl, REPO, startQixiServer } from "./qixi-server.ts";

process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
const ben: Actor = { kind: "human", id: "Ben" };
const tmp = () => mkdtempSync(join(tmpdir(), "qixi-start-"));

function workspace(): string {
  const ws = join(tmp(), "Qixi Designs");
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), ws, { recursive: true });
  return ws;
}

describe("listen first", () => {
  it("the port answers before the server is ready: requests and the session wait, a page says it's starting", async () => {
    const early = await listenEarly({ port: 0 });
    const base = `http://127.0.0.1:${early.port}`;
    // A page someone opens now: an honest "starting" page, which reloads itself.
    const page = await fetch(`${base}/`, { headers: { accept: "text/html" } });
    expect(page.status).toBe(503);
    expect(page.headers.get("retry-after")).toBe("1");
    expect(await page.text()).toMatch(/Qixi is starting/);
    // A program's request and a session connection made now wait for the server.
    const api = fetch(`${base}/api/whoami`);
    const conn = connectSession<Methods>(`ws://127.0.0.1:${early.port}/rpc`, ben, WebSocket as never, 20_000);
    let answered = false;
    void api.then(() => (answered = true));
    await new Promise((r) => setTimeout(r, 200));
    expect(answered).toBe(false);
    const s = await startQixiServer({ early, workspace: workspace(), pages: false });
    try {
      expect(s.port).toBe(early.port);
      const r = await api;
      expect(r.headers.get("x-qixi-server")).toBe("1");
      const c = await conn;
      expect(await c.call("prefs.get", {})).toBeDefined();
      c.close();
      // Once ready, a page is the server's (no pages here: its plain answer), not "starting".
      expect(await (await fetch(`${base}/`, { headers: { accept: "text/html" } })).text()).toMatch(/Qixi server/);
    } finally {
      await s.close();
    }
  }, 60_000);

  it("a start that fails tells the waiting requests and closes the waiting sessions", async () => {
    const early = await listenEarly({ port: 0 });
    const api = fetch(`http://127.0.0.1:${early.port}/api/whoami`);
    early.failed("no built pages");
    const r = await api;
    expect(r.status).toBe(503);
    expect(await r.text()).toMatch(/couldn't start: no built pages/);
    early.http.close();
  });

  it("a session connection that arrives once the session listens, before ready, is handed over once (review rs)", async () => {
    const early = await listenEarly({ port: 0 });
    // What attachSession does before ready (in dev mode Vite's setup then runs for seconds before ready).
    const seen: Duplex[] = [];
    early.http.on("upgrade", (_req, socket: Duplex) => {
      seen.push(socket);
      socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    });
    const sock = connect(early.port, "127.0.0.1");
    sock.on("error", () => undefined);
    sock.write(`GET /rpc HTTP/1.1\r\nHost: localhost:${early.port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
    await new Promise((r) => sock.once("data", r)); // the listener's answer: it took the socket
    early.ready((_q, r) => r.end());
    expect(seen.length).toBe(1);
    sock.destroy();
    early.http.close();
  });

  it("refuses another site's name for this computer before ready too (DNS rebinding: the starting page, a failed start's reason)", async () => {
    const early = await listenEarly({ port: 0 });
    early.failed("no built pages in /home/someone/qixi");
    const r = await new Promise<{ status: number; body: string }>((ok, fail) => {
      const q = request({ host: "127.0.0.1", port: early.port, path: "/", headers: { host: `evil.example:${early.port}`, accept: "text/html" } }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => ok({ status: res.statusCode ?? 0, body }));
      });
      q.on("error", fail);
      q.end();
    });
    expect(r.status).toBe(403);
    expect(r.body).not.toMatch(/someone/);
    expect((await fetch(`http://127.0.0.1:${early.port}/`, { headers: { accept: "text/html" } })).status).toBe(503);
    early.http.close();
  });

  it("tells a page from a program", () => {
    const req = (url: string, accept = "text/html", method = "GET") => ({ url, method, headers: { accept } }) as never;
    expect(wantsPage(req("/"))).toBe(true);
    expect(wantsPage(req("/niulang/item/x"))).toBe(true);
    expect(wantsPage(req("/assets/index-abcdefgh.js"))).toBe(false);
    expect(wantsPage(req("/api/whoami"))).toBe(false);
    expect(wantsPage(req("/kb-file/x.step"))).toBe(false);
    expect(wantsPage(req("/", "*/*"))).toBe(false);
    expect(wantsPage(req("/", "text/html", "POST"))).toBe(false);
  });
});

describe("page assets' cache header (F27)", () => {
  it("hashed assets are immutable, pages never cached without asking, the rest an hour", () => {
    expect(cacheControl("index.html")).toBe("no-cache");
    expect(cacheControl("popout.html")).toBe("no-cache");
    expect(cacheControl("assets/index-C3V9d-Yv.js")).toBe("public, max-age=31536000, immutable");
    expect(cacheControl("assets/KaTeX_AMS-Regular-BQhdFMY1.woff2")).toBe("public, max-age=31536000, immutable");
    expect(cacheControl("assets/index.js")).toBe("max-age=3600");
    expect(cacheControl("icon.svg")).toBe("max-age=3600");
    expect(cacheControl("pdfjs/pdf.worker.mjs")).toBe("max-age=3600");
  });

  it("the built-pages server sends them so", async () => {
    const z = tmp(), n = tmp();
    for (const d of [z, n]) {
      mkdirSync(join(d, "assets"));
      writeFileSync(join(d, "index.html"), "<title>x</title>");
      writeFileSync(join(d, "assets", "index-AbCd1234.js"), "x");
    }
    const s = await startQixiServer({ port: 0, workspace: workspace(), pages: "built", dist: { zhinu: z, niulang: n } });
    try {
      const head = (p: string) => new Promise<string | undefined>((ok, fail) => request(`http://127.0.0.1:${s.port}${p}`, (r) => (r.resume(), ok(r.headers["cache-control"]))).on("error", fail).end());
      expect(await head("/assets/index-AbCd1234.js")).toMatch(/immutable/);
      expect(await head("/niulang/assets/index-AbCd1234.js")).toMatch(/immutable/);
      expect(await head("/")).toBe("no-cache");
      expect(await head("/niulang/")).toBe("no-cache");
    } finally {
      await s.close();
    }
  }, 60_000);
});

describe("the compile cache (the cache rule)", () => {
  it("lives in Qixi's cache folder, or where Node's own NODE_COMPILE_CACHE says", () => {
    expect(compileCacheDir({}, "/home/x")).toBe("/home/x/.cache/zhinu/node-compile-cache");
    expect(compileCacheDir({ XDG_CACHE_HOME: "/c" }, "/home/x")).toBe("/c/zhinu/node-compile-cache");
    expect(compileCacheDir({ ZHINU_CACHE_DIR: "/z" }, "/home/x")).toBe("/z/node-compile-cache");
    expect(compileCacheDir({ NODE_COMPILE_CACHE: "/n" }, "/home/x")).toBe("/n");
  });

  it("stays within its bound: over it, the folder is emptied; checked at most once a day", () => {
    const dir = tmp();
    mkdirSync(join(dir, "v24"));
    writeFileSync(join(dir, "v24", "a"), Buffer.alloc(3000));
    writeFileSync(join(dir, "v24", "b"), Buffer.alloc(3000));
    const now = Date.now();
    expect(pruneCompileCache(dir, 10_000, 86_400_000, now)).toBe("kept");
    expect(folderBytes(dir)).toBe(6000);
    writeFileSync(join(dir, "v24", "c"), Buffer.alloc(6000));
    // Checked an hour ago: not measured again yet.
    expect(pruneCompileCache(dir, 10_000, 86_400_000, now + 3_600_000)).toBe("skipped");
    // A day later: over the bound, emptied (a stamp file is all that's left).
    expect(pruneCompileCache(dir, 10_000, 86_400_000, now + 86_400_001)).toBe("emptied");
    expect(folderBytes(dir)).toBe(0);
    // The real bound is a size, not a count, and was chosen from a measurement (node-start.ts).
    expect(COMPILE_CACHE_BOUND_BYTES).toBeGreaterThan(0);
  });

  it("a program's start writes the cache, so the next start compiles nothing again (the bridge too, which never exits by itself)", () => {
    const cache = tmp();
    const env = { ...process.env, NODE_COMPILE_CACHE: undefined, ZHINU_CACHE_DIR: cache, QIXI_NODE: "source", ZHINU_CONFIG_DIR: tmp() };
    execFileSync(process.execPath, ["--no-warnings", join(REPO, "packages/cli/src/main.ts")], { env, stdio: "ignore" });
    expect(folderBytes(join(cache, "node-compile-cache"))).toBeGreaterThan(0);
  });
});

describe("the pre-built bundle", () => {
  it("rewrites import.meta so a bundled module still names its source file", () => {
    const out = rewriteImportMeta('#!/usr/bin/env node\nconst a = new URL("./w.ts", import.meta.url); const d = import.meta.dirname; const r = import.meta.resolve("x");', "/r/packages/server/src/x.ts", "/r/apps/qixi/dist/node");
    expect(out).not.toMatch(/^#!/);
    expect(out).toContain('new URL("../../../../packages/server/src/x.ts", import.meta.url).href');
    expect(out).toContain("__qixiPath.dirname(__qixiUrl.fileURLToPath(");
    expect(out).toContain("__qixiResolveFrom(");
    expect(rewriteImportMeta("const x = 1;", "/r/a.ts", "/r/d")).toBe("const x = 1;");
  });

  it("is used only while every source file it was made from is unchanged (a release bundle always)", () => {
    const root = tmp();
    const dist = join(root, "apps/qixi/dist/node");
    mkdirSync(dist, { recursive: true });
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "a.ts"), "export const a = 1;");
    writeFileSync(join(dist, "cli.mjs"), "");
    const st = { size: 19, mtime: 1_700_000_000_000 };
    utimesSync(join(root, "src", "a.ts"), st.mtime / 1000, st.mtime / 1000);
    writeFileSync(join(dist, "inputs.json"), JSON.stringify({ formatVersion: 1, release: false, files: { "src/a.ts": [st.size, st.mtime] } }));
    expect(builtIsCurrent(dist)).toBe(true);
    expect(chooseEntry("cli", "file:///src.ts", {}, dist).built).toBe(true);
    expect(chooseEntry("cli", "file:///src.ts", { QIXI_NODE: "source" }, dist)).toEqual({ url: "file:///src.ts", built: false });
    writeFileSync(join(root, "src", "a.ts"), "export const a = 22;");
    expect(builtIsCurrent(dist)).toBe(false);
    expect(chooseEntry("cli", "file:///src.ts", {}, dist).built).toBe(false);
    expect(() => chooseEntry("server", "file:///src.ts", { QIXI_NODE: "built" }, dist)).toThrow(/no .*server\.mjs/);
    writeFileSync(join(dist, "inputs.json"), JSON.stringify({ formatVersion: 1, release: true, files: { "src/a.ts": [1, 1] } }));
    expect(builtIsCurrent(dist)).toBe(true);
  });

  it("is stale once a dependency it imports by path is gone or the lockfile changed (pnpm install; review rs)", () => {
    const root = tmp();
    const dist = join(root, "apps/qixi/dist/node");
    mkdirSync(dist, { recursive: true });
    const dep = "node_modules/.pnpm/ws@8.22.0/node_modules/ws/wrapper.mjs";
    mkdirSync(join(root, dep, ".."), { recursive: true });
    writeFileSync(join(root, dep), "");
    writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
    const t = 1_700_000_000_000;
    utimesSync(join(root, "pnpm-lock.yaml"), t / 1000, t / 1000);
    const meta = { formatVersion: 1, release: false, files: { "pnpm-lock.yaml": [19, t] }, externals: [dep] };
    writeFileSync(join(dist, "inputs.json"), JSON.stringify(meta));
    expect(builtIsCurrent(dist)).toBe(true);
    // An install that bumped ws: its old folder is gone.
    rmSync(join(root, "node_modules/.pnpm/ws@8.22.0"), { recursive: true });
    expect(builtIsCurrent(dist)).toBe(false);
    mkdirSync(join(root, dep, ".."), { recursive: true });
    writeFileSync(join(root, dep), "");
    expect(builtIsCurrent(dist)).toBe(true);
    // The lockfile changed (a branch switch, an install): stale.
    writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: 9\n# x\n");
    expect(builtIsCurrent(dist)).toBe(false);
  });

  it("built from this checkout, gives the same answers as the source: the CLI, the bridge, the server", async () => {
    const r = await buildNode({ root: REPO, quiet: true });
    for (const name of Object.keys(NODE_ENTRIES)) expect(readFileSync(join(REPO, NODE_DIST, `${name}.mjs`), "utf8").length).toBeGreaterThan(0);
    expect(r.files).toBeGreaterThan(4);
    // What makes it stale besides Qixi's sources (review rs): the lockfile, and each node_modules file it imports.
    const meta = JSON.parse(readFileSync(join(REPO, NODE_DIST, "inputs.json"), "utf8")) as { files: Record<string, unknown>; externals: string[] };
    expect(Object.keys(meta.files)).toContain("pnpm-lock.yaml");
    expect(meta.externals.some((e) => e.startsWith("node_modules/") && e.includes("/ws/"))).toBe(true);
    expect(builtIsCurrent(join(REPO, NODE_DIST))).toBe(true);
    const cfg = tmp();
    const run = (mode: string, ...args: string[]) => execFileSync(process.execPath, ["--no-warnings", join(REPO, "packages/cli/src/main.ts"), ...args], { cwd: REPO, encoding: "utf8", env: { ...process.env, QIXI_NODE: mode, ZHINU_CONFIG_DIR: cfg } });
    expect(run("built")).toBe(run("source"));
    const nets = ["nets", "fixtures/kicad/rc_filter/rc_filter.kicad_sch"];
    expect(run("built", ...nets)).toBe(run("source", ...nets));
    expect(run("built", ...nets)).toMatch(/\/OUT\s+C1\.1 R1\.2/);

    // The MCP bridge answers initialize from the bundle.
    const bridge = spawn(process.execPath, ["--no-warnings", join(REPO, "packages/mcp/src/main.ts"), "--url", "ws://127.0.0.1:1/rpc"], { env: { ...process.env, QIXI_NODE: "built", ZHINU_CONFIG_DIR: cfg }, stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    bridge.stdout.on("data", (d) => (out += d));
    bridge.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } }) + "\n");
    for (let i = 0; i < 300 && !out.includes('"id":1'); i++) await new Promise((ok) => setTimeout(ok, 100));
    bridge.kill();
    expect(JSON.parse(out.split("\n")[0]!).result.serverInfo.name).toBe("zhinu");

    // The server, from the bundle, over a throwaway workspace: a session connects and answers.
    const ws = workspace();
    const server = spawn(process.execPath, ["--no-warnings", join(REPO, "apps/qixi/src/main.ts")], { env: { ...process.env, QIXI_NODE: "built", QIXI_PORT: "0", QIXI_NO_PAGES: "1", ZHINU_KB: ws, ZHINU_CONFIG_DIR: cfg }, stdio: ["ignore", "pipe", "pipe"] });
    try {
      let log = "";
      server.stdout.on("data", (d) => (log += d));
      server.stderr.on("data", (d) => (log += d));
      for (let i = 0; i < 600 && !/Qixi server on http:\/\/localhost:(\d+)/.test(log); i++) await new Promise((ok) => setTimeout(ok, 100));
      const port = /Qixi server on http:\/\/localhost:(\d+)/.exec(log)?.[1];
      expect(port, log).toBeDefined();
      const c = await connectSession<Methods>(`ws://127.0.0.1:${port}/rpc`, ben, WebSocket as never, 20_000);
      expect(await c.call("prefs.get", {})).toBeDefined();
      c.close();
    } finally {
      server.kill();
    }
  }, 240_000);
});
