/**
 * No-regression gates (batch 41 b1, Q0052; Ben 2026-12-20, (a) and (d)): each gate keeps its last accepted count in
 * gates.json next to this file and fails only when the count grows. Nothing in Qixi refuses a request: the
 * limit lives in the tests. A deliberate change updates gates.json in the same commit, with a line saying why:
 *
 *   PERF_GATES_UPDATE=1 PERF_GATES_WHY="v1: one call for the first drawing" npx playwright test -c perf/playwright.config.ts
 *
 * writes the measured values of every gate that ran, and appends the reason to each one's `why`. A count below
 * the accepted one passes, with a note asking for the file to be lowered (so the next regression is caught).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";

const FILE = join(import.meta.dirname, "gates.json");

interface Gate {
  /** The accepted value of each measure. */
  accepted: Record<string, number>;
  /** How much a measure may grow before the gate fails, as a fraction of the accepted value (default 0: none). */
  slack?: Record<string, number>;
  /** Why each accepted value is what it is: one line per change, newest last. */
  why: string[];
}

const read = (): Record<string, Gate> => JSON.parse(readFileSync(FILE, "utf8"));

/** Checks `measured` against gate `id` (or, with PERF_GATES_UPDATE=1, writes it as the accepted value). */
export function gate(id: string, measured: Record<string, number>, info: Record<string, unknown> = {}): void {
  console.log(`perf gate ${id}: ${JSON.stringify(measured)}${Object.keys(info).length ? ` ${JSON.stringify(info)}` : ""}`);
  if (process.env.PERF_GATES_UPDATE === "1") {
    const why = process.env.PERF_GATES_WHY;
    if (!why) throw new Error("PERF_GATES_UPDATE=1 needs PERF_GATES_WHY: the reason the counts change (it goes in gates.json)");
    const all = read();
    const g = all[id] ?? { accepted: {}, why: [] };
    all[id] = { ...g, accepted: { ...g.accepted, ...measured }, why: [...g.why, `${new Date().toISOString().slice(0, 10)}: ${why} → ${JSON.stringify(measured)}`] };
    writeFileSync(FILE, JSON.stringify(all, null, 2) + "\n");
    return;
  }
  const g = read()[id];
  expect(g, `gates.json has no gate "${id}": add it with PERF_GATES_UPDATE=1 PERF_GATES_WHY=…`).toBeDefined();
  for (const [k, v] of Object.entries(measured)) {
    const a = g!.accepted[k];
    if (a === undefined) continue;
    const limit = a * (1 + (g!.slack?.[k] ?? 0));
    if (v < a) console.log(`perf gate ${id}: ${k} ${v} is below the accepted ${a}: lower it in gates.json (PERF_GATES_UPDATE=1 PERF_GATES_WHY=…) so a regression is caught`);
    expect(v, `${id}: ${k} grew from the accepted ${a} to ${v} (limit ${limit}). If that is deliberate, update tests/e2e/perf/gates.json with the reason (see gates.ts).`).toBeLessThanOrEqual(limit);
  }
}
