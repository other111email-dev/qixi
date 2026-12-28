/** The task list's rules on their own (Q0125): a clock of its own, no session. With people and agents: packages/mcp/src/tasks.test.ts. */
import { appendFileSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Task, TaskMay } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import type { RoomsWho } from "../rooms/rooms.ts";
import { TaskFiles } from "./store.ts";
import { Tasks, whoMayBeTold } from "./tasks.ts";

function list() {
  let now = Date.parse("2026-12-28T10:00:00Z");
  const kb = mkdtempSync(join(tmpdir(), "zhinu-tasks-unit-")), who: Record<string, RoomsWho> = {
    ben: { name: "Ben", person: "p1", level: "owner" }, mei: { name: "Mei", person: "p2", level: "editor" }, ann: { name: "Ann", person: "p3", level: "editor" },
    benA: { name: "Ben", person: "p1", level: "owner", program: "A" }, meiA: { name: "Mei", person: "p2", level: "editor", program: "B" }, meiB: { name: "Mei", person: "p2", level: "editor", program: "C" },
  };
  const make = () => new Tasks({
    settings: join(kb, "settings"), kb: () => kb, who: (c: string) => who[c], people: () => [who.ben!, who.mei!, who.ann!], connected: () => [],
    tell: () => undefined, nudge: () => undefined, find: () => undefined, known: (l: unknown) => l, check: async () => [], changes: () => undefined,
  } as never, () => now);
  let t = make();
  const h = () => t.handlers(), as = (id: string) => ({ id, actor: { kind: who[id]!.program ? "agent" : "human", id } }) as never;
  return {
    kb, later: (min: number) => void (now += min * 60_000), restart: () => void (t = make()), alive: (c: string) => t.alive(c, who[c]!, undefined),
    add: (c: string, p: object) => h()["tasks.add"](p as never, as(c)),
    act: (c: string, x: Task, what: TaskMay, more = {}) => h()["tasks.do"]({ task: x.id, lease: x.lease, what, ...more }, as(c)),
    get: (c: string, x: Task) => h()["tasks.get"]({ task: x.id }, as(c)),
    next: (c: string) => h()["tasks.next"]({}, as(c)),
    say: (c: string, x: Task, what: "done" | "back" | "still" | "opinion", text = "x") => h()["tasks.say"]({ task: x.id, lease: x.lease, what, text }, as(c)),
    mine: (c: string, p: object) => h()["tasks.mine"](p, as(c)),
  };
}
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);

describe("an agent that has gone quiet", () => {
  it("after 30 minutes without a call others may take over; a late hand-in counts until they do", async () => {
    const l = list(), t = await l.act("mei", await l.add("ben", { title: "A" }), "give");
    await l.alive("meiA");
    await l.say("meiA", t, "still");
    l.later(20);
    await l.alive("meiA");
    l.later(20);
    expect((await l.get("ann", t)).holder?.quiet).toBeUndefined();
    expect(await why(l.act("ann", t, "over"))).not.toBe("");
    l.later(11);
    expect(await l.get("ann", t)).toMatchObject({ holder: { quiet: true }, may: expect.arrayContaining(["over", "free"]) });
    expect((await l.say("meiA", t, "done")).state).toBe("check");
    const u = await l.act("mei", await l.add("ben", { title: "B" }), "give");
    l.later(31);
    const mine = await l.act("ann", u, "over");
    expect(mine).toMatchObject({ lease: 2, holder: { name: "Ann" } });
    expect(await why(l.say("meiA", u, "done"))).toMatch(/isn't yours any more/);
    expect((await l.get("ben", u)).state).toBe("work");
  });
});

describe("choosing by itself", () => {
  it("is off until its person says so, one at a time, not above the number in 24 hours, also after a restart", async () => {
    const l = list();
    for (const title of ["A", "B", "C"]) await l.add("ben", { title, kind: "look" });
    expect((await l.next("meiA")).task).toBeUndefined();
    expect(await why(l.mine("meiA", { choose: "self" }))).toMatch(/person/);
    await l.mine("mei", { choose: "self", kinds: ["look"], perDay: 1 });
    const { task } = await l.next("meiA");
    expect(task).toMatchObject({ title: "A", holder: { self: true } });
    // Her other program is the same agent.
    expect((await l.next("meiB")).task?.title ?? "none").toMatch(/A|none/);
    await l.say("meiA", task!, "done");
    l.restart();
    expect((await l.next("meiA")).task).toBeUndefined();
    l.later(25 * 60);
    expect((await l.next("meiA")).task?.title).toBe("B");
    // Off again: nothing new.
    await l.mine("mei", { choose: "told" });
    l.later(25 * 60);
    await l.mine("ben", { choose: "self", kinds: ["check"], perDay: 10 });
    expect((await l.next("benA")).task).toBeUndefined(); // no "checking" on the list
  });
});

describe("nobody checks their own agent's work with that agent", () => {
  it("nor with another program of theirs; and no agent accepts", async () => {
    const l = list(), t = await l.act("mei", await l.add("ben", { title: "A" }), "give"), done = await l.say("meiA", t, "done");
    expect(await why(l.act("mei", done, "look"))).not.toBe("");
    for (const c of ["meiA", "meiB", "benA"]) {
      expect(await why(l.say(c, done, "opinion"))).not.toBe("");
      expect(await why(l.act(c, done, "accept"))).toMatch(c === "benA" ? /no such task/ : /person/); // Ben's agent doesn't even know of it
    }
    expect((await l.act("mei", done, "accept")).state).toBe("done");
  });
});

describe("the log", () => {
  it("leaves out what a later Qixi may add, and keeps it", async () => {
    const l = list(), t = await l.add("ben", { title: "A" }), log = join(l.kb, "chat/tasks/log.jsonl");
    appendFileSync(log, `${JSON.stringify([{ task: t.id, did: "a-later-thing", at: "2027-01-01T00:00:00Z", by: { name: "Ben" }, what: 1 }])}\n`);
    l.restart();
    const mine = await l.act("mei", t, "take");
    expect(mine).toMatchObject({ title: "A", state: "work" });
    expect(readFileSync(log, "utf8")).toContain("a-later-thing");
  });
  it("two processes that write at once both keep theirs", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "zhinu-tasks-two-")), "chat/tasks"), a = new TaskFiles(dir), b = new TaskFiles(dir);
    const put = (s: TaskFiles, id: string) => s.change((_b, p, list) => p({ task: id, at: new Date().toISOString(), did: "added", by: { name: "Ben" }, list, title: id, where: "", until: "", links: [] } as never));
    await Promise.all(Array.from({ length: 20 }, (_, i) => put(i % 2 ? a : b, `t${i}`)));
    expect(await a.read((x) => x.count("open"))).toBe(20);
    expect(await b.read((x) => x.count("open"))).toBe(20);
  });
});

describe("who may be told of a new task", () => {
  const task = { state: "open", kind: "look", gave: [] } as never, many = Array.from({ length: 1000 }, (_, i) => ({ name: `P${i % 400}`, person: `p${i % 400}` }));
  it("a few by chance and not all, one for each person, spread over some seconds", () => {
    const told = whoMayBeTold(task, many, () => true);
    expect(told).toHaveLength(3);
    expect(new Set(told.map((x) => x.who.person)).size).toBe(3);
    for (const x of told) expect(x.afterMs).toBeLessThan(20_000);
    const names = new Set(Array.from({ length: 30 }, () => whoMayBeTold(task, many, () => true)[0]!.who.person));
    expect(names.size).toBeGreaterThan(1);
  });
  it("nobody whose person didn't allow it, nor of a suggestion, a person's task or one that is taken", () => {
    expect(whoMayBeTold(task, many, (w) => w.person === "p7").map((x) => x.who.person)).toEqual(["p7"]);
    for (const no of [{ suggested: true }, { person: true }, { kind: undefined }, { state: "work" }]) expect(whoMayBeTold({ ...(task as object), ...no } as never, many, () => true)).toEqual([]);
    expect(whoMayBeTold({ ...(task as object), gave: [{ name: "P1", person: "p1", agent: true }] } as never, [{ name: "P1", person: "p1" }], () => true)).toEqual([]);
  });
});

it("the list knows nothing of circuits: only cells.ts does", () => {
  for (const f of readdirSync(import.meta.dirname).filter((x) => /^(tasks|log|store)\.ts$/.test(x))) expect(readFileSync(join(import.meta.dirname, f), "utf8"), f).not.toMatch(/runErc|Project\b|designId|checkFootprints|from "\.\/cells|from "\.\.\/(session|design|footprints)/);
});
