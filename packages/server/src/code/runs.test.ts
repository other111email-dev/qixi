/** Several live runs (D0532) over real connections of a server (Q0059): whose they are, who may work them, the limits, and that nothing is left. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, connectSession, type LiveState, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket as WS } from "ws";
import { DEFAULT_LIMITS } from "../access/server-mode.ts";
import { CODE_TOOLS } from "../../../agent/src/code-tools.ts";
import { AccessStore } from "../access/store.ts";
import { serve } from "../index.ts";
import { CodeHost } from "./handlers.ts";
import { LiveWorker } from "./live-host.ts";
import type { LiveAsk } from "./live-types.ts";
import { GIVEN_MS, type Run, type RunClient, Runs, type RunsEnv } from "./runs.ts";

const KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = KB;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "all";
process.env.ARDUINO_PACKAGES = join(KB, "none"); // the example ships built: no compiler is needed
process.env.ZHINU_LIVE_RUNS = "3";
process.env.ZHINU_LIVE_GRACE_MS = "1500";

const PROGRAM = "knob-dimmer";
const store = new AccessStore();
const open: SessionClient[] = [];
let http: Server, first = "", second = "";
async function page(person: string, level: AccessLevel, cell?: string): Promise<{ c: SessionClient; seen: (LiveState | null)[] }> {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
  const headers = { host: "q.example", origin: "https://q.example", cookie: `__Host-qixi_device=${token}`, "x-forwarded-for": "203.0.113.9" };
  const c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: person }, class extends WS {
    constructor(url: string) {
      super(url, { headers });
    }
  } as never);
  open.push(c);
  const seen: (LiveState | null)[] = [];
  c.on("live", (s) => seen.push(s));
  if (cell) await c.call("cell.open", { id: cell });
  return { c, seen };
}
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
const state = async (c: SessionClient) => (await c.call("live.state", {})).state;
const knob = (c: SessionClient, value: number, run?: string) => c.call("live.input", { ref: "RV1", input: { kind: "position", value }, ...(run ? { run } : {}) });

beforeAll(async () => {
  http = await serve(0, {}, { server: { origin: "https://q.example", host: "q.example", limits: { ...DEFAULT_LIMITS, freeBytes: 1 }, rulesLater: true } });
  const { c } = await page("Ben", "owner");
  first = (await c.call("examples.add", { id: PROGRAM })).designId;
  // A second cell with a program: the example once more, the first no longer known as one.
  const readme = join(KB, "projects", `${PROGRAM}.cell`, "README.md");
  writeFileSync(readme, readFileSync(readme, "utf8").replace(/^example: .*\n/m, ""));
  second = (await c.call("examples.add", { id: PROGRAM })).designId;
  expect(second).not.toBe(first);
  c.close();
}, 60_000);
afterAll(() => {
  for (const c of open) c.close();
  http.close();
});

it("somebody who can't build hears why and what plays here, not only to build it", { timeout: 60_000 }, async () => {
  const mei = await page("Mei", "editor");
  await mei.c.call("cell.open", { id: (await mei.c.call("examples.add", { id: "knob-servo" })).designId });
  expect(await why(mei.c.call("live.start", { program: "knob-servo" }))).toMatch(/^knob-servo isn't built yet\. .*owner.*Knob dimmer comes built and plays here right away$/);
});

describe("several live runs", () => {
  it("two people run the same program at once, each with their own knob, breakpoints and place in time", async () => {
    const mei = await page("Mei", "editor", first), li = await page("Li", "editor", first);
    const a = await mei.c.call("live.start", { program: PROGRAM, paused: true });
    expect(a).toMatchObject({ by: "Mei", may: "own", others: false, cell: first });
    // Li sees Mei's until there is one of Li's own.
    expect(await state(li.c)).toMatchObject({ id: a.id, by: "Mei", may: "watch" });
    const b = await li.c.call("live.start", { program: PROGRAM, paused: true });
    expect(b.id).not.toBe(a.id);
    await knob(mei.c, 0.9);
    await li.c.call("code.breaks", { program: PROGRAM, file: "knob-dimmer.ino", lines: [20] });
    expect((await mei.c.call("code.breaks", { program: PROGRAM })).breaks).toEqual({});
    expect(await li.c.call("live.do", { do: "toBreak" })).toMatchObject({ stopped: "breakpoint", at: { line: 20 } });
    const [m, l] = [(await state(mei.c))!, (await state(li.c))!];
    expect([m.id, l.id]).toEqual([a.id, b.id]);
    expect(m.t).toBeLessThan(l.t);
    expect([m.parts["RV1"]!.position, l.parts["RV1"]!.position]).toEqual([0.9, 0.2]);
    // Nobody was sent the other's once they had their own.
    expect(mei.seen.every((s) => s?.id === a.id)).toBe(true);
    // Li's ends: Li sees Mei's again, and Mei's never noticed.
    expect((await li.c.call("live.do", { do: "stop" })).status).toBe("ended");
    expect(li.seen.at(-1)).toMatchObject({ id: a.id, may: "watch" });
    expect((await state(mei.c))!.id).toBe(a.id);
    await mei.c.call("live.do", { do: "stop" });
    expect(await state(li.c)).toBeNull();
    for (const x of [mei, li]) x.c.close();
  }, 60_000);

  it("only its person works a run, until they let the other editors; a viewer never; the owner may only end it", async () => {
    const mei = await page("Mei", "editor", first), li = await page("Li", "editor", first), vi = await page("Vi", "viewer", first), ben = await page("Ben", "owner", first);
    const run = await mei.c.call("live.start", { program: PROGRAM, paused: true });
    const tries = (c: SessionClient) => [knob(c, 0.5), c.call("live.do", { do: "play" }), c.call("live.do", { do: "step" }), c.call("live.detail", { from: 0, to: 0.001 })];
    for (const who of [li, ben]) for (const p of tries(who.c)) expect(await why(p)).toMatch(/This is Mei's run: you can watch it/);
    expect(await why(li.c.call("live.do", { do: "stop" }))).toMatch(/Mei's run/);
    expect(await why(li.c.call("live.allow", { others: true }))).toMatch(/Mei's run/);
    expect(await why(knob(vi.c, 0.5))).toMatch(/viewer|look/i);
    expect(await state(vi.c)).toMatchObject({ id: run.id, may: "watch" });
    expect((await li.c.call("live.traces", { from: 0, to: 1, names: ["D9"] })).traces).toHaveLength(1);
    expect((await state(mei.c))!.parts["RV1"]!.position).toBe(0.2);

    expect(await mei.c.call("live.allow", { others: true })).toMatchObject({ others: true });
    await expect.poll(() => li.seen.at(-1)).toMatchObject({ id: run.id, may: "steer" });
    expect(vi.seen.at(-1)).toMatchObject({ may: "watch" });
    expect(await why(knob(li.c, 0.6))).toMatch(/Mei's run, not yours: say that you mean it/);
    expect(await knob(li.c, 0.6, run.id)).toMatchObject({ by: "Mei", parts: { RV1: { position: 0.6 } } });
    expect(await why(li.c.call("live.allow", { others: false, run: run.id }))).toMatch(/Only Mei says/);
    expect(await why(knob(vi.c, 0.5))).not.toBe("");
    await mei.c.call("live.allow", { others: false });
    expect(await why(knob(li.c, 0.7))).toMatch(/Mei's run/);
    expect(await why(ben.c.call("live.do", { do: "stop" }))).toMatch(/Mei's run, not yours/);
    expect((await ben.c.call("live.do", { do: "stop", run: run.id })).status).toBe("ended");
    expect(await state(mei.c)).toBeNull();
    for (const x of [mei, li, vi, ben]) x.c.close();
  }, 60_000);

  it("once one's own run has ended, the next click leaves the other people's alone", async () => {
    const mei = await page("Mei", "editor", first), ben = await page("Ben", "owner", first);
    const hers = await mei.c.call("live.start", { program: PROGRAM });
    await mei.c.call("live.allow", { others: true });
    const his = await ben.c.call("live.start", { program: PROGRAM });
    // Stop twice, as the buttons send it, and as something that names no run does.
    expect(await ben.c.call("live.do", { do: "stop", run: his.id })).toMatchObject({ id: his.id, status: "ended" });
    expect(await why(ben.c.call("live.do", { do: "stop", run: his.id }))).toBe("That run has ended; what runs here now is Mei's");
    expect(await why(ben.c.call("live.do", { do: "stop" }))).toMatch(/Mei's run, not yours/);
    for (const p of [ben.c.call("live.do", { do: "seek", t: 0, run: his.id }), knob(ben.c, 0.9, his.id), ben.c.call("live.allow", { others: false, run: his.id }), ben.c.call("live.detail", { from: 0, to: 0.001, run: his.id })]) expect(await why(p)).toMatch(/That run has ended/);
    expect(await state(mei.c)).toMatchObject({ id: hers.id, status: "playing", others: true });
    // Named, it is meant.
    expect(await ben.c.call("live.do", { do: "pause", run: hers.id })).toMatchObject({ id: hers.id, status: "paused" });
    await mei.c.call("live.do", { do: "stop" });
    expect(await why(ben.c.call("live.do", { do: "stop", run: hers.id }))).toBe("That run has ended");
    for (const x of [mei, ben]) x.c.close();
  }, 60_000);

  it("breakpoints are one's own, and go into another's run only when it is named", async () => {
    const mei = await page("Mei", "editor", first), li = await page("Li", "editor", first), file = "knob-dimmer.ino";
    const hers = await mei.c.call("live.start", { program: PROGRAM });
    await mei.c.call("live.allow", { others: true });
    for (const x of [mei, li]) await x.c.call("code.breaks", { program: PROGRAM, file, lines: [] }); // an earlier test's
    const of = async (c: SessionClient, run?: string) => (await c.call("code.breaks", { program: PROGRAM, ...(run ? { run } : {}) })).breaks[file];
    const playsOn = async () => {
      const t = (await state(mei.c))!.t;
      await expect.poll(async () => (await state(mei.c))!.t, { timeout: 20_000 }).toBeGreaterThan(t + 0.1);
      expect(await state(mei.c)).toMatchObject({ id: hers.id, status: "playing" });
      expect(await of(mei.c)).toBeUndefined();
    };
    // Li's agent, with the agent tool's own code: to pause, naming no run; then to start Li's own.
    const call = ((m: never, p: never) => li.c.call(m, p)) as never, tool = CODE_TOOLS.find((t) => t.name === "live_run")!;
    const breakpoints = { file, lines: [20] };
    expect(await why(tool.run({ action: "pause", breakpoints } as never, { call } as never))).toMatch(/no run on this cell\. This is Mei's/);
    expect(await of(li.c)).toBeUndefined();
    await playsOn();
    await tool.run({ action: "start", program: PROGRAM, breakpoints } as never, { call } as never);
    await expect.poll(async () => await state(li.c), { timeout: 20_000 }).toMatchObject({ by: "Li", stopped: "breakpoint", at: { line: 20 } });
    await playsOn();
    // Li's has ended: what Li sets now is for Li's next one.
    await li.c.call("live.do", { do: "stop" });
    expect(await state(li.c)).toMatchObject({ id: hers.id, may: "steer" });
    await li.c.call("code.breaks", { program: PROGRAM, file, lines: [20, 21] });
    await playsOn();
    expect(await of(li.c)).toEqual([20, 21]);
    // Named, it is meant.
    expect(await of(li.c, hers.id)).toBeUndefined();
    await li.c.call("code.breaks", { program: PROGRAM, file, lines: [20], run: hers.id });
    await expect.poll(() => state(mei.c), { timeout: 20_000 }).toMatchObject({ id: hers.id, stopped: "breakpoint" });
    expect(await of(mei.c)).toEqual([20]);
    await mei.c.call("code.breaks", { program: PROGRAM, file, lines: [] });
    // With a run of one's own, another's can still be named; a watcher's curves are of the run asked for.
    const own = await li.c.call("live.start", { program: PROGRAM, paused: true });
    expect(await li.c.call("live.do", { do: "seek", t: 0, run: hers.id })).toMatchObject({ id: hers.id, t: 0 });
    expect((await li.c.call("live.traces", { from: 0, to: 1, names: ["D9"], run: hers.id })).traces[0]!.t.length).toBeGreaterThan(0);
    await mei.c.call("live.do", { do: "stop" });
    for (const p of [li.c.call("live.traces", { from: 0, to: 1, names: ["D9"], run: hers.id }), li.c.call("code.breaks", { program: PROGRAM, file, lines: [], run: hers.id }), li.c.call("live.do", { do: "stop", run: hers.id })]) expect(await why(p)).toBe("That run has ended");
    expect((await state(li.c))!.id).toBe(own.id);
    await li.c.call("live.do", { do: "stop" });
    for (const x of [mei, li]) x.c.close();
  }, 90_000);

  it("a person's second program is refused in words, and has room once the first is stopped or nobody watches it", async () => {
    const mei = await page("Mei", "editor", first), other = await page("Mei", "editor", second);
    const a = await mei.c.call("live.start", { program: PROGRAM });
    // The same cell again: a fresh start of theirs, not a second one.
    expect((await mei.c.call("live.start", { program: PROGRAM })).id).not.toBe(a.id);
    expect(await why(other.c.call("live.start", { program: PROGRAM }))).toMatch(/You have a program running live already \(knob.dimmer.*\), as many as this server's owner allows at once: stop it first/i);
    mei.c.close();
    let said = "?";
    for (let i = 0; i < 25 && said; i++) (said = await why(other.c.call("live.start", { program: PROGRAM })), said && (await new Promise((r) => setTimeout(r, 200))));
    expect(said).toBe("");
    other.c.close();
  }, 60_000);

  it("a run waits as soon as its last window closes, and is ended after a while; the cell is free again", async () => {
    const mei = await page("Mei", "editor", first), a = await mei.c.call("live.start", { program: PROGRAM });
    mei.c.close();
    await new Promise((r) => setTimeout(r, 300));
    const back = await page("Mei", "editor", first), s = (await state(back.c))!;
    expect(s).toMatchObject({ id: a.id, status: "paused" });
    back.c.close();
    await new Promise((r) => setTimeout(r, 3500));
    const later = await page("Mei", "editor", first);
    expect(await state(later.c)).toBeNull();
    later.c.close();
  }, 60_000);
});

describe("starting and stopping at the same moment", () => {
  /** Every worker asked anything from now on, what it was asked, and one kind of question held up a while. */
  function watch(hold?: LiveAsk["ask"], ms = 500) {
    const ask = LiveWorker.prototype.ask, workers = new Map<LiveWorker, string[]>();
    const spy = vi.spyOn(LiveWorker.prototype, "ask").mockImplementation(async function (this: LiveWorker, q: LiveAsk, wait?: number) {
      workers.set(this, [...(workers.get(this) ?? []), q.ask]);
      if (q.ask === hold) await new Promise((r) => setTimeout(r, ms));
      return ask.call(this, q, wait) as never;
    } as never);
    return { workers, alive: () => [...workers.keys()].filter((w) => !w.ended.aborted), [Symbol.dispose]: () => spy.mockRestore() };
  }

  it("two Plays at once beside a run leave one run, and Stop leaves no worker", async () => {
    const one = await page("Mei", "editor", first), two = await page("Mei", "editor", first);
    using w = watch();
    await one.c.call("live.start", { program: PROGRAM });
    const both = await Promise.allSettled([one, two].map((x) => x.c.call("live.start", { program: PROGRAM })));
    expect(both.filter((x) => x.status === "fulfilled").length).toBeGreaterThan(0);
    expect(w.workers.size).toBe(3);
    await expect.poll(() => w.alive().length, { timeout: 5000 }).toBe(1);
    const now = (await state(one.c))!;
    expect((await state(two.c))!.id).toBe(now.id);
    await two.c.call("live.do", { do: "stop" });
    await expect.poll(() => w.alive(), { timeout: 5000 }).toEqual([]);
    expect(await state(one.c)).toBeNull();
    for (const x of [one, two]) x.c.close();
  }, 60_000);

  it("Stop ends the run it was pressed for, not one started while it waited", async () => {
    const one = await page("Mei", "editor", first), two = await page("Mei", "editor", first);
    const old = await one.c.call("live.start", { program: PROGRAM });
    let fresh: LiveState;
    {
      using w = watch("state", 400);
      const stop = one.c.call("live.do", { do: "stop" });
      await expect.poll(() => w.workers.size, { timeout: 5000 }).toBe(1);
      fresh = await two.c.call("live.start", { program: PROGRAM });
      expect(await stop).toMatchObject({ id: old.id, status: "ended" });
    }
    expect(fresh.id).not.toBe(old.id);
    expect(await state(one.c)).toMatchObject({ id: fresh.id, status: "playing" });
    await one.c.call("live.do", { do: "stop" });
    for (const x of [one, two]) x.c.close();
  }, 60_000);

  it("a look at a run that ends meanwhile finds none; a Play overtaken by the next answers with that one", async () => {
    const one = await page("Mei", "editor", first), two = await page("Mei", "editor", first);
    await one.c.call("live.start", { program: PROGRAM, paused: true });
    {
      using w = watch("state", 1500);
      const look = state(two.c);
      await expect.poll(() => w.workers.size, { timeout: 5000 }).toBe(1);
      const stop = one.c.call("live.do", { do: "stop" });
      expect((await stop).status).toBe("ended");
      expect(await look).toBeNull();
    }
    {
      using w = watch("begin", 500);
      const a = one.c.call("live.start", { program: PROGRAM });
      await expect.poll(() => [...w.workers.values()].flat(), { timeout: 20_000 }).toContain("begin");
      const b = await two.c.call("live.start", { program: PROGRAM });
      expect((await a).id).toBe(b.id);
    }
    await one.c.call("live.do", { do: "stop" });
    for (const x of [one, two]) x.c.close();
  }, 60_000);

  it("a run whose last window closes while it starts doesn't play", async () => {
    const mei = await page("Mei", "editor", first);
    using w = watch("begin", 800);
    void mei.c.call("live.start", { program: PROGRAM }).catch(() => undefined);
    await expect.poll(() => [...w.workers.values()].flat(), { timeout: 20_000 }).toContain("begin");
    mei.c.close();
    // Left alone it is ended like any other, and never played.
    await expect.poll(() => w.alive(), { timeout: 10_000 }).toEqual([]);
    expect([...w.workers.values()].flat()).not.toContain("play");
  }, 60_000);
});

describe("the runs' own rules", () => {
  const human = (id: string): RunClient => ({ actor: { kind: "human", id } });
  function setup(total = 2) {
    const ended: string[] = [], shut = new Set<RunClient>(), told = new Map<string, LiveState | null>(), on = new Map<string, RunClient[]>();
    const env: RunsEnv = { windows: (c) => on.get(c ?? "") ?? [], who: (c) => ({ ...(c.actor.kind === "human" ? { person: c.actor.id } : {}), owner: false, edits: true }), here: (p) => [...on.values()].flat().some((c) => c.actor.id === p), gone: (c) => shut.has(c), send: (c, s) => void (c.actor.kind === "human" && told.set(c.actor.id, s)) };
    
    const runs = new Runs(env, { total, graceMs: 10_000 });
    const add = (by: string, cell: string, more: Partial<Run> = {}) => {
      const r: Run = { by, cell, cellName: cell, dir: cell, others: false, last: { status: "playing" } as LiveState, details: [], detailStops: new Map(), asked: 0, worker: { ask: async () => ((r.last = { status: "paused" } as LiveState)), stop: async () => void ended.push(`${by} ${cell}`) } as never, ...more };
      runs.room(by, cell, undefined);
      runs.add(r);
      return r;
    };
    return { runs, on, add, ended, shut, told };
  }

  it("a program goes on when its cell gets its own id (Q0084), and its windows hear the new one", () => {
    const { runs, on, add, told } = setup(), mei = human("Mei");
    const r = add("Mei", "fixture/blink");
    on.set("blink", [mei]); // the session has put the window on the new id already
    runs.rename("fixture/blink", "blink");
    expect(runs.seen(mei, "blink")).toBe(r);
    expect(runs.seen(mei, "fixture/blink")).toBeUndefined();
    expect([...told.values()].at(-1)).toMatchObject({ status: "playing", cell: "blink" });
  });

  it("the whole computer takes so many; a run nobody watches makes room, a watched one doesn't", () => {
    const { runs, on, add, ended } = setup();
    on.set("a", [human("Mei")]);
    on.set("b", [human("Li")]);
    add("Mei", "a");
    add("Li", "b");
    runs.look();
    expect(() => add("Ann", "c")).toThrow("This computer runs 2 programs live at a time, and all are taken (Mei in a, Li in b): wait until one is stopped, or ask them");
    on.delete("a");
    runs.look();
    add("Ann", "c");
    expect(ended).toEqual(["Mei a"]);
    expect(runs.list.map((r) => r.by)).toEqual(["Li", "Ann"]);
    runs.close();
    expect(ended).toHaveLength(3);
    expect(runs.list).toEqual([]);
  });

  it("a run that failed takes no place, and its person still sees why", () => {
    const { runs, on, add, ended, told } = setup(1);
    on.set("a", [human("Mei")]);
    add("Mei", "a", { last: { status: "error", error: "The run stopped: broken" } as LiveState });
    runs.look();
    add("Li", "b");
    expect(ended).toEqual(["Mei a"]);
    expect(told.get("Mei")).toMatchObject({ status: "error", error: "The run stopped: broken" });
    runs.close();
  });

  it("a run left standing still in an open window gives way after a while; one being worked, or playing, doesn't", () => {
    const { runs, on, add, ended, told } = setup(1), old = Date.now() - 11 * 60_000, paused = { status: "paused" } as LiveState;
    on.set("a", [human("Mei")]);
    const r = add("Mei", "a", { last: paused, used: Date.now() });
    runs.look();
    expect(() => add("Li", "b")).toThrow(/it is taken/);
    Object.assign(r, { used: old, last: { status: "playing" } });
    runs.look();
    expect(() => add("Li", "b")).toThrow(/it is taken/);
    Object.assign(r, { used: old, last: paused });
    add("Li", "b");
    expect(ended).toEqual(["Mei a"]);
    expect(told.get("Mei")).toMatchObject({ status: "error", error: expect.stringMatching(/stood still for over 10 minutes, and someone else needed its place/) });
    runs.close();
  });

  it("what another simulation set on a servo is handed back when it goes, or falls silent while the run plays", () => {
    const { runs, on, add, shut } = setup(), asks: unknown[] = [], sim: RunClient = { actor: { kind: "agent", id: "s", model: "m", provider: "p" } }, t = Date.now();
    on.set("a", [human("Mei")]);
    const at = (status: string) => ({ status, parts: { M1: { servo: { held: true, set: ["arm"] } } } }) as unknown as LiveState;
    const given = new Map([["M1 arm", { by: sim, at: t }]]);
    const r = add("Mei", "a", { last: at("playing"), given, worker: { ask: async (q: unknown) => void asks.push(q), stop: async () => undefined } as never });
    runs.look(t + GIVEN_MS - 1);
    r.last = at("paused");
    runs.look(t + 5 * GIVEN_MS); // paused: nobody has anything to send
    r.last = at("playing");
    runs.look(t + 6 * GIVEN_MS - 1);
    expect(asks).toEqual([]);
    const back = { ask: "input", ref: "M1", input: { kind: "arm", value: null }, newest: true };
    runs.look(t + 6 * GIVEN_MS);
    expect(asks).toEqual([back]);
    given.set("M1 arm", { by: sim, at: t + 6 * GIVEN_MS });
    shut.add(sim);
    runs.look(t + 6 * GIVEN_MS + 1);
    expect(asks).toEqual([back, back]);
    runs.close();
  });

  it("a viewer's agent that looks doesn't keep a run", async () => {
    const run = (edits: boolean) => {
      const env = { cell: () => "a", windows: () => [], here: () => false, gone: () => false, send: () => undefined, who: (c: RunClient) => ({ person: c.actor.kind === "agent" ? c.actor.onBehalfOf! : c.actor.id, owner: false, edits }) };
      const host = new CodeHost(env as never);
      const r: Run = { by: "Mei", cell: "a", cellName: "a", dir: "a", others: false, last: { status: "paused" } as LiveState, details: [], detailStops: new Map(), asked: 0, worker: { job: { id: "r" }, ask: async () => ({ status: "paused" }), stop: async () => undefined } as never };
      host.runs.add(r);
      return { host, r };
    };
    for (const [person, edits, keeps] of [["Vi", false, false], ["Li", true, false], ["Mei", true, true]] as const) {
      const { host, r } = run(edits);
      await host.handlers()["live.state"]({}, { actor: { kind: "agent", id: "x", model: "m", provider: "p", onBehalfOf: person } });
      expect(r.asked > 0).toBe(keeps);
      host.close();
    }
  });

  it("who set a servo is only remembered of a servo in the run's circuit, not of names that are made up", async () => {
    const env = { cell: () => "a", windows: () => [], here: () => false, gone: () => false, send: () => undefined, who: () => ({ person: "Mei", owner: false, edits: true }) };
    const host = new CodeHost(env as never), given: NonNullable<Run["given"]> = new Map(), parts = [{ kind: "servo", ref: "M1" }, { kind: "R", ref: "R1" }];
    const ask = async (q: { ref?: string }) => { if (q.ref !== undefined && q.ref !== "M1") throw new Error(`${q.ref.slice(0, 5)} isn't a servo`); return { status: "paused", reached: 1 }; };
    host.runs.add({ by: "Mei", cell: "a", cellName: "a", dir: "a", others: false, last: { status: "paused" } as LiveState, details: [], detailStops: new Map(), asked: 0, given, worker: { job: { id: "r", net: { parts } }, ask, stop: async () => undefined } as never });
    const set = (ref: string, kind: "arm" | "draw") => host.handlers()["live.input"]({ ref, input: { kind, value: 1 } }, { actor: { kind: "human", id: "Mei" } });
    for (const ref of ["x".repeat(1_000_000), "R1", "M2"]) for (const kind of ["arm", "draw"] as const) await expect(set(ref, kind)).rejects.toThrow(/isn't a servo/);
    expect(given.size).toBe(0);
    await set("M1", "arm");
    expect([...given.keys()]).toEqual(["M1 arm"]);
    host.close();
  });

  it("an agent without a window watches by asking; when it stops asking its run waits, then ends", () => {
    const { runs, add } = setup(), t = Date.now();
    const r = add("some-model", "a", { nobodys: true, asked: t });
    runs.look(t + 30_000);
    expect(r.last!.status).toBe("playing");
    runs.look(t + 61_000);
    expect(r.last!.status).toBe("paused");
    runs.look(t + 70_000);
    expect(runs.list).toHaveLength(1);
    runs.look(t + 72_000);
    expect(runs.list).toHaveLength(0);
  });
});
