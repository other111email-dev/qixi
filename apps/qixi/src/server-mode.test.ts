/**
 * Qixi as a server (Q0059), asked as a proxy in front of it would: only under its public name, every method refused
 * without sign-in, and one person's limits.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { DEFAULT_LIMITS, type ServerMode } from "@zhinu/server/server-mode";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepAlive } from "../../../packages/server/src/index.ts";
import { METHOD_ACCESS } from "../../../packages/server/src/access/methods.ts";
import { type QixiServer, REPO, startQixiServer } from "./qixi-server.ts";

process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "qixi-cfg-"));
process.env.ZHINU_FEATURES = "all";

const NAME = "qixi.example.com", ORIGIN = `https://${NAME}`;
const mode: ServerMode = { origin: ORIGIN, host: NAME, limits: { ...DEFAULT_LIMITS, uploadBytes: 100_000, connections: 2, dayBytes: 400_000, freeBytes: 1 }, rulesLater: true };
/** What Caddy and `tailscale serve` add. */
const PROXY = { host: NAME, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", "x-forwarded-host": NAME };

let s: QixiServer;
beforeAll(async () => {
  const ws = join(mkdtempSync(join(tmpdir(), "qixi-ws-")), "kb");
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), ws, { recursive: true });
  const dist = (app: string) => {
    const d = join(mkdtempSync(join(tmpdir(), "qixi-dist-")), app);
    mkdirSync(join(d, "assets"), { recursive: true });
    writeFileSync(join(d, "index.html"), `<title>${app}</title>`);
    writeFileSync(join(d, "assets", "app-abc.js"), app);
    return d;
  };
  s = await startQixiServer({ port: 0, workspace: ws, pages: "built", dist: { zhinu: dist("zhinu"), niulang: dist("niulang") }, server: mode });
});
afterAll(() => s.close());

function ask(path: string, headers: Record<string, string> = PROXY, post?: unknown): Promise<{ status: number; body: string; cookie: string; policy: string }> {
  return new Promise((ok, no) => {
    const r = request({ host: "127.0.0.1", port: s.port, path, method: post === undefined ? "GET" : "POST", headers }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => ok({ status: res.statusCode ?? 0, body, cookie: String(res.headers["set-cookie"] ?? ""), policy: String(res.headers["content-security-policy"] ?? "") }));
    });
    r.on("error", no);
    r.end(post === undefined ? undefined : JSON.stringify(post));
  });
}
const link = (person: string, level: AccessLevel) => s.session.gate!.store.invite({ person, level, by: "test" }).code;
const signIn = (code: string, headers: Record<string, string> = {}) => ask("/sign-in", { ...PROXY, origin: ORIGIN, "content-type": "application/json", ...headers }, { code });
const cookieFor = async (person: string, level: AccessLevel) => (await signIn(link(person, level))).cookie.split(";")[0]!;
/** The server's own WebSocket package: Node's built-in one doesn't send another Host. */
const WS = createRequire(join(REPO, "packages/server/package.json"))("ws") as new (url: string, o: object) => object;
const socket = (headers: Record<string, string>) =>
  class extends WS {
    constructor(url: string) {
      super(url, { headers });
    }
  } as never;
const human: Actor = { kind: "human", id: "x" };
const connect = (headers: Record<string, string>, actor: Actor = human): Promise<SessionClient> => connectSession(`ws://127.0.0.1:${s.port}/rpc`, actor, socket(headers), 5000);
const page = async (person: string, level: AccessLevel) => connect({ ...PROXY, origin: ORIGIN, cookie: await cookieFor(person, level) });
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);

describe("who gets an answer", () => {
  it("only the public name, from the sign-in page on; this computer's own names get nothing", async () => {
    for (const host of [`127.0.0.1:${s.port}`, "localhost", "evil.example", `${NAME}.evil.example`, `${NAME}:8443`, "x"])
      for (const path of ["/", "/sign-in", "/assets/app-abc.js", "/api/whoami", "/kb-file/README.md", "/niulang/"]) {
        const r = await ask(path, { ...PROXY, host, accept: "text/html" });
        expect(r.status, `${host} ${path}`).toBe(421);
        expect((await ask(path, { host })).status, `${host} ${path}, no proxy`).toBe(421);
      }
    expect((await ask("/", { ...PROXY, accept: "text/html" })).body).toContain("Sign in to Qixi");
    expect((await ask("/sign-in", { ...PROXY, host: `${NAME.toUpperCase()}:443` })).status).toBe(200);
  });

  it("not signed in: nothing of either app, also without the proxy's headers", async () => {
    for (const headers of [PROXY, { host: NAME }])
      for (const path of ["/", "/niulang/", "/assets/app-abc.js", "/kb-file/README.md", "/api/whoami", "/api/designs", "/api/about", "/rpc", "/sw.js"]) {
        const r = await ask(path, headers);
        expect([401, 403], path).toContain(r.status);
        expect(r.body, path).not.toMatch(/<title>(zhinu|niulang)/);
      }
  });

  it("no other site shows a page of Qixi inside its own", async () => {
    const cookie = await cookieFor("Fay", "viewer");
    const policy = async (path: string, agent: string) => (await ask(path, { ...PROXY, cookie, "user-agent": agent })).policy;
    for (const path of ["/", "/niulang/"]) {
      // Nor does a page show another site inside itself, where the Android app could give it a shared file (Q0260). The desktop app's browser tile needs that.
      expect(await policy(path, "Mozilla/5.0 Chrome/140.0.0.0 Mobile Safari/537.36 QixiApp/3"), path).toMatch(/img-src 'self' data: blob:; frame-ancestors 'self'; frame-src 'self'$/);
      expect(await policy(path, "Mozilla/5.0 Chrome/140.0.0.0 Electron/38.0.0 Safari/537.36"), path).toMatch(/img-src 'self' data: blob:; frame-ancestors 'self'$/);
    }
    expect((await ask("/sign-in")).policy).toContain("frame-ancestors 'none'");
  });

  it("over https only: a request the proxy got without it is refused, and the cookie is bound to the host", async () => {
    expect((await ask("/sign-in", { ...PROXY, "x-forwarded-proto": "http" })).status).toBe(403);
    const code = link("Ann", "viewer");
    for (const origin of [`http://${NAME}`, "https://evil.example", `http://127.0.0.1:${s.port}`]) expect((await signIn(code, { origin })).status, origin).toBe(403);
    // Also when the proxy says nothing about https.
    const r = await ask("/sign-in", { host: NAME, origin: ORIGIN, "content-type": "application/json" }, { code });
    expect(r.cookie).toMatch(/^__Host-qixi_device=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict/);
    const cookie = r.cookie.split(";")[0]!;
    expect((await ask("/", { ...PROXY, cookie })).body).toContain("zhinu");
    expect((await ask("/", { ...PROXY, cookie, host: "localhost" })).status).toBe(421);
    expect(await why(connect({ ...PROXY, cookie, origin: `http://${NAME}` }))).not.toBe("");
    expect(await why(connect({ ...PROXY, cookie, origin: ORIGIN, host: "localhost" }))).not.toBe("");
  });

  it("the bridge's token works at this computer's own address, never through the proxy", async () => {
    const authorization = `Bearer ${s.session.gate!.programToken}`, bot: Actor = { kind: "agent", id: "b", model: "m", provider: "p" };
    const c = await connect({ authorization }, bot);
    expect(c.hello.access).toMatchObject({ via: "program", level: "owner" });
    c.close();
    for (const h of [{ ...PROXY, authorization }, { ...PROXY, host: "localhost", authorization }, { host: NAME, authorization }]) expect(await why(connect(h, bot)), JSON.stringify(h)).not.toBe("");
  });
});

describe("every method", () => {
  const methods = () => [...Object.keys(METHOD_ACCESS), ...Object.keys((s.session as unknown as { addon: object }).addon).filter((m) => m.startsWith("niulang."))];

  it("is refused without sign-in: no connection to call it on, and none that would answer", async () => {
    const names = methods();
    expect(names.length).toBeGreaterThan(400);
    for (const headers of [PROXY, { host: NAME }, {}, { origin: ORIGIN }, { ...PROXY, origin: ORIGIN, cookie: `__Host-qixi_device=${"a".repeat(43)}` }, { authorization: `Bearer ${"a".repeat(43)}` }] as Record<string, string>[]) expect(await why(connect(headers)), JSON.stringify(headers)).not.toBe("");
    // A connection whose device was removed (as one that got in some other way would be): every method, hello too.
    const said: { id: number; error?: { message: string }; result?: unknown }[] = [];
    let hear: (raw: unknown) => void = () => undefined;
    s.session.connect({ send: (d: string) => void said.push(JSON.parse(d)), on: (e: string, fn: never) => void (e === "message" && (hear = fn)), close: () => undefined, readyState: 1, OPEN: 1 } as never, { access: { via: "device", device: "nobody" } });
    names.forEach((method, id) => hear(JSON.stringify({ id, method, params: { protocol: "zhinu/v5", actor: human } })));
    await expect.poll(() => said.length).toBe(names.length);
    expect(said.filter((a) => a.result !== undefined || !a.error)).toEqual([]);
    expect(said.find((a) => names[a.id] === "hello")!.error!.message).toMatch(/signed out/);
  });

  it("links and phones get the public address", async () => {
    const o = await page("Ben", "owner");
    const l = await o.call("access.invite", { person: "Zoe", level: "viewer" });
    expect(l.urls).toEqual([`${ORIGIN}${l.path}`]);
    const p = await o.call("access.phone", {});
    expect(p).toMatchObject({ enabled: true, url: expect.stringMatching(new RegExp(`^${ORIGIN}/sign-in#`)) });
    expect(p).not.toHaveProperty("fingerprint");
    o.close();
  });

  it("an editor can't choose the Python that runs on the server", async () => {
    const e = await page("Eve", "editor");
    expect(await why(e.call("prefs.set", { prefs: { python: { path: "/tmp/x", allowUncontained: true } } } as never))).toMatch(/server admin/);
    expect(await why(e.call("prefs.set", { prefs: { toolbar: true } } as never))).toBe("");
    e.close();
  });
});

describe("one person's limits", () => {
  it("connections: one too many is told why; owners have none", async () => {
    const cookie = await cookieFor("Mei", "editor"), h = { ...PROXY, origin: ORIGIN, cookie };
    const a = await connect(h), b = await connect(h);
    expect(await why(connect(h))).toMatch(/2 windows connected already/);
    // Another person isn't held to Mei's.
    (await page("Li", "viewer")).close();
    b.close();
    await expect.poll(() => why(connect(h).then((c) => c.close()))).toBe("");
    a.close();
    const own = { ...PROXY, origin: ORIGIN, cookie: await cookieFor("Olga", "owner") };
    const many = await Promise.all([1, 2, 3, 4].map(() => connect(own)));
    for (const c of many) c.close();
  });

  it("messages: over the size refused in words, far over cut off; a day's writing adds up; looking goes on", async () => {
    const e = await page("Eda", "editor");
    const big = (n: number) => e.call("selection.set", { ids: [], pad: "x".repeat(n) } as never);
    expect(await why(big(150_000))).toMatch(/0\.1 MB at a time/);
    let said = "";
    for (let i = 0; i < 6 && !/today/.test(said); i++) said = await why(e.call("kb.whiteboard.rename", { pad: "x".repeat(90_000) } as never));
    expect(said).toMatch(/written 0\.4 MB today/);
    expect(await why(e.call("cells.list", {}))).toBe("");
    expect(await why(e.call("jobs.list" as never, {} as never))).toBe("");
    expect(await why(big(300_000))).toMatch(/closed/);
    // The connection is gone, the server isn't (without a listener for it the error ended the process).
    await expect.poll(async () => (await ask("/api/whoami")).status).toBe(403);
    const o = await page("Ben", "owner");
    expect(await why(o.call("cells.list", { pad: "x".repeat(300_000) } as never))).toBe("");
    o.close();
  });

  it("a connection that doesn't answer pings is ended", async () => {
    const calls: string[] = [];
    const fake = (answers: boolean) => ({ ping() { calls.push("ping"); if (answers) this.pong?.(); }, once(_: string, fn: () => void) { this.pong = fn; }, terminate: () => void calls.push(answers ? "wrong" : "ended"), pong: undefined as (() => void) | undefined });
    const silent = fake(false), said: unknown[] = [];
    const t = keepAlive([{ clients: new Set([fake(true), silent]) } as never], 10, (ws) => said.push(ws));
    await expect.poll(() => calls.includes("ended")).toBe(true);
    expect(said[0]).toBe(silent); // for the server's log
    clearInterval(t);
    expect(calls).not.toContain("wrong");
  });
});

describe("starting", () => {
  const main = (env: Record<string, string>) => spawnSync(process.execPath, ["apps/qixi/src/main.ts"], { cwd: REPO, encoding: "utf8", timeout: 60_000, env: { ...process.env, QIXI_PORT: "1", QIXI_SERVER: "1", ...env } });

  it("the program ends with 78 and says what is wrong, before it listens", () => {
    const r = main({ QIXI_SIGN_IN: "0", QIXI_PUBLIC_URL: "http://x", ZHINU_KB: "" });
    expect(r.status).toBe(78);
    expect(r.stderr).toMatch(/never runs without sign-in/);
    expect(r.stderr).toMatch(/https:\/\//);
    expect(r.stderr).toMatch(/ZHINU_KB is missing/);
  });

  it("not without sign-in, not with dev pages, and no other program of Qixi's as a server", async () => {
    await expect(startQixiServer({ port: 0, pages: false, server: mode, signIn: false })).rejects.toThrow(/without sign-in/);
    await expect(startQixiServer({ port: 0, pages: true, server: mode })).rejects.toThrow(/built pages only/);
    process.env.QIXI_SERVER = "1";
    try {
      expect(() => serve(0, { fixtures: join(REPO, "fixtures/kicad") })).toThrow(/for the Qixi server/);
    } finally {
      delete process.env.QIXI_SERVER;
    }
  });
});
