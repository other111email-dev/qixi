/** The rules before anything opens (Q0590), on a server with several knowledge bases: the front holds to it, whichever address somebody comes with. */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RULES_VERSION } from "@zhinu/core";
import { AccessStore } from "@zhinu/server/access";
import { Gate } from "@zhinu/server/gate";
import { DEFAULT_LIMITS, type ServerMode } from "@zhinu/server/server-mode";
import { afterAll, beforeAll, expect, it } from "vitest";
import { whoBelongs } from "./belongs.ts";
import { type Front, startFront } from "./front.ts";
import { KbList } from "./kbs.ts";
import type { KbProcess } from "./spawn.ts";

const ORIGIN = "https://qixi.example.com", server: ServerMode = { origin: ORIGIN, host: "qixi.example.com", limits: DEFAULT_LIMITS };
const PROXY = { host: server.host, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" }, PAGE = { origin: ORIGIN, "content-type": "application/json" };
const top = mkdtempSync(join(tmpdir(), "qixi-agree-")), o = { config: join(top, "config"), shared: join(top, "kb"), dir: join(top, "kbs") };
let f: Front, cookie = "", kb = "", store: AccessStore;
const started: string[] = [];

beforeAll(async () => {
  for (const d of Object.values(o)) mkdirSync(d);
  store = new AccessStore(o.config);
  store.several = true;
  cookie = `__Host-qixi_device=${store.redeem(store.invite({ person: "Mei", level: "editor", by: "test" }).code, "test")!.token}`;
  const kbs = new KbList(o);
  kb = kbs.add({ name: "Rocket club", by: store.personId("Mei")! }).id;
  f = await startFront({
    server, kbs, who: whoBelongs(store, kbs), dist: { zhinu: o.shared, niulang: o.shared }, port: 0, sleepMs: 60_000, max: 9, lookMs: 1e7, log: () => undefined, gate: new Gate({ server, store }),
    start: async (k): Promise<KbProcess> => {
      started.push(k.id);
      const h = createServer((_q, r) => r.end(`in ${k.id}`));
      h.on("upgrade", (_q, s) => s.end("HTTP/1.1 101 Switching Protocols\r\nconnection: upgrade\r\nupgrade: websocket\r\n\r\n"));
      await new Promise<void>((ok) => h.listen(0, "127.0.0.1", ok));
      let over = () => undefined as void;
      const ended = new Promise<void>((ok) => (over = ok)), stop = () => void (h.closeAllConnections(), h.close(() => over()));
      return { port: (h.address() as AddressInfo).port, key: "k", pid: 0, ended, busy: async () => ({ work: false, waits: false }), leave: async () => undefined, eraseTrash: async () => ({ erased: 0 }), carrier: undefined as never, stop, kill: stop, tell: async () => undefined } as KbProcess;
    },
  });
});
afterAll(async () => {
  await f?.close();
  rmSync(top, { recursive: true, force: true });
});

const ask = (path: string, q: { method?: string; body?: object; headers?: Record<string, string> } = {}) => new Promise<{ status: number; body: string }>((ok, no) => {
  const r = request({ host: "127.0.0.1", port: f.port, path, method: q.method ?? (q.body ? "POST" : "GET"), agent: false, headers: { ...PROXY, cookie, ...(q.body ? PAGE : {}), ...q.headers } }, (res) => {
    let body = "";
    res.on("data", (d) => (body += d)).on("end", () => ok({ status: res.statusCode!, body }));
  });
  r.on("error", no).end(q.body && JSON.stringify(q.body));
});
const socket = (path: string) => new Promise<number>((ok, no) => {
  const s = connect(f.port, "127.0.0.1", () => s.write(`GET ${path} HTTP/1.1\r\n${Object.entries({ ...PROXY, origin: ORIGIN, cookie, connection: "upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "AAAAAAAAAAAAAAAAAAAAAA==" }).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`));
  s.once("data", (d) => (ok(Number(/^HTTP\/1\.1 (\d+)/.exec(String(d))![1])), s.destroy())).on("error", no);
});
const HTML = { accept: "text/html" };

it("a link straight into a knowledge base shows the rules there, and nothing behind it is asked or started", async () => {
  for (const path of ["/", `/k/${kb}/`, `/k/${kb}/?cell=motor`, `/k/${kb}/niulang/`, "/k/nothere/"]) expect(await ask(path, { headers: HTML }), path).toMatchObject({ status: 200, body: expect.stringContaining("Good to have you here, Mei.") });
  for (const path of [`/k/${kb}/api/designs`, `/k/${kb}/assets/app.js`, "/api/access", "/api/kbs"]) expect((await ask(path)).status, path).toBe(403);
  expect(await ask(`/k/${kb}/api/whoami`)).toEqual({ status: 200, body: "{}" }); // "a Qixi is here": an open page loads itself again, onto the rules
  for (const path of ["/api/access", `/k/${kb}/api/upload`, `/k/${kb}/mcp`]) expect((await ask(path, { body: { method: "safety.mine", params: {}, kb } })).status, path).toBe(403);
  for (const path of ["/rpc", `/k/${kb}/rpc`]) expect(await socket(path), path).toBe(403);
  expect(started).toEqual([]);
});

it("of their knowledge bases they hear only what goes with their account, to delete it without agreeing", async () => {
  for (const body of [{ do: "make", name: "B" }, { do: "own" }, { do: "invite", id: kb, name: "Lan", as: "editor" }, { do: "delete", id: kb }, { do: "server" }, {}]) expect(await ask("/api/kbs", { body }), JSON.stringify(body)).toMatchObject({ status: 403, body: expect.stringContaining('"agree":true') });
  const r = await ask("/api/kbs", { body: { do: "leaves" } }), a = JSON.parse(r.body) as Record<string, unknown>;
  expect(r.status).toBe(200);
  expect(Object.keys(a).sort()).toEqual(["leaves", "person"]);
  expect((await ask("/delete-account")).status).toBe(200);
});

it("agreed: it all opens where they were going", async () => {
  expect((await ask("/terms", { body: { agree: RULES_VERSION } })).status).toBe(200);
  expect((await ask(`/k/${kb}/`, { headers: HTML })).body).toBe(`in ${kb}`);
  expect(await socket(`/k/${kb}/rpc`)).toBe(101);
  expect((await ask("/api/kbs")).status).toBe(200);
});

it("somebody who hasn't agreed can have their account deleted all the same", async () => {
  cookie = `__Host-qixi_device=${store.redeem(store.invite({ person: "Lan", level: "editor", by: "test" }).code, "test")!.token}`;
  const { leaves } = JSON.parse((await ask("/api/kbs", { body: { do: "leaves" } })).body) as { leaves: { key: string } };
  const r = await ask("/api/kbs", { body: { do: "deleteAccount", name: "Lan", sure: leaves.key } });
  expect(r.status).toBe(200);
  expect(JSON.parse(r.body)).toMatchObject({ until: expect.any(String) });
  expect((await ask("/", { headers: HTML })).body).not.toContain("Welcome to Qixi");
});
