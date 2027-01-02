/** "Delete my account" (Q0400), through the real API of a server with several knowledge bases, with a made-up clock. The last test has real processes. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, renameSync } from "node:fs";
import { createServer, request } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { KbsAnswer, KbsAsk } from "@zhinu/core";
import { AccessStore } from "@zhinu/server/access";
import { appendExchange, listChats, readIndex, trashChat } from "@zhinu/server/chat-folder";
import { Gate } from "@zhinu/server/gate";
import type { LeftForGood } from "@zhinu/server/leave-for-good";
import { DEFAULT_LIMITS, type ServerMode } from "@zhinu/server/server-mode";
import { afterEach, beforeEach, expect, it } from "vitest";
import { REPO } from "../built-files.ts";
import { whoBelongs } from "./belongs.ts";
import { type Front, peopleIn, startFront } from "./front.ts";
import { KbList } from "./kbs.ts";
import { emptyOwn } from "./leaving.ts";
import { type KbProcess, startProcess } from "./spawn.ts";

const ORIGIN = "https://qixi.example.com", server: ServerMode = { origin: ORIGIN, host: "qixi.example.com", limits: DEFAULT_LIMITS, rulesLater: true };
const PROXY = { host: server.host, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" };
const DAY = 86_400_000, GOOGLE = { service: "google", sub: "g-1", name: "mei@example.com" } as const;
let top: string, o: { config: string; shared: string; dir: string }, store: AccessStore, kbs: KbList, f: Front, cookie: Record<string, string>, clock: number, said: string[];
/** What the knowledge bases' processes were asked to forget; `stuck`: which one can't. */
let left: string[], whom: LeftForGood[], stuck: string | undefined;
/** What happens while the process of a knowledge base ends, which can take minutes. */
let ending: ((id: string) => Promise<void>) | undefined;

const signIn = (code: string) => `__Host-qixi_device=${store.redeem(code, "Browser")!.token}`;
const device = (person: string) => store.byToken(cookie[person]!.split("=")[1]!)!.device;
const start = async (real?: NodeJS.ProcessEnv) => {
  store = new AccessStore(o.config, () => clock);
  store.several = true;
  kbs = new KbList(o);
  const gate = new Gate({ server, store }), who = whoBelongs(store, kbs), dist = { zhinu: o.shared, niulang: o.shared };
  f = await startFront({
    server, kbs, who, dist, port: 0, sleepMs: 60_000, max: 9, lookMs: 10_000_000, log: (t) => void said.push(t), gate,
    start: real ? startProcess({ program: join(REPO, "apps/qixi/src/main.ts"), people: (kb) => peopleIn(gate, kb, who(kb)), env: real }) : async (kb): Promise<KbProcess> => {
      const h = createServer((_q, r) => r.end(`in ${kb.id}`));
      await new Promise<void>((ok) => h.listen(0, "127.0.0.1", ok));
      let over = () => undefined as void;
      const ended = new Promise<void>((ok) => (over = ok)), stop = () => void (h.closeAllConnections(), h.close(() => void (ending?.(kb.id) ?? Promise.resolve()).then(over)));
      return {
        port: (h.address() as AddressInfo).port, key: "k", pid: 0, ended, busy: async () => ({ work: false, waits: false }), carrier: undefined as never, stop, kill: stop, tell: async () => undefined, eraseTrash: async () => ({ erased: 0 }),
        leave: async (p) => { if (kb.id === stuck) throw new Error("the disk is full"); left.push(kb.id); whom.push(p); },
      } as KbProcess;
    },
  });
};
beforeEach(async () => {
  top = mkdtempSync(join(tmpdir(), "qixi-leaving-"));
  o = { config: join(top, "config"), shared: join(top, "kb"), dir: join(top, "kbs") };
  for (const d of Object.values(o)) mkdirSync(d);
  said = [], left = [], whom = [], cookie = {}, stuck = ending = undefined;
  clock = Date.parse("2027-01-01T10:00:00Z");
  await start();
  for (const [person, level] of [["Ada", "owner"], ["Mei", "editor"], ["Ann", "viewer"]] as const) cookie[person] = signIn(store.invite({ person, level, by: "test" }).code);
  store.setBringing(true);
});
afterEach(async () => {
  await f.close();
  rmSync(top, { recursive: true, force: true });
});

const http = (path: string, person?: string, q: { body?: string; headers?: Record<string, string> } = {}) => new Promise<{ status: number; body: string; to: string | undefined }>((ok, no) => {
  const r = request({ host: "127.0.0.1", port: f.port, path, method: q.body === undefined ? "GET" : "POST", agent: false, headers: { ...PROXY, ...(person ? { cookie: cookie[person]! } : {}), ...q.headers } }, (res) => {
    let body = "";
    res.on("data", (d) => (body += d));
    res.on("end", () => ok({ status: res.statusCode!, body, to: res.headers.location }));
  });
  r.on("error", no);
  r.end(q.body);
});
const PAGE = { origin: ORIGIN, "content-type": "application/json" }, HTML = { accept: "text/html" };
const ask = async (person: string, a: KbsAsk) => JSON.parse((await http("/api/kbs", person, { body: JSON.stringify(a), headers: PAGE })).body) as KbsAnswer & { error?: string; signIn?: boolean };
const make = async (person: string, name: string) => (await ask(person, { do: "make", name })).made!;
const opens = async (id: string, person: string) => (await http(`/k/${id}/api/whoami`, person)).status === 200;
const deletes = async (person: string) => ask(person, { do: "deleteAccount", name: person, sure: (await ask(person, { do: "leaves" })).leaves!.key });
const keep = (person: string) => http("/delete-account", person, { body: JSON.stringify({ keep: true }), headers: PAGE });
/** One that was under way may have begun before the clock moved. */
const looks = async () => { await f.look(); await f.look(); };
/** Qixi runs all that time, and looks now and then. */
const pass = async (ms: number) => {
  for (const end = clock + ms; clock < end; await looks()) clock = Math.min(end, clock + DAY / 2);
};
/** The first link is good for a day: another one from the server admin. */
const newLink = (person: string) => store.invite({ person, level: "editor", by: "Ada" }).code;
const waiting = () => JSON.parse(readFileSync(join(o.config, "leaving.json"), "utf8")) as { leaving: { id: string; until: string; seen?: string; wait?: string; gone?: true }[] };
/** As after a crash, or when the folder is copied back by hand. */
const again = async (config?: Record<string, string>) => {
  await f.close();
  for (const [n, text] of Object.entries(config ?? {})) writeFileSync(join(o.config, n), text);
  await start();
  await looks();
};
const files = () => Object.fromEntries(readdirSync(o.config).filter((n) => n.endsWith(".json")).map((n) => [n, readFileSync(join(o.config, n), "utf8")]));

it("says first what goes, what stays and who owns it then", async () => {
  const own = (await ask("Mei", { do: "own" })).made!, alone = await make("Mei", "Alone"), robot = await make("Mei", "Robot"), adas = await make("Ada", "Ada's"), old = await make("Mei", "Old");
  await ask("Mei", { do: "invite", id: robot, person: "Ann", level: "viewer" });
  await ask("Mei", { do: "invite", id: robot, person: "Ada", level: "editor" });
  await ask("Ada", { do: "invite", id: adas, person: "Mei", level: "editor" });
  await ask("Mei", { do: "invite", id: alone, person: "Tom", level: "editor" }); // he never came
  await ask("Mei", { do: "delete", id: old });
  const first = (await ask("Mei", { do: "leaves" })).leaves!;
  expect(first.goes).toEqual([{ name: "Mei's own", own: true }, { name: "Alone" }, { name: "Old", deleted: true }]);
  expect(first.key.split(" ").sort()).toEqual([own, alone, old].sort());
  expect(first.stays).toEqual([{ name: "Global", global: true }, { name: "Robot", was: true }, { name: "Ada's" }]); // nobody opened Robot yet
  await opens(robot, "Ann");
  expect((await ask("Mei", { do: "leaves" })).leaves!.stays[1]).toEqual({ name: "Robot", was: true, owner: "Ann" });
  await opens(robot, "Ada"); // who edits before who only looks
  expect((await ask("Mei", { do: "leaves" })).leaves!.stays[1]).toEqual({ name: "Robot", was: true, owner: "Ada" });
  await ask("Mei", { do: "set", id: robot, person: "Ann", level: "editor", keeps: true });
  expect((await ask("Mei", { do: "leaves" })).leaves!.stays[1]).toEqual({ name: "Robot" }); // handed over
  // Nothing happened by asking.
  expect([store.leaving(), await opens(own, "Mei")]).toEqual([[], true]);
});

it("only with their own name, from a browser known as theirs, never by a program, and not more than the page said", async () => {
  const { key } = (await ask("Mei", { do: "leaves" })).leaves!;
  expect((await ask("Mei", { do: "deleteAccount", name: "Ann", sure: key })).error).toMatch(/isn't your name/);
  await make("Mei", "New since");
  expect((await ask("Mei", { do: "deleteAccount", name: "Mei", sure: key })).error).toMatch(/More would go/);
  // A second browser that came by a link nobody of hers has said yes to.
  const known = cookie["Mei"]!;
  cookie["Mei"] = signIn(store.invite({ person: "Mei", level: "editor", by: "Ada" }).code);
  expect((await ask("Mei", { do: "leaves" })).leaves!.not).toMatch(/browser is new/);
  expect((await deletes("Mei")).error).toMatch(/browser is new/);
  cookie["Mei"] = known;
  // A program's key, with or without a browser's words around it.
  const body = JSON.stringify({ do: "deleteAccount", name: "Mei", sure: key });
  const token = store.addProgram("Mei", "Agent", device("Mei")).key;
  for (const path of ["/api/kbs", "/delete-account"]) for (const headers of [PAGE, { "content-type": "application/json" }])
    expect((await http(path, undefined, { body, headers: { ...headers, authorization: `Bearer ${token}` } })).status, path).toBeGreaterThanOrEqual(401);
  for (const headers of [{ authorization: `Bearer ${token}` }, { ...PAGE, authorization: `Bearer ${token}` }]) expect((await http("/api/kbs", undefined, { headers })).status).toBeGreaterThanOrEqual(401);
  // Another site's page.
  expect((await http("/api/kbs", "Mei", { body, headers: { ...PAGE, origin: "https://evil.example" } })).status).toBe(403);
  expect(store.leaving()).toEqual([]);
});

it("the only server admin is told what to do first; with another one who can sign in it works", async () => {
  expect((await ask("Ada", { do: "leaves" })).leaves!.not).toMatch(/only server admin/);
  expect((await deletes("Ada")).error).toMatch(/only server admin/);
  const link = store.invite({ person: "Bo", level: "owner", by: "Ada" }).code;
  expect((await deletes("Ada")).error).toMatch(/only server admin/); // Bo hasn't come
  cookie["Bo"] = signIn(link);
  expect((await deletes("Ada")).until).toBe("2027-01-08T10:00:00.000Z");
  // Now Bo is the last one.
  expect((await deletes("Bo")).error).toMatch(/only server admin/);
  // Bo is gone by another way: Ada's waits, and nobody loses the server.
  store.setLevel("Bo", "editor");
  await pass(8 * DAY);
  expect([store.people().some((p) => p.name === "Ada"), said.join()]).toEqual([true, expect.stringMatching(/waits until there is another one/)]);
  expect((await http("/", "Ada", { headers: HTML })).body).toMatch(/only server admin who can sign in now/);
});

it("after the yes everything else of theirs is out at once, and this browser gets only the way back", async () => {
  const id = await make("Mei", "Robot"), here = cookie["Mei"]!;
  await ask("Mei", { do: "invite", id, person: "Ann", level: "editor" });
  store.linkAccount(device("Mei"), GOOGLE);
  const other = `__Host-qixi_device=${store.signInWith(GOOGLE, "Phone")!.token}`;
  const unused = store.invite({ person: "Mei", level: "editor", by: "Ada" }).code;
  await opens(id, "Mei");
  // An open connection, as a page has one.
  const open = connect(f.port, "127.0.0.1"), closed = new Promise((ok) => open.once("close", ok));
  open.on("error", () => undefined).resume();
  open.write(`GET /k/${id}/rpc HTTP/1.1\r\n${Object.entries({ ...PROXY, cookie: here, origin: ORIGIN, connection: "Upgrade", upgrade: "websocket" }).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
  expect((await deletes("Mei")).until).toBe("2027-01-08T10:00:00.000Z");
  await closed;
  expect(store.list().devices.filter((d) => d.person === "Mei")).toHaveLength(1);
  expect(store.look(unused)).toBeUndefined();
  cookie["Phone"] = other;
  expect((await http("/", "Phone", { headers: HTML })).body).toContain("Sign in to Qixi");
  for (const path of ["/", `/k/${id}/`, "/k/shared/", "/niulang/", "/delete-account"]) {
    const r = await http(path, "Mei", { headers: HTML });
    expect([r.status, r.body], path).toEqual([200, expect.stringMatching(/Your account is deleted on 8 January 2027[\s\S]*Keep my account/)]);
  }
  expect((await http("/sign-in", "Mei", { headers: HTML })).body).toMatch(/account is being deleted[\s\S]*Keep the account/);
  for (const path of ["/api/kbs", `/k/${id}/api/whoami`]) expect([(await http(path, "Mei")).status, JSON.parse((await http(path, "Mei")).body)], path).toEqual([403, { refused: true, signIn: true }]);
  expect((await http(`/k/${id}/kb-file/README.md`, "Mei")).status).toBe(403);
  // Nothing is gone, and others work on.
  expect([existsSync(kbs.get(id)!.folder), await opens(id, "Ann")]).toEqual([true, true]);
  // With the linked account they come back to the same page, and can keep it there: it was theirs before.
  cookie["Phone"] = `__Host-qixi_device=${store.signInWith(GOOGLE, "Phone")!.token}`;
  expect((await http("/", "Phone", { headers: HTML })).body).toContain("Your account is deleted on");
  // One that came by a link since can't.
  cookie["Mei2"] = signIn(store.invite({ person: "Mei", level: "editor", by: "Ada" }).code);
  expect((await http("/", "Mei2", { headers: HTML })).body).toMatch(/browser is new/);
  expect((await keep("Mei2")).status).toBe(409);
  // Not from another site, nor for somebody who asked for nothing.
  expect((await http("/delete-account", "Mei", { body: '{"keep":true}', headers: { ...PAGE, origin: "https://evil.example" } })).status).toBe(403);
  expect((await keep("Ann")).status).toBe(409);
  expect((await keep("Mei")).status).toBe(200);
  expect([await opens(id, "Mei"), store.leaving()]).toEqual([true, []]);
  await pass(9 * DAY);
  expect([await opens(id, "Mei"), left]).toEqual([true, []]);
});

it("on the day it is gone for good, also after a restart; what others keep stays, with an owner", async () => {
  const own = (await ask("Mei", { do: "own" })).made!, robot = await make("Mei", "Robot"), alone = await make("Mei", "Alone"), adas = await make("Ada", "Ada's");
  await ask("Mei", { do: "invite", id: robot, person: "Ann", level: "editor" });
  await ask("Mei", { do: "invite", id: alone, person: "Tom", level: "editor" });
  await opens(robot, "Ann");
  for (const id of [own, robot, alone]) await opens(id, "Mei");
  for (const id of [own, alone]) writeFileSync(join(kbs.get(id)!.folder, "x"), "x"), mkdirSync(kbs.get(id)!.config, { recursive: true });
  store.linkAccount(device("Mei"), { ...GOOGLE });
  const mei = store.personId("Mei")!, dirs = [own, alone].flatMap((id) => [kbs.get(id)!.folder, kbs.get(id)!.config]);
  await deletes("Mei");
  await pass(7 * DAY - 1000);
  expect([left, dirs.every((d) => existsSync(d))]).toEqual([[], true]);
  // The server was off on the day, and for longer: a day later it is made up for, and the page says that day.
  await f.close();
  clock += 5 * DAY;
  await start();
  await looks();
  expect([left, dirs.every((d) => existsSync(d))]).toEqual([[], true]);
  expect((await http("/", "Mei", { headers: HTML })).body).toContain("Your account is deleted on 14 January 2027");
  await pass(DAY);
  expect(dirs.filter((d) => existsSync(d))).toEqual([]);
  expect([kbs.get(own), kbs.get(alone), kbs.deleted()]).toEqual([undefined, undefined, []]);
  expect([...left].sort()).toEqual(["shared", robot, adas].sort());
  expect(whom[0]).toEqual({ id: mei, name: "Mei" });
  expect(store.people().map((p) => p.name)).toEqual(["Ada", "Ann"]); // Tom, who never came, led nowhere
  expect(store.leaving()).toEqual([]);
  expect(kbs.get(robot)!.people).toEqual([expect.objectContaining({ id: store.personId("Ann"), keeps: true })]);
  // Nowhere among the server's own: not their name, nor their account; only the id of somebody who is gone.
  for (const [name, text] of Object.entries(files())) expect(text, name).not.toMatch(/\bMei\b|mei@example|g-1/);
  expect((await http("/", "Mei", { headers: HTML })).body).toContain("Sign in to Qixi");
  expect(store.signInWith(GOOGLE, "Phone")).toBeUndefined();
  // Somebody new of that name is somebody else, and nothing happens to them.
  cookie["Mei"] = signIn(store.invite({ person: "Mei", level: "editor", by: "Ada" }).code);
  left = [];
  clock += 30 * DAY;
  cookie["Mei"] = signIn(store.invite({ person: "Mei", level: "editor", by: "Ada" }).code);
  await looks();
  expect([await opens(robot, "Mei"), left, store.people().map((p) => p.name)]).toEqual([false, [], ["Ada", "Ann", "Mei"]]);
  expect(store.personId("Mei")).not.toBe(mei);
});

it("a version from before this may have given the name away meanwhile: then nothing goes that is under the name alone", async () => {
  const adas = await make("Ada", "Ada's"), mei = store.personId("Mei")!, file = join(o.config, "leaving.json");
  await deletes("Mei");
  stuck = adas;
  await pass(8 * DAY);
  expect(store.leaving()).toMatchObject([{ id: mei, gone: true }]);
  // As that version is without the file.
  renameSync(file, `${file}-aside`);
  cookie["Mei"] = signIn(store.invite({ person: "Mei", level: "editor", by: "Ada" }).code);
  renameSync(`${file}-aside`, file);
  stuck = undefined, whom = [];
  await f.close();
  await start(); // the pause after a failure ends with it
  await looks();
  expect(whom).toEqual([{ id: mei, name: mei }]);
  expect([store.leaving(), store.people().map((p) => p.name)]).toEqual([[], ["Ada", "Ann", "Mei"]]);
});

it("cut off in the middle it goes on, brings nobody back, and nobody gets the name meanwhile", async () => {
  const robot = await make("Mei", "Robot"), adas = await make("Ada", "Ada's");
  await ask("Mei", { do: "invite", id: robot, person: "Ann", level: "editor" });
  await opens(robot, "Ann");
  await deletes("Mei");
  stuck = adas;
  await pass(8 * DAY);
  expect([...left].sort()).toEqual(["shared", robot].sort());
  expect(said.filter((l) => l.includes("the disk is full"))).toHaveLength(1);
  expect(store.leaving()).toMatchObject([{ name: "Mei", gone: true }]);
  expect(store.people().map((p) => p.name)).toEqual(["Ada", "Ann"]);
  expect((await keep("Mei")).status).toBe(403); // no way back
  for (const name of ["Mei", "mei"]) expect(() => store.invite({ person: name, level: "editor", by: "Ada" })).toThrow(/just being deleted/);
  left = [];
  stuck = undefined;
  await f.close();
  await start(); // a crash, as far as the files can tell
  await looks();
  expect([left, store.leaving()]).toEqual([[adas], []]); // only what wasn't done
  store.invite({ person: "Mei", level: "editor", by: "Ada" });
});

it("stopped between the note and the list, and between a knowledge base's folders and its place on the list", async () => {
  const own = (await ask("Mei", { do: "own" })).made!, ann = store.personId("Ann")!;
  await deletes("Mei");
  clock += 8 * DAY;
  // As if it had stopped right after writing down that the day had come: Mei is still on the list.
  const at = join(o.config, "leaving.json"), l = JSON.parse(readFileSync(at, "utf8")) as { leaving: { gone?: true }[] };
  l.leaving[0]!.gone = true;
  writeFileSync(at, JSON.stringify(l));
  rmSync(kbs.get(own)!.folder, { recursive: true, force: true }); // and this one's folder was gone already
  await looks();
  expect([store.people().map((p) => p.name), kbs.get(own), store.leaving(), store.personId("Ann")]).toEqual([["Ada", "Ann"], undefined, [], ann]);
});

it("who comes to a knowledge base while another one is emptied keeps it; one whose turn has come lets nobody in any more", async () => {
  const own = (await ask("Mei", { do: "own" })).made!, together = await make("Mei", "Together");
  for (const id of [own, together]) await opens(id, "Mei"), mkdirSync(kbs.get(id)!.folder, { recursive: true }), writeFileSync(join(kbs.get(id)!.folder, "x"), "x");
  await ask("Mei", { do: "invite", id: together, person: "Gus", level: "editor" });
  const { folder } = kbs.get(together)!;
  const seen: unknown[] = [];
  ending = async (id) => {
    if (id !== own) return;
    seen.push([existsSync(folder), kbs.get(own), kbs.deleted().map((k) => k.id)]);
    cookie["Gus"] = signIn(newLink("Gus"));
    seen.push(await opens(together, "Gus"));
  };
  await deletes("Mei");
  await pass(7 * DAY);
  expect(seen).toEqual([[true, undefined, [own]], true]);
  expect([store.leaving(), store.people().map((p) => p.name), existsSync(folder), await opens(together, "Gus"), left.includes(together)]).toEqual([[], ["Ada", "Ann", "Gus"], true, true, true]);
  expect(kbs.get(together)!.people).toEqual([expect.objectContaining({ id: store.personId("Gus"), keeps: true })]);
});

it("somebody who leaves another one while the rest is taken away: that one goes too before the account counts as deleted", async () => {
  const own = (await ask("Mei", { do: "own" })).made!, both = await make("Mei", "Both");
  for (const id of [own, both]) await opens(id, "Mei"), mkdirSync(kbs.get(id)!.folder, { recursive: true });
  kbs.change(both, (k) => void k.people!.push({ id: store.personId("Ann")!, level: "editor", been: true } as never));
  const { folder } = kbs.get(both)!;
  await deletes("Mei");
  // After what Mei had in it is out, and before the look ends, Ann is out of it too.
  const was = store.leftKb.bind(store);
  store.leftKb = (id, kb) => { was(id, kb); if (kb === both) kbs.change(both, (k) => void (k.people = k.people!.filter((m) => m.id === id))); };
  await pass(7 * DAY);
  await looks();
  expect([store.leaving(), existsSync(folder), kbs.get(both), kbs.deleted()]).toEqual([[], false, undefined, []]);
});

it("an invitation to one that is just being emptied is plainly refused, also after a crash in the middle", async () => {
  const id = await make("Mei", "Together"), { folder } = kbs.get(id)!, entry = kbs.get(id)!;
  await opens(id, "Mei");
  mkdirSync(folder, { recursive: true });
  await ask("Mei", { do: "invite", id, person: "Gus", level: "editor" });
  await deletes("Mei");
  await pass(6.5 * DAY);
  const code = newLink("Gus");
  let snap: Record<string, string> | undefined;
  const meanwhile: unknown[] = [];
  ending = async () => {
    snap ??= files();
    const r = await http("/sign-in", undefined, { body: JSON.stringify({ code }), headers: PAGE });
    meanwhile.push(r.status, store.redeem(code, "Browser"), store.people().some((p) => p.name === "Gus"));
    // Nor does anybody of the server get in, or bring it back.
    meanwhile.push(await opens(id, "Ann"), (await ask("Ann", { do: "bringBack", id })).error);
  };
  await pass(DAY / 2);
  expect(meanwhile).toEqual([404, undefined, false, false, expect.stringMatching(/There is no knowledge base here/)]);
  expect([existsSync(folder), store.leaving()]).toEqual([false, []]);
  // Everything stopped between the mark and the emptying: the files say what they said then.
  ending = undefined;
  mkdirSync(folder, { recursive: true });
  await again(snap);
  expect([existsSync(folder), store.leaving(), kbs.get(id), kbs.deleted(), store.look(code)]).toEqual([false, [], undefined, [], undefined]);
  expect(entry.id).toBe(id);
});

it("a clock that is wrong at the start deletes nobody, and the right day stays the right day", async () => {
  await deletes("Mei");
  await pass(DAY);
  const day = waiting().leaving[0]!.until, was = clock;
  for (const wrong of [Date.parse("2099-05-01T00:00:00Z"), Date.parse("1970-01-01T00:00:10Z")]) {
    await f.close();
    clock = wrong;
    await start();
    await looks();
    expect(store.leaving()).toMatchObject([{ until: day }]);
    clock = was + DAY / 24; // set right while Qixi runs
    await looks();
    const l = store.leaving()[0]!;
    expect([store.people().some((p) => p.name === "Mei"), l.until, l.wait! < l.until]).toEqual([true, day, true]);
  }
  await pass(5 * DAY);
  expect(store.leaving()).toHaveLength(1);
  await pass(DAY);
  expect([store.leaving(), store.people().some((p) => p.name === "Mei")]).toEqual([[], false]);
});

it("settings copied back by hand after somebody kept their account leave them a day to say so again; off for a night over the day puts nothing off", async () => {
  await deletes("Mei");
  await pass(3 * DAY);
  const copy = files();
  expect((await keep("Mei")).status).toBe(200);
  await pass(7 * DAY);
  await again(copy);
  expect(store.people().some((p) => p.name === "Mei")).toBe(true);
  expect((await http("/", "Mei", { headers: HTML })).body).toContain("Your account is deleted on 12 January 2027");
  expect((await keep("Mei")).status).toBe(200);
  await pass(3 * DAY);
  expect(store.people().some((p) => p.name === "Mei")).toBe(true);
  // Off every night.
  await deletes("Mei");
  await pass(7 * DAY - DAY / 4);
  await f.close();
  clock += DAY / 2;
  await start();
  await looks();
  expect(store.people().some((p) => p.name === "Mei")).toBe(false);
});

it("who was removed when everything stopped before their entry said so counts as gone; a list of people that was lost deletes nobody", async () => {
  await deletes("Mei");
  const before = files();
  store.removePerson("Mei");
  await f.close();
  // The list was written, the entry wasn't.
  writeFileSync(join(o.config, "leaving.json"), before["leaving.json"]!);
  left = [];
  store = new AccessStore(o.config, () => clock);
  expect(() => store.invite({ person: "Mei", level: "editor", by: "Ada" })).toThrow(/just being deleted/);
  await start();
  await looks();
  expect([left, store.leaving()]).toEqual([["shared"], []]);
  cookie["Mei"] = signIn(store.invite({ person: "Mei", level: "editor", by: "Ada" }).code);
  // Begun anew without a list: nobody is on it, and that isn't a removal.
  const robot = await make("Mei", "Robot"), { folder } = kbs.get(robot)!;
  await deletes("Mei");
  rmSync(join(o.config, "access.json"));
  await pass(9 * DAY);
  expect([existsSync(folder), store.leaving().length]).toEqual([true, 1]);
});

it("one they deleted while others were in it: the list says that it goes for those too", async () => {
  const robot = await make("Mei", "Robot"), alone = await make("Mei", "Alone");
  await ask("Mei", { do: "invite", id: robot, person: "Ann", level: "editor" });
  await ask("Mei", { do: "invite", id: alone, person: "Tom", level: "editor" }); // he never came
  for (const id of [robot, alone]) await ask("Mei", { do: "delete", id });
  expect((await ask("Mei", { do: "leaves" })).leaves!.goes).toEqual([{ name: "Robot", deleted: true, others: true }, { name: "Alone", deleted: true }]);
  expect((await http("/delete-account", "Mei", { headers: HTML })).body).toContain("It goes for the others who were in it too");
  const open = (await http("/delete-account", undefined, { headers: HTML })).body;
  expect(open).toContain("Knowledge bases that you deleted before, for the others who were in them too");
  expect(open).toContain("When the server admin puts a backup back, what was there before is kept beside it on the server, until they delete it");
});

it("a server admin who removes them before the day has the rest done at once", async () => {
  const own = (await ask("Mei", { do: "own" })).made!, { folder } = kbs.get(own)!;
  await deletes("Mei");
  store.removePerson("Mei");
  await looks();
  expect([existsSync(folder), left, store.leaving()]).toEqual([false, ["shared"], []]);
});

it("a file about it that can't be read deletes nobody and locks nobody out", async () => {
  await deletes("Mei");
  writeFileSync(join(o.config, "leaving.json"), "{");
  clock += 20 * DAY;
  cookie["Mei"] = signIn(store.invite({ person: "Mei", level: "editor", by: "Ada" }).code);
  await looks();
  expect([await opens("shared", "Mei"), left, readFileSync(join(o.config, "leaving.json"), "utf8")]).toEqual([true, [], "{"]);
});

it("the page about it opens without signing in, and has no way to do it there", async () => {
  const r = await http("/delete-account", undefined, { headers: HTML });
  expect(r.status).toBe(200);
  for (const w of ["Delete your Qixi account", "qixi.example.com", "What is deleted", "What stays", "the newest 8 are kept", "Sign in to delete it"]) expect(r.body).toContain(w);
  expect(r.body).not.toContain("deleteAccount");
  expect((await http("/delete-account", "Mei", { headers: HTML })).body).toContain("Delete my account");
  expect((await http("/delete-account", undefined, { body: '{"keep":true}', headers: PAGE })).status).toBe(403);
});

it("a process empties only its own folders", () => {
  const id = "aaaaaaaaa2", dir = (d: string) => (mkdirSync(join(top, d, id, "deep"), { recursive: true }), join(top, d, id));
  const env = { QIXI_KB_ID: id, ZHINU_KB: dir("a"), ZHINU_CONFIG_DIR: dir("b"), HOME: dir("c"), ZHINU_CACHE_DIR: dir("d") };
  expect(() => emptyOwn({ ...env, HOME: top })).toThrow(/isn't a folder of/);
  expect(() => emptyOwn({ ...env, QIXI_KB_ID: "shared" })).toThrow(/Global/);
  emptyOwn(env);
  expect(["a", "b", "c", "d"].map((d) => readdirSync(join(top, d, id)))).toEqual([[], [], [], []]);
});

it("real processes: chats, keys and settings go in every knowledge base, somebody else's and what was made stay", async () => {
  const robot = await make("Mei", "Robot");
  await ask("Mei", { do: "invite", id: robot, person: "Ann", level: "editor" });
  const ids = Object.fromEntries(store.people().map((p) => [p.name, p.id!])), at = { folder: kbs.get(robot)!.folder, config: kbs.get(robot)!.config };
  await f.close();
  const env = { ...process.env, QIXI_NODE: "source", QIXI_SERVER: "1", QIXI_PUBLIC_URL: ORIGIN, QIXI_SIGN_IN: "1", ZHINU_CACHE_DIR: join(top, "cache"), HOME: join(top, "home"), ZHINU_KB: o.shared, ZHINU_CONFIG_DIR: o.config, QIXI_DIST_ZHINU: o.shared, QIXI_DIST_NIULANG: o.shared };
  mkdirSync(env.HOME);
  writeFileSync(join(o.shared, "index.html"), "<!doctype html><title>x</title>"); // stands in for the apps' built pages
  await start(env);
  expect(await opens(robot, "Ann")).toBe(true); // makes the folders
  const chat = join(at.folder, "chat"), x = (by: string, n: number, more = {}) => ({ at: `2027-01-01T10:00:0${n}.000Z`, by, model: "m", question: `${by} asks`, answer: "a", tools: [], ...more }) as never;
  mkdirSync(join(chat, "attachments"), { recursive: true });
  for (const n of ["mei.png", "ann.png", "both.png"]) writeFileSync(join(chat, "attachments", n), n);
  const shows = (...n: string[]) => ({ attachments: n.map((i) => ({ image: `attachments/${i}` })) });
  appendExchange(chat, "m1", x("Mei", 1, shows("mei.png", "both.png")), undefined, ids["Mei"]);
  appendExchange(chat, "a1", x("Ann", 2, shows("ann.png", "both.png")), undefined, ids["Ann"]);
  appendExchange(chat, "m2", x("Mei", 3), undefined, ids["Mei"]);
  appendExchange(chat, "m0", x("Mei", 4), undefined, "an-earlier-mei");
  trashChat(chat, "m2", "Mei", "2027-01-01T11:00:00.000Z");
  const put = (name: string, v: unknown) => writeFileSync(join(at.config, name), JSON.stringify(v));
  await f.processes.end(robot);
  mkdirSync(join(at.config, "rooms"), { recursive: true });
  put("prefs.json", { Mei: { theme: "dark" }, Ann: { theme: "dark" } });
  put("cloud-consent.json", { schemaVersion: 1, people: Object.fromEntries(["Mei", "Ann"].map((p) => [`${p}\u0000${ids[p]}`, { images: { h: "t" } }])) });
  put("rooms/people.json", { schemaVersion: 1, people: Object.fromEntries(["Mei", "Ann"].map((p) => [ids[p], { name: p, read: {}, agentRead: {} }])) });
  put("claude-code-chats.json", Object.fromEntries(["Mei", "Ann"].map((p) => [`${p}\u0000${ids[p]}\u0000x`, { id: "c", model: "m", at: "t" }])));
  const own = { model: "m", models: [], addedAt: "2026-01-01" };
  put("ai.json", { schemaVersion: 1, off: false, models: [], keys: [], people: {}, who: { mei: ids["Mei"], ann: ids["Ann"] }, aside: [], choices: {}, kept: { mei: { anthropic: own }, ann: { anthropic: own } } });
  put("ai-own-keys.json", { schemaVersion: 1, keys: Object.fromEntries(["mei", "ann"].map((p) => [`${p}|anthropic`, { addedAt: own.addedAt, sealed: "plain", data: Buffer.from(`secret-${p}`).toString("base64") }])) });
  mkdirSync(join(at.folder, "projects"), { recursive: true });
  writeFileSync(join(at.folder, "projects", "by-mei.txt"), "made by Mei");
  expect((await deletes("Mei")).error).toBeUndefined();
  await pass(8 * DAY);
  expect([store.leaving(), said.filter((l) => /tried again/.test(l))]).toEqual([[], []]);
  expect(readIndex(chat).chats.map((c) => c.id).sort()).toEqual(["a1", "m0"]);
  expect(listChats(chat, { name: "Ann", id: ids["Ann"]! }).map((c) => c.id)).toEqual(["a1"]);
  expect(["chats/m1.jsonl", "trash/m2.jsonl", "attachments/mei.png"].map((n) => existsSync(join(chat, n)))).toEqual([false, false, false]);
  expect(["chats/a1.jsonl", "chats/m0.jsonl", "attachments/ann.png", "attachments/both.png"].map((n) => existsSync(join(chat, n)))).toEqual([true, true, true, true]);
  for (const n of ["prefs.json", "cloud-consent.json", "rooms/people.json", "claude-code-chats.json", "ai.json", "ai-own-keys.json"]) {
    const text = readFileSync(join(at.config, n), "utf8");
    expect([/\bmei\b/i.test(text) || text.includes(ids["Mei"]!), /\bann\b/i.test(text) || text.includes(ids["Ann"]!)], n).toEqual([false, true]);
  }
  expect(readFileSync(join(at.folder, "projects", "by-mei.txt"), "utf8")).toBe("made by Mei");
}, 180_000);
