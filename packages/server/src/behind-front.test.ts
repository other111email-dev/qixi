/** What one knowledge base's process sees of the server's sign-in files (Qixi Q0112); the way in is held by apps/qixi/src/front/front.test.ts. */
import { mkdirSync, mkdtempSync, realpathSync, statfsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { accessHandlers } from "./access/handlers.ts";
import { DEFAULT_LIMITS } from "./access/server-mode.ts";
import { AccessStore } from "./access/store.ts";
import { GateBehindFront, peopleHere } from "./behind-front.ts";
import { secrets } from "./fence.ts";
import { ServerPage } from "./server-page.ts";
import { mayNotRead } from "./sim/box.ts";

afterEach(() => void vi.unstubAllEnvs());

const server = { origin: "https://q.example.com", host: "q.example.com", limits: DEFAULT_LIMITS };

it("knows people by what the front said and nothing else: who, what they may do, who asks to join; and lets nobody in by itself (Q0144)", () => {
  const dir = mkdtempSync(join(tmpdir(), "qixi-behind-")), store = new AccessStore(dir), token: Record<string, string> = {};
  store.several = true;
  for (const [person, level] of [["Ben", "owner"], ["Mei", "editor"], ["Tom", "editor"]] as const) token[person] = store.redeem(store.invite({ person, level, by: "t" }).code, "t")!.token;
  const { id: key } = store.addProgram("Mei", "Codex"), tom = store.personId("Tom")!;
  store.removePerson("Tom");
  const gate = new GateBehindFront({ server, key: "k", prefix: "/k/private123" }), device = (p: string) => store.byToken(token[p]!)!.device;
  try {
    expect([gate.store.people(), gate.waiting(), gate.standing({ via: "device", device: device("Mei") })]).toEqual([[], 0, undefined]); // not told yet
    const mei = { id: store.personId("Mei")!, level: "owner" as const };
    const told = peopleHere(store, [mei], { was: () => false });
    expect(JSON.stringify(told)).not.toMatch(/Ben|Tom|hash/);
    gate.setPeople(told);
    expect(gate.store.people().map((p) => [p.name, p.level])).toEqual([["Mei", "editor"]]); // no owner of the server, whatever was said
    expect([gate.standing({ via: "device", device: device("Mei") })?.level, gate.standing({ via: "key", device: key })?.level, gate.standing({ via: "device", device: device("Ben") })]).toEqual(["editor", "editor", undefined]);
    expect([gate.store.byToken(token["Mei"]!), gate.services(), gate.accounts(true), gate.asking()]).toEqual([undefined, [], [], undefined]);
    expect([gate.store.wasRemoved("Tom", tom), gate.store.wasRemoved("Mei", mei.id)]).toEqual([true, false]);
    expect(gate.addresses()).toEqual(["https://q.example.com/k/private123"]); // where a program connects
    const h = accessHandlers({ gate: () => gate, standing: () => ({ level: "owner", person: "Mei" }), connected: () => new Set() }), c = { actor: { kind: "human" as const, id: "Mei" } };
    expect(() => h["access.invite"]({ person: "Kim", level: "owner" }, c)).toThrow(/Load the page again/);
    expect(() => h["access.phone"]({}, c)).toThrow(/Load the page again/);
    expect(gate.store.everybody().people).toEqual([]);
    gate.setPeople(peopleHere(store, [mei], { was: () => true, server: { asking: 3 } }));
    expect([gate.waiting(), gate.store.everybody().people.map((p) => p.name), gate.store.removed().map((g) => g.name)]).toEqual([3, ["Ben", "Mei"], ["Tom"]]);
  } finally {
    gate.close();
  }
});

it("a new browser isn't told of its person's other ones by a knowledge base's process either (Q0290)", () => {
  const store = new AccessStore(mkdtempSync(join(tmpdir(), "qixi-behind-")));
  store.several = true;
  const [first, other] = [0, 1].map(() => store.byToken(store.redeem(store.invite({ person: "Mei", level: "editor", by: "t" }).code, "t")!.token)!.device) as [string, string];
  const gate = new GateBehindFront({ server, key: "k", prefix: "/k/private123" });
  try {
    gate.setPeople(peopleHere(store, [{ id: store.personId("Mei")!, level: "editor" }], { was: () => false }));
    const h = accessHandlers({ gate: () => gate, standing: () => ({ level: "editor", person: "Mei" }), connected: () => new Set() });
    const told = (device: string) => (h["access.me"]({}, { actor: { kind: "human", id: "Mei" }, access: { via: "device", device } } as never) as { devices?: { id: string }[] }).devices?.map((d) => d.id);
    expect([told(first), told(other)]).toEqual([[first, other], undefined]);
  } finally {
    gate.close();
  }
});

it("what somebody turned off on their computer is known in their knowledge base's process, and isn't changed there (Q0571)", () => {
  const store = new AccessStore(mkdtempSync(join(tmpdir(), "qixi-behind-")));
  store.several = true;
  const device = store.byToken(store.redeem(store.invite({ person: "Mei", level: "editor", by: "t" }).code, "t")!.token)!.device;
  store.pairComputer(store.setupCode("Mei", device, true).code, "Laptop", () => true);
  const id = store.programs("Mei").find((p) => p.computer)!.id;
  store.turnOn(id, "antigravity", false);
  const gate = new GateBehindFront({ server, key: "k", prefix: "/k/private123" }), tell = () => gate.setPeople(peopleHere(store, [{ id: store.personId("Mei")!, level: "editor" }], { was: () => false }));
  try {
    tell();
    expect(gate.store.offOn(id)).toEqual(["antigravity"]);
    expect(() => gate.store.turnOn(id, "antigravity", true)).toThrow();
    store.turnOn(id, "antigravity", true);
    tell();
    expect([gate.store.offOn(id), gate.store.isComputer(id)]).toEqual([[], true]);
  } finally {
    gate.close();
  }
});

it("the Server page doesn't say how much room the others take", async () => {
  const kb = mkdtempSync(join(tmpdir(), "qixi-behind-")), s = statfsSync(kb), free = s.bavail * s.bsize;
  const none = () => undefined, page = new ServerPage({ keysLeft: () => false, kb, people: () => [], here: () => false, ai: () => ({ models: [], keys: [], people: [], off: false }) as never, jobs: () => [], stopJob: none, live: () => [], stopLive: async () => undefined, backups: none, floor: () => free * 0.75, niulangOff: () => false });
  const said = async () => (await page.state()).look.find((l) => l.kind === "disk")!.text;
  expect(await said()).toMatch(/Below [\d.]+ [GM]B, one more backup's worth/);
  vi.stubEnv("QIXI_SEVERAL_KBS", "1");
  expect(await said()).toMatch(/free\. When only the next backup still fits/);
});

it("a program in the sandbox is kept from the server's own settings too, not only from this process's", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qixi-secret-"))), own = join(dir, "config", "kbs", "abc");
  mkdirSync(own, { recursive: true });
  vi.stubEnv("ZHINU_CONFIG_DIR", own);
  expect(secrets()).toContain(own);
  expect(secrets()).not.toContain(join(dir, "config"));
  vi.stubEnv("QIXI_KB_ID", "abc");
  expect(secrets()).toContain(join(dir, "config"));
  // A Linux user for each (Q0144): the settings lie beside the knowledge bases, whose models a simulation reads.
  const mine = join(dir, "settings", "abc"), others = join(dir, "settings", "xyz"), model = join(dir, "kbs", "abc", "m.lib"), shared = join(dir, "kb", "m.lib");
  for (const f of [join(mine, "ai.json"), join(others, "ai.json"), model, shared]) (mkdirSync(dirname(f), { recursive: true }), writeFileSync(f, ""));
  vi.stubEnv("ZHINU_CONFIG_DIR", mine);
  expect([model, shared].map(mayNotRead)).toEqual([undefined, undefined]);
  expect([join(mine, "ai.json"), join(others, "ai.json")].map(mayNotRead)).toEqual([expect.stringMatching(/settings/), expect.stringMatching(/settings/)]);
});

it("a knowledge base's process knows which browsers nobody has confirmed, and the programs whose keys were made in one (Q0572)", () => {
  const store = new AccessStore(mkdtempSync(join(tmpdir(), "qixi-behind-")));
  store.several = true;
  const [first, other] = [0, 1].map(() => store.byToken(store.redeem(store.invite({ person: "Mei", level: "editor", by: "t" }).code, "t")!.token)!.device) as [string, string];
  const keys = [first, other].map((d) => store.addProgram("Mei", "Codex", d).id), gate = new GateBehindFront({ server, key: "k", prefix: "/k/private123" });
  const tell = () => gate.setPeople(peopleHere(store, [{ id: store.personId("Mei")!, level: "editor" }], { was: () => false })), now = () => [first, other, ...keys].map((d) => gate.store.unconfirmed(d));
  try {
    tell();
    expect([now(), [first, other, ...keys].map((d) => store.unconfirmed(d)), gate.store.mayAnswer(other)]).toEqual([[false, true, false, true], [false, true, false, true], false]);
    store.answerNewDevice(first, other, true);
    tell();
    expect([now(), gate.store.mayAnswer(other)]).toEqual([[false, false, false, false], true]);
  } finally {
    gate.close();
  }
});
