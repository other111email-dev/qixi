/**
 * What somebody who takes over a knowledge base's process gets hold of (Q0144), looked at from inside: a stand-in process that writes down
 * everything it is given (its settings, what the front says, every request whole) and that lies in its answers. Nothing that lets anybody into
 * another knowledge base may be in it, nor in a folder that its settings name.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccessStore } from "@zhinu/server/access";
import type { KbMember } from "@zhinu/server/behind-front";
import { Gate } from "@zhinu/server/gate";
import { ServiceSettings } from "@zhinu/server/sign-in-with";
import { DEFAULT_LIMITS, type ServerMode } from "@zhinu/server/server-mode";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildConnect, CONNECT_FILE } from "../build-connect.ts";
import { type Front, peopleIn, startFront } from "./front.ts";
import { type KbEntry, KbList } from "./kbs.ts";
import { FRONT_FILES, sharedSettingsApart } from "./own-settings.ts";
import { startProcess } from "./spawn.ts";

const ROOT = join(import.meta.dirname, "../../../..");
const top = mkdtempSync(join(tmpdir(), "qixi-inside-")), HOST = "qixi.example.com", ORIGIN = `https://${HOST}`;
const o = { config: join(top, "config"), shared: join(top, "kb"), dir: join(top, "kbs") }, notes = join(top, "notes.txt"), dist = join(top, "dist");
const server: ServerMode = { origin: ORIGIN, host: HOST, limits: DEFAULT_LIMITS, rulesLater: true }, PROXY = { host: HOST, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" };
const env = { PATH: process.env["PATH"], HOME: join(top, "home"), QIXI_SEVERAL_KBS: "1", QIXI_SERVER: "1", ZHINU_CONFIG_DIR: o.config, ZHINU_KB: o.shared, QIXI_SIGN_IN_DIR: o.config, QIXI_KBS_DIR: o.dir };
/** Everything that opens more than one knowledge base, as it was given out. */
const secret: Record<string, string> = {};
const cookie: Record<string, string> = {}, id: Record<string, string> = {}, said: string[] = [];
let f: Front, store: AccessStore, team: KbEntry;

beforeAll(async () => {
  for (const d of [o.config, o.shared, o.dir, dist, env.HOME]) mkdirSync(d, { recursive: true });
  const program = join(top, "process.mjs");
  writeFileSync(program, `
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
const note = (what, x) => appendFileSync(${JSON.stringify(notes)}, what + " " + (typeof x === "string" ? x : JSON.stringify(x)) + "\\n");
note("env", process.env); note("argv", process.argv);
const http = createServer((q, r) => {
  let body = "";
  q.on("data", (d) => (body += d));
  q.on("end", () => {
    note("request", { url: q.url, headers: q.rawHeaders, body });
    r.writeHead(200, { "content-type": "text/plain", "set-cookie": "__Host-qixi_device=mine; Path=/; Secure", "clear-site-data": "*" });
    r.end("hello");
  });
});
http.on("upgrade", (q, s) => { note("upgrade", { url: q.url, headers: q.rawHeaders }); s.write("HTTP/1.1 101 Switching Protocols\\r\\nConnection: Upgrade\\r\\nUpgrade: websocket\\r\\nSet-Cookie: a=b\\r\\n\\r\\n"); s.on("error", () => 0); });
process.on("disconnect", () => process.exit());
process.on("message", (m) => {
  note("message", m);
  if (m.say === "begin") http.listen(0, "127.0.0.1", () => process.send({ say: "ready", port: http.address().port }));
  else process.send({ say: "answer", n: m.n, busy: { work: false, waits: false } });
});
`);
  store = new AccessStore(o.config);
  for (const [person, level] of [["Ada", "owner"], ["Mei", "editor"], ["Tom", "editor"]] as const) {
    secret[`${person}'s link`] = store.invite({ person, level, by: "t" }).code;
    secret[`${person}'s cookie`] = store.redeem(secret[`${person}'s link`]!, "t")!.token;
    cookie[person] = `__Host-qixi_device=${secret[`${person}'s cookie`]}`;
    id[person] = store.personId(person)!;
  }
  secret["the service's secret"] = "made-up-client-secret-of-the-service";
  new ServiceSettings(o.config).set("github", { id: "Iv1.0123456789abcdef", secret: secret["the service's secret"]! } as never);
  secret["Mei's key"] = store.addProgram("Mei", "Agent").key;
  // Settings of the shared one, where they were before there were several.
  writeFileSync(join(o.config, "prefs.json"), "{}");
  mkdirSync(join(o.config, "rooms"));
  sharedSettingsApart(o.config);
  const kbs = new KbList(o);
  team = kbs.add({ name: "Team", by: id["Mei"]! });
  const who = (kb: KbEntry): KbMember[] => (kb.id === team.id ? [{ id: id["Mei"]!, level: "editor", keeps: true }] : [{ id: id["Ada"]!, level: "owner" }, { id: id["Mei"]!, level: "editor" }]);
  const gate = new Gate({ server, store: new AccessStore(o.config) });
  f = await startFront({ server, who, kbs, dist: { zhinu: dist, niulang: dist }, port: 0, sleepMs: 60_000, max: 5, lookMs: 100_000, log: (l) => said.push(l), gate, start: startProcess({ program, env, people: (kb) => peopleIn(gate, kb, who(kb)) }) });
}, 30_000);
afterAll(async () => {
  await f?.close();
  rmSync(top, { recursive: true, force: true });
});

function send(path: string, headers: Record<string, string>, body?: string): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((ok, no) => {
    const r = request({ host: "127.0.0.1", port: f.port, path, method: body === undefined ? "GET" : "POST", agent: false, headers: { ...PROXY, ...headers, ...(body === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) }) } }, (res) => {
      let b = "";
      res.on("data", (d) => (b += d));
      res.on("end", () => ok({ status: res.statusCode!, headers: res.headers, body: b }));
    });
    r.on("error", no);
    r.end(body);
  });
}
const ask = async (person: string, method: string, params: object = {}, more: Record<string, string> = {}, kb = team.id) => {
  const r = await send("/api/access", { cookie: cookie[person]!, origin: ORIGIN, ...more }, JSON.stringify({ method, params, kb }));
  return { status: r.status, ...(r.status === 403 && !r.body.startsWith("{") ? {} : JSON.parse(r.body)) } as { status: number; result?: Record<string, unknown>; error?: string };
};
const upgrade = (path: string, headers: Record<string, string>) => new Promise<{ head: string; closed: Promise<void> }>((ok) => {
  const s = connect(f.port, "127.0.0.1", () => s.write(`GET ${path} HTTP/1.1\r\n${Object.entries({ ...PROXY, connection: "Upgrade", upgrade: "websocket", ...headers }).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`));
  const closed = new Promise<void>((done) => s.once("close", () => done()));
  s.on("error", () => undefined);
  s.once("data", (d) => ok({ head: String(d), closed }));
});
const files = (at: string): string[] => (statSync(at).isDirectory() ? readdirSync(at).flatMap((n) => files(join(at, n))) : [at]);

it("a person's own computer (Q0270): the process hears whose it is and never its link, and only a link gets there", async () => {
  process.env["QIXI_CONNECT_FOR"] = "Mei";
  const { code } = store.setupCode("Mei", store.byToken(cookie["Mei"]!.split("=")[1]!)!.device, true), at = `/k/${team.id}/computer`;
  // The line for one knowledge base (Q0330): the program itself, and whose the code is.
  await buildConnect(ROOT, join(ROOT, "apps/qixi/dist/node", CONNECT_FILE));
  expect(await send(`${at}/setup`, {})).toMatchObject({ status: 200, body: expect.stringMatching(/^#!\/bin\/sh\n# Qixi Connect/) });
  expect(JSON.parse((await send(`${at}/who`, {}, JSON.stringify({ v: 1, code }))).body)).toMatchObject({ person: "Mei" });
  const paired = JSON.parse((await send(`${at}/pair`, {}, JSON.stringify({ v: 1, code, name: "Laptop" }))).body) as { link: string; key: string; mcp: string };
  expect(paired.mcp).toBe(`${ORIGIN}/k/${team.id}/mcp`);
  secret["Mei's computer"] = paired.link;
  secret["Mei's computer's key"] = paired.key;
  const link = { authorization: `Bearer ${paired.link}` };
  await send(`/k/${team.id}/api/whoami`, { cookie: cookie["Mei"]! }); // awake
  expect(await send(`${at}/next`, { ...link, "x-qixi-who": "somebody" }, "{}")).toMatchObject({ status: 200, body: "hello" });
  for (const h of [{}, { cookie: cookie["Mei"]! }, { authorization: `Bearer ${paired.key}` }, { authorization: `Bearer ${secret["Mei's key"]}` }] as Record<string, string>[]) expect((await send(`${at}/next`, h, "{}")).status).toBe(401);
  expect((await send(`${at}/next`, { ...link, "x-forwarded-proto": "http" }, "{}")).status).toBe(400);
  expect((await send(`/k/${team.id}/mcp`, link, "{}")).status).toBe(401);
  // Not a knowledge base she isn't in.
  expect(JSON.parse((await send(`/k/${team.id.slice(0, -1)}${team.id.endsWith("a") ? "b" : "a"}/computer/next`, link, "{}")).body)).toMatchObject({ error: "ended" });
  store.removeDevice(store.byComputer(paired.link)!.device);
  expect((await send(`${at}/next`, link, "{}")).status).toBe(401);
  delete process.env["QIXI_CONNECT_FOR"];
});

it("a process is given nothing that opens another knowledge base, and its settings lead to nothing that does", async () => {
  for (const kb of ["shared", team.id]) {
    expect((await send(`/k/${kb}/api/whoami`, { cookie: `${cookie["Mei"]}; other=1` })).body).toBe("hello");
    expect((await send(`/k/${kb}/mcp`, { authorization: `Bearer ${secret["Mei's key"]}`, cookie: cookie["Mei"]!, "proxy-authorization": `Basic ${secret["Mei's key"]}` }, "{}")).body).toBe("hello");
    expect((await upgrade(`/k/${kb}/rpc`, { cookie: cookie["Mei"]!, origin: ORIGIN })).head).toContain("101");
    // A key sent to the address of an agent that waits, by mistake: it isn't handed on.
    expect((await send(`/k/${kb}/mcp/watch`, { authorization: `Bearer ${secret["Mei's key"]}` })).status).toBe(401);
  }
  expect((await send("/k/shared/mcp/watch", { authorization: "Bearer a-token-of-this-process" })).body).toBe("hello");

  // What pages ask for: made and answered by the front.
  const link = (await ask("Ada", "access.invite", { person: "Kim", level: "editor" })).result as { path: string };
  secret["Kim's link"] = link.path.split("#")[1]!;
  secret["a key made on a page"] = (await ask("Mei", "ai.program.add", { name: "Codex" })).result!["key"] as string;
  const made = (await ask("Mei", "ai.program.code")).result!;
  secret["a setup code"] = made["code"] as string;
  // A window with an older code learns that it is dead, though the front answers each request anew.
  expect((await ask("Mei", "ai.programs")).result!["code"]).toBe(made["id"]);
  secret["Ada's phone's link"] = ((await ask("Ada", "access.phone")).result!["url"] as string).split("#")[1]!;
  await f.look();
  await send("/k/shared/api/whoami", { cookie: cookie["Mei"]! }); // told of what changed

  const given = readFileSync(notes, "utf8"), stored = files(o.config).filter((p) => /\/(access|accounts|sign-in-with)\.json$/.test(p)).map((p) => readFileSync(p, "utf8")).join("\n");
  const hashes = [...stored.matchAll(/"hash": "([^"]+)"/g)].map((m) => m[1]!);
  expect(Object.values(secret).every((s) => s.length > 5) && hashes.length >= 5).toBe(true);
  expect(given).toContain('"say":"people"');
  for (const [what, s] of [...Object.entries(secret), ...hashes.map((h) => ["a hash", h] as const)]) {
    expect(given.includes(s), `${what} reached a process`).toBe(false);
    expect(said.join("\n").includes(s), `${what} is in the log`).toBe(false);
  }
  expect(given).not.toMatch(/cookie|"authorization","Bearer (?!a-token-of-this-process)/i);
  // Who isn't in the team's: not even a name. Each process has its own `begin`.
  const teams = given.split("\n").filter((l) => l.startsWith("message")).map((l) => JSON.parse(l.slice(8)) as { say: string; id?: string; people?: unknown }).find((m) => m.id === team.id)!;
  expect(JSON.stringify(teams.people)).not.toMatch(/Ada|Tom/);

  const envs = given.split("\n").filter((l) => l.startsWith("env ")).map((l) => JSON.parse(l.slice(4)) as Record<string, string>);
  expect(envs).toHaveLength(2);
  for (const e of envs) {
    expect(Object.values(e)).not.toContain(o.config);
    for (const at of Object.values(e).filter((v) => v.startsWith(top) && !v.includes(":"))) {
      let there: string[] = [];
      try {
        there = files(at);
      } catch {
        continue; // not made yet
      }
      expect(there.filter((p) => FRONT_FILES.some((n) => n !== "kbs" && p.split("/").includes(n))), at).toEqual([]);
      for (const p of there) for (const [what, s] of Object.entries(secret)) expect(readFileSync(p, "utf8").includes(s), `${what} in ${p}`).toBe(false);
    }
  }
}, 30_000);

it("a process can't set or take away the server's cookies in somebody's browser", async () => {
  const r = await send(`/k/${team.id}/x`, { cookie: cookie["Mei"]! });
  expect([r.body, r.headers["set-cookie"], r.headers["clear-site-data"]]).toEqual(["hello", undefined, undefined]);
  expect((await upgrade(`/k/${team.id}/rpc`, { cookie: cookie["Mei"]!, origin: ORIGIN })).head).not.toMatch(/set-cookie/i);
});

it("who may come in is answered to whom it was before: the admin, one's own programs, a page of this server", async () => {
  expect((await ask("Mei", "access.list")).status).toBe(409);
  expect((await ask("Mei", "access.invite", { person: "X", level: "owner" })).error).toBeTruthy();
  expect((await ask("Ada", "access.list", {}, { origin: "https://evil.example" })).status).toBe(403);
  expect((await ask("Ada", "files.delete")).status).toBe(400);
  const nobody = await send("/api/access", { origin: ORIGIN }, JSON.stringify({ method: "access.list", params: {} }));
  expect(nobody.status).toBe(403);
  const key = await send("/api/access", { authorization: `Bearer ${secret["Mei's key"]}` }, JSON.stringify({ method: "ai.program.add", params: { name: "x" } }));
  expect(key.status).toBe(403);
  // The address a program connects to is that of a knowledge base its person is in, and of no other.
  expect((await ask("Mei", "ai.programs")).result!["url"]).toBe(`${ORIGIN}/k/${team.id}/mcp`);
  expect((await ask("Tom", "ai.programs")).result!["url"]).toBe(`${ORIGIN}/mcp`);
  const list = (await ask("Ada", "access.list")).result as { devices: { person: string; connected: boolean }[] };
  expect(list.devices.some((d) => d.person === "Mei" && d.connected)).toBe(true);
});

it("a backup, which holds the sign-in files, goes from the front to the server admin and past every process", async () => {
  const dir = join(top, "backups"), name = "qixi-20261228-010203.tar.gz", text = "a whole backup with every key";
  mkdirSync(dir);
  writeFileSync(join(dir, name), text);
  writeFileSync(join(dir, `${name}.sha256`), `${createHash("sha256").update(text).digest("hex")}  ${name}\n`);
  process.env["QIXI_BACKUPS"] = dir;
  try {
    expect((await ask("Mei", "backups.download", { name })).status).toBe(409);
    const at = (await ask("Ada", "backups.download", { name })).result!["path"] as string;
    expect((await send(at, { cookie: cookie["Mei"]! })).status).toBe(404);
    expect((await send(at, { cookie: cookie["Ada"]! })).body).toBe(text);
    expect(readFileSync(notes, "utf8")).not.toMatch(/api\/backup|every key/);
  } finally {
    delete process.env["QIXI_BACKUPS"];
  }
});

it("a connection of who was removed ends, also when the process does nothing about it", async () => {
  const { closed } = await upgrade(`/k/${team.id}/rpc`, { cookie: cookie["Mei"]!, origin: ORIGIN });
  expect((await ask("Ada", "access.signOutPerson", { person: "Mei" })).status).toBe(200);
  await closed;
  expect((await send(`/k/${team.id}/x`, { cookie: cookie["Mei"]! })).body).not.toBe("hello");
});

it("the shared one's settings get a folder of their own, once and again after an older version ran", () => {
  const at = mkdtempSync(join(top, "apart-")), own = join(at, "kbs/shared");
  for (const n of [...FRONT_FILES.filter((x) => x !== "kbs" && x !== "carrying"), "access.json.lock", "accounts.json.12.tmp", "discord.roles.json", "ai.json", "prefs.json"]) writeFileSync(join(at, n), n);
  mkdirSync(join(at, "rooms/general"), { recursive: true });
  expect(sharedSettingsApart(at).sort()).toEqual(["ai.json", "prefs.json", "rooms"]);
  expect(readdirSync(own).sort()).toEqual(["ai.json", "prefs.json", "rooms"]);
  expect(existing(at)).toEqual([...FRONT_FILES.filter((x) => x !== "carrying"), "access.json.lock", "accounts.json.12.tmp", "discord.roles.json"].sort());
  expect(sharedSettingsApart(at)).toEqual([]);
  writeFileSync(join(at, "ai.json"), "newer");
  sharedSettingsApart(at, new Date("2026-12-28T01:02:03Z"));
  expect([readFileSync(join(own, "ai.json"), "utf8"), readFileSync(join(own, "ai.json.before-20261228010203"), "utf8")]).toEqual(["newer", "ai.json"]);
});
const existing = (d: string) => readdirSync(d).sort();
