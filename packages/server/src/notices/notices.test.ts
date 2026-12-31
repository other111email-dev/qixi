/** Notifications (Q0260): who gets one, where it may be sent, when it ends; no real push service is asked. */
import { createECDH, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { AccessStore } from "../access/store.ts";
import { isRefused } from "../ai/address.ts";
import { goodEndpoint, HOLD_MS, MOST_A_MINUTE, MOST_ASKS, MOST_CALLS, MOST_CHANGES, MOST_OF_A_CALLER, MOST_PLACES, Notices } from "./notices.ts";
import { answersTold } from "./answer-news.ts";
import type { NoticesMine, NoticesNews } from "@zhinu/core";

let dir: string, store: AccessStore, now: number, sent: { url: string; init: RequestInit }[], status: number, notices: Notices;
const stay = () => new AbortController().signal;
const to = (n: number | string = 1) => {
  const e = createECDH("prime256v1");
  e.generateKeys();
  return { endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, p256dh: e.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") };
};
/** Somebody signed in; answers their id and their browser's. */
const signIn = (name: string) => {
  const r = store.redeem(store.invite({ person: name, level: "editor", by: "test" }).code, "Mozilla/5.0 (Linux; Android 15) Chrome/140")!;
  return { id: store.personId(name)!, device: store.byToken(r.token)!.device };
};
const on = (device: string, n?: number | string) => notices.ask(device, { do: "on", way: "web", to: to(n) });
const tick = () => new Promise((r) => setTimeout(r, 5));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "qixi-notices-"));
  store = new AccessStore(dir);
  now = Date.parse("2026-12-29T12:00:00Z");
  sent = [];
  status = 201;
  notices = new Notices({ dir, store, origin: "https://qixi.test", now: () => now, againMs: 1, fetch: (async (url: string, init: RequestInit) => (sent.push({ url, init }), new Response(null, { status }))) as typeof fetch });
});

it("only https to a browser maker's push service, at the usual port", () => {
  for (const bad of ["http://push.example.net/x", "https://127.0.0.1/x", "https://10.0.0.4/x", "https://172.16.0.1/x", "https://169.254.0.4/x", "https://[::1]/x", "https://localhost/x", "https://printer/x", "https://printer.local/x", "https://a.localhost/x", "https://nas.home.arpa/x", "https://metadata.google.internal/x", "https://push.example.net:8443/x", "https://a:b@push.example.net/x", "https://push.example.net/x#y", "https://2130706433/x", "https://0x7f.1/x", "file:///etc/passwd", "", 3, `https://push.example.net/${"x".repeat(1000)}`]) expect(goodEndpoint(bad), String(bad)).toBe(false);
  for (const good of ["https://fcm.googleapis.com/fcm/send/abc:def", "https://updates.push.services.mozilla.com/wpush/v2/gAAA", "https://web.push.apple.com/QGu", "https://wns2-par02p.notify.windows.com/w/?token=x"]) expect(goodEndpoint(good), good).toBe(true);
  expect(goodEndpoint("http://127.0.0.1:9/x", ["http://127.0.0.1:9"])).toBe(true);
});

it("a stranger's name is refused without a lookup or a request, given or already in the file", async () => {
  for (const host of ["push.example.net", "slow-dns.example", "evilfcm.googleapis.com", "fcm.googleapis.com.evil.example", "x.fcm.googleapis.com", "evilnotify.windows.com", "notify.windows.com.evil.example", "push.apple.com.evil.example"]) expect(goodEndpoint(`https://${host}/x`), host).toBe(false);
  const ben = signIn("Ben"), looked = vi.fn();
  const real = new Notices({ dir, store, origin: "https://qixi.test", now: () => now, againMs: 1, fetch: looked as never });
  expect(real.ask(ben.device, { do: "on", way: "web", to: { ...to(), endpoint: "https://slow-dns.example/x" } }).status).toBe(400);
  expect(real.ask(ben.device, { do: "on", way: "web", to: to() }).status).toBe(200);
  const file = join(dir, "notices.json"), f = JSON.parse(readFileSync(file, "utf8")) as { places: { to: { endpoint: string } }[] };
  f.places[0]!.to.endpoint = "https://slow-dns.example/x";
  writeFileSync(file, JSON.stringify(f));
  const again = new Notices({ dir, store, origin: "https://qixi.test", now: () => now, againMs: 1, fetch: looked as never });
  again.ask(ben.device, { do: "try" });
  await tick();
  // guardedFetch is what looks names up: it was never asked.
  expect(looked).not.toHaveBeenCalled();
});

it("a damaged or newer notices.json is set aside whole, and nothing fails", async () => {
  const ben = signIn("Ben"), file = join(dir, "notices.json");
  on(ben.device);
  const good = JSON.parse(readFileSync(file, "utf8")) as { places: { to?: unknown }[] }, { to: _gone, ...bare } = good.places[0]!;
  const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const text of ["{ not json", JSON.stringify({ ...good, schemaVersion: 2 }), JSON.stringify({ ...good, places: [bare] }), JSON.stringify({ ...good, key: {} })]) {
    for (const x of readdirSync(dir).filter((n) => n.includes("set-aside"))) rmSync(join(dir, x));
    writeFileSync(file, text, { mode: 0o600 });
    const n = new Notices({ dir, store, origin: "https://qixi.test", now: () => now, fetch: vi.fn() as never });
    n.of().tell({ person: ben.id, kind: "answer" });
    expect(n.ask(ben.device, { do: "on", way: "app" }).status).toBe(200);
    const aside = readdirSync(dir).filter((x) => x.includes("set-aside"));
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(dir, aside[0]!), "utf8")).toBe(text);
  }
  quiet.mockRestore();
});

it("one that can't be read just now stays where it is, and is there again after", async () => {
  const ben = signIn("Ben"), file = join(dir, "notices.json");
  const was = on(ben.device).body;
  renameSync(file, `${file}.kept`);
  mkdirSync(file); // reading it fails, and not for its words
  const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const n = new Notices({ dir, store, origin: "https://qixi.test", now: () => now, fetch: vi.fn() as never });
  expect(() => n.ask(ben.device, undefined)).toThrow(/EISDIR/);
  n.of().tell({ person: ben.id, kind: "answer" });
  expect(readdirSync(dir).filter((x) => x.includes("set-aside"))).toEqual([]);
  rmdirSync(file);
  renameSync(`${file}.kept`, file);
  expect(n.ask(ben.device, undefined).body).toEqual(was);
  quiet.mockRestore();
});

it("a name that leads home is refused when it is used, and no redirect is followed (the guard of Q0080)", async () => {
  const real = new Notices({ dir, store, origin: "https://qixi.test", againMs: 1 }) as unknown as { send: typeof fetch };
  await expect(real.send("https://localhost/x")).rejects.toSatisfy((e) => isRefused(e) || /look up/.test((e as Error).message));
});

it("sends little, encrypted, and says nothing of whom it is for", async () => {
  const ben = signIn("Ben");
  expect(on(ben.device)).toMatchObject({ status: 200, body: { here: { way: "web", names: false, kinds: ["answer", "asks", "called"] }, anywhere: true } });
  notices.of("ab1").tell({ person: ben.id, kind: "answer", what: "drawing", cell: "secret-robot", chat: "c1" });
  await tick();
  expect(sent).toHaveLength(1);
  const { url, init } = sent[0]!, h = init.headers as Record<string, string>;
  expect(url).toBe("https://fcm.googleapis.com/fcm/send/1");
  expect(Object.keys(h).sort()).toEqual(["authorization", "content-encoding", "content-type", "ttl", "urgency"]);
  expect(JSON.stringify(h) + Buffer.from(init.body as Uint8Array).toString("latin1")).not.toMatch(/secret|robot|drawing/);
  // The name only where words are: signature, key and body are random, and three letters come up there by chance.
  const { authorization, ...plain } = h, claims = /^vapid t=[^.]+\.([^.]+)\./.exec(authorization!)![1]!;
  expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({ aud: "https://fcm.googleapis.com" });
  expect(Buffer.from(claims, "base64url").toString() + JSON.stringify(plain)).not.toMatch(/Ben/);
});

it("the words: names only with names on; an address stays in this Qixi", async () => {
  const { noticeWords, noticeOpens } = await import("./words.ts");
  const f = { person: "p", kind: "asks" as const, ai: "Gemini", cell: "arm", chat: "c 1/../x" };
  expect(noticeWords(f, false)).toEqual({ title: "Gemini asks you something", body: "" });
  // One's own agent waits for an OK that is given in Your account (Q0420).
  expect([noticeWords({ person: "p", kind: "asks", what: "ok" }, false).title, noticeOpens({ person: "p", kind: "asks", what: "ok" }, "abc")]).toEqual(["Your agent needs your OK: see Your account", "/k/abc/?settings=account"]);
  expect(noticeWords(f, true)).toEqual({ title: "Gemini asks you something", body: "arm" });
  expect(noticeWords({ person: "p", kind: "called", who: "Mei\u202e\n" }, false).title).toBe("Somebody calls you in a room");
  expect(noticeWords({ person: "p", kind: "called", who: "Mei\u202e\n" }, true).title).toBe("Mei calls you in a room");
  expect(noticeOpens(f, "ab1")).toBe("/k/ab1/");
  expect(noticeOpens({ ...f, chat: "2026-12-29T10:00" })).toBe("/?chat=2026-12-29T10%3A00");
  expect(noticeOpens({ ...f, room: "general" }, "ab1")).toBe("/k/ab1/?room=general");
});

it("not while the person looks at that knowledge base, on any of their browsers; each kind can be off", async () => {
  const phone = signIn("Ben"), laptop = signIn("Ben"), k = notices.of("ab1");
  on(phone.device);
  notices.ask(laptop.device, { do: "looking", kb: "ab1", on: true });
  k.tell({ person: phone.id, kind: "answer" });
  await tick();
  expect(sent).toHaveLength(0);
  notices.of("other").tell({ person: phone.id, kind: "answer" });
  now += 80_000; // it closed without a word
  k.tell({ person: phone.id, kind: "answer" });
  await tick();
  expect(sent).toHaveLength(2);
  notices.ask(phone.device, { do: "set", kinds: ["called"], names: true });
  k.tell({ person: phone.id, kind: "answer" });
  k.tell({ person: phone.id, kind: "called" });
  await tick();
  expect(sent).toHaveLength(3);
});

it("ends with the browser's sign-in, with the person, and when the service knows it no more", async () => {
  const a = signIn("Ann"), b = signIn("Bob"), c = signIn("Cid");
  for (const [i, p] of [a, b, c].entries()) on(p.device, i);
  const left = () => (JSON.parse(readFileSync(join(dir, "notices.json"), "utf8")) as { places: { person: string }[] }).places.map((p) => p.person);
  expect(statSync(join(dir, "notices.json")).mode & 0o777).toBe(0o600);
  store.removeDevice(a.device);
  // Before anybody tidied up: not sent all the same.
  notices.of().tell({ person: a.id, kind: "answer" });
  await tick();
  expect(sent).toHaveLength(0);
  store.removePerson("Bob");
  notices.tidy();
  expect(left()).toEqual([c.id]);
  // Another person of the same name is another one.
  notices.of().tell({ person: b.id, kind: "answer" });
  status = 410;
  notices.of().tell({ person: c.id, kind: "answer" });
  await tick();
  expect(sent).toHaveLength(1);
  expect(left()).toEqual([]);
});

it("one browser is one place; a person has ten at most, and a minute twenty", async () => {
  const all = Array.from({ length: MOST_PLACES + 2 }, () => signIn("Ben"));
  all.forEach((p, i) => on(p.device, i));
  const places = () => (JSON.parse(readFileSync(join(dir, "notices.json"), "utf8")) as { places: { device: string }[] }).places.map((p) => p.device);
  expect(places()).toEqual(all.slice(2).map((p) => p.device));
  const mei = signIn("Mei");
  on(mei.device, 5); // the browser of all[5], signed in as somebody else
  expect(places()).not.toContain(all[5]!.device);
  for (let i = 0; i < MOST_A_MINUTE + 5; i++) notices.of().tell({ person: mei.id, kind: "answer" });
  await tick();
  expect(sent).toHaveLength(MOST_A_MINUTE);
});

it("calls have their own, smaller number, and one caller less: a person's answers are told all the same", async () => {
  const ben = signIn("Ben"), k = notices.of("ab1");
  on(ben.device);
  // One caller, by themselves and through their agent.
  for (let i = 0; i < 20; i++) k.tell({ person: ben.id, kind: i % 2 ? "called" : "asks", ...(i % 2 ? {} : { what: "agent" as const }), who: i % 2 ? "Mei" : "Mei's agent", from: "mei", room: "general" });
  await tick();
  expect(sent).toHaveLength(MOST_OF_A_CALLER);
  k.tell({ person: ben.id, kind: "called", who: "Ann", from: "ann", room: "general" }); // somebody else still gets through
  for (let i = 0; i < 40; i++) k.tell({ person: ben.id, kind: "called", from: `p${i}`, room: "general" });
  await tick();
  expect(sent).toHaveLength(MOST_CALLS);
  for (let i = 0; i < MOST_A_MINUTE + 5; i++) k.tell({ person: ben.id, kind: i % 2 ? "asks" : "answer" });
  await tick();
  expect(sent).toHaveLength(MOST_CALLS + MOST_A_MINUTE);
  now += 60_001;
  k.tell({ person: ben.id, kind: "called", from: "mei" });
  await tick();
  expect(sent).toHaveLength(MOST_CALLS + MOST_A_MINUTE + 1);
});

it("the app: calls over many minutes don't push out an answer it hasn't fetched", async () => {
  const ben = signIn("Ben"), k = notices.of("ab1");
  notices.ask(ben.device, { do: "on", way: "app" });
  k.tell({ person: ben.id, kind: "answer", chat: "c1" });
  for (let i = 0; i < 40; i++, now += 30_000) k.tell({ person: ben.id, kind: "called", from: "mei", room: `r${i}` });
  const got = ((await notices.news(ben.device, { after: 0, hold: false }, stay())).body as NoticesNews).notices;
  expect(got.map((x) => x.open)).toEqual(["/k/ab1/?chat=c1", ...Array.from({ length: 19 }, (_, i) => `/k/ab1/?room=r${i + 21}`)]);
});

it("one person's pages ask and change only so much in a minute; what changes nothing writes nothing", () => {
  const ben = signIn("Ben"), mei = signIn("Mei"), t = to(1), file = join(dir, "notices.json");
  const writes = vi.spyOn(notices as unknown as { write(f: unknown): void }, "write"), ask = (raw: unknown) => notices.ask(ben.device, raw);
  ask({ do: "on", way: "web", to: t });
  expect(writes).toHaveBeenCalledTimes(1);
  const was = readFileSync(file, "utf8");
  for (const same of [{ do: "on", way: "web", to: t }, { do: "moved", to: t }, { do: "set", names: false }, { do: "set", kinds: ["called", "answer", "asks"] }, { do: "set" }, { do: "looking", on: true }]) expect(ask(same).status, JSON.stringify(same)).toBe(200);
  expect(notices.ask(mei.device, { do: "off" }).status).toBe(200);
  expect(writes).toHaveBeenCalledTimes(1);
  expect(readFileSync(file, "utf8")).toBe(was);
  const said = Array.from({ length: MOST_CHANGES + 5 }, (_, i) => ask({ do: "set", names: i % 2 === 0 }).status);
  expect(said.slice(0, MOST_CHANGES - 1).every((s) => s === 200)).toBe(true);
  expect(said.slice(MOST_CHANGES - 1)).toEqual([429, 200, 429, 200, 429, 200]); // what is so already is no change
  expect(writes).toHaveBeenCalledTimes(MOST_CHANGES);
  expect(ask({ do: "on", way: "app" })).toMatchObject({ status: 429, after: 60 });
  // The one who asks too much is refused, nobody else; and off works all the same.
  for (let i = 0; i < MOST_ASKS; i++) ask({ do: "looking", on: true });
  expect(ask({ do: "looking", on: true }).status).toBe(429);
  expect(notices.ask(mei.device, { do: "on", way: "app" }).status).toBe(200);
  expect(ask({ do: "off" })).toMatchObject({ status: 200 });
  expect(JSON.parse(readFileSync(file, "utf8")).places).toHaveLength(1);
  now += 60_001;
  expect(ask({ do: "on", way: "web", to: t }).status).toBe(200);
});

it("a service that can't just now is asked once more, not for ever", async () => {
  const ben = signIn("Ben");
  on(ben.device);
  status = 503;
  notices.of().tell({ person: ben.id, kind: "answer" });
  await new Promise((r) => setTimeout(r, 40));
  expect(sent).toHaveLength(2);
});

it("what a browser may not say", () => {
  const ben = signIn("Ben");
  for (const bad of [null, "x", {}, { do: "on" }, { do: "on", way: "web" }, { do: "on", way: "web", to: { ...to(), endpoint: "https://10.0.0.4/" } }, { do: "on", way: "web", to: { ...to(), auth: "x" } }, { do: "set", kinds: ["all"] }, { do: "set", names: "yes" }]) expect(notices.ask(ben.device, bad).status, JSON.stringify(bad)).toBe(400);
  expect(notices.ask("nobody", { do: "on", way: "app" }).status).toBe(403);
  // "moved" turns nothing on.
  expect((notices.ask(ben.device, { do: "moved", to: to() }).body as NoticesMine).here).toBeUndefined();
});

it("the same key after a restart, and what was on", () => {
  const ben = signIn("Ben"), was = on(ben.device).body as NoticesMine;
  const again = new Notices({ dir, store, origin: "https://qixi.test" });
  expect(again.ask(ben.device, undefined).body).toEqual(was);
});

it("the app: waits while an answer runs, hears of it once, and that nothing runs any more", async () => {
  const ben = signIn("Ben"), d = ben.device, k = notices.of("ab1");
  const ask = async (after: number, hold = true) => (await notices.news(d, { after, hold, shown: true }, stay())).body as NoticesNews;
  expect(await ask(0)).toEqual({ on: false, running: false, next: 0, notices: [] });
  notices.ask(d, { do: "on", way: "app" });
  expect(await ask(0)).toEqual({ on: true, running: false, next: 0, notices: [] });
  expect((notices.ask(d, undefined).body as NoticesMine).here).toMatchObject({ way: "app", shown: true });
  k.answering(ben.id, 1);
  const waits = ask(0);
  k.tell({ person: ben.id, kind: "answer", what: "drawing", chat: "c1" });
  k.answering(ben.id, 0);
  const first = await waits;
  expect(first).toMatchObject({ on: true, notices: [{ kind: "answer", title: "Your drawing is ready", body: "", open: "/k/ab1/?chat=c1" }] });
  expect(first.next).toBe(first.notices[0]!.id);
  // Not heard yet as far as this server knows: said again until the app gives the number back.
  expect((await ask(0, false)).notices).toHaveLength(1);
  expect(await ask(first.next)).toEqual({ on: true, running: false, next: first.next, notices: [] });
  // Off, from the page: a waiting question ends at once.
  k.answering(ben.id, 1);
  const last = ask(first.next);
  notices.ask(d, { do: "off" });
  expect(await last).toMatchObject({ on: false, running: false });
  expect(sent).toHaveLength(0);
});

it("the app: a number nobody gave means everything there is, never silence", async () => {
  const ben = signIn("Ben"), d = ben.device;
  notices.ask(d, { do: "on", way: "app" });
  notices.of().tell({ person: ben.id, kind: "called" });
  const n = (await notices.news(d, { after: now + 9e9, hold: false }, stay())).body as NoticesNews;
  expect(n.notices).toHaveLength(1);
  expect(n.next).toBe(n.notices[0]!.id);
  // The server started again: nothing kept, the number goes back, and the next notice is heard.
  const again = new Notices({ dir, store, now: () => now + 5 });
  const none = (await again.news(d, { after: n.next, hold: false }, stay())).body as NoticesNews;
  expect(none).toEqual({ on: true, running: false, next: 0, notices: [] });
  again.of().tell({ person: ben.id, kind: "called" });
  expect(((await again.news(d, { after: n.next, hold: false }, stay())).body as NoticesNews).notices).toHaveLength(1);
});

it("the app: a question ends after its time, when the app went, with the sign-in; two at once don't race", async () => {
  vi.useRealTimers();
  const ben = signIn("Ben"), d = ben.device;
  notices.ask(d, { do: "on", way: "app" });
  notices.of("k").answering(ben.id, 1);
  expect(HOLD_MS).toBeLessThan(60_000);
  const short = notices.news(d, { after: 0, hold: true }, stay(), 10);
  setTimeout(() => (now += 10), 5);
  expect((await short).body).toMatchObject({ running: true, notices: [] });
  const gone = new AbortController(), one = notices.news(d, { after: 0, hold: true }, gone.signal);
  gone.abort();
  expect((await one).status).toBe(200);
  const old = notices.news(d, { after: 0, hold: true }, stay()), next = notices.news(d, { after: 0, hold: true }, stay());
  expect(await old).toMatchObject({ status: 429, after: 30 });
  store.removeDevice(d);
  notices.tidy();
  expect((await next).status).toBe(403);
});

it("several knowledge bases: a tap leads to the one it is about, and who left one hears nothing of it, kept or not", async () => {
  const ben = signIn("Ben"), d = ben.device, inThem = new Set(["ab1", "ab2"]);
  const n = new Notices({ dir, store, origin: "https://qixi.test", now: () => now, isIn: (kb) => inThem.has(kb), fetch: vi.fn() as never });
  const heard = async () => ((await n.news(d, { after: 0, hold: false }, stay())).body as NoticesNews).notices.map((x) => x.open);
  n.ask(d, { do: "on", way: "app" });
  n.of("ab1").tell({ person: ben.id, kind: "answer", chat: "c1" });
  n.of("ab2").tell({ person: ben.id, kind: "called", room: "r1" });
  n.of("ab3").tell({ person: ben.id, kind: "answer", chat: "c3" });
  expect(await heard()).toEqual(["/k/ab1/?chat=c1", "/k/ab2/?room=r1"]);
  // What one looks at is quiet, the other one isn't.
  n.ask(d, { do: "looking", on: true, kb: "ab1" });
  n.of("ab1").tell({ person: ben.id, kind: "answer", chat: "c4" });
  n.of("ab2").tell({ person: ben.id, kind: "answer", chat: "c5" });
  expect(await heard()).toEqual(["/k/ab1/?chat=c1", "/k/ab2/?room=r1", "/k/ab2/?chat=c5"]);
  inThem.delete("ab2");
  expect(await heard()).toEqual(["/k/ab1/?chat=c1"]);
});

it("a process that ended answers nobody any more; a stopped answer is no news", async () => {
  const ben = signIn("Ben");
  notices.ask(ben.device, { do: "on", way: "app" });
  notices.of("ab1").answering(ben.id, 2);
  notices.ended("ab1");
  expect((await notices.news(ben.device, { after: 0, hold: true }, stay())).body).toMatchObject({ running: false });
  const told: string[] = [], news = answersTold({ tell: (f) => void told.push(`${f.person} ${f.kind} ${f.what ?? ""} ${f.chat ?? ""}`), answering: (_p, n) => void told.push(String(n)) });
  const over = news.began("p");
  news.asks("p", "Gemini via Zhinü chat", { chat: "c1" });
  over("drawing", { chat: "c1" });
  over("failed", { chat: "c1" }); // once
  news.began("p")("stopped", {});
  news.began(undefined)("done", {});
  expect(told).toEqual(["1", "p asks  c1", "p answer drawing c1", "0", "1", "0"]);
});
