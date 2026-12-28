/** Starting, sleeping and stopping the processes of several knowledge bases (Q0112), with made-up ones and a clock of its own. */
import { beforeEach, describe, expect, it } from "vitest";
import type { KbEntry } from "./kbs.ts";
import { KbAway, Processes, type Running } from "./processes.ts";

const kb = (id: string): KbEntry => ({ id, name: id, folder: `/x/${id}`, config: `/c/${id}` });
interface Made extends Running { id: string; end(): void; stopped: number; killed: number; busyNow: boolean; whose?: string[]; waitsNow: boolean; stopsAtOnce: boolean }
let made: Made[], now: number, hold: Promise<void> | undefined, broken: string | undefined;
beforeEach(() => { made = []; now = 1_000_000; hold = broken = undefined; });

const start = async (k: KbEntry): Promise<Running> => {
  let end!: () => void;
  const ended = new Promise<void>((ok) => (end = ok));
  const m: Made = { id: k.id, port: 1, key: "k", ended, end, stopped: 0, killed: 0, busyNow: false, waitsNow: false, stopsAtOnce: true, busy: async () => ({ work: m.busyNow, waits: m.waitsNow, ...(m.whose ? { whose: m.whose } : { unsaid: true as const }) }), stop: () => { m.stopped++; if (m.stopsAtOnce) end(); }, kill: () => { m.killed++; end(); } };
  if (broken === undefined) made.push(m);
  await hold;
  if (broken !== undefined) throw new Error(broken);
  return m;
};
const several = (o: Partial<{ max: number; sleepMs: number; stopMs: number; through: (p: string) => string }> = {}) => new Processes({ start, sleepMs: 1000, max: 10, now: () => now, log: () => undefined, ...o });
const ticks = () => new Promise((r) => setTimeout(r, 5));

describe("starting", () => {
  it("many who open one at the same moment start one process", async () => {
    let go!: () => void;
    hold = new Promise((ok) => (go = ok));
    const p = several(), asked = Array.from({ length: 20 }, () => p.use(kb("a")));
    go();
    expect(new Set((await Promise.all(asked)).map((l) => l.running)).size).toBe(1);
    expect(made.length).toBe(1);
    await p.use(kb("b"));
    expect(made.map((m) => m.id)).toEqual(["a", "b"]);
  });
  it("one that can't start says why, to everybody who asked, and waits longer each time", async () => {
    broken = "Update Qixi";
    const p = several(), both = await Promise.allSettled([p.use(kb("a")), p.use(kb("a"))]);
    for (const r of both) expect(r).toMatchObject({ status: "rejected", reason: { message: "Update Qixi" } });
    await expect(p.use(kb("a"))).rejects.toThrow("Update Qixi"); // the first pause is none: tried again
    now += 4_000;
    broken = undefined;
    await expect(p.use(kb("a"))).rejects.toMatchObject({ message: "Update Qixi", retryAfter: 1 });
    expect(made.length).toBe(0);
    now += 1_000;
    await p.use(kb("a"));
    expect(made.length).toBe(1);
  });
});

describe("one that ends by itself", () => {
  it("is started again when somebody asks, not before, and not in a loop", async () => {
    const p = several();
    (await p.use(kb("a"))).done();
    made[0]!.end();
    await ticks();
    expect([made.length, p.awake().length]).toEqual([1, 0]); // nobody asked
    await p.use(kb("a"));
    expect(made.length).toBe(2);
    // It ends each time at once, and a page asks every second for half an hour.
    let last = 0;
    for (let s = 0; s < 1800; s++) {
      if (made.length !== last) { last = made.length; made.at(-1)!.end(); await ticks(); }
      now += 1000;
      await p.use(kb("a")).then((l) => l.done(), (e) => expect(e).toBeInstanceOf(KbAway));
    }
    expect(made.length).toBeLessThan(25);
    now += 11 * 60_000; // forgotten: at once again
    await p.use(kb("a"));
  });
});

describe("sleeping", () => {
  it("only after its while without use, without an open page and without work", async () => {
    const p = several(), page = await p.use(kb("a")), m = made[0]!;
    now += 5000;
    await p.tidy();
    expect(m.stopped).toBe(0); // a page is open
    page.done();
    page.done(); // a second time counts nothing
    now += 999;
    await p.tidy();
    expect(m.stopped).toBe(0);
    m.busyNow = true;
    now += 1;
    await p.tidy();
    expect(m.stopped).toBe(0); // a simulation runs
    m.busyNow = false;
    await p.tidy();
    expect(m.stopped).toBe(0); // its while begins when the work is over
    now += 1000;
    await p.tidy();
    expect([m.stopped, m.killed, p.awake().length]).toEqual([1, 0, 0]);
  });
  it("somebody who comes while it is asked whether it works keeps it", async () => {
    const p = several();
    (await p.use(kb("a"))).done();
    now += 1000;
    const m = made[0]!, tidy = p.tidy(), page = await p.use(kb("a"));
    await tidy;
    expect([page.running === m, m.stopped]).toEqual([true, 0]);
  });
  it("who comes while it saves gets a new one, after the old one has ended", async () => {
    const p = several();
    (await p.use(kb("a"))).done();
    const m = made[0]!;
    m.stopsAtOnce = false;
    now += 1000;
    const tidy = p.tidy();
    await ticks();
    const next = p.use(kb("a"));
    await ticks();
    expect([m.stopped, made.length]).toEqual([1, 1]); // never two over one folder
    m.end();
    await tidy;
    expect((await next).running).toBe(made[1]);
  });
  it("one that doesn't end when asked is ended by force after a time", async () => {
    const p = several({ stopMs: 20 });
    (await p.use(kb("a"))).done();
    made[0]!.stopsAtOnce = false;
    await p.close();
    expect([made[0]!.stopped, made[0]!.killed]).toEqual([1, 1]);
  });
});

describe("room", () => {
  it("the one unused for longest gives way, never one in use or busy; without room it says so", async () => {
    const p = several({ max: 3 }); // the shared one's place aside, two
    (await p.use(kb("a"))).done();
    now += 10;
    const b = await p.use(kb("b"));
    const c = await p.use(kb("c"));
    expect(made.map((m) => m.stopped)).toEqual([1, 0, 0]);
    await expect(p.use(kb("d"))).rejects.toThrow(/room for 2 open/);
    b.done();
    made[1]!.busyNow = true;
    await expect(p.use(kb("d"))).rejects.toThrow(/room for 2 open/);
    made[1]!.busyNow = false;
    await p.use(kb("d"));
    expect(made.map((m) => `${m.id}${m.stopped}`)).toEqual(["a1", "b1", "c0", "d0"]);
    c.done();
  });
});

describe("room for many at once", () => {
  it("one more than there is room for: all but one get in, whoever asks at the same moment", async () => {
    let go!: () => void;
    hold = new Promise((ok) => (go = ok));
    const p = several({ max: 4 }), asked = ["a", "b", "c", "d"].map((x) => p.use(kb(x)));
    void Promise.allSettled(asked);
    await ticks();
    go();
    const got = await Promise.allSettled(asked);
    expect(got.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled", "rejected"]);
    expect(got[3]).toMatchObject({ reason: { again: true, message: expect.stringMatching(/room for 3 open/) } });
    (got[0] as PromiseFulfilledResult<{ done(): void }>).value.done();
    await p.use(kb("d"));
    expect(made.filter((m) => !m.stopped).map((m) => m.id)).toEqual(["b", "c", "d"]);
  });
  it("one that couldn't start leaves its place", async () => {
    const p = several({ max: 2 });
    broken = "no";
    await expect(p.use(kb("a"))).rejects.toThrow("no");
    broken = undefined;
    await p.use(kb("b"));
  });
  it("the shared one always has its place, and gives it to nobody", async () => {
    const p = several({ max: 2 });
    (await p.use(kb("shared"))).done();
    await p.use(kb("a"));
    expect(made.map((m) => `${m.id}${m.stopped}`)).toEqual(["shared0", "a0"]);
    now += 1000;
    await p.tidy(); // it sleeps like any other
    expect(made[0]!.stopped).toBe(1);
    await expect(p.use(kb("b"))).rejects.toThrow(/room for 1 open/);
    await p.use(kb("shared"));
  });
  it("one person has half of them at most; one that is open already takes no place", async () => {
    const p = several({ max: 5 }), a = await p.use(kb("a"), "mei");
    await p.use(kb("b"), "mei");
    await expect(p.use(kb("c"), "mei")).rejects.toMatchObject({ again: true, message: expect.stringMatching(/2 knowledge bases open/) });
    await p.use(kb("shared"), "mei");
    await p.use(kb("c"), "ann");
    await p.use(kb("c"), "mei");
    await p.use(kb("d"), "ann");
    a.done();
    await expect(p.use(kb("e"), "mei")).rejects.toThrow(/2 knowledge bases open/); // b and c
  });
  it("one person who opens many at the same moment gets no more than half; the others stay free", async () => {
    let go!: () => void;
    hold = new Promise((ok) => (go = ok));
    const p = several({ max: 5 }), mei = Promise.allSettled(["a", "b", "c", "d", "e", "f"].map((x) => p.use(kb(x), "mei")));
    await ticks();
    const others = Promise.all([p.use(kb("x"), "ann"), p.use(kb("y"), "bob")]);
    go();
    expect((await mei).map((r) => r.status[0])).toEqual(["f", "f", "r", "r", "r", "r"]);
    await others;
    // Somebody else who waits for one of hers too: that is theirs to have.
    expect(made.map((m) => m.id)).toEqual(["a", "b", "x", "y"]);
  });
  it("work that goes on without a page counts for who started it, not for who looked in", async () => {
    const p = several({ max: 5 });
    for (const x of ["a", "b"]) {
      (await p.use(kb(x), "mei")).done();
      (await p.use(kb(x), "ann")).done();
    }
    for (const m of made) (m.busyNow = true, m.whose = ["mei"]);
    await expect(p.use(kb("c"), "mei")).rejects.toMatchObject({ again: true, message: expect.stringMatching(/work going on/) });
    await p.use(kb("c"), "ann");
    await p.use(kb("shared"), "mei");
    made[0]!.busyNow = false;
    await p.use(kb("d"), "mei");
    expect(made.map((m) => `${m.id}${m.stopped}`)).toEqual(["a0", "b0", "c0", "shared0", "d0"]); // there was room: nothing had to go
  });
  it("work that has nobody's name is its maker's", async () => {
    const p = several({ max: 5 }), hers = (id: string) => ({ ...kb(id), by: "mei" });
    for (const x of ["a", "b"]) (await p.use(hers(x), "ann")).done();
    for (const m of made) m.busyNow = true;
    await p.use(kb("c"), "ann");
    await expect(p.use(hers("d"), "mei")).rejects.toMatchObject({ again: true });
  });
  it("who came here through somebody counts with them", async () => {
    const p = several({ max: 5, through: (x) => (x.startsWith("mei") ? "mei" : x) });
    await p.use(kb("a"), "mei");
    await p.use(kb("b"), "mei's guest");
    await expect(p.use(kb("c"), "mei's other guest")).rejects.toMatchObject({ again: true });
    await p.use(kb("c"), "ann");
  });
  it("a move counts for whose it is, and may take one place more", async () => {
    const p = several({ max: 5 });
    await p.use(kb("a"), "mei");
    await p.use(kb("b"), "mei");
    const to = await p.use(kb("c"), "mei", true);
    await expect(p.use(kb("d"), "mei")).rejects.toMatchObject({ again: true });
    await expect(p.use(kb("d"), "mei", true)).rejects.toMatchObject({ again: true });
    to.done();
    await p.use(kb("d"), "ann");
  });
  it("one that doesn't answer or doesn't end holds nobody else back", async () => {
    const p = several({ max: 3 });
    for (const x of ["a", "b"]) (await p.use(kb(x))).done(), (now += 10);
    made[0]!.busy = () => new Promise(() => undefined);
    await p.use(kb("c"), "ann"); // b's place, though a is unused for longer
    expect(made.map((m) => `${m.id}${m.stopped}`)).toEqual(["a0", "b1", "c0"]);
    // Asked again by somebody else: it waits for a alone, and a place that gets free meanwhile is theirs.
    const d = p.use(kb("d"), "bob");
    await ticks();
    expect(made.length).toBe(3);
    made[2]!.end();
    await d;
    expect(made.at(-1)!.id).toBe("d");
  });
  it("one that takes long to end: who waits gets another one's place, and a free place is given at once", async () => {
    const p = several({ max: 4 });
    for (const x of ["a", "b", "c"]) (await p.use(kb(x))).done(), (now += 10);
    made[0]!.stopsAtOnce = false;
    const began = performance.now();
    await p.use(kb("d"));
    expect(performance.now() - began).toBeLessThan(10_000);
    expect(made.map((m) => `${m.id}${m.stopped}`)).toEqual(["a1", "b1", "c0", "d0"]);
    made[1]!.end();
    made[0]!.end();
    await ticks();
    made[2]!.stopsAtOnce = false;
    const tidy = ((now += 5000), p.tidy());
    await ticks();
    await p.use(kb("e")); // c still saves
    made[2]!.end();
    await tidy;
  });
  it("a program that is only connected keeps it from sleeping, not from giving its place", async () => {
    const p = several({ max: 2 });
    (await p.use(kb("a"))).done();
    made[0]!.waitsNow = true;
    now += 5000;
    await p.tidy();
    expect(made[0]!.stopped).toBe(0);
    await p.use(kb("b"));
    expect(made[0]!.stopped).toBe(1);
  });
});

it("closing ends also when one never gets ready", async () => {
  const p = new Processes({ start: (_k, stop) => new Promise((_ok, no) => stop.addEventListener("abort", () => no(new Error("aborted")))), sleepMs: 1000, max: 3, stopMs: 20, log: () => undefined });
  const asked = p.use(kb("a")).then(() => "", (e: Error) => e.message);
  await ticks();
  await p.close();
  expect(await asked).toBe("aborted");
});

it("closing stops all, also one that is just starting, and starts none any more", async () => {
  const p = several();
  await p.use(kb("a"));
  let go!: () => void;
  hold = new Promise((ok) => (go = ok));
  const late = p.use(kb("b")).then(() => "started", (e: Error) => e.message);
  await ticks();
  const closed = p.close();
  go();
  await closed;
  expect(await late).toMatch(/stopping/);
  expect(made.map((m) => m.stopped)).toEqual([1, 1]);
  await expect(p.use(kb("c"))).rejects.toThrow(/stopping/);
});
