/**
 * Differential diagnosis on a library from the generator (D0117), not a
 * hand-written one (D0121): the checklist's measurements must meet the
 * generator's predictions (ground written or not, pins vs nets, a crystal's
 * either pin, "running" vs "powered_idle"), or the ranking learns nothing.
 */
import { expect, it } from "vitest";
import { bringupBoard } from "../../../fixtures/faults/board.ts";
import { bringupPlan, observableAliases, planChecks } from "./bringup.ts";
import { matchKey, rankCandidates } from "./diagnosis.ts";
import { generateFaultLibrary } from "./fault-generate.ts";
import type { Observation } from "./faults.ts";

const obs = (o: Omit<Observation, "id" | "at" | "by">, i: number): Observation => ({ id: `o${i}`, at: "2026-11-19T00:00:00Z", by: "Ben", ...o }) as Observation;

it("every checklist measurement meets a generated prediction, through the aliases", async () => {
  const p = bringupBoard();
  const { library } = await generateFaultLibrary(p);
  const plan = bringupPlan(p);
  const aliases = observableAliases(p, plan);
  const { aliasObservable } = await import("./diagnosis.ts");
  const predicted = new Set(library.rows.flatMap((r) => r.predictions.map((x) => matchKey(aliasObservable(x.observable, aliases), x.state))));
  const physical = planChecks(plan).filter((c) => c.observable.type !== "test" && c.observable.type !== "sense");
  const missed = physical.filter((c) => !predicted.has(matchKey(aliasObservable(c.observable, aliases), c.state))).map((c) => `${c.state} ${JSON.stringify(c.observable)}`);
  // The enable pin, the crystal's output, the clock in "running": all matched now. Only the crystal's
  // frequency has no row (the generator has no wrong-frequency mode for this crystal): rows are silent, the good value holds.
  expect(missed).toEqual([`running {"type":"waveform","at":{"net":"XOUT"},"feature":"frequency"}`]);
  // The generator's detection ids include the checklist's step ids.
  const steps = new Set(plan.steps.map((s) => s.id));
  for (const id of ["unpowered.VIN", "unpowered.+3V3", "rail.VIN", "rail.+3V3", "clock.Y1", "reset.NRST"]) {
    expect(steps.has(id)).toBe(true);
    expect(library.rows.some((r) => r.detection.by.includes(id))).toBe(true);
  }
});

it("a bring-up failure ranked against the generated library: ground spelt either way gives the same answer", async () => {
  const p = bringupBoard();
  const { library } = await generateFaultLibrary(p);
  const plan = bringupPlan(p);
  const good = planChecks(plan);
  const aliases = observableAliases(p, plan);
  // +3V3 shorted to ground unpowered (2 Ω); VIN fine.
  const base = [
    { observable: { type: "resistance" as const, at: { net: "VIN" } }, state: "unpowered" as const, value: 12000 },
    { observable: { type: "resistance" as const, at: { net: "+3V3" } }, state: "unpowered" as const, value: 2 },
  ];
  const ranked = (withGnd: boolean) => rankCandidates(library, {
    context: "bringup", ruledOut: [],
    observations: base.map((o, i) => obs({ ...o, observable: withGnd ? { ...o.observable, at: { net: `/${o.observable.at.net}` }, ref: { net: "GND" } } : o.observable }, i)),
  }, { good, aliases });
  const a = ranked(false), b = ranked(true);
  expect(a.candidates.map((c) => c.row)).toEqual(b.candidates.map((c) => c.row));
  const top = a.candidates.slice(0, 5);
  // A short on +3V3: a part on that net (C2, U1's output, U2, a pull-up shorted), not VIN's parts, not "unknown".
  expect(top[0]!.kind).not.toBe("unknown");
  const onRail = (id: string) => library.rows.find((r) => r.id === id)?.predictions.some((x) => x.observable.type === "resistance" && "net" in x.observable.at && x.observable.at.net.replace(/^\//, "") === "+3V3");
  expect(top.filter((c) => c.rows.some((r) => onRail(r))).length).toBeGreaterThanOrEqual(3);
  // Many parts can short +3V3, so the probability is spread over them, but it's on them, not on "unknown".
  const all = rankCandidates(library, { context: "bringup", ruledOut: [], observations: base.map((o, i) => obs(o, i)) }, { good, aliases, limit: 200 });
  const mass = all.candidates.filter((c) => c.rows.some((r) => onRail(r))).reduce((t, c) => t + c.probability, 0);
  expect(mass).toBeGreaterThan(0.6);
  expect(all.candidates.find((c) => c.kind === "unknown")!.probability).toBeLessThan(0.1);

  // A dead crystal, measured on XOUT while running: the generator's XIN / powered_idle rows meet it.
  const clock = rankCandidates(library, {
    context: "bringup", ruledOut: [],
    observations: [
      obs({ observable: { type: "dc_voltage", at: { net: "+3V3" } }, state: "powered_idle", value: 3.3 }, 0),
      obs({ observable: { type: "waveform", at: { net: "XOUT" }, feature: "present" }, state: "running", value: "absent" }, 1),
    ],
  }, { good, aliases });
  expect(clock.candidates.slice(0, 3).some((c) => c.rows.some((r) => r.startsWith("Y1.")))).toBe(true);
});
