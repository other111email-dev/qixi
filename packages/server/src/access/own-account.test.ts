/** An account of one's own shows who a new browser is, and what may not end by the way (Qixi Q0290, Q0117), with several knowledge bases. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccessLevel, AccessMe, Actor } from "@zhinu/core";
import { expect, it, vi } from "vitest";
import { peopleHere } from "../behind-front.ts";
import type { ServiceAccount } from "./accounts.ts";
import { Session } from "../session.ts";
import { Gate } from "./gate.ts";
import { accessHandlers } from "./handlers.ts";
import { DEFAULT_LIMITS } from "./server-mode.ts";
import { AccessStore, DEVICE_DAYS, IDLE_DAYS } from "./store.ts";

const DAY = 86400_000, IDLE = (IDLE_DAYS + 1) * DAY;
const OWN = { service: "google", sub: "mei" } as const, FOREIGN = { service: "github", sub: "stranger" } as const;
const server = { origin: "https://q.example.com", host: "q.example.com", limits: DEFAULT_LIMITS };

/** Mei, whose links an admin makes; `link` is as good as the admin's own hand. */
function set(level: AccessLevel = "editor") {
  const dir = mkdtempSync(join(tmpdir(), "qixi-own-")), clock = { t: Date.parse("2026-12-01T12:00:00Z") }, store = new AccessStore(dir, () => clock.t);
  store.several = true;
  const gate = new Gate({ server, store }), host = { gate: () => gate, standing: () => ({ person: "Mei", level }), connected: () => new Set<string>() };
  const id = (r: { token: string } | undefined) => store.byToken(r!.token)!.device;
  return {
    dir, clock, store, gate, handlers: accessHandlers(host),
    link: (was?: string, account?: ServiceAccount) => id(store.redeem(store.invite({ person: "Mei", level, by: "x" }).code, "x", account, was)),
    sign: (account: ServiceAccount, was?: string) => id(store.signInWith(account, "x", was)),
    by: (device: string) => ({ actor: { kind: "human", id: "Mei" } as Actor, access: { via: "device" as const, device, address: "x" } as never }),
    may: (...ids: string[]) => ids.map((d) => store.mayAnswer(d)),
    told: (device: string) => store.newDevices(device).map((d) => d.id),
    services: () => store.accounts().map((a) => a.service).sort(),
    file: () => JSON.parse(readFileSync(join(dir, "access.json"), "utf8")) as { devices: { id: string; lastSeen: string }[] },
  };
}

it("an account that a browser which may answer added: who signs in with it may answer at once, and the others are told", () => {
  const { store, link, sign, may, told } = set(), laptop = link();
  store.linkAccount(laptop, OWN);
  const phone = sign(OWN);
  expect([may(phone), told(laptop)]).toEqual([[true], [phone]]);
  // A link still makes a new one, and signing in there with the account ends that.
  const other = link();
  expect([may(other), store.provenAt(other)]).toEqual([[false], ["google"]]);
  expect([sign(OWN, other), may(other)]).toEqual([other, [true]]);
  expect(told(laptop).sort()).toEqual([phone, other].sort());
  // Also as the link is used, and where the account is added once more.
  expect(may(link(undefined, OWN))).toEqual([true]);
  const last = link();
  store.linkAccount(last, OWN);
  expect(may(last)).toEqual([true]);
});

it("the first invitation's account, and one from before there were several, prove it", () => {
  const { link, sign, may } = set();
  link(undefined, OWN);
  expect(may(sign(OWN))).toEqual([true]);
  const b = set();
  b.store.several = false;
  b.link(undefined, OWN);
  b.store.several = true;
  expect(b.may(b.sign(OWN))).toEqual([true]);
});

it("an account that a new browser added proves nothing, until that browser got a yes; a no ends it", () => {
  const { store, link, sign, may, services } = set(), mine = link(), stranger = link();
  store.linkAccount(stranger, FOREIGN);
  const more = sign(FOREIGN);
  expect(may(stranger, more, sign(FOREIGN, stranger))).toEqual([false, false, false]);
  expect(store.provenAt(more)).toEqual([]);
  store.answerNewDevice(mine, stranger, true);
  const later = sign(FOREIGN);
  expect(may(later, more)).toEqual([true, false]);
  store.answerNewDevice(mine, later, false);
  expect(services()).toEqual([]);
});

it("it stays proof when its browser was signed out, idle or over; one whose browser is unknown isn't", () => {
  for (const go of ["out", "idle", "over"]) {
    const { dir, clock, store, link, sign, may } = set(), laptop = link();
    store.linkAccount(laptop, OWN);
    if (go === "out") store.removeDevice(laptop, true);
    clock.t += go === "idle" ? IDLE : go === "over" ? DEVICE_DAYS * DAY : 0;
    link(); // answers, or is new
    expect([go, may(sign(OWN))]).toEqual([go, [true]]);
    const file = join(dir, "accounts.json"), all = JSON.parse(readFileSync(file, "utf8")) as { accounts: { via?: string; sure?: true }[] };
    for (const a of all.accounts) (a.via = "nobody", delete a.sure);
    writeFileSync(file, JSON.stringify(all));
    expect([go, may(sign(OWN))]).toEqual([go, [false]]);
  }
});

it("while the person's browser is idle, a stranger's can't end it, its account or prove anything", () => {
  // With an account that proves it, the idle one counts: the stranger's stays new.
  const a = set(), laptop = a.link(), stranger = a.link();
  a.store.linkAccount(laptop, OWN);
  a.store.linkAccount(stranger, FOREIGN);
  a.clock.t += IDLE;
  expect(a.may(a.sign(FOREIGN), a.link(), a.sign(FOREIGN, stranger))).toEqual([false, false, false]);
  expect(a.sign(OWN, laptop)).toBe(laptop);
  // Without one, whoever comes now may answer, but not about the one from before, also when that one is back.
  const b = set(), first = b.link();
  b.clock.t += IDLE;
  const came = b.link();
  b.store.linkAccount(came, FOREIGN);
  expect([b.may(came, b.sign(FOREIGN)), b.store.newDevices(came)[0]]).toEqual([[true, false], { id: first, label: "A browser", at: expect.any(String), idle: true }]);
  expect(() => b.store.answerNewDevice(came, first, false)).toThrow(/doesn't know this one/);
  expect(b.link(first)).toBe(first);
  expect(() => b.store.answerNewDevice(came, first, false)).toThrow(/doesn't know this one/);
  b.store.linkAccount(first, OWN);
  const { id } = b.store.accounts().find((x) => x.service === "google")!;
  expect(() => b.handlers["access.unlink"]({ id }, b.by(came))).toThrow(/doesn't know this one/);
  // Its yes makes nobody better than itself; a yes from the first one does, and that one may say no as well.
  const more = b.link();
  b.store.answerNewDevice(came, more, true);
  expect(() => b.store.answerNewDevice(more, first, false)).toThrow(/doesn't know this one/);
  b.store.answerNewDevice(first, came, false);
  expect(b.services()).toEqual(["google"]);
  expect(b.told(first)).toEqual([more]);
});

it("a no to an idle one the asker is known to works, and one that ends an idle one by the way doesn't", () => {
  const { clock, store, link, sign, services } = set(), laptop = link(), phone = link();
  store.linkAccount(laptop, OWN);
  const tablet = sign(OWN), old = sign(OWN);
  clock.t += IDLE / 2;
  for (const d of [phone, tablet]) store.seen(d);
  clock.t += IDLE / 2 + DAY;
  link(tablet), sign(OWN, phone);
  // The account that signed the phone in signed the idle ones in too.
  expect(() => store.answerNewDevice(tablet, phone, false)).toThrow(/doesn't know this one/);
  expect(services()).toEqual(["google"]);
  link(old);
  store.answerNewDevice(old, tablet, true);
  clock.t += IDLE;
  link(tablet);
  store.answerNewDevice(tablet, old, true);
  expect(store.list().devices.find((d) => d.id === old)?.idle).toBe(true);
});

it("signing a new browser out says what ends with it; the only owner is kept from it, and can do what it says", async () => {
  vi.useFakeTimers();
  try {
    const a = set(), first = a.link(), other = a.link();
    a.store.invite({ person: "Ben", level: "owner", by: "x" });
    expect([a.handlers["access.signOut"]({}, a.by(other)), a.store.byDevice(other) && true]).toEqual([null, true]);
    await vi.advanceTimersByTimeAsync(100);
    expect(a.store.byDevice(other)).toBeUndefined();
    const again = a.link();
    a.store.linkAccount(again, OWN);
    expect(a.handlers["access.signOut"]({}, a.by(again))).toEqual({ ask: expect.stringMatching(/Google was added in it.*new link.*Sign out anyway\?/) });
    await vi.advanceTimersByTimeAsync(100);
    expect([a.may(first), !!a.store.byDevice(again)]).toEqual([[true], true]);
    expect(a.handlers["access.signOut"]({ anyway: true }, a.by(again))).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    expect(a.services()).toEqual([]);

    const b = set("owner"), lost = b.link(), here = b.link();
    b.store.linkAccount(here, OWN);
    for (const anyway of [false, true]) expect(() => b.handlers["access.signOut"]({ anyway }, b.by(here))).toThrow(/only server admin/);
    expect(() => b.handlers["access.removeDevice"]({ id: here }, b.by(here))).toThrow(/only server admin/);
    b.handlers["access.removeDevice"]({ id: lost }, b.by(here));
    expect([b.sign(OWN, here), b.may(here)]).toEqual([here, [true]]);
    b.handlers["access.signOut"]({}, b.by(here));
    await vi.advanceTimersByTimeAsync(100);
    expect([b.services(), b.may(b.sign(OWN))]).toEqual([["google"], [true]]);
  } finally {
    vi.useRealTimers();
  }
});

it("a new browser that is the only one leaves its account behind, by itself or when its time is over; not when somebody else signs it out", () => {
  for (const go of ["itself", "over", "by an admin"]) {
    const { clock, store, link, sign, may, told, services } = set(), laptop = link(), phone = link();
    store.linkAccount(phone, FOREIGN);
    store.removeDevice(laptop);
    if (go === "over") clock.t += DEVICE_DAYS * DAY;
    else store.removeDevice(phone, go === "itself");
    const other = link();
    expect([go, services()]).toEqual([go, go === "by an admin" ? [] : ["github"]]);
    if (go === "by an admin") continue;
    // It proves nothing now, and hangs on the browser it signs in: that one's yes or no is the account's.
    const again = sign(FOREIGN);
    expect([may(again), told(other)]).toEqual([[false], [again]]);
    store.answerNewDevice(other, again, true);
    expect(may(sign(FOREIGN))).toEqual([true]);
  }
});

it("idle ones are in the list, marked, and can be ended; a knowledge base's process doesn't take them for ones in use", () => {
  const { clock, store, link } = set(), old = link();
  clock.t += IDLE;
  expect([store.signedIn("Mei"), store.list().devices]).toEqual([false, [expect.objectContaining({ id: old, idle: true })]]);
  const now = link(), members = [{ id: store.personId("Mei")!, level: "editor" as const }];
  expect(peopleHere(store, members, { was: () => false }).devices.map((d) => d.id)).toEqual([now]);
  expect([store.removeDevice(old), store.list().devices.map((d) => d.id)]).toEqual([true, [now]]);
});

it("somebody else signs in in the same browser: the one before is idle at once", () => {
  const { store, link } = set(), mei = link();
  store.redeem(store.invite({ person: "Tom", level: "editor", by: "x" }).code, "x", undefined, mei);
  expect([store.byDevice(mei), store.list().devices.find((d) => d.id === mei)?.idle, store.signedIn("Mei")]).toEqual([undefined, true, false]);
  store.removePerson("Tom");
  expect([link(mei), !!store.byDevice(mei)]).toEqual([mei, true]);
});

it("a person sees their own browsers and signs one out; a new one is told of none, and can't", () => {
  const { store, handlers, link, by } = set(), laptop = link(), other = link();
  const own = (d: string) => (handlers["access.me"]({}, by(d)) as AccessMe).devices?.map((x) => [x.id, !!x.current]);
  expect([own(laptop), own(other)]).toEqual([[[laptop, true], [other, false]], undefined]);
  expect(() => handlers["access.signOutOwn"]({ id: laptop }, by(other))).toThrow(/This browser is new/);
  const tom = store.byToken(store.redeem(store.invite({ person: "Tom", level: "editor", by: "x" }).code, "x")!.token)!.device;
  expect(() => handlers["access.signOutOwn"]({ id: tom }, by(laptop))).toThrow(/isn't signed in any more/);
  handlers["access.signOutOwn"]({ id: other }, by(laptop));
  expect(own(laptop)).toEqual([[laptop, true]]);
});

it("a window that stays open keeps its browser in use, however long nobody loads it again", () => {
  const { clock, store, gate, link } = set(), laptop = link(), other = link();
  const s = new Session({}, { workspace: mkdtempSync(join(tmpdir(), "qixi-own-kb-")), configDir: mkdtempSync(join(tmpdir(), "qixi-own-cfg-")), gate });
  const closed = vi.fn(), ws = { on: () => undefined, send: () => undefined, close: closed, readyState: 1, OPEN: 1 };
  s.connect(ws as never, { access: { via: "device", device: laptop } } as never);
  for (let i = 0; i <= IDLE_DAYS + 1; i++) (clock.t += DAY, gate.onChange());
  expect([!!store.byDevice(laptop), store.byDevice(other), closed.mock.calls.length]).toEqual([true, undefined, 0]);
  s.close();
});
