/** The kept states of a run stay within their budget (Q0160, point 11), and what that takes away is said. */
import type { QuickNetlist } from "@zhinu/core";
import { expect, it } from "vitest";
import type { ChipSnapshot } from "./live-chip.ts";
import { LiveRun } from "./live-run.ts";
import { bytesOf, LiveSnaps, SNAPS_ALL, SNAPS_ONE, snapsRoom } from "./live-snaps.ts";

const HZ = 1000, KB = 1024;
/** A chip with `n` pages, of which `touch` are written before each state; every 50 ms, as a run does it. */
const chip = (n: number) => {
  let pages = Array.from({ length: n }, () => new Uint8Array(4 * KB)), t = 0;
  return (touch: number): ChipSnapshot => {
    pages = pages.map((p, i) => (i < touch ? new Uint8Array(4 * KB) : p));
    return { cycles: (t += 0.05 * HZ), bytes: 1000, pages };
  };
};
/** The count from scratch: every page once. */
const counted = (s: LiveSnaps<ChipSnapshot>) => s.list.reduce((a, x) => a + x.bytes + 8 * x.pages!.length, 0) + [...new Set(s.list.flatMap((x) => x.pages!))].reduce((a, p) => a + bytesOf(p), 0);
const gaps = (s: LiveSnaps<ChipSnapshot>) => s.list.slice(1).map((x, i) => (x.cycles - s.list[i]!.cycles) / HZ);

it("a page is counted once, however many states have it, also when states between them go", () => {
  const s = new LiveSnaps<ChipSnapshot>(HZ, 1e9), next = chip(20);
  for (let i = 0; i < 60; i++) s.push(next(i % 7));
  expect(s.bytes).toBe(counted(s));
  expect(s.thin(2 * HZ, 1)).toBe(true);
  expect(s.bytes).toBe(counted(s));
  s.forget(1.5 * HZ);
  expect([s.last.cycles <= 1.5 * HZ, s.bytes]).toEqual([true, counted(s)]);
  expect([s.from, s.notes]).toEqual([0, []]);
});
it("at the limit the older ones first stand further apart, with nothing lost", () => {
  const s = new LiveSnaps<ChipSnapshot>(HZ, 2e6), next = chip(20);
  for (let i = 0; i < 100; i++) s.push(next(20));
  expect(s.bytes).toBeLessThanOrEqual(2e6);
  expect(s.bytes).toBe(counted(s));
  expect([s.from, s.list[0]!.cycles, Math.max(...gaps(s)) <= 1]).toEqual([0, 50, true]);
  expect(s.notes).toEqual([expect.stringMatching(/Going back takes longer.*about 2 MB/)]);
});
it("then the oldest go, and it is said from when on one can go back; a smaller room counts at once", () => {
  const s = new LiveSnaps<ChipSnapshot>(HZ, 2e6), next = chip(20);
  for (let i = 0; i < 2000; i++) s.push(next(20));
  expect(s.bytes).toBeLessThanOrEqual(2e6);
  expect(s.from).toBe(s.list[0]!.cycles);
  expect(s.from).toBeGreaterThan(70 * HZ);
  expect(Math.max(...gaps(s))).toBeLessThanOrEqual(1);
  expect(s.notes).toEqual([expect.stringMatching(/can go back to \d+\.\d s and no further/)]);
  s.room(1e6);
  expect(s.bytes).toBeLessThanOrEqual(1e6);
  s.room(0);
  expect([s.list.length, s.bytes]).toEqual([2, counted(s)]); // the run goes on from these
});
it("all runs together have a limit, and a computer with little memory a lower one", () => {
  const GB = 2 ** 30;
  expect([snapsRoom(1, 16 * GB), snapsRoom(4, 16 * GB)]).toEqual([SNAPS_ONE, SNAPS_ONE]);
  for (const n of [5, 12, 60]) expect(n * snapsRoom(n, 16 * GB)).toBeCloseTo(SNAPS_ALL, 0);
  expect(2 * snapsRoom(2, GB)).toBe(GB / 8);
});
it("a run whose early states went stays in what is left: a seek, a stretch in full SPICE and a step back", () => {
  const net: QuickNetlist = { ref: "A1", symbol: "x", fixed: { GND: 0, "+5V": 5 }, parts: [], pins: [], nets: ["GND", "+5V"], notes: [] };
  const run = new LiveRun({ id: "x", program: "t", hex: ":040000000000FFCF2E\n:00000001FF\n", net, lines: [{ address: 0, file: "t.ino", line: 1, fn: "loop", fnAt: 0 }], vars: [], notes: [] });
  run.room(1); // the two newest stay
  const to = (t: number) => run.run(t * run.hz, false, false);
  to(0.3);
  expect(run.state("paused", 0).notes).toEqual([expect.stringMatching(/can go back to 0\.\d s and no further/)]);
  run.goTo(0);
  expect(run.t).toBeCloseTo(0.2, 3);
  expect(() => run.startAt(0.1)).toThrow(/0\.1 s can't be gone back to\. This run can go back to/);
  run.goTo(0.29 * run.hz);
  expect(run.t).toBeCloseTo(0.29, 3);
  expect(() => run.back()).toThrow(/line before this one can't be gone back to/);
  expect(run.t).toBeCloseTo(0.29, 3);
  to(0.35);
  expect(run.t).toBeCloseTo(0.35, 3);
});
