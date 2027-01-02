/** When the front has what was deleted erased (Q0590): only in a private knowledge base, by a made-up clock. The last test has a real process. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccessStore } from "@zhinu/server/access";
import { Gate } from "@zhinu/server/gate";
import { DEFAULT_LIMITS, type ServerMode } from "@zhinu/server/server-mode";
import { listTrash, moveToTrash, TRASH_DIR } from "@zhinu/server/trash";
import { afterEach, beforeEach, expect, it } from "vitest";
import { REPO } from "../built-files.ts";
import { whoBelongs } from "./belongs.ts";
import { peopleIn, startFront } from "./front.ts";
import { type KbEntry, KbList } from "./kbs.ts";
import { startProcess } from "./spawn.ts";
import { isPrivate, TRASH_FILE, trashDays } from "./trash-days.ts";

const DAY = 86_400_000, HOUR = 3600_000;
let top: string, o: { config: string; shared: string; dir: string }, kbs: KbList, clock: number, asked: string[], said: string[], answer: (kb: KbEntry) => { erased: number; next?: number };
let look: () => Promise<void>;
const start = () => (look = trashDays({ kbs, dir: o.config, log: (l) => void said.push(l), now: () => clock, erase: async (kb) => (asked.push(kb.id), answer(kb)) }));
/** Qixi runs all that time. */
const pass = async (ms: number) => { for (const end = clock + ms; clock < end; await look()) clock = Math.min(end, clock + 6 * HOUR); };
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), "qixi-trash-front-"));
  o = { config: join(top, "config"), shared: join(top, "kb"), dir: join(top, "kbs") };
  for (const d of Object.values(o)) mkdirSync(d);
  kbs = new KbList(o), clock = Date.parse("2027-01-01T10:00:00Z"), asked = [], said = [], answer = () => ({ erased: 0 });
  start();
});
afterEach(() => rmSync(top, { recursive: true, force: true }));

it("only somebody's own one: not the shared one, not one made for several with one person in it, not one that was shared", async () => {
  const own = kbs.add({ name: "Mei's own", by: "mei", own: true }), alone = kbs.add({ name: "Alone", by: "mei" }), was = kbs.add({ name: "Was shared", by: "mei" });
  kbs.change(was.id, (k) => void k.people.push({ id: "ann", level: "editor" }));
  kbs.change(was.id, (k) => void (k.people = k.people.filter((p) => p.id !== "ann")));
  expect(kbs.list().filter(isPrivate).map((k) => k.id)).toEqual([own.id]);
  expect(isPrivate({ ...own, people: [{ id: "mei", level: "editor" }, { id: "ann", level: "viewer" }] })).toBe(false);
  await pass(90 * DAY);
  expect(new Set(asked)).toEqual(new Set([own.id]));
  expect(asked).not.toContain(alone.id);
});

it("neither a paused nor a deleted one", async () => {
  const a = kbs.add({ name: "A", by: "a", own: true }), b = kbs.add({ name: "B", by: "b", own: true });
  kbs.change(a.id, (k) => void (k.paused = { at: "x", by: "ada" })), kbs.change(b.id, (k) => void (k.deleted = { at: "x", by: "b" }));
  await pass(90 * DAY);
  expect(asked).toEqual([]);
});

it("asks when the process said, at least every 30 days, one knowledge base at a look", async () => {
  const a = kbs.add({ name: "A", by: "a", own: true }), b = kbs.add({ name: "B", by: "b", own: true });
  const t0 = clock;
  answer = (kb) => (kb.id === a.id ? { erased: 2, next: t0 + 9 * DAY } : { erased: 0 });
  await pass(DAY + 6 * HOUR); // the first day it only waits
  expect(asked).toEqual([a.id]);
  await look();
  expect(asked).toEqual([a.id, b.id]);
  asked = [];
  await pass(7 * DAY);
  expect(asked).toEqual([]);
  answer = () => ({ erased: 0 });
  await pass(2 * DAY);
  expect(asked).toEqual([a.id]);
  asked = [];
  await pass(31 * DAY);
  expect(asked.sort()).toEqual([a.id, b.id].sort());
  // The log has how many, and no name.
  expect(said).toEqual([`Qixi: ${a.id}: 2 deleted more than 30 days ago erased`]);
});

it("a clock that jumped, a long time off, a file that can't be read: a day more", async () => {
  kbs.add({ name: "A", by: "a", own: true });
  answer = () => ({ erased: 0, next: clock + HOUR });
  await pass(2 * DAY);
  asked = [];
  for (const jump of [4000 * DAY, -4000 * DAY]) {
    clock += jump;
    start();
    await look(), await look();
    clock += DAY - HOUR;
    await look();
    expect(asked).toEqual([]);
    clock += 2 * HOUR;
    await look();
    expect(asked).toHaveLength(1);
    asked = [];
  }
  writeFileSync(join(o.config, TRASH_FILE), "{");
  start();
  clock += 2 * HOUR;
  await look(), await look();
  expect(asked).toEqual([]);
});

it("one that can't doesn't hold up the others, is tried again, and is said once", async () => {
  const a = kbs.add({ name: "A", by: "a", own: true }), b = kbs.add({ name: "B", by: "b", own: true });
  answer = (kb) => { if (kb.id === a.id) throw new Error("the disk is full"); return { erased: 0 }; };
  await pass(3 * DAY);
  expect(asked.filter((x) => x === a.id).length).toBeGreaterThan(3);
  expect(asked.filter((x) => x === b.id)).toHaveLength(1);
  expect(said).toEqual([`Qixi: ${a.id}: what was deleted long ago couldn't be erased: the disk is full. It is tried again`]);
});

it("with real processes: gone from the private one, still there in the shared one and in one for several", async () => {
  const server: ServerMode = { origin: "https://qixi.example.com", host: "qixi.example.com", limits: DEFAULT_LIMITS, rulesLater: true };
  const store = new AccessStore(o.config);
  store.several = true;
  const mei = store.redeem(store.invite({ person: "Mei", level: "editor", by: "test" }).code, "Browser")! && store.personId("Mei")!;
  const own = kbs.add({ name: "Mei's own", by: mei, own: true }), team = kbs.add({ name: "Team", by: mei });
  const gate = new Gate({ server, store }), who = whoBelongs(store, kbs);
  const env = { ...process.env, ZHINU_FEATURES: "core", QIXI_SERVER: "1", QIXI_PUBLIC_URL: server.origin, QIXI_SEVERAL_KBS: "1", ZHINU_KB: o.shared, ZHINU_CONFIG_DIR: o.config, QIXI_NO_PAGES: "1" };
  const f = await startFront({ server, kbs, who, gate, dist: { zhinu: o.shared, niulang: o.shared }, port: 0, sleepMs: 60_000, max: 9, lookMs: 10_000_000, log: (t) => void said.push(t), now: () => clock, start: startProcess({ program: join(REPO, "apps/qixi/src/main.ts"), people: (kb) => peopleIn(gate, kb, who(kb)), env }) });
  try {
    await f.look(); // the first look notes the time
    const all = [own.folder, team.folder, o.shared];
    const entries = all.map((folder) => {
      mkdirSync(join(folder, "projects/old"), { recursive: true });
      writeFileSync(join(folder, "projects/old/secret-name.txt"), "x");
      return moveToTrash(folder, ["projects/old"], { who: { by: "Mei", origin: "human" }, at: new Date(clock - 31 * DAY).toISOString() });
    });
    clock += DAY - HOUR;
    await f.look();
    clock += 2 * HOUR;
    await f.look(), await f.look();
    expect(all.map((folder, i) => existsSync(join(folder, TRASH_DIR, entries[i]!.id)))).toEqual([false, true, true]);
    expect(all.map((folder) => listTrash(folder).length)).toEqual([0, 1, 1]);
    expect(said.filter((l) => l.includes("erased"))).toEqual([`Qixi: ${own.id}: 1 deleted more than 30 days ago erased`]);
    expect(JSON.stringify(JSON.parse(readFileSync(join(o.config, TRASH_FILE), "utf8")))).not.toContain("secret");
    // A process that is asked all the same refuses where it isn't private.
    const l = await f.processes.use(team);
    await expect((l.running as unknown as { eraseTrash(now: Date): Promise<unknown> }).eraseTrash(new Date(clock))).rejects.toThrow(/Only in a private/);
    l.done();
  } finally {
    await f.close();
  }
}, 180_000);
