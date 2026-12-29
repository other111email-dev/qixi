/** The Qixi server with sign-in on (Q0058), as the installed Qixi runs it: both apps behind it, the bridge's token, Niulang's methods by level. */
import { get } from "node:http";
import { cpSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { niulangAccess } from "../../../packages/kb-niulang/src/session-addon.ts";
import { socketWith, tokenFor } from "../../../packages/mcp/src/find-qixi.ts";
import { listenEarly } from "./qixi-listen.ts";
import { type QixiServer, REPO, startQixiServer } from "./qixi-server.ts";
import { removeServerFile, writeServerFile } from "./server-file.ts";

const cfg = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
process.env.ZHINU_CONFIG_DIR = cfg;
process.env.ZHINU_FEATURES = "all";

let s: QixiServer, base = "", ws = "";
beforeAll(async () => {
  ws = join(mkdtempSync(join(tmpdir(), "qixi-ws-")), "Qixi Designs");
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), ws, { recursive: true });
  const dist = (app: string) => {
    const d = join(mkdtempSync(join(tmpdir(), "qixi-dist-")), app);
    mkdirSync(join(d, "assets"), { recursive: true });
    writeFileSync(join(d, "index.html"), `<title>${app}</title>`);
    writeFileSync(join(d, "assets", "app-abc.js"), app);
    for (const f of ["icon.svg", "manifest.webmanifest", "registerSW.js"]) writeFileSync(join(d, f), `public ${f}`);
    return d;
  };
  s = await startQixiServer({ port: 0, workspace: ws, pages: "built", dist: { zhinu: dist("zhinu"), niulang: dist("niulang") }, signIn: true });
  base = `http://127.0.0.1:${s.port}`;
  writeServerFile({ port: s.port, pid: process.pid, workspace: ws, token: s.session.gate!.programToken });
});
afterAll(async () => {
  removeServerFile();
  await s.close();
});

/** Sign in as the page does; the cookie. */
async function signIn(code: string): Promise<string> {
  const r = await fetch(`${base}/sign-in`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ code }) });
  expect(r.status).toBe(200);
  return r.headers.get("set-cookie")!.split(";")[0]!;
}
const person = (name: string, level: "owner" | "editor" | "viewer") => signIn(s.session.gate!.store.invite({ person: name, level, by: "test" }).code);
const page = (cookie: string, id: string): Promise<SessionClient> =>
  connectSession(`ws://127.0.0.1:${s.port}/rpc`, { kind: "human", id }, class extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { cookie, origin: base } } as never); // Node's own takes headers
    }
  } as never, 5000, { app: "niulang" });
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);

describe("the installed Qixi's server", () => {
  it("shows only the sign-in page: no page, bundle, file of the knowledge base or API of either app", async () => {
    for (const path of ["/", "/niulang/", "/assets/app-abc.js", "/niulang/assets/app-abc.js", "/kb-file/README.md", "/sw.js", "/registerSW.js", "/index.html", "/popout.html", "/icon.svg/", "/assets/icon.svg", "/niulang/icon.svg", "/niulang/manifest.webmanifest", "/api/about", "/api/whoami"]) {
      const r = await fetch(base + path);
      expect([401, 403], path).toContain(r.status);
      expect(r.headers.get("x-qixi-server"), path).toBe("1");
      expect(await r.text(), path).not.toMatch(/<title>(zhinu|niulang)/);
    }
    expect(await why(connectSession(`ws://127.0.0.1:${s.port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never, 2000))).not.toBe("");
  });

  it("can be put on a home screen from the sign-in page: the manifest and the icons, to be read only (Q0180)", async () => {
    for (const f of ["manifest.webmanifest", "icon.svg"]) {
      const r = await fetch(`${base}/${f}`);
      expect([r.status, await r.text()], f).toEqual([200, `public ${f}`]);
      expect((await fetch(`${base}/${f}`, { method: "POST" })).status, f).toBe(401);
    }
    const page = await fetch(`${base}/`, { headers: { accept: "text/html" } }), html = await page.text();
    expect(page.headers.get("content-security-policy")).toContain("manifest-src 'self'");
    expect(html).toContain('href="/manifest.webmanifest"');
    expect(html).toContain('href="/icon-apple.png"');
  });

  it("a person who opened an address that refuses gets a way back, a program the plain words", async () => {
    for (const path of ["/mcp", "/kb-file/README.md", "/connect.md"]) {
      const person = await fetch(base + path, { headers: { accept: "text/html", "sec-fetch-dest": "document" } }), program = await fetch(base + path, { headers: { accept: "text/markdown, text/html, */*" } });
      expect(person.status, path).toBe(program.status);
      expect(await person.text(), path).toContain('<a href="/">Back to Qixi</a>');
      expect(program.headers.get("content-type"), path).toMatch(/^text\/(plain|markdown)/);
      // Through Qixi's worker Chromium names no document, only a visit; what a page fetches itself is none.
      const via = (mode: string) => new Promise<string>((ok, no) => get(base + path, { headers: { "sec-fetch-dest": "empty", "sec-fetch-mode": mode } }, (r) => (r.resume(), ok(String(r.headers["content-type"])))).on("error", no));
      expect([await via("navigate"), await via("cors")], path).toEqual([expect.stringMatching(/^text\/html/), expect.stringMatching(/^text\/(plain|markdown)/)]);
    }
  });

  it("the app's own link signs its window in as the owner, for both apps", async () => {
    const cookie = await signIn(s.session.gate!.store.appCode("Ben"));
    expect(await (await fetch(`${base}/`, { headers: { cookie } })).text()).toContain("zhinu");
    expect(await (await fetch(`${base}/niulang/`, { headers: { cookie } })).text()).toContain("niulang");
    const c = await page(cookie, "x");
    expect(c.hello.access).toMatchObject({ person: "Ben", level: "owner", device: expect.stringMatching(/^app-/) });
    expect(await why(c.call("access.signOut", {}))).toMatch(/close Qixi instead/);
    c.close();
  });

  it("the bridge gets in with the token of server.json, and not without", async () => {
    const url = `ws://127.0.0.1:${s.port}/rpc`, bot: Actor = { kind: "agent", id: "bridge", model: "m", provider: "p" };
    expect(tokenFor(url)).toBe(s.session.gate!.programToken);
    const c = await connectSession(url, bot, socketWith(tokenFor(url)) as never);
    expect((await c.call("addons.tools", {})).tools.some((t) => t.name === "niulang_cells")).toBe(true);
    c.close();
    expect(await why(connectSession(url, bot, socketWith(undefined) as never, 2000))).not.toBe("");
  });

  it("a program of a person's own gets the tools at /mcp with its key (Q0081): this program hands them to the server", async () => {
    const mei = await page(await person("Mei", "editor"), "Mei");
    const { key } = await mei.call("ai.program.add", { name: "Claude Code" });
    const post = (headers: Record<string, string>) =>
      fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } }) });
    expect((await post({})).status).toBe(401);
    const r = await post({ authorization: `Bearer ${key}` });
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('"serverInfo"');
    mei.close();
  });

  it("the knowledge base's files: a viewer reads the projects', links resolved, never its records", async () => {
    mkdirSync(join(ws, "_kb"), { recursive: true });
    writeFileSync(join(ws, "_kb", "secret.md"), "secret");
    writeFileSync(join(ws, "projects", "open.md"), "open");
    if (process.platform !== "win32") symlinkSync(join(ws, "_kb", "secret.md"), join(ws, "projects", "link.md"));
    const get = async (cookie: string, path: string) => (await fetch(`${base}/kb-file/${path}`, { headers: { cookie } })).status;
    const viewer = await person("Vi", "viewer"), owner = await person("Olga", "owner");
    expect(await get(viewer, "projects/open.md")).toBe(200);
    for (const path of ["_kb/secret.md", "projects/link.md", "projects%2F..%2F_kb/secret.md", "projects/..%2f_kb%2fsecret.md", "%"]) expect(await get(viewer, path), path).toBe(404);
    expect(await get(owner, "_kb/secret.md")).toBe(200);
  });

  it("every method of Niulang's says who may call it; a viewer's change is refused", async () => {
    const live = s.session as unknown as { addon: object };
    const names = Object.keys(live.addon).filter((m) => m.startsWith("niulang."));
    expect(names.length).toBeGreaterThan(50);
    expect(names.filter((m) => niulangAccess(m, {}) === undefined)).toEqual([]);
    expect(niulangAccess("niulang.step.import", { path: "/etc/passwd" })).toBe("owner");
    const v = await page(await person("Vic", "viewer"), "Vic"), e = await page(await person("Eve", "editor"), "Eve");
    expect(await why(v.call("niulang.items.list" as never, {} as never))).toBe("");
    for (const m of names) {
      const level = niulangAccess(m, {});
      if (level !== "viewer") expect(await why(v.call(m as never, {} as never)), m).toMatch(/editor|server admin/);
      if (level === "owner") expect(await why(e.call(m as never, {} as never)), m).toMatch(/server admin/);
    }
    v.close();
    e.close();
    // The first list after the server starts waits for its reading worker (4 to 5 s on a busy laptop, off the main thread;
    // the next ones 10 to 20 ms, a refusal 1 to 2 ms).
  }, 30_000);
});

describe("while it starts", () => {
  it("a request that waited for the server is held to the gate too; the starting page doesn't say why it failed", async () => {
    const early = await listenEarly({ port: 0, quiet: true });
    const at = `http://127.0.0.1:${early.port}`;
    const waiting = fetch(`${at}/api/whoami`);
    await new Promise((r) => setTimeout(r, 50));
    const q = await startQixiServer({ early, workspace: ws, pages: false, signIn: true });
    expect((await waiting).status).toBe(403);
    await q.close();
    const broken = await listenEarly({ port: 0, quiet: true });
    broken.failed("ENOENT /home/someone/secret");
    expect(await (await fetch(`http://127.0.0.1:${broken.port}/`, { headers: { accept: "text/html" } })).text()).not.toContain("/home/someone");
    broken.http.closeAllConnections();
    broken.http.close();
  });
});
