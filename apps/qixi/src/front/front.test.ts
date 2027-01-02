/**
 * A server with several knowledge bases (Q0112), asked as a proxy before it would: real processes over throwaway
 * folders, with a made-up answer to who belongs where.
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, connectSession, type KbsAnswer, type KbsAsk, PREFS_SCHEMA_VERSION, type SessionClient } from "@zhinu/core";
import { AccessStore } from "@zhinu/server/access";
import { FRONT_KEY_HEADER, FRONT_WHO_HEADER, type KbMember, NOBODY_HERE } from "@zhinu/server/behind-front";
import { Gate } from "@zhinu/server/gate";
import type { NoticeSink } from "@zhinu/server/notices";
import { DEFAULT_LIMITS, type ServerMode } from "@zhinu/server/server-mode";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saidOk } from "../../../../packages/server/src/safety/says-ok.fixture.ts";
import { REPO } from "../built-files.ts";
import { bodyOf, type Front, peopleIn, startFront } from "./front.ts";
import { Processes } from "./processes.ts";
import { type KbEntry, KbList } from "./kbs.ts";
import { type KbProcess, startProcess } from "./spawn.ts";

const NAME = "qixi.example.com", ORIGIN = `https://${NAME}`;
const server: ServerMode = { origin: ORIGIN, host: NAME, limits: DEFAULT_LIMITS, rulesLater: true };
const PROXY = { host: NAME, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" };
const top = mkdtempSync(join(tmpdir(), "qixi-several-"));
const o = { config: join(top, "config"), shared: join(top, "kb"), dir: join(top, "kbs") };
const dist = { zhinu: join(top, "dist-z"), niulang: join(top, "dist-n") };
const env = {
  ...process.env, QIXI_NODE: "source", QIXI_SERVER: "1", QIXI_PUBLIC_URL: ORIGIN, QIXI_SIGN_IN: "1", QIXI_CONNECT_FOR: "Mei", ZHINU_CACHE_DIR: join(top, "cache"), HOME: join(top, "home"), ZHINU_KB: o.shared, ZHINU_CONFIG_DIR: o.config,
  QIXI_DIST_ZHINU: dist.zhinu, QIXI_DIST_NIULANG: dist.niulang,
};
/** The made-up answer: by knowledge base. */
const belongs: Record<string, KbMember[]> = {};
let kbs: KbList, f: Front, mei: KbEntry, ann: KbEntry, store: AccessStore;
const id: Record<string, string> = {}, cookie: Record<string, string> = {};

beforeAll(async () => {
  for (const d of [o.config, o.dir, env.HOME]) mkdirSync(d, { recursive: true });
  cpSync(join(REPO, "fixtures/cards/kb"), o.shared, { recursive: true });
  for (const [app, d] of Object.entries(dist)) {
    mkdirSync(join(d, "assets"), { recursive: true });
    writeFileSync(join(d, "index.html"), `<title>${app}</title>`);
    writeFileSync(join(d, "assets", "app-abc.js"), app);
    for (const name of ["icon.svg", "manifest.webmanifest", "secret.txt"]) writeFileSync(join(d, name), `public /${name}`);
  }
  store = new AccessStore(o.config);
  for (const [person, level] of [["Ada", "owner"], ["Mei", "editor"], ["Ann", "viewer"]] as const) {
    cookie[person] = `__Host-qixi_device=${store.redeem(store.invite({ person, level, by: "test" }).code, "test")!.token}`;
    id[person] = store.personId(person)!;
  }
  kbs = new KbList(o);
  mei = kbs.add({ name: "Mei's", by: id["Mei"]! });
  ann = kbs.add({ name: "Ann's", by: id["Ann"]! });
  belongs["shared"] = [{ id: id["Ada"]!, level: "owner" }, { id: id["Mei"]!, level: "viewer" }];
  belongs[mei.id] = [{ id: id["Mei"]!, level: "owner" }]; // the answer says owner; she isn't the server's
  belongs[ann.id] = [{ id: id["Ann"]!, level: "editor" }];
  const who = (kb: KbEntry) => belongs[kb.id] ?? [];
  const gate = new Gate({ server, store: new AccessStore(o.config) });
  saidOk(gate, "openai");
  f = await startFront({ server, who, kbs, dist, port: 0, sleepMs: 60_000, max: 10, lookMs: 100_000, log: () => undefined, gate, start: startProcess({ program: join(REPO, "apps/qixi/src/main.ts"), people: (kb) => peopleIn(gate, kb, who(kb)), env }) });
  await Promise.all([page("shared", "Ada"), page(mei.id, "Mei"), page(ann.id, "Ann")].map((c) => c.then((x) => x.close())));
}, 120_000);
afterAll(async () => {
  await f?.close();
  rmSync(top, { recursive: true, force: true });
});

function ask(path: string, person?: string, headers: Record<string, string> = {}, port = f.port): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  return new Promise((ok, no) => {
    const r = request({ host: "127.0.0.1", port, path, headers: { ...PROXY, ...(person ? { cookie: cookie[person]! } : {}), ...headers }, agent: false }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => ok({ status: res.statusCode!, body, headers: res.headers }));
    });
    r.on("error", no);
    r.end();
  });
}
const fetchAs = (path: string, headers: Record<string, string>, body: object) => new Promise<{ body: string; session: string }>((ok, no) => {
  const r = request({ host: "127.0.0.1", port: f.port, method: "POST", path, headers, agent: false }, (res) => {
    let b = "";
    res.on("data", (d) => (b += d)).on("end", () => ok({ body: b, session: String(res.headers["mcp-session-id"]) }));
  });
  r.on("error", no);
  r.end(JSON.stringify(body));
});
const HTML = { accept: "text/html" };
const WS = createRequire(join(REPO, "packages/server/package.json"))("ws") as new (url: string, o: object) => object;
function page(kb: string | undefined, person: string, port = f.port, more: Record<string, string> = {}): Promise<SessionClient> {
  const headers = { ...PROXY, origin: ORIGIN, cookie: cookie[person]!, ...more };
  const Socket = class extends WS { constructor(url: string) { super(url, { headers }); } } as never;
  return connectSession(`ws://127.0.0.1:${port}${kb ? `/k/${kb}` : ""}/rpc`, { kind: "human", id: person }, Socket, 60_000);
}
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message || "refused");
const proc = (kb: string) => f.processes.awake().find((a) => a.kb.id === kb)?.running as KbProcess | undefined;
/** Opened once it can be: the front has to notice an end, and pauses before it starts one again that ended by itself. */
const inTime = async (kb: string, person: string) => {
  let c: SessionClient | undefined;
  await expect.poll(async () => Boolean((c = await page(kb, person).catch(() => undefined))), { timeout: 40_000, interval: 250 }).toBe(true);
  return c!;
};
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe("the address", () => {
  it("an old one opens the shared one, or the one whose page led there; its parts stay", async () => {
    const to = async (path: string, referer?: string) => (await ask(path, "Mei", { ...HTML, ...(referer ? { referer } : {}) })).headers["location"];
    expect(await to("/?design=demo%2Fx")).toBe("/k/shared/?design=demo%2Fx");
    expect(await to("/niulang/item/x")).toBe("/k/shared/niulang/item/x");
    expect(await to("/?design=x", `${ORIGIN}/k/${mei.id}/`)).toBe(`/k/${mei.id}/?design=x`);
    expect(await to("/?design=x", `https://evil.example/k/${mei.id}/`)).toBe("/k/shared/?design=x");
    expect(await to(`/k/${mei.id}?a=1`)).toBe(`/k/${mei.id}/?a=1`);
    expect(await to(`/k/${mei.id}/niulang`)).toBe(`/k/${mei.id}/niulang/`); // the process's own way on, put back in its place
    for (const [path, title] of [["/", "zhinu"], ["/niulang/", "niulang"], ["/niulang/item/x", "niulang"]] as const) expect((await ask(`/k/${mei.id}${path}`, "Mei", HTML)).body, path).toContain(title);
  });

  it("data without a knowledge base in the address is refused, also to who is in the shared one", async () => {
    for (const path of ["/rpc", "/api/whoami", "/api/designs", "/kb-file/README.md", "/popout.html", "/index.html"]) expect((await ask(path, "Ada")).status, path).toBe(404);
    expect(await why(page(undefined, "Ada"))).not.toBe("");
  });

  it("program files are at the root, with no worker that would answer from the browser's memory", async () => {
    expect((await ask("/assets/app-abc.js", "Ann")).body).toBe("zhinu");
    expect((await ask("/niulang/assets/app-abc.js", "Ann")).body).toBe("niulang");
    expect((await ask("/sw.js", "Ann")).body).toContain("Try again");
    expect((await ask("/registerSW.js", "Ann")).body).toContain("/sw.js");
    // To be installed from the sign-in page (Q0180): exactly these files, at the root only.
    for (const path of ["/icon.svg", "/manifest.webmanifest"]) expect((await ask(path)).body, path).toBe(`public ${path}`);
    for (const path of ["/sw.js", "/registerSW.js", "/assets/app-abc.js", "/niulang/manifest.webmanifest", "/icon.svg/x", "/secret.txt"]) expect((await ask(path)).status, path).toBe(401);
    expect((await ask(`/k/${mei.id}/icon.svg`)).status).toBe(404);
    expect((await ask("/k/nothere/icon.svg")).status).toBe(404);
    for (const path of ["/assets/../../config/access.json", "/assets/%2e%2e/%2e%2e/config/access.json"]) expect((await ask(path, "Ada")).status, path).toBe(404);
  });

  it("signing in is as before, also at an address in a knowledge base", async () => {
    for (const path of ["/", `/k/${mei.id}/`, "/k/nothere/", "/sign-in", `/k/${mei.id}/sign-in`]) expect((await ask(path, undefined, HTML)).body, path).toContain("Sign in to Qixi");
    const api = await ask(`/k/${mei.id}/api/whoami`);
    expect([api.status, JSON.parse(api.body)]).toEqual([403, { refused: true, signIn: true }]); // what a page knows itself signed out by
    expect((await ask(`/k/${mei.id}/`, "Mei", { ...HTML, host: "evil.example" })).status).toBe(421);
  });

  it("what an agent reads to connect itself names the knowledge base it was asked under, whether there is one or not", async () => {
    for (const p of ["", `/k/${mei.id}`, "/k/nothere"]) {
      const r = await ask(`${p}/connect.md`);
      expect(r.status, p).toBe(200);
      expect(r.body, p).toContain(`- Address: \`${ORIGIN}${p}/mcp\``);
      expect(r.body.replaceAll(`${ORIGIN}${p}/mcp`, "")).not.toContain("/k/");
      expect(r.body).toContain(`"${ORIGIN}/connect"`);
      expect(r.body).not.toContain("Mei");
    }
  });
});

describe("shared rooms (Q0122)", () => {
  it("General is for the people of the shared one; somebody who is only in another one finds nothing of it there", async () => {
    const [ada, meiShared, meiOwn, annOwn] = await Promise.all([page("shared", "Ada"), page("shared", "Mei"), page(mei.id, "Mei"), page(ann.id, "Ann")]);
    try {
      const heard: unknown[] = [];
      for (const c of [meiOwn, annOwn]) c.on("rooms", (e) => heard.push(e));
      await ada.call("rooms.write", { room: "general", text: "Hello @Mei" });
      await meiShared.call("rooms.write", { room: "general", text: "Hello Ada" });
      expect((await ada.call("rooms.read", { room: "general" })).messages.map((m) => m.by)).toEqual(["Ada", "Mei"]);
      for (const c of [meiOwn, annOwn]) {
        const l = await c.call("rooms.list", {});
        expect([l.rooms, l.quiet]).toEqual([[], true]);
        for (const m of ["rooms.read", "rooms.people"] as const) expect(await why(c.call(m, { room: "general" }))).toBe(await why(c.call(m, { room: "nothere" })));
        expect(await why(c.call("rooms.write", { room: "general", text: "x" }))).toBe("There is no such room");
      }
      const t = await annOwn.call("rooms.start", { title: "Mine" });
      await annOwn.call("rooms.write", { room: t.id, text: "@Ada @Mei hello" });
      const read = await annOwn.call("rooms.read", { room: t.id });
      expect(read.messages[0]!.calls).toBeUndefined(); // nobody of these names is here
      expect((await annOwn.call("rooms.people", { room: t.id })).map((p) => p.name)).toEqual(["Ann"]);
      for (const c of [ada, meiShared, meiOwn]) expect(await why(c.call("rooms.read", { room: t.id }))).toBe("There is no such room");
      expect(JSON.stringify(heard)).not.toMatch(/general/i);
      expect([existsSync(join(kbs.get("shared")!.config, "rooms/general")), existsSync(join(ann.config, "rooms/general")), existsSync(join(ann.config, "rooms/people.json"))]).toEqual([true, false, true]);
    } finally {
      for (const c of [ada, meiShared, meiOwn, annOwn]) c.close();
    }
  }, 60_000);
});

describe("an agent that waits to be called (Q0124)", () => {
  it("is reached through the front at its own knowledge base only, and wakes no process", async () => {
    const mine = await page(mei.id, "Mei"), { key } = store.addProgram("Mei", "Hers");
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", ...PROXY, authorization: `Bearer ${key}` };
    const post = (body: object, more: Record<string, string> = {}) => new Promise<{ body: string; session: string }>((ok, no) => {
      const r = request({ host: "127.0.0.1", port: f.port, method: "POST", path: `/k/${mei.id}/mcp`, headers: { ...headers, ...more }, agent: false }, (res) => {
        let b = "";
        res.on("data", (d) => (b += d)).on("end", () => ok({ body: b, session: String(res.headers["mcp-session-id"]) }));
      });
      r.on("error", no);
      r.end(JSON.stringify(body));
    });
    try {
      const { session } = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } });
      // Its channel for news is there at once, though nothing is said on it yet: a program waits for that before it goes on (15 s on 2026-12-31).
      await new Promise<void>((ok, no) => {
        const r = request({ host: "127.0.0.1", port: f.port, path: `/k/${mei.id}/mcp`, headers: { ...headers, accept: "text/event-stream", "mcp-session-id": session }, agent: false }, (res) => (res.destroy(), res.statusCode === 200 ? ok() : no(new Error(String(res.statusCode)))));
        const late = setTimeout(() => (r.destroy(), no(new Error("no head after 5 s"))), 5000);
        r.on("error", () => undefined).on("close", () => clearTimeout(late)).end();
      });
      const { body } = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "rooms_watch", arguments: {} } }, { "mcp-session-id": session });
      const token = /qixi-watch-[\w-]{43}/.exec(body)![0], authorization = `Bearer ${token}`;
      expect(body).toContain(`${ORIGIN}/k/${mei.id}/mcp/watch`);
      const stop = await ask(`/k/${ann.id}/mcp/watch`, undefined, { authorization }), none = await ask("/k/nothere/mcp/watch", undefined, { authorization }), shared = await ask("/mcp/watch", undefined, { authorization });
      for (const r of [stop, none, shared]) expect([r.status, r.body, Object.keys(r.headers).sort()]).toEqual([401, none.body, Object.keys(none.headers).sort()]);
      expect(none.body).toMatch(/^Qixi: STOP/);
      expect(proc("nothere")).toBeUndefined();
      for (const h of [{ host: "evil.example" }, { "x-forwarded-proto": "http" }, { origin: ORIGIN }] as Record<string, string>[]) expect((await ask(`/k/${mei.id}/mcp/watch`, undefined, { authorization, ...h })).status).toBe(403);
      // Not past the front either: the process answers only what comes through it, or a program of this computer.
      expect((await ask("/mcp/watch", undefined, { authorization }, proc(mei.id)!.port)).status).toBe(403);
      // The token opens nothing else.
      for (const path of ["/mcp", "/rpc", "/api/whoami", "/kb-file/README.md"]) expect((await ask(`/k/${mei.id}${path}`, undefined, { authorization })).status, path).toBeGreaterThanOrEqual(401);
      const held = ask(`/k/${mei.id}/mcp/watch`, undefined, { authorization });
      await expect.poll(async () => (await mine.call("rooms.list", {})).listening, { timeout: 10_000 }).toBe(true);
      // It keeps its process from being put to sleep, and doesn't count as somebody's use of it.
      expect(await proc(mei.id)!.busy()).toMatchObject({ waits: true });
      const t = await mine.call("rooms.start", { title: "Hers" });
      await mine.call("rooms.write", { room: t.id, text: "@my agent hello" });
      expect((await held).body).toMatch(/Qixi: CALLED[^\n]*\n$/);
    } finally {
      mine.close();
    }
  }, 60_000);

  it("is told when its key ended, and that apart from a person who isn't in this one any more", async () => {
    const mine = await page(mei.id, "Mei"), was = belongs[mei.id]!;
    const held = async () => {
      const { id: program, key } = store.addProgram("Mei", "Hers"), headers = { "content-type": "application/json", accept: "application/json, text/event-stream", ...PROXY, authorization: `Bearer ${key}` };
      const post = (body: object, more: Record<string, string> = {}) => fetchAs(`/k/${mei.id}/mcp`, { ...headers, ...more }, body);
      const { session } = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } });
      await post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "rooms_read", arguments: {} } }, { "mcp-session-id": session }); // an unread call would end it at once
      const { body } = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "rooms_watch", arguments: {} } }, { "mcp-session-id": session });
      const line = ask(`/k/${mei.id}/mcp/watch`, undefined, { authorization: `Bearer ${/qixi-watch-[\w-]{43}/.exec(body)![0]}` });
      await expect.poll(async () => (await mine.call("rooms.list", {})).listening, { timeout: 10_000 }).toBe(true);
      return { program, line, again: () => post({}) };
    };
    try {
      const a = await held();
      store.removeDevice(a.program);
      await f.look();
      expect((await a.line).body).toMatch(/Qixi: STOP, your key has ended[^\n]*\n$/);
      expect((await a.again()).body).toMatch(/missing, wrong or has ended.*Add an AI/);
      const b = await held();
      belongs[mei.id] = [];
      await f.look();
      expect((await b.line).body).toMatch(/Qixi: STOP, no access[^\n]*\n$/);
    } finally {
      belongs[mei.id] = was;
      await f.look();
      mine.close();
    }
  }, 60_000);
});

describe("who belongs where", () => {
  const paths = ["/", "/niulang/", "/api/whoami", "/api/designs", "/kb-file/README.md", "/kb-file/_kb/kb.json", "/rpc", "/popout.html", "/api/backup/x"];
  it("somebody who isn't in it gets nothing of it, and isn't told that it is there; the server's owner neither", async () => {
    for (const person of ["Ada", "Ann"])
      for (const path of paths)
        for (const h of [{}, HTML] as Record<string, string>[]) {
          const real = await ask(`/k/${mei.id}${path}`, person, h), none = await ask(`/k/nothere${path}`, person, h);
          expect([real.status, real.body], `${person} ${path}`).toEqual([404, none.body]);
        }
    for (const person of ["Ada", "Ann"]) expect(await why(page(mei.id, person))).not.toBe("");
    expect(await why(page("shared", "Ann"))).not.toBe("");
  });

  it("no way of writing a path leads from one into another", async () => {
    // Ann is in hers. Each of these is resolved to Mei's, or stays a path in Ann's that isn't there.
    for (const up of ["..", "%2e%2e", ".%2E", "%2e%2e%2f..", "..%2f..", "..\\..", "x/../.."])
      for (const rest of ["/api/whoami", "/kb-file/README.md", "/kb-file/_kb/kb.json"]) {
        const r = await ask(`/k/${ann.id}/${up}/k/${mei.id}${rest}`, "Ann"), q = await ask(`/k/${ann.id}/${up}/${mei.id}${rest}`, "Ann"), k = await ask(`/k/${ann.id}/kb-file/${up}/${mei.id}/README.md`, "Ann");
        for (const x of [r, q, k]) expect(x.status, `${up} ${rest}: ${x.body.slice(0, 80)}`).toBe(404);
      }
    for (const kb of [ann.id, mei.id]) for (const h of [{}, HTML] as Record<string, string>[]) expect((await ask(`/k/${ann.id}//k/${kb}/api/whoami`, "Ann", h)).status).toBe(404);
    expect((await ask(`//k/${mei.id}/api/whoami`, "Ann")).status).toBeGreaterThanOrEqual(400);
  });

  it("each does what the answer says, and nobody who isn't an owner of the server is one anywhere", async () => {
    const [m, s, a] = await Promise.all([page(mei.id, "Mei"), page("shared", "Mei"), page("shared", "Ada")]);
    expect([m, s, a].map((c) => c.hello.access?.level)).toEqual(["editor", "viewer", "owner"] satisfies AccessLevel[]);
    expect(await why(s.call("cell.create", { name: "No" }))).not.toBe("");
    expect(await why(m.call("folder.list", { path: "/" } as never))).not.toBe("");
    // Names of the server's other people don't get in either.
    expect(JSON.stringify(await m.call("people.list", {} as never))).not.toMatch(/Ada|Ann/);
    for (const c of [m, s, a]) c.close();
  });

  it("what is made in one is in no other, nor are a person's settings there", async () => {
    const m = await page(mei.id, "Mei"), other = await page(ann.id, "Ann"), s = await page("shared", "Ada");
    await m.call("cell.create", { name: "Secret lamp" });
    await m.call("prefs.set", { prefs: { theme: "dark" } } as never).catch(() => undefined);
    for (const c of [other, s]) expect(JSON.stringify(await c.call("cells.list", {}))).not.toMatch(/secret/i);
    expect(JSON.stringify(await m.call("cells.list", {}))).toMatch(/secret/i);
    await expect.poll(() => readdirSync(mei.folder, { recursive: true, encoding: "utf8" }).some((p) => /secret/i.test(p))).toBe(true);
    for (const d of [o.shared, ann.folder, ann.config]) expect(readdirSync(d, { recursive: true, encoding: "utf8" }).filter((p) => /secret/i.test(p)), d).toEqual([]);
    for (const c of [m, other, s]) c.close();
  });

  it("who is taken out loses the open page and gets no other", async () => {
    const c = await page("shared", "Mei"), was = belongs["shared"]!;
    belongs["shared"] = was.filter((x) => x.id !== id["Mei"]);
    try {
      await f.look();
      await c.closed;
      expect((await ask("/k/shared/api/whoami", "Mei")).status).toBe(404);
      expect((await ask("/k/shared/api/whoami", "Ada")).status).toBe(200);
    } finally {
      belongs["shared"] = was;
    }
    (await page("shared", "Mei")).close(); // back in, at once
  });

  it("an answer that fails lets nobody in", async () => {
    const was = belongs["shared"];
    Object.defineProperty(belongs, "shared", { configurable: true, enumerable: true, get: () => { throw new Error("broken"); } });
    try {
      expect((await ask("/k/shared/api/whoami", "Ada")).status).toBe(404);
    } finally {
      Object.defineProperty(belongs, "shared", { configurable: true, enumerable: true, writable: true, value: was });
    }
  });

  it("a process answers only its front: not a program that finds its port, with a cookie that is good, nor a made-up key", async () => {
    const { port } = proc(mei.id)!;
    for (const h of [{}, { [FRONT_KEY_HEADER]: "x".repeat(43) }] as Record<string, string>[]) {
      expect((await ask("/api/whoami", "Mei", h, port)).status).toBe(403);
      expect((await ask("/kb-file/README.md", "Mei", h, port)).status).toBe(401);
      expect(await why(page(undefined, "Mei", port, h))).not.toBe("");
    }
    // Nor does the front pass on what a caller says in its name: taken off (beside the front's own key it would be refused), and no use elsewhere.
    for (const h of [{ [FRONT_KEY_HEADER]: "x".repeat(43) }, { "X-Qixi-Front": "x", "x-qixi-level": "owner", connection: FRONT_KEY_HEADER }] as Record<string, string>[]) expect((await ask(`/k/${mei.id}/api/whoami`, "Mei", h)).status).toBe(200);
    expect((await ask(`/k/${mei.id}/api/whoami`, "Ann", { [FRONT_KEY_HEADER]: proc(mei.id)!.key })).status).toBe(404);
  });

  it("a program's key opens what its person is in", async () => {
    const { key } = store.addProgram("Mei", "Claude Code");
    const mcp = (path: string) => new Promise<number>((ok, no) => {
      const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
      const r = request({ host: "127.0.0.1", port: f.port, path, method: "POST", agent: false, headers: { ...PROXY, authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream", "content-length": Buffer.byteLength(body) } }, (res) => (ok(res.statusCode!), res.destroy()));
      r.on("error", no);
      r.end(body);
    });
    expect([await mcp("/mcp"), await mcp(`/k/${mei.id}/mcp`), await mcp(`/k/${ann.id}/mcp`)]).toEqual([200, 200, 404]);
  });
});

it("a scope that somebody shares with everyone (Q0116) is there for those of that knowledge base, not for themselves in another one", async () => {
  // The page's own code and its stand-in for the browser's USB, taken by their paths: they are typed for the browser.
  const web = (n: string) => import(join(REPO, "apps/zhinu/web/src/bench", n));
  const { usbStandIn } = await web("usb-stand-in.ts"), { mayPass } = await web("bench-guard.ts"), { UsbTmc } = await web("usb-tmc.ts");
  belongs[ann.id]!.push({ id: id["Mei"]!, level: "editor" });
  const [a, m, own, s] = await Promise.all([page(ann.id, "Ann"), page(ann.id, "Mei"), page(mei.id, "Mei"), page("shared", "Ada")]);
  try {
    const usb = await UsbTmc.open(usbStandIn({}).device, "linux"), asked: unknown[] = [], heard: unknown[] = [];
    m.on("labAsk", async (q) => {
      const say = (x: object) => void m.call("lab.shared.answer", { share: q.share, ask: q.ask, ...x }).catch(() => undefined);
      if (q.kind === "alive") return say({});
      if (!mayPass(q.kind, q.cmd, true).ok) return say({ error: "no" });
      if (q.kind === "write") return void (await usb.write(q.cmd, 1000), say({}));
      const b = Buffer.from(await usb.ask(q.cmd, 1000));
      say(q.kind === "text" ? { text: b.toString("utf8") } : { bytes: b.toString("base64") });
    });
    for (const c of [own, s]) {
      c.on("labAsk", (q) => asked.push(q));
      c.on("labShared", (e) => heard.push(e));
    }
    const share = await m.call("lab.shared.start", {});
    expect((await m.call("lab.shared.people", { id: share.id })).map((p) => p.name)).toEqual(["Ann"]); // nobody of the server's others
    await m.call("lab.shared.access", { id: share.id, access: { see: "everyone", people: [], change: [] } });
    expect((await a.call("lab.shared.list", {})).map((x) => x.id)).toEqual([share.id]);
    const never = await why(own.call("lab.shared.frame", { id: "shared:00000000" }));
    for (const c of [own, s]) {
      expect(await c.call("lab.shared.list", {})).toEqual([]);
      expect(await why(c.call("lab.shared.frame", { id: share.id }))).toBe(never);
    }
    expect([asked, heard]).toEqual([[], []]);
  } finally {
    belongs[ann.id]!.pop();
    for (const c of [a, m, own, s]) c.close();
  }
}, 60_000);

describe("a project goes to another one (Q0118)", () => {
  const kbsAsk = (person: string, a: KbsAsk) => new Promise<KbsAnswer & { error?: string }>((ok, no) => {
    const r = request({ host: "127.0.0.1", port: f.port, path: "/api/kbs", method: "POST", agent: false, headers: { ...PROXY, cookie: cookie[person]!, origin: ORIGIN, "content-type": "application/json" } }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => ok(JSON.parse(body) as KbsAnswer & { error?: string }));
    });
    r.on("error", no);
    r.end(JSON.stringify(a));
  });
  const projects = (kb: KbEntry | string) => readdirSync(join(typeof kb === "string" ? kb : kb.folder, "projects")).filter((n) => !n.includes(".") && n !== "secret-lamp").sort(); // that one is of a test before
  const readme = (kb: string) => join(kb, "projects/cards/card-a.cell/production/units/CA-0001/record.md");

  it("copied by who edits both; a move is for who keeps the first, and leaves it in the trash there", async () => {
    const copy = (person: string, more: Partial<Extract<KbsAsk, { do: "carry" }>> = {}) => kbsAsk(person, { do: "carry", id: "shared", project: "cards", to: mei.id, move: false, ...more });
    // Mei views the shared one; Ada isn't in Mei's: for her it isn't there.
    expect((await copy("Mei")).error).toMatch(/only view Global/);
    expect((await copy("Ada")).error).toBe((await copy("Ada", { to: "nothere1" })).error);
    const was = belongs["shared"]!, wasMei = belongs[mei.id]!;
    belongs["shared"] = was.map((m) => ({ ...m, level: m.level === "viewer" ? "editor" : m.level }));
    belongs[mei.id] = [{ id: id["Mei"]!, level: "editor", keeps: true }];
    const team = kbs.add({ name: "Team", by: id["Mei"]! });
    belongs[team.id] = [{ id: id["Mei"]!, level: "editor", keeps: true }];
    try {
      const open = await page(mei.id, "Mei"), before = readFileSync(readme(o.shared), "utf8");
      const heard: string[] = [];
      open.on("kbChanged", (e) => void heard.push(...e.paths));
      expect((await copy("Mei", { move: true })).error).toMatch(/Only an owner of Global can move/);
      for (const project of ["../../config", "cards/card-a", "", "nothere"]) expect((await copy("Mei", { project })).error, project).toMatch(/isn't here any more/);
      const r = await copy("Mei");
      expect(r).toMatchObject({ carried: { id: mei.id, name: "Mei's", folder: "cards", gone: false } });
      expect(r.carried!.notes.join()).not.toMatch(/AI keys|computer/);
      expect([projects(o.shared).includes("cards"), projects(mei), readFileSync(readme(o.shared), "utf8")]).toEqual([true, ["cards"], before]);
      expect(heard).toContain("projects/cards/card-a.cell");
      expect(JSON.stringify(await open.call("cells.list", {}))).toMatch(/card-a/);
      // Again: nothing to do; and with other work on it there, nothing is written.
      expect((await copy("Mei")).error).toMatch(/just the same/);
      writeFileSync(readme(mei.folder), `${readFileSync(readme(mei.folder), "utf8")}\nMine.\n`);
      expect((await copy("Mei")).error).toMatch(/is there already, and not the same. Nothing was changed/);
      expect(readFileSync(readme(mei.folder), "utf8")).toMatch(/Mine/);

      // What uses it stays behind and is named first; then it goes.
      expect((await copy("Mei", { project: "workstation" })).carried!.notes.join()).toMatch(/Cells of other projects this one uses/);
      const move = (sure: boolean) => kbsAsk("Mei", { do: "carry", id: mei.id, project: "cards", to: team.id, move: true, sure });
      const first = await move(false);
      expect([first.error, first.stays?.map((s) => s.toLowerCase()), first.carried, projects(mei)]).toEqual([undefined, ["workstation"], undefined, ["cards", "workstation"]]);
      const [gone, second] = await Promise.all([move(true), move(true)]);
      expect(second.error).toMatch(/on its way/);
      expect(gone.carried).toMatchObject({ name: "Team", gone: true });
      expect([projects(mei), projects(team), readFileSync(readme(team.folder), "utf8").includes("Mine.")]).toEqual([["workstation"], ["cards"], true]);
      const trash = readdirSync(join(mei.folder, "_kb/local/trash")).filter((n) => n !== "proposed").map((n) => readFileSync(join(mei.folder, "_kb/local/trash", n, "entry.json"), "utf8")).join();
      expect(trash).toMatch(/Moved to another knowledge base/);
      expect(trash).not.toMatch(new RegExp(`Team|${team.id}`));
      for (const kb of [mei, team]) expect(existsSync(join(kb.folder, "_kb/local/carried"))).toBe(false);
      expect(readdirSync(join(o.config, "carrying"))).toEqual([]);
      open.close();
    } finally {
      belongs["shared"] = was;
      belongs[mei.id] = wasMei;
    }
  }, 90_000);
});

describe("everybody may look at the shared one (Q0142)", () => {
  it("they see its cells and none of its people, change nothing, and take a copy of a project home that says what it is a copy of", async () => {
    const was = belongs["shared"]!, wasAnn = belongs[ann.id]!;
    belongs["shared"] = [...was, { id: id["Ann"]!, level: "viewer", looks: true }];
    belongs[ann.id] = [{ id: id["Ann"]!, level: "editor", keeps: true }];
    kbs.setSettings({ everybodyLooks: true });
    const ask = (a: KbsAsk) => new Promise<KbsAnswer & { error?: string }>((ok, no) => {
      const r = request({ host: "127.0.0.1", port: f.port, path: "/api/kbs", method: "POST", agent: false, headers: { ...PROXY, cookie: cookie["Ann"]!, origin: ORIGIN, "content-type": "application/json" } }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => ok(JSON.parse(body) as KbsAnswer & { error?: string }));
      });
      r.on("error", no);
      r.end(JSON.stringify(a));
    });
    const [ada, looker] = await Promise.all([page("shared", "Ada"), page("shared", "Ann")]);
    try {
      const heard: string[] = [];
      for (const e of ["rooms", "presence", "people", "pointer"] as const) looker.on(e, () => heard.push(e));
      expect(JSON.stringify(await looker.call("cells.list", {}))).toMatch(/card-a/);
      expect(await looker.call("rooms.list", {})).toEqual({ rooms: [], quiet: true, mayStart: false, whenCalled: "ask" });
      for (const m of ["rooms.read", "rooms.people", "rooms.write"] as const) expect(await why(looker.call(m, { room: "general", text: "hello" } as never)), m).toMatch(/closed/);
      await ada.call("rooms.write", { room: "general", text: "Between us" });
      expect(JSON.stringify(await looker.call("presence.list", {}))).not.toContain("Ada");
      expect(JSON.stringify(await ada.call("rooms.people", { room: "general" }))).not.toContain("Ann");
      expect(await why(looker.call("cell.create", { name: "Mine" } as never))).toMatch(/permission Viewer/);
      expect(heard).toEqual([]);

      const r = await ask({ do: "carry", id: "shared", project: "cards", to: ann.id, move: false }), at = join(ann.folder, "projects/cards");
      expect(r.error).toBeUndefined();
      expect(r).toMatchObject({ carried: { id: ann.id, folder: "cards", gone: false } });
      expect(readFileSync(join(at, "README.md"), "utf8")).toMatch(/# cards\n\n<!-- qixi: a copy -->\n> A copy of cards, from Global, made by Ann on 20\d\d-\d\d-\d\d\. .+\n<!-- qixi: a copy, end -->/);
      expect(readFileSync(join(o.shared, "projects/cards/README.md"), "utf8")).not.toMatch(/A copy of/);
      const history = readdirSync(join(at, "card-a.cell/history")).filter((n) => n.endsWith(".jsonl")).map((n) => readFileSync(join(at, "card-a.cell/history", n), "utf8")).join("");
      expect(history).toMatch(/"why":"A copy of cards, from Global"/);
      // The note doesn't make it another project: again there is nothing to do. And moving out of Shared stays its owners'.
      expect((await ask({ do: "carry", id: "shared", project: "cards", to: ann.id, move: false })).error).toMatch(/just the same/);
      expect((await ask({ do: "carry", id: "shared", project: "cards", to: ann.id, move: true })).error).toMatch(/Only an owner/);
      // When it isn't for everybody any more, neither is the copying.
      kbs.setSettings({ everybodyLooks: false });
      expect((await ask({ do: "carry", id: "shared", project: "workstation", to: ann.id, move: false })).error).toMatch(/only view Global/);
    } finally {
      kbs.setSettings({ everybodyLooks: false });
      belongs["shared"] = was;
      belongs[ann.id] = wasAnn;
      for (const c of [ada, looker]) c.close();
    }
  }, 90_000);
});

/** Bytes on a connection as they are, and what comes back until it is quiet. */
const raw = (text: string, port = f.port, ms = 1500) => new Promise<string>((ok) => {
  let back = "";
  const s = connect(port, "127.0.0.1", () => s.write(text));
  s.on("data", (d) => (back += d)).on("error", () => undefined).on("close", () => ok(back));
  setTimeout(() => s.destroy(), ms);
});
const head = (line: string, person: string, more: string[] = []) => `${[line, `Host: ${NAME}`, "X-Forwarded-For: 203.0.113.9", "X-Forwarded-Proto: https", `Cookie: ${cookie[person]}`, ...more].join("\r\n")}\r\n\r\n`;

describe("notifications (Q0260)", () => {
  it("asked at the front, also under a knowledge base's address; a process is believed only of its own people, and in its form", async () => {
    let news: NoticeSink | undefined;
    const start = async () => ({ port: 1, key: "k", ended: new Promise<void>(() => undefined), busy: async () => ({ work: false, waits: false }), stop: () => undefined, kill: () => undefined, pid: 0, tell: async () => undefined, carrier: {} as never, news: (to: NoticeSink) => void (news = to) });
    const g = await startFront({ server, who: (kb) => belongs[kb.id] ?? [], kbs, dist, port: 0, sleepMs: 60_000, max: 5, lookMs: 100_000, log: () => undefined, gate: new Gate({ server, store: new AccessStore(o.config) }), start });
    const post = (person: string) => new Promise<number>((ok, no) => {
      const r = request({ host: "127.0.0.1", port: g.port, path: "/api/notices", method: "POST", headers: { ...PROXY, cookie: cookie[person]!, origin: ORIGIN, "content-type": "application/json" }, agent: false }, (res) => (res.resume(), ok(res.statusCode!)));
      r.on("error", no);
      r.end(JSON.stringify({ do: "on", way: "app" }));
    });
    const heard = async (person: string) => JSON.parse((await ask("/api/notices?after=0&hold=0", person, {}, g.port)).body) as { running: boolean; notices: { title: string; open: string }[] };
    try {
      expect([await post("Mei"), await post("Ann")]).toEqual([200, 200]);
      await ask(`/k/${mei.id}/`, "Mei", HTML, g.port); // wakes it
      await expect.poll(() => !!news).toBe(true);
      news!.answering(id["Mei"]!, 1);
      news!.answering(id["Ann"]!, 1);
      news!.tell({ person: id["Mei"]!, kind: "answer", what: "drawing", chat: "c1" });
      news!.tell({ person: id["Ann"]!, kind: "answer", chat: "c1" });
      expect(await heard("Mei")).toMatchObject({ running: true, notices: [{ title: "Your drawing is ready", open: `/k/${mei.id}/?chat=c1` }] });
      expect(await heard("Ann")).toMatchObject({ running: false, notices: [] });
      expect((await ask(`/k/${mei.id}/api/notices`, "Mei", {}, g.port)).status).toBe(200);
      // Not in it any more: what was kept for the phone from before isn't given out either.
      const was = belongs[mei.id];
      belongs[mei.id] = [];
      try {
        expect((await heard("Mei")).notices).toEqual([]);
      } finally {
        belongs[mei.id] = was!;
      }
      expect((await ask("/api/notices", undefined, {}, g.port)).status).toBe(403);
    } finally {
      await Promise.race([g.close(), new Promise((r) => setTimeout(r, 100))]);
    }
  }, 60_000);
  it("what was shared leads to theirs, before and after signing in", async () => {
    const to = async (path: string, person?: string) => (await ask(path, person, HTML)).headers["location"];
    // Without a knowledge base in the address: where Qixi itself would open for them.
    for (const [who, home] of [["Ann", ann.id], ["Mei", "shared"]] as const) {
      expect(await to("/", who)).toBe(`/k/${home}/`);
      expect(await to("/?share=web", who)).toBe(`/k/${home}/?share=web`);
      expect(await to("/?share=app&n=1&kind=image", who)).toBe(`/k/${home}/?share=app&n=1&kind=image`);
    }
    // One she isn't in, left since or never there: hers, and the same for both. Anything else there stays "not here".
    for (const id of [mei.id, "nothere"]) {
      expect(await to(`/k/${id}/?share=web`, "Ann")).toBe(`/k/${ann.id}/?share=web`);
      expect((await ask(`/k/${id}/?chat=c1`, "Ann", HTML)).status).toBe(404);
    }
    expect((await ask("/share/worker.js")).status).toBe(200);
  });
});

describe("one person's request is never the start of another's", () => {
  it("with real processes: a body that the front would drop the length of", async () => {
    // Without its length the process would take the rest as a request whose last header isn't finished: the next person's goes on in it, with their cookie and the front's key.
    const hidden = `GET /api/nowhere HTTP/1.1\r\nHost: ${NAME}\r\nX-Rest: `;
    for (const method of ["GET", "DELETE", "HEAD", "POST"]) {
      const bad = raw(head(`${method} /k/shared/api/whoami HTTP/1.1`, "Mei", ["Connection: content-length", `Content-Length: ${hidden.length}`]) + hidden);
      const next = await Promise.all(Array.from({ length: 8 }, async (_, i) => (await new Promise((r) => setTimeout(r, i * 10)), await ask("/k/shared/api/whoami", "Ada"))));
      for (const r of next) expect([r.status, r.body], method).toEqual([200, expect.stringContaining("Ada")]);
      expect((await bad).match(/HTTP\/1\.1 \d/g)?.length ?? 0, method).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  it("the process gets each request on a connection of its own, its body marked once", async () => {
    const got: string[] = [];
    const inner = createServer((s) => {
      const i = got.push("") - 1;
      s.on("error", () => undefined).on("data", (d) => ((got[i] = got[i]! + d), setTimeout(() => s.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"), 50)));
    });
    await new Promise<void>((ok) => inner.listen(0, "127.0.0.1", ok));
    const port = (inner.address() as { port: number }).port;
    const start = async () => ({ port, key: "k", ended: new Promise<void>(() => undefined), busy: async () => ({ work: false, waits: false }), stop: () => undefined, kill: () => undefined, pid: 0, tell: async () => undefined, carrier: {} as never });
    const g = await startFront({ server, who: (kb) => belongs[kb.id] ?? [], kbs, dist, port: 0, sleepMs: 60_000, max: 5, lookMs: 100_000, log: () => undefined, gate: new Gate({ server, store: new AccessStore(o.config) }), start });
    const send = async (line: string, more: string[], body = "") => {
      got.length = 0;
      const back = await raw(head(line, "Mei", more) + body, g.port, 400);
      return { status: Number(/^HTTP\/1\.1 (\d+)/.exec(back)?.[1] ?? 0), got: [...got] };
    };
    try {
      const at = "/k/shared/api/whoami HTTP/1.1";
      const plain = await send(`GET ${at}`, ["Connection: content-length", "Content-Length: 5"], "hello");
      expect(plain.got).toHaveLength(1);
      expect(plain.got[0]).toMatch(/\r\nContent-Length: 5\r\n[^]*\r\n\r\nhello$/i);
      const chunked = await send(`GET ${at}`, ["Connection: transfer-encoding, keep-alive", "Transfer-Encoding: Chunked"], "5\r\nhello\r\n0\r\n\r\n");
      expect(chunked.got[0]).toMatch(/\r\nTransfer-Encoding: chunked\r\n[^]*\r\n\r\n5\r\nhello\r\n0\r\n\r\n$/);
      expect(chunked.got[0]).not.toMatch(/content-length/i);
      // Two on one connection of the caller's are two connections inside.
      expect((await send(`GET ${at}`, [], head(`GET ${at}`, "Mei"))).got.map((x) => x.split("\r\n", 1).join())).toEqual(["GET /api/whoami HTTP/1.1", "GET /api/whoami HTTP/1.1"]);
      // Marked twice, or in a way that not everybody reads the same: nothing of it reaches the process.
      const odd: [string[], string][] = [
        [["Content-Length: 5", "Transfer-Encoding: chunked"], "0\r\n\r\n"], [["Content-Length: 5", "Content-Length: 6"], "hello!"], [["Content-Length: +5"], "hello"], [["Content-Length: 5, 5"], "hello"],
        [["Transfer-Encoding: gzip, chunked"], "0\r\n\r\n"], [["Transfer-Encoding: xchunked"], "0\r\n\r\n"], [["Transfer-Encoding: chunked", "Transfer-Encoding: identity"], "0\r\n\r\n"], [["Transfer-Encoding : chunked"], "0\r\n\r\n"],
      ];
      for (const [more, body] of odd) {
        const r = await send(`POST ${at}`, more, body);
        expect([r.status, r.got], more.join()).toEqual([400, []]);
      }
      // A connection that becomes another kind has no body.
      const ws = ["Connection: Upgrade", "Upgrade: websocket", "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==", `Origin: ${ORIGIN}`];
      const up = "GET /k/shared/rpc HTTP/1.1", inside = head("GET /api/evil HTTP/1.1", "Mei");
      for (const more of [[`Content-Length: ${inside.length}`], ["Transfer-Encoding: chunked"]]) {
        const r = await send(up, [...ws, ...more], inside);
        expect([r.status, r.got], more.join()).toEqual([400, []]);
      }
      expect((await send(up, ws, inside)).got.join()).not.toMatch(/evil/);
    } finally {
      inner.close();
      await Promise.race([g.close(), new Promise((r) => setTimeout(r, 100))]); // its made-up process never ends
    }
  }, 60_000);

  it("a process that lies can't end the front, whatever it answers (Q0144)", async () => {
    let answer = "";
    const inner = createServer((s) => void s.on("error", () => undefined).once("data", () => s.end(answer)));
    await new Promise<void>((ok) => inner.listen(0, "127.0.0.1", ok));
    const port = (inner.address() as { port: number }).port;
    const start = async () => ({ port, key: "k", ended: new Promise<void>(() => undefined), busy: async () => ({ work: false, waits: false }), stop: () => undefined, kill: () => undefined, pid: 0, tell: async () => undefined, carrier: {} as never });
    const g = await startFront({ server, who: (kb) => belongs[kb.id] ?? [], kbs, dist, port: 0, sleepMs: 60_000, max: 5, lookMs: 100_000, log: () => undefined, gate: new Gate({ server, store: new AccessStore(o.config) }), start });
    const uncaught: unknown[] = [], keep = (e: unknown) => void uncaught.push(e), were = process.listeners("uncaughtException");
    process.removeAllListeners("uncaughtException").on("uncaughtException", keep);
    const first = async (said: string, line = "GET /k/shared/api/whoami HTTP/1.1", more: string[] = []) => {
      answer = said;
      return (await raw(head(line, "Mei", more), g.port, 300)).split("\r\n", 1)[0];
    };
    try {
      const rest = "\r\nContent-Length: 2\r\n\r\nhi", ws = ["Connection: Upgrade", "Upgrade: websocket", "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==", `Origin: ${ORIGIN}`];
      for (const s of ["000 OK", "099 OK", "600 x", "999 x"]) expect(await first(`HTTP/1.1 ${s}${rest}`), s).toBe("HTTP/1.1 502 Bad Gateway");
      // Its number goes on, its words for it don't.
      for (const s of ["200 a\x01b", "200 mine"]) expect(await first(`HTTP/1.1 ${s}${rest}`), s).toBe("HTTP/1.1 200 OK");
      expect(await first(`HTTP/1.1 404 a\x01b${rest}`, "GET /k/shared/rpc HTTP/1.1", ws)).toBe("HTTP/1.1 404 Not Found");
      expect(await first(`HTTP/1.1 000 x${rest}`, "GET /k/shared/rpc HTTP/1.1", ws)).toBe("HTTP/1.1 502 Bad Gateway");
      expect(await first("HTTP/1.1 101 a\x01b\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n", "GET /k/shared/rpc HTTP/1.1", ws)).toBe("HTTP/1.1 101 Switching Protocols");
      // No answer at all, or half of one: only that request hears of it.
      for (const s of ["", "nonsense\r\n\r\n", "HTTP/1.1 101 x\r\nConnection: Upgrade\r\nUpgrade: y\r\n\r\n", `HTTP/1.1 200 OK\r\nX-A: a\x01b${rest}`, `HTTP/1.1 200 OK\r\nX: ${"x".repeat(20_000)}${rest}`]) expect(await first(s), s.slice(0, 40)).toMatch(/^HTTP\/1\.1 (502 Bad Gateway|503 Service Unavailable)$/);
      expect(uncaught).toEqual([]);
      expect(await first(`HTTP/1.1 200 OK${rest}`)).toBe("HTTP/1.1 200 OK");
    } finally {
      process.removeListener("uncaughtException", keep);
      for (const l of were) process.on("uncaughtException", l);
      inner.close();
      await Promise.race([g.close(), new Promise((r) => setTimeout(r, 100))]);
    }
  }, 60_000);

  it("a body's mark is one length, or chunked", () => {
    const of = (...rawHeaders: string[]) => bodyOf({ rawHeaders });
    expect([of(), of("Content-Length", "0"), of("content-length", "12"), of("Transfer-Encoding", "chunked")]).toEqual(["none", "length", "length", "chunked"]);
    for (const h of [["Content-Length", "1", "content-length", "1"], ["Content-Length", "0x5"], ["Content-Length", ""], ["Transfer-Encoding", "chunked, chunked"], ["Transfer-Encoding", ""], ["Transfer-Encoding", "chunked", "Content-Length", "0"]]) expect(of(...h), h.join()).toBeUndefined();
    // The value that looks like a name isn't one.
    expect(of("x", "content-length")).toBe("none");
  });
});

describe("a person's own computer (Q0270)", () => {
  it("is known to the process from its first request on, and a list that can't be read doesn't end it", async () => {
    process.env["QIXI_CONNECT_FOR"] = "Mei";
    const post = (path: string, body: object, secret?: string, ms = 5000) => new Promise<{ status: number; body: string }>((ok) => {
      const b = JSON.stringify(body), r = request({ host: "127.0.0.1", port: f.port, path: `/k/${mei.id}${path}`, method: "POST", agent: false, headers: { ...PROXY, "content-type": "application/json", "content-length": String(b.length), ...(secret ? { authorization: `Bearer ${secret}` } : {}) } }, (res) => {
        let t = "";
        res.on("data", (d) => (t += d)).on("end", () => ok({ status: res.statusCode!, body: t }));
      });
      const late = setTimeout(() => (ok({ status: 0, body: "held" }), r.destroy()), ms);
      r.on("error", () => clearTimeout(late)).on("close", () => clearTimeout(late)).end(b);
    });
    const c = await page(mei.id, "Mei"), store = new AccessStore(o.config);
    store.several = true;
    try {
      const { code } = store.setupCode("Mei", store.byToken(cookie["Mei"]!.split("=")[1]!)!.device, true);
      expect(JSON.parse((await post("/computer/who", { v: 1, code })).body)).toMatchObject({ v: 1, level: "edit" });
      const p = JSON.parse((await post("/computer/pair", { v: 1, code, name: "Laptop" })).body) as { link: string };
      const next = (ms?: number) => post("/computer/next", { v: 1, run: "r1", program: "1", ais: [{ ai: "codex", state: "ready" }], jobs: [] }, p.link, ms);
      // At once: nothing else has told the process of it.
      expect(await next(1500)).toEqual({ status: 0, body: "held" });
      expect((await c.call("ai.mine", {})).connect).toMatchObject({ has: true });
      const was = belongs[mei.id];
      Object.defineProperty(belongs, mei.id, { configurable: true, enumerable: true, get: () => { throw new Error("not readable"); } });
      try {
        expect((await next()).status).toBe(503);
      } finally {
        Object.defineProperty(belongs, mei.id, { configurable: true, enumerable: true, writable: true, value: was });
      }
      await c.call("ai.choose", { choice: "connect" });
      const held = next(9000);
      await expect.poll(async () => (await c.call("ai.mine", {})).ready, { timeout: 5000 }).toBe(true);
      await c.call("chat.send", { text: "hello" });
      expect(JSON.parse((await held).body)).toMatchObject({ jobs: [{ text: expect.stringMatching(/^\[From Qixi: [^\n]*\]\n\nhello$/), ai: "codex" }] });
    } finally {
      c.close();
      delete process.env["QIXI_CONNECT_FOR"];
    }
  }, 60_000);
});

describe("a process that doesn't get ready", () => {
  const program = join(top, "never.mjs"), pidFile = join(top, "never.pid");
  const made = () => { try { return Number(readFileSync(pidFile, "utf8")); } catch { return undefined; } };
  const kb = (): KbEntry => ({ id: "never", name: "N", folder: join(top, "never"), config: join(top, "never-config") });
  const starter = (more: Partial<Parameters<typeof startProcess>[0]> = {}) => startProcess({ program, people: () => NOBODY_HERE, env, startMs: 700, endMs: 200, ...more });
  beforeAll(() => writeFileSync(program, `import { writeFileSync } from "node:fs"; process.on("SIGTERM", () => {}); writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); process.on("message", () => {}); setTimeout(() => {}, 30_000);`));

  it("is ended after a time, by force if need be, and who asked hears it", async () => {
    await expect(starter()(kb())).rejects.toThrow(/too long to start/);
    expect(alive(made()!)).toBe(false);
  }, 20_000);
  it("doesn't keep the server from stopping", async () => {
    rmSync(pidFile, { force: true });
    const p = new Processes({ start: starter({ startMs: 600_000 }), sleepMs: 1000, max: 3, stopMs: 300, log: () => undefined });
    const asked = why(p.use(kb()));
    await expect.poll(made, { timeout: 10_000 }).toBeTruthy();
    await p.close();
    expect(await asked).toMatch(/stopping/);
    expect(alive(made()!)).toBe(false);
  }, 20_000);
  it("isn't begun when nobody can tell who belongs there, and no folder's name is in what is said", async () => {
    rmSync(pidFile, { force: true });
    await expect(starter({ people: () => { throw new Error("/secret/place is broken"); } })(kb())).rejects.toThrow(/^It couldn't start; the server's log says why$/);
    await new Promise((r) => setTimeout(r, 500));
    expect(made()).toBeUndefined();
  }, 20_000);
});

it("with real processes: more people than there is room for at one moment, and all but those get in", async () => {
  const mine = Array.from({ length: 3 }, (_, i) => kbs.add({ name: `R${i}`, by: "x" }));
  const p = new Processes({ start: startProcess({ program: join(REPO, "apps/qixi/src/main.ts"), people: () => NOBODY_HERE, env }), sleepMs: 1000, max: 3, log: () => undefined });
  try {
    const got = await Promise.allSettled(mine.map((k) => p.use(k)));
    expect(got.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "rejected"]);
  } finally {
    await p.close();
  }
  expect(p.awake()).toEqual([]);
}, 120_000);

describe("the processes", () => {
  it("one that crashed is started again for who asks, with what was saved", async () => {
    const was = proc(ann.id)!, c = await page(ann.id, "Ann");
    was.kill();
    await c.closed;
    const again = await inTime(ann.id, "Ann");
    expect(proc(ann.id)!.pid).not.toBe(was.pid);
    expect(f.processes.awake().filter((a) => a.kb.id === ann.id).length).toBe(1);
    again.close();
  }, 60_000);

  it("one that is stopped just after a change has saved it, however often it is told to", async () => {
    const c = await page(ann.id, "Ann"), p = proc(ann.id)!;
    const { designId } = await c.call("cell.create", { name: "Late" });
    await c.call("cell.open" as never, { id: designId } as never).catch(() => undefined);
    await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "late", text: "t\nR1 a 0 1k\n.op\n.end" } }, why: "test" } as never);
    p.stop();
    p.stop();
    await p.ended;
    const text = readdirSync(ann.folder, { recursive: true, encoding: "utf8" }).filter((x) => /late/i.test(x));
    expect(text.length).toBeGreaterThan(0);
    const again = await inTime(ann.id, "Ann");
    expect(JSON.stringify(await again.call("cells.list", {}))).toMatch(/late/i);
    again.close();
  }, 60_000);

  it("a knowledge base newer than Qixi says so to who is in it, and only that one stays shut", async () => {
    const newer = kbs.add({ name: "Newer", by: id["Ann"]! });
    cpSync(join(REPO, "fixtures/cards/kb"), newer.folder, { recursive: true });
    const file = join(newer.folder, "_kb/kb.json");
    writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, "utf8")) as object), kbSchemaVersion: 999 }));
    belongs[newer.id] = [{ id: id["Ann"]!, level: "editor" }];
    await expect.poll(async () => (await ask(`/k/${newer.id}/`, "Ann", HTML)).body, { timeout: 60_000, interval: 500 }).toMatch(/Update Qixi/);
    // One whose format can't be told: words of its own, and nothing in it is changed.
    const torn = kbs.add({ name: "Torn", by: id["Ann"]! }), its = join(torn.folder, "_kb/kb.json");
    cpSync(join(REPO, "fixtures/cards/kb"), torn.folder, { recursive: true });
    writeFileSync(its, `<<<<<<< ours\n${readFileSync(its, "utf8")}=======\n`);
    const was = readdirSync(torn.folder, { recursive: true, encoding: "utf8" }).sort();
    belongs[torn.id] = [{ id: id["Ann"]!, level: "editor" }];
    await expect.poll(async () => (await ask(`/k/${torn.id}/`, "Ann", HTML)).body, { timeout: 60_000, interval: 500 }).toMatch(/doesn't say which format/);
    expect(readdirSync(torn.folder, { recursive: true, encoding: "utf8" }).sort()).toEqual(was);
    expect((await ask(`/k/${mei.id}/api/whoami`, "Mei")).status).toBe(200);
  }, 150_000);
});

it("somebody new doesn't get the last cells of one of the same name who was removed while it slept", async () => {
  const come = () => {
    cookie["Yul"] = `__Host-qixi_device=${store.redeem(store.invite({ person: "Yul", level: "viewer", by: "test" }).code, "test")!.token}`;
    return store.personId("Yul")!;
  };
  const kb = kbs.add({ name: "Team", by: id["Ann"]! }), file = join(kb.config, "prefs.json");
  belongs[kb.id] = [{ id: id["Ann"]!, level: "editor" }, { id: come(), level: "editor" }];
  (await page(kb.id, "Yul")).close();
  await f.processes.end(kb.id);
  const was = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Record<string, object> : {};
  writeFileSync(file, JSON.stringify({ ...was, Yul: { schemaVersion: PREFS_SCHEMA_VERSION, theme: "dark", workspace: { cells: ["old-yuls-cell"] } } }));
  store.removePerson("Yul");
  belongs[kb.id] = [{ id: id["Ann"]!, level: "editor" }, { id: come(), level: "editor" }];
  const c = await page(kb.id, "Yul");
  expect(JSON.stringify(await c.call("prefs.get", {}))).not.toContain("old-yuls-cell");
  c.close();
  expect(readFileSync(file, "utf8")).not.toContain("old-yuls-cell");
  expect(existsSync(join(kb.config, "people-forgotten.json"))).toBe(true);
}, 60_000);

it("when the front is killed, its processes save and end by themselves", async () => {
  const made = join(top, "made-up.json");
  writeFileSync(made, JSON.stringify({ [mei.id]: [{ id: id["Mei"], level: "editor" }] }));
  await f.close(); // never two over one folder
  const p = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "made-up.fixture.ts")], { env: { ...env, MADE_UP: made, QIXI_PORT: "0" }, stdio: ["ignore", "pipe", "inherit"] });
  let said = "";
  p.stdout.on("data", (d) => (said += d));
  await expect.poll(() => /"port":(\d+)/.exec(said)?.[1], { timeout: 60_000 }).toBeTruthy();
  const c = await page(mei.id, "Mei", Number(/"port":(\d+)/.exec(said)![1]));
  p.kill("SIGUSR2");
  await expect.poll(() => /"pid":(\d+)/.exec(said)?.[1]).toBeTruthy();
  const pid = Number(/"pid":(\d+)/.exec(said)![1]);
  expect(alive(pid)).toBe(true);
  await c.call("cell.create", { name: "Orphan" });
  p.kill("SIGKILL");
  await expect.poll(() => alive(pid), { timeout: 20_000 }).toBe(false);
  expect(readdirSync(mei.folder, { recursive: true, encoding: "utf8" }).some((x) => /orphan/i.test(x))).toBe(true);
  expect(existsSync(join(mei.config, "server.json"))).toBe(false); // it ended in good order
}, 120_000);
