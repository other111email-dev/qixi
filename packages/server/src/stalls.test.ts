// The main thread's budget (Q0054, batch 41 s2): long synchronous stretches are seen and named; the list stays bounded.
import { describe, expect, it } from "vitest";
import { KEEP, StallWatch } from "./stalls.ts";

const busy = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    /* the thread is busy */
  }
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("StallWatch", () => {
  it("names a handler that runs longer than the budget before it first waits", () => {
    const lines: string[] = [];
    const w = new StallWatch({ budgetMs: 20, log: (l) => lines.push(l) });
    w.slice("quick.call", () => busy(2));
    w.slice("item.get", () => busy(60));
    expect(w.count).toBe(1);
    expect(w.recent[0]).toMatchObject({ kind: "slice", what: ["item.get"] });
    expect(lines[0]).toMatch(/main thread busy item\.get ran \d+ ms before it first waited/);
    w.close();
  });

  it("sees a stretch while a call is in flight (after its first wait), and names what was in flight", async () => {
    const lines: string[] = [];
    const w = new StallWatch({ budgetMs: 20, tickMs: 5, afterMs: 50, log: (l) => lines.push(l) });
    const t = w.begin("measurements.get");
    await wait(10);
    busy(80);
    await wait(20);
    w.end(t);
    expect(w.recent.some((s) => s.kind === "late" && s.what.includes("measurements.get") && s.ms >= 50)).toBe(true);
    expect(lines.some((l) => /while measurements\.get ran/.test(l))).toBe(true);
    w.close();
  });

  it("runs no timer at rest, and none when the budget is 0", async () => {
    const w = new StallWatch({ budgetMs: 20, tickMs: 5, afterMs: 10, log: () => undefined });
    expect((w as unknown as { timer: unknown }).timer).toBeUndefined();
    w.end(w.begin("x"));
    await wait(60);
    expect((w as unknown as { timer: unknown }).timer).toBeUndefined();
    const off = new StallWatch({ budgetMs: 0, log: () => undefined });
    expect(off.begin("x")).toBe(0);
    off.slice("y", () => busy(5));
    expect(off.count).toBe(0);
  });

  it(`keeps at most ${KEEP} stretches (bounded), with totals for all`, () => {
    const w = new StallWatch({ budgetMs: 1, log: () => undefined });
    for (let i = 0; i < KEEP + 20; i++) w.slice(`m${i}`, () => busy(2));
    expect(w.recent.length).toBe(KEEP);
    expect(w.count).toBe(KEEP + 20);
    expect(w.recent.at(-1)!.what).toEqual([`m${KEEP + 19}`]);
    w.close();
  });
});
