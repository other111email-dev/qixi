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
import { AccessStore, DEVICE_DAYS, IDLE_DAYS, MAX_ACCOUNT_DEVICES } from "./store.ts";

const DAY = 86400_000, IDLE = (IDLE_DAYS + 1) * DAY;
const OWN = { service: "google", sub: "mei" } as const, FOREIGN = { service: "github", sub: "stranger" } as const;
const server = { origin: "https://q.example.com", host: "q.example.com", limits: DEFAULT_LIMITS, rulesLater: true as const };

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
    if (go === "out") store.removeDevice(laptop);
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

it("a no that ends an account leaves an earlier browser that is idle; to one the asker is known to it works", () => {
  const { clock, store, link, sign, services } = set(), laptop = link(), phone = link();
  store.linkAccount(laptop, OWN);
  const tablet = sign(OWN);
  sign(OWN);
  clock.t += IDLE / 2;
  for (const d of [phone, tablet]) store.seen(d);
  clock.t += IDLE / 2 + DAY;
  link(tablet), sign(OWN, phone);
  // The account that signed the phone in goes, with what else came by it; the laptop was there before it.
  store.answerNewDevice(tablet, phone, false);
  expect([services(), store.list().devices.map((d) => d.id).sort()]).toEqual([[], [laptop, tablet].sort()]);
  expect(() => store.answerNewDevice(tablet, laptop, false)).toThrow(/doesn't know this one/);
  link(laptop);
  store.answerNewDevice(laptop, tablet, true);
  clock.t += IDLE;
  link(tablet);
  store.answerNewDevice(tablet, laptop, false);
  expect(store.list().devices.map((d) => d.id)).toEqual([tablet]);
});

it("signing out unlinks nothing: not a new browser by itself, nor by the person, an admin, its time or being one too many", async () => {
  vi.useFakeTimers();
  try {
    for (const level of ["editor", "owner"] as const) for (const how of ["itself", "own list", "admin", "over"]) {
      const { clock, store, handlers, link, sign, may, told, services, by } = set(level), laptop = link(), phone = link();
      store.linkAccount(phone, OWN);
      const later = sign(OWN), says = [level, how];
      if (how === "itself") handlers["access.signOut"]({}, by(phone));
      if (how === "own list") handlers["access.signOutOwn"]({ id: phone }, by(laptop));
      if (how === "admin") handlers["access.removeDevice"]({ id: phone }, by(laptop));
      await vi.advanceTimersByTimeAsync(100);
      if (how === "over") {
        clock.t += DEVICE_DAYS * DAY - 2 * DAY;
        link(laptop), sign(OWN, later);
        clock.t += 3 * DAY;
      }
      const again = sign(OWN);
      expect([says, store.byDevice(phone), !!store.byDevice(later), services()]).toEqual([says, undefined, true, ["google"]]);
      // Nobody had said that it is theirs, and it proves nothing until they do.
      expect([says, may(again), told(laptop).includes(again), store.accounts()[0]!.unsure]).toEqual([says, [false], true, true]);
      handlers["access.accountMine"]({ id: store.accounts()[0]!.id }, by(laptop));
      expect([says, may(sign(OWN))]).toEqual([says, [true]]);
    }
    // Only so many browsers are kept for one account: the oldest goes, here the new one that had added it.
    const { store, link, sign, services } = set();
    link();
    store.linkAccount(link(), OWN);
    for (let i = 0; i <= MAX_ACCOUNT_DEVICES; i++) sign(OWN);
    expect(services()).toEqual(["google"]);
  } finally {
    vi.useRealTimers();
  }
});

it("a new browser that is the only one leaves its account behind, however it goes: it hangs on the browser it signs in then", () => {
  for (const go of ["itself", "over"]) {
    const { clock, store, link, sign, may, told, services } = set(), laptop = link(), phone = link();
    store.linkAccount(phone, FOREIGN);
    store.removeDevice(laptop);
    if (go === "over") clock.t += DEVICE_DAYS * DAY;
    else store.removeDevice(phone, true);
    const other = link();
    expect([go, services()]).toEqual([go, ["github"]]);
    const again = sign(FOREIGN);
    expect([may(again), told(other)]).toEqual([[false], [again]]);
    store.answerNewDevice(other, again, true);
    expect(may(sign(FOREIGN))).toEqual([true]);
  }
});

it("this wasn't me: what ends is said first, all of it and nothing else; a page that didn't say it does nothing", () => {
  const { store, link, sign, services, by, handlers } = set(), laptop = link();
  store.linkAccount(laptop, { ...OWN, name: "mei@example.com" });
  const yesterday = sign(OWN), today = sign(OWN), plain = link();
  store.addProgram("Mei", "Agent", yesterday);
  const said = Object.fromEntries(store.newDevices(laptop).map((d) => [d.id, d]));
  expect(said[yesterday]).toMatchObject({ by: "google", ends: { accounts: [{ service: "google", name: "mei@example.com" }], browsers: ["A browser"], programs: 1 } });
  expect([said[plain]!.by, said[plain]!.ends]).toEqual([undefined, undefined]);
  expect(store.newDevices(plain).every((d) => !d.ends)).toBe(true);
  expect(() => store.answerNewDevice(laptop, yesterday, false, { said: "" })).toThrow(/also Google. Nothing was done/);
  expect([!!store.byDevice(yesterday), !!store.byDevice(today), services()]).toEqual([true, true, ["google"]]);
  // Signing the old one out leaves today's, and the account.
  handlers["access.signOutOwn"]({ id: yesterday }, by(laptop));
  expect([store.byDevice(yesterday), !!store.byDevice(today), services()]).toEqual([undefined, true, ["google"]]);
  store.answerNewDevice(laptop, plain, false, { said: "" }); // ends nothing else
  // What the page said, and then one more came by the account: that would end too, and wasn't said.
  const key = () => store.newDevices(laptop).find((d) => d.id === today)!.ends!.key, before = key();
  sign(OWN);
  expect(() => store.answerNewDevice(laptop, today, false, { said: before })).toThrow(/More ends/);
  expect([!!store.byDevice(today), services()]).toEqual([true, ["google"]]);
  store.answerNewDevice(laptop, today, false, { said: key() });
  expect([store.byDevice(today), !!store.byDevice(laptop), services()]).toEqual([undefined, true, []]);
});

it("an account that was one's own asks to join: linked again in one press, by its person alone and in a browser that is known", () => {
  const { store, handlers, link, sign, may, by, services } = set("owner"), laptop = link(), mine = { ...OWN, name: "mei@example.com" };
  store.setAsking(true);
  store.linkAccount(laptop, mine);
  const phone = sign(OWN);
  handlers["access.unlink"]({ id: store.accounts()[0]!.id }, by(laptop));
  expect([store.byDevice(phone), store.wasHere(OWN), store.wasHere(FOREIGN), store.signInWith(OWN, "x")]).toEqual([undefined, true, false, undefined]);
  store.ask(mine);
  store.ask({ ...FOREIGN, name: "stranger" });
  const [own, foreign] = store.asksWaiting();
  expect(() => handlers["access.linkAsked"]({ id: foreign!.id }, by(laptop))).toThrow(/wasn't yours here/);
  expect(() => handlers["access.linkAsked"]({ id: own!.id }, by(link()))).toThrow(/This browser is new/);
  const tom = store.byToken(store.redeem(store.invite({ person: "Tom", level: "owner", by: "x" }).code, "x")!.token)!.device;
  expect(() => handlers["access.linkAsked"]({ id: own!.id }, by(tom))).toThrow(/wasn't yours here/);
  handlers["access.linkAsked"]({ id: own!.id }, by(laptop));
  expect([services(), store.asksWaiting().map((a) => a.name), may(sign(OWN))]).toEqual([["google"], ["stranger"], [true]]);
  // After a no as well: linking it where one is signed in ends that.
  handlers["access.unlink"]({ id: store.accounts()[0]!.id }, by(laptop));
  store.ask(mine);
  store.refuseAsk(store.asksWaiting().find((a) => a.name === mine.name)!.id, "Mei");
  expect(store.asked(OWN)).toBe("refused");
  store.linkAccount(laptop, mine);
  expect(store.signInWith(OWN, "x")?.person).toBe("Mei");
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

it("the only owner's only browser is new and its 90 days are over: the account it added goes on signing in, again and again", () => {
  const { clock, store, link, sign, may, services } = set("owner"), laptop = link(), phone = link();
  store.linkAccount(phone, OWN);
  store.removeDevice(laptop);
  clock.t += DEVICE_DAYS * DAY;
  // Nothing was written meanwhile: this sign-in is what notices that the time is over.
  expect([may(sign(OWN)), services()]).toEqual([[true], ["google"]]);
  expect(may(sign(OWN))).toEqual([true]);
});

it("an admin who signs the person out and comes in their name is new, and the person can say no when they are back", () => {
  for (const by of ["no", "own list", "unlink"]) {
    const { store, handlers, link, sign, may, told, services, by: from } = set(), laptop = link();
    store.linkAccount(laptop, OWN);
    store.removeDevice(laptop);
    const first = link();
    store.linkAccount(first, FOREIGN);
    const second = sign(FOREIGN);
    sign(FOREIGN, first);
    // As themselves in the same browser: that entry is idle at once.
    store.redeem(store.invite({ person: "Adam", level: "editor", by: "x" }).code, "x", undefined, first);
    const back = sign(OWN);
    expect([by, may(first, second, back), told(back).sort()]).toEqual([by, [false, false, true], [first, second].sort()]);
    if (by === "no") store.answerNewDevice(back, second, false);
    else if (by === "own list") handlers["access.signOutOwn"]({ id: first }, from(back));
    else handlers["access.unlink"]({ id: store.accounts().find((a) => a.service === "github")!.id }, from(back));
    // From the list the browser goes and the account waits for an answer; a no and unlinking end it.
    expect([by, services()]).toEqual([by, by === "own list" ? ["github", "google"] : ["google"]]);
    if (by === "own list") expect([store.accounts().find((a) => a.service === "github")!.unsure, may(sign(FOREIGN))]).toEqual([true, [false]]);
    else expect(store.signInWith(FOREIGN, "x")).toBeUndefined();
  }
});

it("somebody got into the person's account: their no ends it and what it signed in, and spares an earlier browser that is idle", () => {
  for (const trick of [false, true]) {
    const { clock, store, handlers, link, sign, by, services } = set(), laptop = link();
    clock.t += DAY;
    store.linkAccount(laptop, OWN);
    sign(OWN, laptop);
    clock.t += IDLE;
    const phone = sign(OWN), thief = sign(OWN);
    // The thief can't end the idle one, nor as they end the account.
    expect(() => store.answerNewDevice(thief, laptop, false)).toThrow();
    expect(() => handlers["access.signOutOwn"]({ id: laptop }, by(thief))).toThrow(/doesn't know this one/);
    // Signed in as somebody else there, the thief's entry is idle too: that protects nobody who came by the same account.
    if (trick) store.redeem(store.invite({ person: "Adam", level: "editor", by: "x" }).code, "x", undefined, thief);
    store.answerNewDevice(phone, thief, false);
    expect([trick, services(), store.list().devices.filter((d) => d.person === "Mei").map((d) => d.id).sort()]).toEqual([trick, [], [laptop, phone].sort()]);
  }
  const { clock, store, handlers, link, sign, by, services } = set(), laptop = link();
  clock.t += DAY;
  store.linkAccount(laptop, OWN);
  sign(OWN, laptop);
  clock.t += IDLE;
  const phone = sign(OWN);
  handlers["access.unlink"]({ id: store.accounts()[0]!.id }, by(phone));
  expect([services(), store.list().devices.map((d) => d.id).sort()]).toEqual([[], [laptop, phone].sort()]);
});

it("who could only come because the earlier ones were idle can't end an account by saying no to a browser it signed in", () => {
  const { clock, store, link, sign, services } = set(), laptop = link();
  clock.t += IDLE;
  const stranger = link();
  link(laptop);
  store.linkAccount(laptop, OWN);
  const phone = sign(OWN);
  expect(() => store.answerNewDevice(stranger, phone, false)).toThrow(/doesn't know this one/);
  expect(services()).toEqual(["google"]);
});

it("signing in with one's own account in a browser that somebody's link opened doesn't make what was added there one's own", () => {
  for (const how of ["the person says so", "a yes from another", "nobody"]) {
    const { store, handlers, link, sign, may, by } = set(), laptop = link();
    store.linkAccount(laptop, OWN);
    const other = link();
    store.linkAccount(other, FOREIGN);
    const { id } = store.accounts().find((a) => a.service === "github")!;
    expect(() => handlers["access.accountMine"]({ id }, by(other))).toThrow(/This browser is new/);
    sign(OWN, other);
    expect([may(other, sign(FOREIGN)), store.accounts().find((a) => a.id === id)!.unsure]).toEqual([[true, false], true]);
    if (how === "the person says so") handlers["access.accountMine"]({ id }, by(other));
    if (how === "a yes from another") store.answerNewDevice(laptop, other, true);
    if (how === "nobody") store.removeDevice(other); // gone, it vouches for nothing either
    expect([how, may(sign(FOREIGN)), store.accounts().find((a) => a.id === id)?.unsure]).toEqual([how, [how !== "nobody"], how === "nobody" ? true : undefined]);
  }
});

it("an account is one's own by saying so also when the browser that added it is gone", () => {
  const { store, handlers, link, sign, may, by } = set(), laptop = link();
  store.linkAccount(laptop, OWN);
  const other = link();
  store.linkAccount(other, FOREIGN);
  const { id } = store.accounts().find((a) => a.service === "github")!;
  sign(OWN, other);
  store.removeDevice(other);
  expect(may(sign(FOREIGN))).toEqual([false]);
  handlers["access.accountMine"]({ id }, by(laptop));
  expect(may(sign(FOREIGN))).toEqual([true]);
});

it("a yes to an account by mistake: a no to the browser that added it still ends both", () => {
  const { store, handlers, link, sign, by, services } = set(), laptop = link();
  store.linkAccount(laptop, OWN);
  const other = link();
  store.linkAccount(other, FOREIGN);
  sign(OWN, other);
  handlers["access.accountMine"]({ id: store.accounts().find((a) => a.service === "github")!.id }, by(laptop));
  store.answerNewDevice(laptop, other, false);
  expect(services()).not.toContain("github");
});

it("a stranger's account that stayed can't come to answer when the person is away, nor say of itself that it is theirs", () => {
  const { store, handlers, link, sign, may, by } = set(), laptop = link(), stranger = link();
  store.linkAccount(stranger, FOREIGN);
  handlers["access.signOutOwn"]({ id: stranger }, by(laptop));
  store.removeDevice(laptop);
  const back = sign(FOREIGN), { id } = store.accounts()[0]!;
  expect(may(back, sign(FOREIGN), sign(FOREIGN, back))).toEqual([false, false, false]);
  expect(() => handlers["access.accountMine"]({ id }, by(back))).toThrow(/This browser is new/);
  // The person, back with a new link, answers: and may say no to all of it, or yes.
  const now = link();
  expect(may(now)).toEqual([true]);
  store.answerNewDevice(now, back, false);
  expect(store.accounts()).toEqual([]);
  expect(may(now)).toEqual([true]);
});

it("mine, but sign it out: what was linked there is the person's own from then on", () => {
  const { store, link, sign, may } = set(), laptop = link(), phone = link();
  store.linkAccount(phone, OWN);
  store.answerNewDevice(laptop, phone, true, { said: "", out: true });
  expect([store.byDevice(phone), store.accounts()[0]!.unsure]).toEqual([undefined, undefined]);
  store.removeDevice(laptop, true);
  expect(may(sign(OWN))).toEqual([true]);
});

it("a stranger whom an admin signs out while the person has no browser left doesn't come back as the one who answers", () => {
  const { store, handlers, link, sign, may, by } = set(), laptop = link(), stranger = link();
  store.linkAccount(stranger, FOREIGN);
  store.removeDevice(laptop, true);
  handlers["access.removeDevice"]({ id: stranger }, by("an admin's"));
  expect(may(sign(FOREIGN))).toEqual([false]);
  expect(may(link())).toEqual([true]);
});

it("an account that was ended as somebody else's, or that nobody had vouched for, is never offered as one's own; nor one of somebody else of the same name", () => {
  for (const how of ["no", "unlink"]) {
    const { store, handlers, link, by } = set("owner"), laptop = link(), stranger = link();
    store.setAsking(true);
    store.linkAccount(stranger, FOREIGN);
    if (how === "no") store.answerNewDevice(laptop, stranger, false);
    else handlers["access.signOutOwn"]({ id: stranger }, by(laptop)), handlers["access.unlink"]({ id: store.accounts()[0]!.id }, by(laptop));
    store.ask({ ...FOREIGN, name: "stranger" });
    const a = store.asksWaiting()[0]!;
    expect([how, a.was, store.wasHere(FOREIGN)]).toEqual([how, { person: "Mei", at: expect.any(String) }, false]);
    expect(() => handlers["access.linkAsked"]({ id: a.id }, by(laptop))).toThrow(/wasn't yours here/);
  }
  const { store, handlers, link, by } = set("owner"), laptop = link(), mine = { ...OWN, name: "old mei" };
  store.setAsking(true);
  store.linkAccount(laptop, mine);
  store.invite({ person: "Ada", level: "owner", by: "x" });
  handlers["access.unlink"]({ id: store.accounts()[0]!.id }, by(laptop));
  store.ask(mine);
  expect(store.asksWaiting()[0]!.was!.own).toBe(true);
  store.removePerson("Mei");
  const other = link();
  expect([store.asksWaiting()[0]!.was!.own, store.wasHere(OWN)]).toEqual([undefined, false]);
  expect(() => handlers["access.linkAsked"]({ id: store.asksWaiting()[0]!.id }, by(other))).toThrow(/wasn't yours here/);
});

it("a person is told which accounts were linked in a browser that nobody knows yet", () => {
  const { store, handlers, link, by, services } = set(), laptop = link(), phone = link();
  store.linkAccount(phone, OWN); // while the phone was new
  const added = () => (handlers["access.me"]({}, by(laptop)) as AccessMe).devices!.map((d) => [d.id, d.added]);
  expect(added()).toEqual([[laptop, undefined], [phone, ["google"]]]);
  store.answerNewDevice(laptop, phone, true);
  expect(added()).toEqual([[laptop, undefined], [phone, undefined]]);
  handlers["access.signOutOwn"]({ id: phone }, by(laptop));
  expect([services(), store.accounts()[0]!.unsure]).toEqual([["google"], undefined]);
});
