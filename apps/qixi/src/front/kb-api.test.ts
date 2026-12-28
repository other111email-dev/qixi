/** Who belongs where (Q0117): asked over HTTP as a browser would, through the real front; the processes are made up. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccessLevel, KbsAnswer, KbsAsk } from "@zhinu/core";
import { AccessStore } from "@zhinu/server/access";
import { Gate } from "@zhinu/server/gate";
import { DEFAULT_LIMITS, type ServerMode } from "@zhinu/server/server-mode";
import { afterEach, beforeEach, expect, it } from "vitest";
import { whoBelongs } from "./belongs.ts";
import { type Front, startFront } from "./front.ts";
import { KbList } from "./kbs.ts";
import type { KbProcess } from "./spawn.ts";

const ORIGIN = "https://qixi.example.com", server: ServerMode = { origin: ORIGIN, host: "qixi.example.com", limits: DEFAULT_LIMITS };
const PROXY = { host: server.host, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" };
let top: string, o: { config: string; shared: string; dir: string }, store: AccessStore, kbs: KbList, f: Front, cookie: Record<string, string>, told: Record<string, string[]>, hang = false;

const signIn = (code: string) => `__Host-qixi_device=${store.redeem(code, "test")!.token}`;
const start = async () => {
  store = new AccessStore(o.config);
  store.several = true;
  kbs = new KbList(o);
  const dist = { zhinu: o.shared, niulang: o.shared }, who = whoBelongs(store, kbs);
  f = await startFront({
    server, kbs, who, dist, port: 0, sleepMs: 60_000, max: 9, lookMs: 100_000, log: () => undefined, gate: new Gate({ server, store }),
    start: async (kb): Promise<KbProcess> => {
      const h = createServer((_q, r) => r.end(`in ${kb.id}`));
      await new Promise<void>((ok) => h.listen(0, "127.0.0.1", ok));
      const say = (m: readonly { id: string; level: string }[]) => (told[kb.id] = m.map((x) => `${store.people().find((p) => p.id === x.id)?.name} ${x.level}`));
      say(who(kb));
      let over = () => undefined as void;
      const ended = new Promise<void>((ok) => (over = ok));
      const stop = () => void (h.closeAllConnections(), h.close(() => over()));
      return { port: (h.address() as AddressInfo).port, key: "k", pid: 0, ended, busy: async () => (hang ? new Promise(() => undefined) : { work: false, waits: false }), carrier: undefined as never, stop, kill: stop, tell: async (m) => void (hang && kb.name === "A" ? await new Promise(() => undefined) : say(m)) };
    },
  });
};
beforeEach(async () => {
  top = mkdtempSync(join(tmpdir(), "qixi-who-"));
  o = { config: join(top, "config"), shared: join(top, "kb"), dir: join(top, "kbs") };
  for (const d of Object.values(o)) mkdirSync(d);
  told = {};
  hang = false;
  await start();
  cookie = {};
  for (const [person, level] of [["Ada", "owner"], ["Mei", "editor"], ["Ann", "viewer"]] as const) cookie[person] = signIn(store.invite({ person, level, by: "test" }).code);
});
afterEach(async () => {
  await f.close();
  rmSync(top, { recursive: true, force: true });
});

const http = (path: string, person?: string, o: { body?: string; headers?: Record<string, string> } = {}) => new Promise<{ status: number; body: string; to: string | undefined }>((ok, no) => {
  const r = request({ host: "127.0.0.1", port: f.port, path, method: o.body === undefined ? "GET" : "POST", agent: false, headers: { ...PROXY, ...(person ? { cookie: cookie[person]! } : {}), ...o.headers } }, (res) => {
    let body = "";
    res.on("data", (d) => (body += d));
    res.on("end", () => ok({ status: res.statusCode!, body, to: res.headers.location }));
  });
  r.on("error", no);
  r.end(o.body);
});
const PAGE = { origin: ORIGIN, "content-type": "application/json" };
const ask = async (person: string, a: KbsAsk): Promise<KbsAnswer & { error?: string }> => JSON.parse((await http("/api/kbs", person, { body: JSON.stringify(a), headers: PAGE })).body) as KbsAnswer & { error?: string };
const mine = async (person: string) => (JSON.parse((await http("/api/kbs", person)).body) as KbsAnswer).kbs;
const page = async (path: string, person: string) => http(path, person, { headers: { accept: "text/html" } });
const opens = async (id: string, person: string) => (await http(`/k/${id}/api/whoami`, person)).status === 200;
/** Uses a link as the browser does; the new person's cookie is kept under their name. */
const come = (link: KbsAnswer["link"]) => (cookie[link!.person] = signIn(link!.url.split("#")[1]!));

it("everybody the server had is in the shared one as before, and in nothing else", async () => {
  expect((await mine("Ada"))).toEqual([{ id: "shared", name: "Shared", kind: "shared", level: "owner", keeps: true, count: 3 }]);
  expect((await mine("Ann"))).toEqual([{ id: "shared", name: "Shared", kind: "shared", level: "viewer", keeps: false, count: 3 }]);
  for (const p of ["Ada", "Mei", "Ann"]) expect([await opens("shared", p), (await page("/", p)).to]).toEqual([true, "/k/shared/"]);
});

it("a private one: made when asked for, once; no other person can tell that it is there", async () => {
  const made = await ask("Mei", { do: "own" });
  expect((await ask("Mei", { do: "own" })).made).toBe(made.made);
  const id = made.made!;
  expect(made.kbs[1]).toEqual({ id, name: "Mei's own", kind: "own", level: "editor", keeps: true, count: 1 });
  expect(await opens(id, "Mei")).toBe(true);
  for (const p of ["Ada", "Ann"]) {
    const none = { ...(await http("/k/nothere1/api/whoami", p)) }, none2 = await page("/k/nothere1/", p);
    expect([await http(`/k/${id}/api/whoami`, p), await page(`/k/${id}/`, p)]).toEqual([none, none2]);
    expect((await http("/api/kbs", p)).body).not.toMatch(new RegExp(`${id}|own"`));
    for (const a of [{ do: "people", id }, { do: "invite", id, person: p, level: "editor" }, { do: "rename", id, name: "x" }, { do: "delete", id }, { do: "leave", id }, { do: "bringBack", id }] as KbsAsk[])
      expect(await ask(p, a), a.do).toEqual(await ask(p, { ...a, id: "nothere1" } as KbsAsk));
  }
  // It stays private: not even its person can let somebody in.
  expect((await ask("Mei", { do: "invite", id, person: "Ada", level: "viewer" })).error).toMatch(/only yours/);
  // An owner of the machine has its rights in their own, too.
  await ask("Ada", { do: "own" });
  expect((await mine("Ada"))[1]).toMatchObject({ kind: "own", level: "owner" });
});

it("one with others: somebody known comes in at once, somebody new by a link that leads there and nowhere else", async () => {
  const id = (await ask("Mei", { do: "make", name: "Garden robot" })).made!;
  const ann = await ask("Mei", { do: "invite", id, person: " ann ", level: "viewer" });
  expect([ann.link, await opens(id, "Ann"), await opens(id, "Ada")]).toEqual([undefined, true, false]);
  expect((await mine("Ann"))[1]).toEqual({ id, name: "Garden robot", kind: "together", level: "viewer", keeps: false, count: 2, others: ["Mei"], keeper: "Mei" });

  const r = await ask("Mei", { do: "invite", id, person: "Tom", level: "editor" });
  expect(r.link!.url).toMatch(new RegExp(`^${ORIGIN}/sign-in\\?go=%2Fk%2F${id}%2F#[\\w-]{43}$`));
  expect(r.people!.people.find((p) => p.name === "Tom")).toEqual({ name: "Tom", level: "editor", keeps: false, waits: { mine: true } });
  come(r.link);
  expect([await opens(id, "Tom"), await opens("shared", "Tom")]).toEqual([true, false]);
  expect((await mine("Tom")).map((k) => k.id)).toEqual([id]);
  expect([(await page("/", "Tom")).to, (await page("/niulang/", "Tom")).to]).toEqual([`/k/${id}/`, `/k/${id}/niulang/`]);
  const old = await page("/?design=demo", "Tom"); // a link into the shared one
  expect([old.status, old.to]).toEqual([404, undefined]);
  // The server's owner sees that Tom is on the server, and not where.
  expect(store.everybody().people.find((p) => p.name === "Tom")).toEqual({ name: "Tom", level: "viewer", guest: true });
  // Who looks after the server but isn't in it learns nothing by asking.
  expect((await http("/api/kbs", "Ada")).body).not.toMatch(/Garden|Tom/);
});

it("nobody gets a link that signs them in as somebody who is here", async () => {
  const id = (await ask("Mei", { do: "make", name: "A" })).made!;
  const tom = await ask("Mei", { do: "invite", id, person: "Tom", level: "editor" });
  expect((await ask("Mei", { do: "link", id, person: "Tom" })).link!.url).not.toBe(tom.link!.url); // he hasn't come: another one
  expect(store.look(tom.link!.url.split("#")[1]!)).toBeUndefined(); // and the first is over
  await ask("Mei", { do: "invite", id, person: "Ann", level: "editor" });
  await ask("Mei", { do: "set", id, person: "Ann", level: "editor", keeps: true });
  expect((await ask("Ann", { do: "link", id, person: "Tom" })).error).toMatch(/Only somebody you brought/);
  expect((await ask("Mei", { do: "link", id, person: "Ann" })).error).toMatch(/Only somebody you brought/);
  come((await ask("Mei", { do: "link", id, person: "Tom" })).link);
  expect((await ask("Mei", { do: "link", id, person: "Tom" })).error).toMatch(/Only somebody you brought/);
  // Signed out everywhere, he is still who he is.
  store.signOutPerson("Tom");
  expect((await ask("Mei", { do: "link", id, person: "Tom" })).error).toMatch(/Only somebody you brought/);
  // Tom, a guest, doesn't know Ada: her name, or one like it, is taken, and he hears no more than that.
  cookie["Tom"] = signIn(store.invite({ person: "Tom", level: "viewer", by: "test" }).code);
  expect(await opens("shared", "Tom")).toBe(false); // a new link from the owner isn't a way in there
  const his = (await ask("Tom", { do: "make", name: "B" })).made!;
  for (const person of ["Ada", "ada", "Аda"]) expect((await ask("Tom", { do: "invite", id: his, person, level: "editor" })).error).toMatch(/already, or looks like one/);
});

it("only who keeps it changes who is in it; there is always somebody who does", async () => {
  const id = (await ask("Mei", { do: "make", name: "A" })).made!;
  await ask("Mei", { do: "invite", id, person: "Ann", level: "editor" });
  await ask("Mei", { do: "invite", id, person: "Ada", level: "editor" });
  expect((await mine("Ada"))[1]).toMatchObject({ level: "editor", keeps: false }); // the server's owner is a guest here
  for (const p of ["Ann", "Ada"]) for (const a of [{ do: "people", id }, { do: "invite", id, person: "X", level: "viewer" }, { do: "set", id, person: p, level: "editor", keeps: true }, { do: "takeOut", id, person: "Mei" }, { do: "rename", id, name: "x" }, { do: "delete", id }] as KbsAsk[]) expect((await ask(p, a)).error, a.do).toMatch(/Only an owner of this/);
  expect((await ask("Mei", { do: "leave", id })).error).toMatch(/its only owner/);
  expect((await ask("Mei", { do: "invite", id, person: "Bo", level: "owner" as "editor" })).error).toMatch(/edits or views/);
  await opens(id, "Mei");
  expect(told[id]).toEqual(["Mei editor", "Ann editor", "Ada editor"]);
  await ask("Mei", { do: "takeOut", id, person: "Ada" });
  expect([told[id], await opens(id, "Ada")]).toEqual([["Mei editor", "Ann editor"], false]); // told at once
  // Its keeper is removed from the server: the one who is there longest keeps it now, and it says so; not one who was only invited.
  await ask("Mei", { do: "invite", id, person: "Ada", level: "editor" });
  await ask("Mei", { do: "takeOut", id, person: "Ann" });
  await ask("Mei", { do: "invite", id, person: "Ann", level: "editor" });
  expect(await opens(id, "Ann")).toBe(true);
  store.removePerson("Mei");
  expect((await mine("Ann"))[1]).toMatchObject({ keeps: true, count: 2 });
  expect((await mine("Ada"))[1]).toMatchObject({ keeps: false });
  // Somebody new called Mei is somebody else.
  cookie["Mei"] = signIn(store.invite({ person: "Mei", level: "editor", by: "test" }).code);
  expect([(await mine("Mei")).map((k) => k.id), await opens(id, "Mei")]).toEqual([["shared"], false]);
});

it("who is in none gets a page to make their own, and the shared one is an owner's to open and close", async () => {
  await ask("Ada", { do: "takeOut", id: "shared", person: "Ann" });
  const r = await page("/", "Ann");
  expect([r.status, r.body.includes("Make my own"), await opens("shared", "Ann")]).toEqual([200, true, false]);
  expect((await ask("Ann", { do: "own" })).kbs).toMatchObject([{ kind: "own", level: "editor" }]); // a viewer of the shared one edits hers
  expect((await page("/", "Ann")).to).toMatch(/^\/k\/[a-z0-9]{10}\/$/);
  expect((await ask("Ada", { do: "people", id: "shared" })).people!.known).toEqual(["Ann"]);
  await ask("Ada", { do: "invite", id: "shared", person: "Ann", level: "editor" });
  expect((await mine("Ann"))[0]).toMatchObject({ id: "shared", level: "editor", count: 3 });
  expect((await ask("Mei", { do: "invite", id: "shared", person: "Tom", level: "editor" })).error).toMatch(/Only an owner of this/);
  expect((await ask("Ada", { do: "delete", id: "shared" })).error).toMatch(/can't be deleted/);
  expect((await ask("Ada", { do: "takeOut", id: "shared", person: "Ada" })).error).toMatch(/That is you/);
});

it("deleting shuts it for everybody and removes nothing; its keeper can bring it back", async () => {
  const id = (await ask("Mei", { do: "make", name: "A" })).made!, at = kbs.get(id)!;
  await ask("Mei", { do: "invite", id, person: "Ann", level: "editor" });
  writeFileSync(join(at.folder, "x"), "x");
  await opens(id, "Mei");
  const r = await ask("Mei", { do: "delete", id });
  expect([r.kbs.length, r.deleted.map((k) => k.name), await opens(id, "Mei"), await opens(id, "Ann"), f.processes.awake().length]).toEqual([1, ["A"], false, false, 0]);
  expect(existsSync(join(at.folder, "x"))).toBe(true);
  expect((await ask("Ann", { do: "bringBack", id })).error).toMatch(/no knowledge base here/);
  await ask("Mei", { do: "bringBack", id });
  expect([await opens(id, "Mei"), await opens(id, "Ann")]).toEqual([true, true]);
});

it("asked only by a browser that is signed in, from a page of this Qixi", async () => {
  const body = JSON.stringify({ do: "own" });
  expect((await http("/api/kbs")).status).toBe(403);
  for (const headers of [{}, { ...PAGE, origin: "https://evil.example" }, { origin: ORIGIN, "content-type": "text/plain" }] as Record<string, string>[]) expect((await http("/api/kbs", "Mei", { body, headers })).status).toBe(403);
  const { key } = store.addProgram("Mei", "Claude Code");
  expect((await http("/api/kbs", undefined, { body, headers: { "content-type": "application/json", authorization: `Bearer ${key}` } })).status).toBe(403);
  for (const b of ["", "null", "[]", "{", '{"do":"x"}', '{"do":"set","id":"shared"}', "x".repeat(5000)]) expect((await http("/api/kbs", "Mei", { body: b, headers: PAGE })).status, b).toBeGreaterThanOrEqual(400);
  expect(readdirSync(o.dir)).toEqual([]);
});

it("it is all there after a restart; the file names nobody and no folder", async () => {
  const id = (await ask("Mei", { do: "make", name: "A" })).made!;
  await ask("Mei", { do: "invite", id, person: "Ann", level: "viewer" });
  await f.close();
  await start();
  expect((await mine("Ann")).map((k) => k.id)).toEqual(["shared", id]);
  const text = readFileSync(join(o.config, "knowledge-bases.json"), "utf8");
  for (const x of [top, "Mei", "Ann"]) expect(text).not.toContain(x);
});

it("a server that goes back to one knowledge base lets nobody in who isn't in the shared one", async () => {
  const id = (await ask("Mei", { do: "make", name: "A" })).made!, r = await ask("Mei", { do: "invite", id, person: "Tom", level: "editor" });
  come(r.link);
  const one = new AccessStore(o.config), token = (p: string) => cookie[p]!.split("=")[1]!;
  expect(one.several).toBe(false);
  const level = (p: string): AccessLevel | undefined => one.byToken(token(p))?.level;
  expect([level("Tom"), level("Mei")]).toEqual([undefined, "editor"]);
  const bo = store.bring({ person: "Bo", by: { id: store.personId("Mei")!, name: "Mei" } });
  expect([one.look(bo.code), one.redeem(bo.code, "x")]).toEqual([undefined, undefined]);
});

it("letting anyone in is refused with several, and what was on before doesn't count", async () => {
  const one = new AccessStore(o.config), a = { service: "github", sub: "7", name: "stranger" } as const;
  one.letAnyoneIn({ level: "viewer", most: 5, by: "Ada" });
  expect([one.anyone()?.most, one.comesInAs(a)]).toEqual([5, "stranger"]);
  expect([store.anyone(), store.comesInAs(a), store.comeIn(a, "x")]).toEqual([undefined, undefined, undefined]);
  expect(() => store.letAnyoneIn({ level: "viewer", most: 5, by: "Ada" })).toThrow(/several knowledge bases/);
});

it("whoever brings others who bring others fills nothing for the rest, and an owner can say that only owners bring somebody", async () => {
  // Mei, then everybody she brought, and so on: as many as there may be through her, whoever of them made the link.
  let n = 0, last = "";
  const queue = ["Mei"], name = () => `p${[...String(n++).padStart(3, "0")].map((d) => "qwrtzuopkj"[+d]).join("x")}`;
  while (queue.length && n < 400) {
    const who = queue.shift()!, id = (await ask(who, { do: "make", name: "s" })).made!;
    for (let i = 0; i < 10; i++) {
      const r = await ask(who, { do: "invite", id, person: name(), level: "viewer" });
      if (r.link) (come(r.link), queue.push(r.link.person));
      else last = r.error!;
    }
  }
  expect([store.everybody().people.length, last]).toEqual([3 + 30, expect.stringMatching(/through the same person/)]);
  // Through many: room is kept for owners, in the list of people and of devices.
  for (let i = 0; store.everybody().people.length < 150; i++) signIn(store.invite({ person: `Known ${i}`, level: "viewer", by: "test" }).code);
  const annes = (await ask("Ann", { do: "make", name: "A" })).made!;
  expect((await ask("Ann", { do: "invite", id: annes, person: "Zoe", level: "viewer" })).error).toMatch(/is full/);
  cookie["Late"] = signIn(store.invite({ person: "Late", level: "viewer", by: "test" }).code);
  expect(await opens("shared", "Late")).toBe(true);

  store.removePerson("Known 0");
  store.removePerson("Late");
  store.setBringing(false);
  expect((await ask("Ann", { do: "invite", id: annes, person: "Zoe", level: "viewer" })).error).toMatch(/only its owners bring somebody new/);
  expect((await ask("Ann", { do: "invite", id: annes, person: "Mei", level: "viewer" })).error).toBeUndefined(); // here already
  const adas = (await ask("Ada", { do: "make", name: "A" })).made!;
  expect((await ask("Ada", { do: "invite", id: adas, person: "Zoe", level: "viewer" })).link).toBeDefined();
}, 60_000);

it("the devices of those one person brought don't fill the list either", async () => {
  const id = (await ask("Mei", { do: "make", name: "A" })).made!;
  for (const person of ["Tom", "Uli", "Vera", "Wim", "Xaver", "Yves"]) come((await ask("Mei", { do: "invite", id, person, level: "viewer" })).link);
  const add = () => { for (const p of ["Tom", "Uli", "Vera", "Wim", "Xaver", "Yves"]) for (let i = 0; i < 10; i++) store.addProgram(p, `x${i}`); };
  expect(add).toThrow(/came here through the same person/);
  expect(store.everybody().devices.length).toBe(3 + 60);
  store.addProgram("Mei", "mine");
});

it("a new browser in somebody's name is said in their other ones, and only those answer", async () => {
  const news = async (as: string) => (JSON.parse((await http("/api/kbs", as)).body) as KbsAnswer).newDevices ?? [];
  expect(await news("Mei")).toEqual([]);
  const link = () => signIn(store.invite({ person: "Mei", level: "editor", by: "Ada" }).code);
  cookie["Mei by Ada"] = link();
  const [d] = await news("Mei");
  expect(d).toMatchObject({ label: "A browser" });
  expect(await news("Mei by Ada")).toEqual([]); // it doesn't tell on itself, and can't answer for itself
  expect((await ask("Mei by Ada", { do: "device", id: d!.id, mine: true })).error).toMatch(/answered already/);
  expect((await ask("Ann", { do: "device", id: d!.id, mine: false })).error).toMatch(/answered already/);
  expect((await ask("Mei", { do: "device", id: d!.id, mine: false })).newDevices).toBeUndefined();
  expect([await opens("shared", "Mei by Ada"), await opens("shared", "Mei")]).toEqual([false, true]);
  cookie["Mei's phone"] = link();
  await ask("Mei", { do: "device", id: (await news("Mei"))[0]!.id, mine: true });
  expect([await news("Mei"), await opens("shared", "Mei's phone")]).toEqual([[], true]);
  // With one knowledge base nothing is noted.
  const one = new AccessStore(o.config);
  one.redeem(one.invite({ person: "Mei", level: "editor", by: "Ada" }).code, "x");
  expect(await news("Mei")).toEqual([]);
});

it("making one is answered at once, whatever other people's processes are doing", async () => {
  const id = (await ask("Mei", { do: "make", name: "A" })).made!;
  await opens(id, "Mei");
  kbs.change(id, (k) => void k.people.push({ id: store.personId("Ada")!, level: "viewer" })); // so that there is something to tell it
  hang = true;
  const began = performance.now(), r = await ask("Ann", { do: "make", name: "B" });
  expect([r.error, performance.now() - began < 1500]).toEqual([undefined, true]);
  expect([await opens(r.made!, "Ann"), performance.now() - began < 1500]).toEqual([true, true]);
});

it("the key a removed person kept in one that nobody opens any more is taken away, and nobody else's", async () => {
  const id = (await ask("Mei", { do: "own" })).made!, { config } = kbs.get(id)!, other = kbs.get("shared")!.config;
  const ids = Object.fromEntries(store.people().map((p) => [p.name, p.id]));
  for (const at of [config, other]) {
    const own = { model: "m", models: [], addedAt: "2026-01-01" };
    writeFileSync(join(at, "ai.json"), JSON.stringify({ schemaVersion: 1, off: false, models: [], keys: [], people: {}, who: { mei: ids["Mei"], ann: ids["Ann"] }, aside: [], choices: { mei: { choice: "none" }, ann: { choice: "none" } }, kept: {} }));
    writeFileSync(join(at, "ai-own-keys.json"), JSON.stringify({ schemaVersion: 1, keys: Object.fromEntries(["mei", "ann"].map((p) => [`${p}|anthropic`, { addedAt: own.addedAt, sealed: "plain", data: JSON.stringify({ key: `secret-${p}` }) }])) }));
  }
  const kept = (at: string) => ["mei", "ann"].filter((p) => readFileSync(join(at, "ai-own-keys.json"), "utf8").includes(`secret-${p}`));
  await f.look();
  expect([kept(config), kept(other)]).toEqual([["mei", "ann"], ["mei", "ann"]]);
  store.removePerson("Mei");
  for (let i = 0; i < 100 && kept(config).length + kept(other).length > 2; i++) await new Promise((r) => setTimeout(r, 50));
  expect([kept(config), kept(other)]).toEqual([["ann"], ["ann"]]);
}, 30_000);

it("one person can't fill the server's lists", async () => {
  const id = (await ask("Mei", { do: "make", name: "A" })).made!;
  for (let i = 0; i < 10; i++) expect((await ask("Mei", { do: "invite", id, person: `New ${"abcdefghjk"[i]}x`, level: "viewer" })).error).toBeUndefined();
  expect((await ask("Mei", { do: "invite", id, person: "One more", level: "viewer" })).error).toMatch(/haven't come yet/);
  await ask("Mei", { do: "takeOut", id, person: "New ax" }); // taken back: off the server, and there is room again
  expect(store.everybody().people.some((p) => p.name === "New ax")).toBe(false);
  expect((await ask("Mei", { do: "invite", id, person: "One more", level: "viewer" })).error).toBeUndefined();
  for (let i = 1; i < 10; i++) await ask("Mei", { do: "make", name: `N${i}` });
  expect((await ask("Mei", { do: "make", name: "too many" })).error).toMatch(/delete one first/);
});
