/**
 * The Qixi server (Zhinü D0251): one process, one session over one workspace for both apps. A Zhinü design
 * and Niulang's items in the same workspace; each app's session map drawn for it (D0254); both apps' pages.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appFor, builtFile, NIULANG_BASE, type QixiServer, REPO, startQixiServer, SW_UNREGISTER } from "./qixi-server.ts";

process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
process.env.ZHINU_FEATURES = "niulang,session-map";

const ben: Actor = { kind: "human", id: "Ben" };
/** Linux's first port anyone may use (1024 unless lowered); "0" where there is no such setting. */
const readUnprivilegedStart = (): string => {
  try {
    return readFileSync("/proc/sys/net/ipv4/ip_unprivileged_port_start", "utf8").trim();
  } catch {
    return "0";
  }
};

/** A throwaway workspace: Niulang's demo knowledge base, as if merged into a Zhinü workspace (D0253). */
function workspace(): string {
  const ws = join(mkdtempSync(join(tmpdir(), "qixi-ws-")), "Qixi Designs");
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), ws, { recursive: true });
  return ws;
}

describe("which app a path is for", () => {
  it("Niulang's base and the knowledge base's files go to Niulang, the rest to Zhinü", () => {
    expect(appFor("/niulang/")).toBe("niulang");
    expect(appFor("/niulang/src/main.tsx")).toBe("niulang");
    expect(appFor("/kb-file/products/ecc83-pp/mechanical/board.step")).toBe("niulang");
    expect(appFor("/")).toBe("zhinu");
    expect(appFor("/api/whoami")).toBe("zhinu");
    expect(appFor("/niulangish")).toBe("zhinu");
  });
});

describe("one session for both apps", () => {
  let s: QixiServer;
  let url: string;
  beforeAll(async () => {
    s = await startQixiServer({ port: 0, workspace: workspace(), pages: false });
    url = `ws://127.0.0.1:${s.port}/rpc`;
  });
  afterAll(() => s.close());

  it("Zhinü and Niulang connections share the workspace; each app sees its own session map", async () => {
    const z = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never);
    const n = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never, 5000, { app: "niulang" });
    // Niulang's items, asked from either app's connection (one session, one workspace).
    const fromN = await n.call("niulang.items.list", {});
    const fromZ = await z.call("niulang.items.list", {});
    expect(JSON.stringify(fromN)).toMatch(/ecc83-pp/);
    expect(fromZ).toEqual(fromN);
    // Zhinü's designs from the same session.
    expect(Array.isArray(await z.call("cells.list", {}))).toBe(true);

    const zm = await z.call("session.map", {});
    const nm = await n.call("session.map", {});
    expect(zm.nodes.find((x) => x.id === "server")?.title).toBe("Qixi server");
    expect(zm.nodes.map((x) => x.id)).toContain("out:schematic");
    const nids = nm.nodes.map((x) => x.id);
    for (const id of ["out:schematic", "out:board", "out:kicad"]) expect(nids).not.toContain(id);
    expect(nids).toContain("out:mechanical");
    // Ben's Zhinü connection and his Niulang one are two boxes (different apps); Niulang's says so.
    expect(nm.nodes.filter((x) => x.kind === "client" && / · niulang$/.test(x.subtitle ?? "")).length).toBe(1);
    z.close();
    n.close();
    // The first Niulang read starts the read worker (Q0054): its modules load cold under vitest (no compile cache).
  }, 60_000);

  it("answers plain HTTP with what it is", async () => {
    const r = await fetch(`http://127.0.0.1:${s.port}/`);
    expect(r.headers.get("x-qixi-pages")).toBe("none");
    expect(await r.text()).toMatch(/Qixi server/);
    const who = await fetch(`http://127.0.0.1:${s.port}/api/whoami`);
    expect(who.ok).toBe(true);
  });
});

// Starts both apps' Vite servers (middleware mode) for a few seconds: run through scripts/safe-run.sh.
describe.skipIf(process.env.QIXI_SKIP_PAGES === "1")("both apps' pages from the one server", () => {
  let s: QixiServer;
  let base: string;
  beforeAll(async () => {
    s = await startQixiServer({ port: 0, workspace: workspace() });
    base = `http://127.0.0.1:${s.port}`;
  }, 60_000);
  afterAll(() => s?.close());

  it("serves Zhinü at / and Niulang at /niulang/, each with its own modules", async () => {
    const zhinu = await (await fetch(`${base}/`)).text();
    expect(zhinu).toMatch(/<script type="module" src="\/src\/main\.tsx/);
    const niulang = await (await fetch(`${base}${NIULANG_BASE}`)).text();
    expect(niulang).toMatch(/data-palette="niulang"/); // the title is Qixi in both (Q0097)
    expect(niulang).toMatch(/src="\/niulang\/src\/main\.tsx/);
    const mod = await fetch(`${base}${NIULANG_BASE}src/session.ts`);
    expect(mod.ok).toBe(true);
    expect(await mod.text()).toMatch(/connectSession/);
    // /niulang without the slash goes to the page.
    const redirect = await fetch(`${base}/niulang`, { redirect: "manual" });
    expect(redirect.status).toBe(302);
    // Niulang's 3D view reads STEP from the workspace.
    const step = await fetch(`${base}/kb-file/projects/ecc83-pp/ecc83-pp/mechanical/board.step.json`);
    expect(step.status).toBeLessThan(500);
  }, 60_000);

  it("says it serves Vite's dev pages, and answers /sw.js with a worker that removes the built pages' one (batch 41 d1)", async () => {
    expect(s.pages).toBe("dev");
    const r = await fetch(`${base}/sw.js`);
    expect(r.headers.get("x-qixi-pages")).toBe("dev");
    expect(r.headers.get("content-type")).toBe("text/javascript");
    expect(r.headers.get("cache-control")).toBe("no-store");
    const js = await r.text();
    expect(js).toBe(SW_UNREGISTER);
    expect(js).toMatch(/registration\.unregister\(\)/);
    expect(js).toMatch(/caches\.delete/);
  }, 60_000);
});

// ── The installed Qixi (Q0051): both apps' built pages, the port rule, the port file ───────────────────────────────

/** Two tiny "built" apps: an index page each, a hashed asset, and a file next to the folders that must never be served. */
function fakeBuilds(): { zhinu: string; niulang: string } {
  const root = mkdtempSync(join(tmpdir(), "qixi-dist-"));
  const zhinu = join(root, "zhinu"), niulang = join(root, "niulang");
  mkdirSync(join(zhinu, "assets"), { recursive: true });
  mkdirSync(join(niulang, "assets"), { recursive: true });
  writeFileSync(join(zhinu, "index.html"), `<html data-palette="zhinu"><title>Qixi</title><script type="module" src="/assets/index-z.js"></script>`);
  writeFileSync(join(zhinu, "assets/index-z.js"), "console.log('zhinu')");
  writeFileSync(join(niulang, "index.html"), `<html data-palette="niulang"><title>Qixi</title><script type="module" src="/niulang/assets/index-n.js"></script>`);
  writeFileSync(join(niulang, "assets/index-n.js"), "console.log('niulang')");
  writeFileSync(join(root, "secret.txt"), "not a page");
  return { zhinu, niulang };
}

describe("built pages (pages: \"built\", what the installed Qixi serves)", () => {
  let s: QixiServer;
  let base: string;
  let ws: string;
  beforeAll(async () => {
    ws = workspace();
    s = await startQixiServer({ port: 0, workspace: ws, pages: "built", dist: fakeBuilds() });
    base = `http://127.0.0.1:${s.port}`;
  });
  afterAll(() => s.close());

  it("serves Zhinü at / and Niulang at /niulang/, deep links get each app's page", async () => {
    const z = await fetch(`${base}/`);
    expect(z.headers.get("x-qixi-server")).toBe("1");
    expect(z.headers.get("x-qixi-pages")).toBe("built");
    expect(s.pages).toBe("built");
    expect(z.headers.get("content-type")).toMatch(/text\/html/);
    expect(await z.text()).toMatch(/data-palette="zhinu"/);
    expect(await (await fetch(`${base}/cell/some/deep/link`)).text()).toMatch(/data-palette="zhinu"/);
    expect(await (await fetch(`${base}/assets/index-z.js`)).text()).toMatch(/zhinu/);
    const n = await fetch(`${base}/niulang/`);
    expect(await n.text()).toMatch(/data-palette="niulang".*\/niulang\/assets\/index-n\.js/s);
    expect(await (await fetch(`${base}/niulang/item/ecc83-pp/view`)).text()).toMatch(/data-palette="niulang"/);
    const js = await fetch(`${base}/niulang/assets/index-n.js`);
    expect(js.headers.get("content-type")).toBe("text/javascript");
    expect(await js.text()).toMatch(/niulang/);
    expect((await fetch(`${base}/niulang`, { redirect: "manual" })).status).toBe(302);
  });

  it("a missing asset is a 404, not the page; nothing outside the build folders is served", async () => {
    expect((await fetch(`${base}/assets/gone-123.js`)).status).toBe(404);
    expect((await fetch(`${base}/niulang/assets/gone-123.js`)).status).toBe(404);
    for (const p of ["/..%2fsecret.txt", "/niulang/..%2f..%2fsecret.txt", "/niulang/%2e%2e/secret.txt"]) {
      const r = await fetch(`${base}${p}`);
      expect(await r.text()).not.toMatch(/not a page/);
    }
  });

  it("serves the workspace's files at /kb-file/ (not hidden ones) and Zhinü's API", async () => {
    writeFileSync(join(ws, "hello.step"), "ISO-10303-21;");
    const f = await fetch(`${base}/kb-file/hello.step`);
    expect(f.status).toBe(200);
    expect(await f.text()).toBe("ISO-10303-21;");
    expect((await fetch(`${base}/kb-file/_kb%2f..%2f..%2fetc%2fpasswd`)).status).toBe(404);
    expect((await fetch(`${base}/kb-file/nothing-here.step`)).status).toBe(404);
    expect((await fetch(`${base}/api/whoami`)).ok).toBe(true);
    expect((await fetch(`${base}/api/licenses`)).status).toBeLessThan(500);
  });

  it("has the same session as on 5173: Niulang's add-on is there", async () => {
    const n = await connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${s.port}/rpc`, ben, WebSocket as never, 5000, { app: "niulang" });
    expect(JSON.stringify(await n.call("niulang.items.list", {}))).toMatch(/ecc83-pp/);
    n.close();
    // The first Niulang read starts the read worker (Q0054): its modules load cold under vitest (no compile cache).
  }, 60_000);

  it("refuses the session to another site's page, keeps it for its own pages and for programs", async () => {
    const upgrade = (origin?: string) => new Promise<number | "refused">((ok) => {
      const req = request({ host: "127.0.0.1", port: s.port, path: "/rpc", headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", ...(origin ? { origin } : {}) } });
      req.on("upgrade", (res, socket) => (socket.destroy(), ok(res.statusCode ?? 0)));
      req.on("response", (res) => ok(res.statusCode ?? 0));
      req.on("error", () => ok("refused"));
      req.end();
    });
    expect(await upgrade()).toBe(101);
    expect(await upgrade(`http://127.0.0.1:${s.port}`)).toBe(101);
    expect(await upgrade("http://localhost:5183")).toBe(101);
    expect(await upgrade("https://evil.example")).toBe("refused");
    expect(await upgrade("http://localhost.evil.example")).toBe("refused");
    expect(await upgrade("null")).toBe("refused");
  });

  it("answers only under this computer's own names: a rebound DNS name (another site at 127.0.0.1) is refused (review rq)", async () => {
    /** A request to this server with a chosen Host header (fetch won't let a page or a test set it). */
    const get = (path: string, host: string, extra: Record<string, string> = {}) => new Promise<number | "refused">((ok) => {
      const req = request({ host: "127.0.0.1", port: s.port, path, headers: { host, ...extra } });
      req.on("upgrade", (res, socket) => (socket.destroy(), ok(res.statusCode ?? 0)));
      req.on("response", (res) => (res.resume(), ok(res.statusCode ?? 0)));
      req.on("error", () => ok("refused"));
      req.end();
    });
    writeFileSync(join(ws, "secret.step"), "ISO-10303-21;");
    for (const path of ["/", "/api/whoami", "/api/designs", "/kb-file/secret.step", "/niulang/"]) {
      expect(await get(path, `127.0.0.1:${s.port}`)).toBe(200);
      expect(await get(path, `localhost:${s.port}`)).toBe(200);
      expect(await get(path, `[::1]:${s.port}`)).toBe(200);
      expect(await get(path, `rebind.evil.example:${s.port}`)).toBe(403);
      expect(await get(path, "localhost.evil.example")).toBe(403);
      expect(await get(path, `localhost@evil.example:${s.port}`)).toBe(403);
    }
    const ws101 = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" };
    expect(await get("/rpc", `localhost:${s.port}`, ws101)).toBe(101);
    // A program (no Origin) under a foreign name is refused too: the session's own Host check, not only the page server's.
    expect(await get("/rpc", `rebind.evil.example:${s.port}`, ws101)).not.toBe(101);
  });

  it("says so when an app's build is missing", async () => {
    const empty = mkdtempSync(join(tmpdir(), "qixi-nodist-"));
    await expect(startQixiServer({ port: 0, workspace: workspace(), pages: "built", dist: { zhinu: empty, niulang: empty } })).rejects.toThrow(/built pages/);
  });
});

describe("builtFile", () => {
  it("finds files, falls back to the page for routes, never leaves the folder", () => {
    const { niulang } = fakeBuilds();
    expect(builtFile(niulang, "/assets/index-n.js")).toBe(join(niulang, "assets/index-n.js"));
    expect(builtFile(niulang, "/")).toBe(join(niulang, "index.html"));
    expect(builtFile(niulang, "/item/x")).toBe(join(niulang, "index.html"));
    expect(builtFile(niulang, "/assets/missing.js")).toBeUndefined();
    expect(builtFile(niulang, "/../secret.txt")).toBeUndefined();
    expect(builtFile(niulang, "/%2e%2e/secret.txt")).toBeUndefined();
    expect(builtFile(niulang, "/%E0%A4%A")).toBeUndefined();
  });
});

describe("the port rule (Q0051): the port asked for first, a free one when it's taken", () => {
  it("takes the port when free, and falls back to a free port when it's taken", async () => {
    // A port that is taken: a plain server holds it (never 5173: that's Ben's Qixi tonight).
    const holder = createServer();
    await new Promise<void>((ok) => holder.listen(0, "127.0.0.1", () => ok()));
    const taken = (holder.address() as AddressInfo).port;
    try {
      await expect(startQixiServer({ port: taken, workspace: workspace(), pages: false })).rejects.toThrow(/EADDRINUSE/);
      const s = await startQixiServer({ port: taken, workspace: workspace(), pages: false, portFallback: true });
      expect(s.port).not.toBe(taken);
      expect(s.port).toBeGreaterThan(0);
      await s.close();
    } finally {
      holder.close();
    }
    // Free: it gets exactly that port.
    const s2 = await startQixiServer({ port: taken, workspace: workspace(), pages: false, portFallback: true });
    expect(s2.port).toBe(taken);
    await s2.close();
  });

  // Windows refuses a port in its reserved ranges with EACCES (batch 40 q4); here a port below 1024 does the same for a
  // person who isn't root (skipped when this system lets anyone use them).
  const lowPortsRefused = process.platform !== "win32" && process.getuid?.() !== 0 && Number(readUnprivilegedStart()) > 80;
  it.skipIf(!lowPortsRefused)("falls back to a free port when the port may not be used (EACCES)", async () => {
    await expect(startQixiServer({ port: 80, workspace: workspace(), pages: false })).rejects.toThrow(/EACCES/);
    const s = await startQixiServer({ port: 80, workspace: workspace(), pages: false, portFallback: true });
    expect(s.port).toBeGreaterThan(1023);
    await s.close();
  });
});
