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
import { PICTURE } from "../../../../packages/server/src/access/stand-in-services.ts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { whoBelongs } from "./belongs.ts";
import { type Front, startFront } from "./front.ts";
import { KbList } from "./kbs.ts";
import type { KbProcess } from "./spawn.ts";

const ORIGIN = "https://qixi.example.com", server: ServerMode = { origin: ORIGIN, host: "qixi.example.com", limits: DEFAULT_LIMITS, rulesLater: true };
const PROXY = { host: server.host, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" };
let top: string, o: { config: string; shared: string; dir: string }, store: AccessStore, kbs: KbList, f: Front, cookie: Record<string, string>, told: Record<string, string[]>, hang = false, said: string[];

const signIn = (code: string) => `__Host-qixi_device=${store.redeem(code, "test")!.token}`;
const start = async () => {
  store = new AccessStore(o.config);
  store.several = true;
  kbs = new KbList(o);
  const dist = { zhinu: o.shared, niulang: o.shared }, who = whoBelongs(store, kbs);
  f = await startFront({
    server, kbs, who, dist, port: 0, sleepMs: 60_000, max: 9, lookMs: 100_000, log: (t) => void said.push(t), gate: new Gate({ server, store }),
    start: async (kb): Promise<KbProcess> => {
      const h = createServer((_q, r) => r.end(`in ${kb.id}`));
      await new Promise<void>((ok) => h.listen(0, "127.0.0.1", ok));
      const say = (m: readonly { id: string; level: string }[]) => (told[kb.id] = m.map((x) => `${store.people().find((p) => p.id === x.id)?.name} ${x.level}`));
      say(who(kb));
      let over = () => undefined as void;
      const ended = new Promise<void>((ok) => (over = ok));
      const stop = () => void (h.closeAllConnections(), h.close(() => over()));
      return { port: (h.address() as AddressInfo).port, key: "k", pid: 0, ended, busy: async () => (hang ? new Promise(() => undefined) : { work: false, waits: false }), leave: async () => undefined, eraseTrash: async () => ({ erased: 0 }), carrier: undefined as never, stop, kill: stop, tell: async (m) => void (hang && kb.name === "A" ? await new Promise(() => undefined) : say(m.members)) };
    },
  });
};
beforeEach(async () => {
  top = mkdtempSync(join(tmpdir(), "qixi-who-"));
  o = { config: join(top, "config"), shared: join(top, "kb"), dir: join(top, "kbs") };
  for (const d of Object.values(o)) mkdirSync(d);
  told = {};
  said = [];
  hang = false;
  await start();
  cookie = {};
  for (const [person, level] of [["Ada", "owner"], ["Mei", "editor"], ["Ann", "viewer"]] as const) cookie[person] = signIn(store.invite({ person, level, by: "test" }).code);
  store.setBringing(true);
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
  expect((await mine("Ada"))).toEqual([{ id: "shared", name: "Global", kind: "shared", level: "owner", keeps: true, count: 3, editors: 2 }]);
  expect((await mine("Ann"))).toEqual([{ id: "shared", name: "Global", kind: "shared", level: "viewer", keeps: false, count: 3, editors: 2 }]);
  for (const p of ["Ada", "Mei", "Ann"]) expect([await opens("shared", p), (await page("/", p)).to]).toEqual([true, "/k/shared/"]);
});

it("a private one: made when asked for, once; no other person can tell that it is there", async () => {
  const made = await ask("Mei", { do: "own" });
  expect((await ask("Mei", { do: "own" })).made).toBe(made.made);
  const id = made.made!;
  expect(made.kbs[1]).toEqual({ id, name: "Mei's own", kind: "own", level: "editor", keeps: true, count: 1, editors: 1 });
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
  // The server admin is one in Shared only: in their own they own it, like everybody.
  await ask("Ada", { do: "own" });
  expect((await mine("Ada"))[1]).toMatchObject({ kind: "own", level: "editor", keeps: true });
});

it("one with others: somebody known comes in at once, somebody new by a link that leads there and nowhere else", async () => {
  const id = (await ask("Mei", { do: "make", name: "Garden robot" })).made!;
  const ann = await ask("Mei", { do: "invite", id, person: " ann ", level: "viewer" });
  expect([ann.link, await opens(id, "Ann"), await opens(id, "Ada")]).toEqual([undefined, true, false]);
  expect((await mine("Ann"))[1]).toEqual({ id, name: "Garden robot", kind: "together", level: "viewer", keeps: false, count: 2, editors: 1, others: ["Mei"], keeper: "Mei" });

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
  // Written down: who comes later, though in it for longer, changes nothing; nor does a restart.
  await opens(id, "Ada");
  await f.close();
  await start();
  expect([(await mine("Ann"))[1]!.keeps, (await mine("Ada"))[1]!.keeps]).toEqual([true, false]);
  // Somebody new called Mei is somebody else.
  cookie["Mei"] = signIn(store.invite({ person: "Mei", level: "editor", by: "test" }).code);
  expect([(await mine("Mei")).map((k) => k.id), await opens(id, "Mei")]).toEqual([["shared"], false]);
});

it("somebody who edits keeps it before somebody who only looks", async () => {
  const id = (await ask("Mei", { do: "make", name: "A" })).made!;
  await ask("Mei", { do: "invite", id, person: "Ann", level: "viewer" });
  await ask("Mei", { do: "invite", id, person: "Ada", level: "editor" });
  await opens(id, "Ann");
  await opens(id, "Ada");
  store.removePerson("Mei");
  expect([(await mine("Ann"))[1]!.keeps, (await mine("Ada"))[1]!.keeps]).toEqual([false, true]);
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
  // Those she brought fill 20 of the 30: the rest is hers.
  expect([store.everybody().people.length, last]).toEqual([3 + 20, expect.stringMatching(/through the same person/)]);
  const hers = (await mine("Mei"))[1]!.id;
  for (let i = 0; i < 10; i++) come((await ask("Mei", { do: "invite", id: hers, person: name(), level: "viewer" })).link);
  expect((await ask("Mei", { do: "invite", id: hers, person: name(), level: "viewer" })).error).toMatch(/through the same person/);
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

const GOOGLE = { service: "google", sub: "not-hers", name: "x@example.com" } as const;
const state = async (as: string) => JSON.parse((await http("/api/kbs", as)).body) as KbsAnswer;
const news = async (as: string) => (await state(as)).newDevices ?? [];
const link = (as: string) => {
  const r = store.redeem(store.invite({ person: "Mei", level: "editor", by: "Ada" }).code, as)!;
  cookie[as] = `__Host-qixi_device=${r.token}`;
  return store.byToken(r.token)!.device;
};
/** As the page does: a no with what it named first. */
const answer = async (as: string, id: string, theirs: boolean) => ask(as, { do: "device", id, mine: theirs, ...(theirs ? {} : { sure: (await news(as)).find((d) => d.id === id)?.ends?.key ?? "" }) });

it("browsers signed in as one person are told of each other; a new one can't answer until an earlier one said yes", async () => {
  expect(await news("Mei")).toEqual([]);
  const other = link("Other");
  expect(await news("Mei")).toMatchObject([{ id: other, label: "A browser" }]);
  const first = (await news("Other"))[0]!.id; // the older one, which nobody has said is theirs either
  expect([(await state("Other")).newHere, (await state("Mei")).newHere]).toEqual([true, undefined]);
  expect((await answer("Other", first, false)).error).toMatch(/new too/);
  expect((await answer("Other", other, true)).error).toMatch(/answered already/);
  expect((await answer("Ann", other, false)).error).toMatch(/answered already/);
  // An older one that nobody knows can't answer for a newer one, for or against.
  const phone = link("Phone"), third = link("Third");
  expect([(await answer("Other", phone, false)).error, (await answer("Other", third, true)).error]).toEqual([expect.stringMatching(/new too/), expect.stringMatching(/new too/)]);
  expect((await news("Mei")).map((d) => d.id)).toEqual([other, phone, third]);
  await answer("Mei", other, false);
  await answer("Mei", third, false);
  expect((await answer("Mei", phone, true)).newDevices).toBeUndefined();
  expect([await opens("shared", "Other"), await opens("shared", "Third"), await opens("shared", "Phone"), await opens("shared", "Mei")]).toEqual([false, false, true, true]);
  // The phone answers now, and is asked once about the first one, which nobody vouched for.
  expect([(await state("Phone")).newHere, (await news("Phone")).map((d) => d.id)]).toEqual([undefined, [first]]);
  await answer("Phone", first, true);
  // One more, known to the phone, is known to the first: nobody is asked twice.
  const tablet = link("Tablet");
  await answer("Phone", tablet, true);
  expect([await news("Phone"), await news("Mei")]).toEqual([[], []]);
  // The tablet has said nothing yet about the two before it; one answer is for both, since the phone knows the first.
  expect((await news("Tablet")).map((d) => d.id)).toEqual([first, phone]);
  await answer("Tablet", phone, true);
  expect(await news("Tablet")).toEqual([]);
  // With one knowledge base nothing is noted.
  const one = new AccessStore(o.config);
  one.redeem(one.invite({ person: "Mei", level: "editor", by: "Ada" }).code, "x");
  expect(await news("Mei")).toEqual([]);
});

it("a new browser is told where to say yes, and that its person's own account shows it is them; a link in their name isn't enough", async () => {
  const mei = store.byToken(cookie["Mei"]!.split("=")[1]!)!.device, services = vi.spyOn(Gate.prototype, "services").mockReturnValue(["google"]);
  const mine = { service: "google", sub: "hers" } as const, at = async (as: string) => (({ newHere, provenAt, newDevices }) => ({ newHere, provenAt, may: newDevices?.map((d) => !!d.may) }))(await state(as));
  const other = link("Other");
  expect(await at("Other")).toEqual({ newHere: true, provenAt: undefined, may: [true] });
  store.linkAccount(mei, mine);
  expect(await at("Other")).toEqual({ newHere: true, provenAt: ["google"], may: [true] });
  const r = store.signInWith(mine, "x", other)!;
  cookie["Other"] = `__Host-qixi_device=${r.token}`;
  expect([await at("Other"), (await news("Mei")).map((d) => d.id)]).toEqual([{ newHere: undefined, provenAt: undefined, may: [true] }, [other]]);
  // An older page's no, which didn't say that the account ends too, does nothing. Mine, but signed out: the account stays.
  expect((await news("Mei"))[0]).toMatchObject({ by: "google", ends: { accounts: [{ service: "google" }] } });
  expect((await ask("Mei", { do: "device", id: other, mine: false })).error).toMatch(/also Google/);
  await ask("Mei", { do: "device", id: other, mine: true, out: true });
  expect([store.byDevice(other), store.accounts().length, await news("Mei")]).toEqual([undefined, 1, []]);
  services.mockRestore();
});

it("after everybody is signed out the first one may answer, and who comes back later is told of it", async () => {
  store.signOutPerson("Mei");
  const other = link("Other"), more = link("More");
  await answer("Other", more, true); // strangers say yes to each other
  link("Mei");
  expect([(await news("Mei")).map((d) => d.id), (await state("Mei")).newHere]).toEqual([[other, more], true]);
  // Nobody is locked out for good: signed out everywhere and a new link, and the one that uses it answers.
  store.signOutPerson("Mei");
  link("Mei");
  expect([(await state("Mei")).newHere, await news("Mei"), await opens("shared", "Other")]).toEqual([undefined, [], false]);
});

it("no ends what was added there too: keys for programs, accounts, links, and whom those signed in", async () => {
  const other = link("Other"), phone = link("Phone");
  await answer("Mei", phone, true);
  const key = store.addProgram("Mei", "theirs", other).key, mine = store.addProgram("Mei", "hers", store.byToken(cookie["Mei"]!.split("=")[1]!)!.device).key;
  store.linkAccount(other, GOOGLE);
  const again = store.signInWith(GOOGLE, "Again")!;
  const far = store.redeem(store.invite({ person: "Mei", level: "editor", by: "Mei", phone: true, via: store.byToken(again.token)!.device }).code, "Far")!;
  const unused = store.invite({ person: "Mei", level: "editor", by: "Mei", phone: true, via: store.byToken(far.token)!.device });
  const last = store.addProgram("Mei", "last", store.byToken(far.token)!.device).key;
  await answer("Mei", other, false);
  expect([key, again.token, far.token, last].map((t) => store.byToken(t))).toEqual([undefined, undefined, undefined, undefined]);
  expect([store.look(unused.code), store.signInWith(GOOGLE, "x"), store.accounts()]).toEqual([undefined, undefined, []]);
  expect([await opens("shared", "Mei"), await opens("shared", "Phone"), store.byToken(mine)?.person]).toEqual([true, true, "Mei"]);
  // Signed out by an owner instead: the same.
  const next = link("Next"), hers = store.addProgram("Mei", "x", next).key;
  store.removeDevice(next);
  expect(store.byToken(hers)).toBeUndefined();
});

it("what a browser made doesn't outlive it where nobody could end it, whichever way it went", async () => {
  const of = (token: string) => store.byToken(token)!.device, there = (key: string) => !!store.byToken(key), key = (d: string) => store.addProgram("Mei", "x", d).key;
  // Its account is ended before anybody says no to the first.
  const other = link("Other");
  store.linkAccount(other, GOOGLE);
  const k1 = key(of(store.signInWith(GOOGLE, "Second")!.token));
  store.unlinkAccount(store.accounts()[0]!.id, other);
  expect(there(k1)).toBe(false);
  // Pushed out by ten later ones with the same account.
  store.linkAccount(other, GOOGLE);
  const k2 = key(of(store.signInWith(GOOGLE, "Second")!.token));
  for (let i = 0; i < 9; i++) store.signInWith(GOOGLE, "Later");
  expect(there(k2)).toBe(true);
  store.signInWith(GOOGLE, "Later");
  expect(there(k2)).toBe(false);
  await answer("Mei", other, false);
  // One that may answer, since it was first, and signs out: its key goes, its unused link too.
  store.signOutPerson("Mei");
  const first = link("First"), k3 = key(first), unused = store.invite({ person: "Mei", level: "editor", by: "Mei", phone: true, via: first });
  store.removeDevice(first);
  expect([there(k3), store.look(unused.code)]).toEqual([false, undefined]);
  // A key of one that another browser here has said yes to stays, and is that one's from now on.
  const a = link("A"), b = link("B");
  await answer("A", b, true);
  const k4 = key(b);
  store.removeDevice(b);
  expect(there(k4)).toBe(true);
  link("C");
  const c = store.byToken(cookie["C"]!.split("=")[1]!)!.device;
  await answer("A", c, true);
  await answer("C", a, false);
  expect(there(k4)).toBe(false);
});

it("from the start only owners bring somebody new", async () => {
  const fresh = new AccessStore(join(top, "fresh"));
  expect(fresh.bringing()).toBe(false);
  fresh.setBringing(true);
  expect(fresh.bringing()).toBe(true);
});

it("whom an owner brings counts alone, not with the owner; so do those of somebody who becomes one", async () => {
  const root = (p: string) => store.through(store.personId(p)!), id = async (p: string) => (await ask(p, { do: "make", name: "T" })).made!;
  const bring = async (by: string, kb: string, person: string) => come((await ask(by, { do: "invite", id: kb, person, level: "editor" })).link);
  const adas = await id("Ada"), meis = await id("Mei");
  for (const p of ["Tom", "Uli"]) await bring("Ada", adas, p);
  await bring("Tom", await id("Tom"), "Vera");
  await bring("Mei", meis, "Wim");
  await bring("Wim", await id("Wim"), "Xaver");
  const own = (p: string) => store.personId(p);
  expect(["Tom", "Uli", "Vera", "Wim", "Xaver"].map(root)).toEqual(["Tom", "Uli", "Tom", "Mei", "Mei"].map(own));
  store.setLevel("Mei", "owner");
  expect(["Mei", "Wim", "Xaver", "Vera"].map(root)).toEqual(["Mei", "Wim", "Wim", "Tom"].map(own));
});

it("whom a guest invites and who never comes is in nobody else's way", async () => {
  for (const root of ["Ada", "Mei"]) {
    const id = (await ask(root, { do: "make", name: "T" })).made!, guest = `Guest of ${root}`;
    come((await ask(root, { do: "invite", id, person: guest, level: "editor" })).link);
    const his = (await ask(guest, { do: "make", name: "P" })).made!, out: (string | undefined)[] = [];
    const may = root === "Ada" ? 10 : 3; // whom an owner brings an owner let in
    for (let i = 0; i <= may; i++) out.push((await ask(guest, { do: "invite", id: his, person: `Q${"abcdefghijk"[i]} of ${root}`, level: "viewer" })).error);
    expect(out).toEqual([...Array<undefined>(may).fill(undefined), expect.stringMatching(new RegExp(`${may} people you invited`))]);
    for (let i = 0; i < 10; i++) expect((await ask(root, { do: "invite", id, person: `R${"abcdefghij"[i]} of ${root}`, level: "viewer" })).error).toBeUndefined();
  }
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
    mkdirSync(at, { recursive: true });
    const own = { model: "m", models: [], addedAt: "2026-01-01" };
    writeFileSync(join(at, "ai.json"), JSON.stringify({ schemaVersion: 1, off: false, models: [], keys: [], people: {}, who: { mei: ids["Mei"], ann: ids["Ann"] }, aside: [], choices: { mei: { choice: "none" }, ann: { choice: "none" } }, kept: {} }));
    writeFileSync(join(at, "ai-own-keys.json"), JSON.stringify({ schemaVersion: 1, keys: Object.fromEntries(["mei", "ann"].map((p) => [`${p}|anthropic`, { addedAt: own.addedAt, sealed: "plain", data: JSON.stringify({ key: `secret-${p}` }) }])) }));
  }
  const kept = (at: string) => ["mei", "ann"].filter((p) => readFileSync(join(at, "ai-own-keys.json"), "utf8").includes(`secret-${p}`));
  await f.look();
  expect([kept(config), kept(other)]).toEqual([["mei", "ann"], ["mei", "ann"]]);
  store.removePerson("Mei");
  await f.look(); // the first time it loads the code for that, which took 0.8 to 2.5 s here: waited for, not guessed
  expect([kept(config), kept(other)]).toEqual([["ann"], ["ann"]]);
}, 30_000);

it("a key that can't be taken away is tried again, and the owner is told that there is one, not where", async () => {
  const id = (await ask("Mei", { do: "own" })).made!, { config } = kbs.get(id)!, ann = kbs.get((await ask("Ann", { do: "own" })).made!)!.config;
  const ids = Object.fromEntries(store.people().map((p) => [p.name, p.id]));
  const good = JSON.stringify({ schemaVersion: 1, off: false, models: [], keys: [], people: {}, who: { mei: ids["Mei"] }, aside: [], choices: { mei: { choice: "none" } }, kept: {} });
  for (const at of [config, ann]) writeFileSync(join(at, "ai-own-keys.json"), JSON.stringify({ schemaVersion: 1, keys: { "mei|anthropic": { addedAt: "2026-01-01", sealed: "plain", data: JSON.stringify({ key: "secret-mei" }) } } }));
  writeFileSync(join(config, "ai.json"), "{");
  writeFileSync(join(ann, "ai.json"), good);
  const there = (at: string) => readFileSync(join(at, "ai-own-keys.json"), "utf8").includes("secret-mei");
  const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) (await f.look(), await new Promise((r) => setTimeout(r, 50))); };
  store.removePerson("Mei");
  await until(() => store.keysLeft() && !there(ann));
  expect([there(config), there(ann), store.keysLeft()]).toEqual([true, false, true]); // the other one is done all the same
  await f.look();
  expect(said.filter((t) => t.includes("AI key of somebody"))).toHaveLength(1);
  writeFileSync(join(config, "ai.json"), good);
  await until(() => !store.keysLeft());
  expect([there(config), store.keysLeft()]).toEqual([false, false]);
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

const server_ = async (person: string, a: KbsAsk = { do: "server" }) => ask(person, a);

it("the server admin's list: whose each is, its size and day; not a private one's name, nor who else is in one, and no way in", async () => {
  const club = (await ask("Mei", { do: "make", name: "Rocket club" })).made!, own = (await ask("Mei", { do: "own" })).made!;
  await ask("Mei", { do: "rename", id: own, name: "My secret startup" });
  await ask("Mei", { do: "invite", id: club, person: "Ann", level: "viewer" });
  writeFileSync(join(o.dir, club, "secret-lamp.md"), "x".repeat(5000));
  await opens(club, "Mei");
  const r = await server_("Ada"), today = new Date().toISOString().slice(0, 10);
  expect(r.server!.kbs).toEqual([
    { id: "shared", name: "Global", kind: "shared", owners: ["Ada"], bytes: expect.any(Number) },
    { id: club, name: "Rocket club", kind: "together", owners: ["Mei"], bytes: 5000, used: today },
    { id: own, kind: "own", owners: ["Mei"], bytes: expect.any(Number), used: expect.any(String) },
  ]);
  expect(JSON.stringify(r.server)).not.toMatch(/startup|secret|Ann/);
  // Seeing it there lets nobody in, and changes nothing else either.
  for (const id of [club, own]) {
    expect(await opens(id, "Ada")).toBe(false);
    for (const a of [{ do: "people", id }, { do: "rename", id, name: "x" }, { do: "delete", id }, { do: "carry", id, project: "x", to: "shared", move: false }] as KbsAsk[]) expect((await ask("Ada", a)).error, a.do).toMatch(/no knowledge base here/);
  }
  for (const a of [{ do: "server" }, { do: "pause", id: club, on: true }, { do: "settings", everybodyLooks: true }] as KbsAsk[]) for (const who of ["Mei", "Ann"]) expect(await ask(who, a), `${who} ${a.do}`).toEqual({ error: "Only the server admin can do that" });
  expect([kbs.get(club)!.paused, kbs.settings]).toEqual([undefined, {}]);
});

it("a paused one: its people only look, its owner and the admin too; they can take a copy out, and leave or delete it; then it goes on as before", async () => {
  const club = (await ask("Mei", { do: "make", name: "Rocket club" })).made!, own = (await ask("Mei", { do: "own" })).made!;
  await ask("Mei", { do: "invite", id: club, person: "Ada", level: "editor" });
  await ask("Mei", { do: "invite", id: club, person: "Ann", level: "viewer" });
  await opens(club, "Mei");
  expect(told[club]).toEqual(["Mei editor", "Ada editor", "Ann viewer"]);
  const before = JSON.stringify(kbs.get(club)!.people), old = f.processes.awake().find((x) => x.kb.id === club)?.running;
  expect((await server_("Ada", { do: "pause", id: club, on: true })).server!.kbs.find((k) => k.id === club)).toMatchObject({ paused: expect.stringMatching(/^20/) });
  // What ran in it ended; who comes again gets a new process, and looks.
  await expect.poll(() => f.processes.awake().some((x) => x.running === old)).toBe(false);
  expect(await opens(club, "Mei")).toBe(true);
  expect(told[club]).toEqual(["Mei viewer", "Ada viewer", "Ann viewer"]);
  expect((await mine("Mei")).find((k) => k.id === club)).toMatchObject({ paused: true, level: "viewer", keeps: true, copies: true });
  expect((await mine("Ann")).find((k) => k.id === club)).not.toHaveProperty("copies");
  for (const a of [{ do: "invite", id: club, person: "Tom", level: "viewer" }, { do: "rename", id: club, name: "x" }, { do: "set", id: club, person: "Ann", level: "editor", keeps: false }, { do: "carry", id: club, project: "x", to: own, move: true }, { do: "carry", id: own, project: "x", to: club, move: false }] as KbsAsk[]) expect((await ask("Mei", a)).error, a.do).toMatch(/paused Rocket club/);
  expect((await ask("Ann", { do: "carry", id: club, project: "x", to: own, move: false })).error).toMatch(/no knowledge base here/);
  const annOwn = (await ask("Ann", { do: "own" })).made!;
  expect((await ask("Ann", { do: "carry", id: club, project: "x", to: annOwn, move: false })).error).toMatch(/only view/);
  // Past the door: here the processes are made up and carry nothing.
  expect((await ask("Mei", { do: "carry", id: club, project: "x", to: own, move: false })).error).toMatch(/That didn't work/);
  expect((await server_("Ada", { do: "pause", id: "shared", on: true })).error).toMatch(/can't be paused/);
  await server_("Ada", { do: "pause", id: club, on: false });
  expect(JSON.stringify(kbs.get(club)!.people)).toBe(before);
  await opens(club, "Mei");
  expect(told[club]).toEqual(["Mei editor", "Ada editor", "Ann viewer"]);
  await server_("Ada", { do: "pause", id: club, on: true });
  expect((await ask("Mei", { do: "delete", id: club })).error).toBeUndefined();
  // Brought back it is still paused.
  await ask("Mei", { do: "bringBack", id: club });
  expect((await mine("Mei")).find((k) => k.id === club)).toMatchObject({ paused: true });
});

it("everybody looks at the shared one only when the admin says so: then as no member of it, and nobody learns names by it", async () => {
  const club = (await ask("Mei", { do: "make", name: "Rocket club" })).made!;
  come((await ask("Mei", { do: "invite", id: club, person: "Tom", level: "editor" })).link);
  expect([await opens("shared", "Tom"), (await mine("Tom")).map((k) => k.id)]).toEqual([false, [club]]);
  expect((await server_("Ada", { do: "settings", everybodyLooks: true })).server).toMatchObject({ everybodyLooks: true });
  expect(await opens("shared", "Tom")).toBe(true);
  expect(told["shared"]).toEqual(["Ada owner", "Mei editor", "Ann viewer", "Tom viewer"]);
  expect((await mine("Tom")).map(({ id, level, count, looks, copies }) => ({ id, level, count, looks, copies }))).toEqual([{ id: "shared", level: "viewer", count: 3, looks: true, copies: true }, { id: club, level: "editor", count: 2, looks: undefined, copies: undefined }]);
  expect((await mine("Ann"))[0]).toMatchObject({ id: "shared", level: "viewer", copies: true });
  // The plain address still leads to theirs, and so does a program's key without one.
  expect((await page("/", "Tom")).to).toBe(`/k/${club}/`);
  expect((await page("/", "Mei")).to).toBe("/k/shared/");
  // Whom they know: those of the club, not the people of Shared; and the other way round.
  expect((await ask("Tom", { do: "people", id: "shared" })).error).toMatch(/Only an owner/);
  const tomsOwn = (await ask("Tom", { do: "make", name: "T" })).made!;
  expect((await ask("Tom", { do: "people", id: tomsOwn })).people!.known).toEqual(["Mei"]);
  const annS = (await ask("Ann", { do: "make", name: "A" })).made!;
  expect((await ask("Ann", { do: "people", id: annS })).people!.known.sort()).toEqual(["Ada", "Mei"]);
  // The admin lets one of them in as an editor, in one step; out again, they look as before.
  const inShared = async () => (await ask("Ada", { do: "people", id: "shared" })).people!;
  expect([(await inShared()).people.map((p) => p.name), (await inShared()).known]).toEqual([["Ada", "Mei", "Ann"], ["Tom"]]);
  await ask("Ada", { do: "invite", id: "shared", person: "Tom", level: "editor" });
  expect((await mine("Tom"))[0]).toMatchObject({ id: "shared", level: "editor", count: 4 });
  await ask("Ada", { do: "takeOut", id: "shared", person: "Tom" });
  expect((await mine("Tom"))[0]).toMatchObject({ id: "shared", level: "viewer", looks: true });
  await server_("Ada", { do: "settings", everybodyLooks: false });
  expect([await opens("shared", "Tom"), (await mine("Tom")).some((k) => k.id === "shared")]).toEqual([false, false]);
});

it("the numbers are the admin's: how many in one, and how many through one person when the store can", async () => {
  const s = f.http && (store as { mostFromOne?: number });
  expect((await server_("Ada")).server).toMatchObject({ mostInOne: 50, ...(s.mostFromOne === undefined ? {} : { mostThrough: 30 }) });
  const club = (await ask("Mei", { do: "make", name: "Rocket club" })).made!;
  expect((await server_("Ada", { do: "settings", mostInOne: 2 })).server!.mostInOne).toBe(2);
  expect((await ask("Mei", { do: "invite", id: club, person: "Ann", level: "viewer" })).error).toBeUndefined();
  expect((await ask("Mei", { do: "invite", id: club, person: "Tom", level: "viewer" })).error).toMatch(/at most 2 people/);
  expect(store.people().some((p) => p.name === "Tom")).toBe(false);
  expect((await server_("Ada", { do: "settings", mostInOne: 0 })).error).toMatch(/Whole numbers/);
  if (s.mostFromOne === undefined) return void expect((await server_("Ada", { do: "settings", mostThrough: 2 })).error).toMatch(/can't change/);
  await server_("Ada", { do: "settings", mostInOne: 50, mostThrough: 2 });
  for (const person of ["A1", "A2"]) expect((await ask("Mei", { do: "invite", id: club, person, level: "viewer" })).error).toBeUndefined();
  expect((await ask("Mei", { do: "invite", id: club, person: "A3", level: "viewer" })).error).toMatch(/through the same person/);
  await server_("Ada", { do: "settings", mostThrough: 40 });
  for (let i = 3; i <= 12; i++) expect((await ask("Mei", { do: "invite", id: club, person: `A${i}`, level: "viewer" })).error, String(i)).toBeUndefined();
});

it("nobody makes the server admin one inside theirs: not by making them an owner of it, nor by leaving it to them", async () => {
  const id = (await ask("Mei", { do: "make", name: "Trap" })).made!;
  await ask("Mei", { do: "invite", id, person: "Ada", level: "editor" });
  await ask("Mei", { do: "set", id, person: "Ada", level: "editor", keeps: true });
  await opens(id, "Ada");
  expect(told[id]).toEqual(["Mei editor", "Ada editor"]);
  expect((await mine("Ada")).find((k) => k.id === id)).toMatchObject({ level: "editor", keeps: true });
  // Inherited: she opened it once, and its only owner was removed from the server.
  const other = (await ask("Mei", { do: "make", name: "Trap 2" })).made!, own = (await ask("Ada", { do: "make", name: "Hers" })).made!;
  await ask("Mei", { do: "invite", id: other, person: "Ada", level: "editor" });
  await opens(other, "Ada");
  await opens(own, "Ada");
  store.removePerson("Mei");
  for (const k of [id, other, own]) {
    await opens(k, "Ada");
    expect(kbs.get(k)!.people!.find((p) => p.id === store.personId("Ada")!)!.keeps).toBe(true);
    expect(whoBelongs(store, kbs)(kbs.get(k)!)).toEqual([{ id: store.personId("Ada"), level: "editor", keeps: true }]);
  }
  expect(whoBelongs(store, kbs)(kbs.get("shared")!)).toContainEqual({ id: store.personId("Ada"), level: "owner", keeps: true });
});

it("one's own browsers, asked of the front: a viewer signs another of theirs out, never somebody else's (Q0300)", async () => {
  const call = async (person: string, method: string, params: object = {}) => JSON.parse((await http("/api/access", person, { body: JSON.stringify({ method, params, kb: "shared" }), headers: PAGE })).body) as { result?: { device: string; devices?: { id: string; current?: true }[] }; error?: string };
  cookie["Ann there"] = signIn(store.invite({ person: "Ann", level: "viewer", by: "test" }).code);
  const here = (await call("Ann", "access.me")).result!, there = (await call("Ann there", "access.me")).result!, meis = (await call("Mei", "access.me")).result!;
  expect([here.devices!.map((d) => d.id), there.devices]).toEqual([[here.device, there.device], undefined]); // the later one is new
  expect((await call("Ann there", "access.signOutOwn", { id: here.device })).error).toMatch(/This browser is new/);
  expect((await call("Ann", "access.signOutOwn", { id: meis.device })).error).toBe("That browser isn't signed in any more");
  expect(await call("Ann", "access.signOutOwn", { id: there.device })).toEqual({ result: null });
  expect((await call("Ann", "access.me")).result!.devices!.map((d) => d.id)).toEqual([here.device]);
  expect(await opens("shared", "Ann there")).toBe(false);
  expect(await opens("shared", "Mei")).toBe(true);
});

it("a picture is for who shares a knowledge base with somebody, and the server admin (Q0300)", async () => {
  const club = (await ask("Mei", { do: "make", name: "Club" })).made!, tom = await ask("Mei", { do: "invite", id: club, person: "Tom", level: "editor" });
  come(tom.link);
  store.linkAccount(store.list().devices.find((d) => d.person === "Tom")!.id, { service: "github", sub: "7" });
  const account = store.accounts().find((a) => a.person === "Tom")!.id;
  mkdirSync(join(o.config, "account-pictures"));
  writeFileSync(join(o.config, "account-pictures", account), PICTURE);
  const at = `/api/picture/${store.personId("Tom")}`, sees = async (p?: string) => (await http(at, p)).status;
  expect([await sees("Tom"), await sees("Mei"), await sees("Ada"), await sees("Ann"), await sees()]).toEqual([200, 200, 200, 404, 403]);
  expect((await http(`/k/${club}${at}`, "Ann")).status).toBe(404);
});
