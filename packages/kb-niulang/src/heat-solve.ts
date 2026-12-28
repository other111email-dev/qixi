/**
 * A part's temperatures from a STEP to an answer (Niulang 0261), with the strength simulation's own solver
 * (strength-solve.ts: the meshes, the programs, the bounds, Stop). Two meshes; the finer one is the steady answer. An answer
 * whose heat in isn't its heat out is no answer.
 *
 * How it warms up (batch 49 item 5) is worked out on the first mesh, between the two: one run per source, some 55 steps
 * each, and again with other steps when those didn't suit it (`nextSteps`). The finer steady answer then says how far off that mesh is. Without it, for whatever reason, the steady one stands.
 */
import { join } from "node:path";
import { balanceOf, celsiusWords, FIRST_STEP, type HeatCurves, type HeatField, type HeatPass, REST, timeWords } from "@niulang/core";
import { CantSimulate, MESH_NAMES, type Solver, type SolverInput, withSolver } from "./strength-solve.ts";
import { SHORT } from "./heat-steps.ts";
import type { HeatDeckAnswer, HeatReadAnswer, HeatTimeDeckAnswer, HeatTimeReadAnswer } from "./strength-worker.ts";

export interface HeatAnswer { passes: HeatPass[]; /** W into the part, in the order asked: sources, fixed, air. */ flows: number[]; field: HeatField; /** Its drives in the order of the sources, then `rest`. */ curves?: HeatCurves; notes: string[]; stopped: boolean }

/** What may have happened by the end of the first step, as a share of the way: with more, the steps begin sooner (a choice; on exact curves the network is then within 1 %). */
const EARLY = 0.05;
/** How often it may be worked out again with other steps. */
const TRIES = 6;
/**
 * The steps to try next; none: these will do. How long a part takes can't be told from its size for sure, so what came out
 * decides. Not settled yet: further. Settled long before the end, so that the steps are too long for it: only to twice that.
 * Much already done in the first step, as where a small spot is heated on a large part: begin sooner.
 */
export function nextSteps(at: { last: number; first: number }, r: { short: number; settled: number; early: number }): { last: number; first: number } | undefined {
  if (r.short > SHORT) return { ...at, last: at.last * 5 };
  if (r.settled * 10 < at.last) return { ...at, last: r.settled * 2 };
  if (r.early > EARLY && at.first > 2e-8) return { ...at, first: at.first / 10 };
  return undefined;
}
/** The drives together, with the watts given, at row `i` of the curves: °C at each point. */
export function curvesAt(c: HeatCurves, i: number): Float64Array {
  const n = c.position.length / 3, out = new Float64Array(n).fill(c.start);
  for (const d of c.drives) { const r = rowsOf(d.rows); for (let p = 0; p < n; p++) out[p]! += d.watts * r[i * n + p]!; }
  return out;
}
export function rowsOf(rows: string): Float32Array {
  const b = Buffer.from(rows, "base64");
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

async function warmingUp(o: SolverInput, s: Solver): Promise<HeatCurves> {
  const h = o.part.heat!, start = h.time!.start, sinks = [...h.fixed, ...h.air];
  const drives: (number | typeof REST)[] = [...h.sources.map((_, i) => i), ...(sinks.some((x) => x.celsius !== start) ? [REST as typeof REST] : [])];
  const surface = await s.ask<Pick<HeatField, "position" | "index">>({ do: "heat-surface" });
  let steps: { last?: number; first: number } = { first: FIRST_STEP };
  for (let n = 1; ; n++) {
    const out: HeatCurves = { ...surface, start, times: [], drives: [] }, all = { short: 0, settled: 0, early: 0 };
    for (const [i, drive] of drives.entries()) {
      await s.again<HeatTimeDeckAnswer>(`Working out how it warms up${drives.length > 1 ? `, ${i + 1} of ${drives.length}` : ""}`, (deck) => ({ do: "heat-time-deck", deck, drive, ...steps }));
      const r = await s.ask<HeatTimeReadAnswer>({ do: "heat-time-read", dat: join(o.dir, "run.dat") });
      out.times = r.times;
      out.drives.push({ id: drive === REST ? REST : String(drive), watts: drive === REST ? 1 : h.sources[drive]!.watts, rows: r.rows });
      all.short = Math.max(all.short, r.short);
      all.settled = Math.max(all.settled, r.settled);
      all.early = Math.max(all.early, r.early);
      if (r.short > SHORT) break;
    }
    const next = nextSteps({ last: out.times.at(-1)!, first: steps.first }, all);
    if (!next) return out;
    if (n >= TRIES) {
      // Too long a first step is found again at each place that is asked for (`networkOf`), and refused there.
      if (all.short <= SHORT) return out;
      throw new CantSimulate(`it still hadn't settled after ${timeWords(out.times.at(-1)!)}`);
    }
    steps = next;
  }
}

const surfaceMost = (f: HeatField) => f.celsius.reduce((a, b) => Math.max(a, b), -Infinity);

export function temperatures(o: SolverInput): Promise<HeatAnswer> {
  return withSolver(o, async (s) => {
    const passes: HeatPass[] = [], notes: string[] = [];
    let last: HeatReadAnswer | undefined, curves: HeatCurves | undefined;
    for (const [i, m] of (await s.plan()).entries()) {
      try {
        await s.solve<HeatDeckAnswer>(m, MESH_NAMES[i] ?? `${i + 1}th`, (msh, deck) => ({ do: "heat-deck", msh, deck }));
        const r = await s.ask<HeatReadAnswer>({ do: "heat-read", frd: join(o.dir, "run.frd"), dat: join(o.dir, "run.dat"), size: m.size });
        const b = balanceOf(r.flows.map((watts) => ({ id: "", words: "", watts })));
        if (b.off > 0.01) throw new Error(`${b.into.toPrecision(4)} W goes in and ${b.out.toPrecision(4)} W comes out, so the answer can't be right`);
        last = r;
      } catch (e) {
        if (!last) throw e;
        notes.push(`Only one mesh was solved. The finer one wasn't: ${s.why(e)}. So the temperatures weren't checked on a finer mesh, and how far off they are isn't known.`);
        break;
      }
      passes.push(last.pass);
      if (!i && o.part.heat!.time) try {
        curves = await warmingUp(o, s);
      } catch (e) {
        notes.push(`How it warms up wasn't worked out: ${s.why(e)}. The settled temperatures don't need it.`);
        if (s.stopped()) break;
      }
    }
    if (curves && passes.length > 1) {
      // The curves are the first mesh's; where they end is held against the finer one.
      const end = curvesAt(curves, curves.times.length), fine = passes.at(-1)!, hot = end.reduce((a, b) => Math.max(a, b)), off = Math.abs(hot - surfaceMost(last!.field)), rise = fine.hottest.celsius - fine.coldest.celsius;
      const most = Math.max(rise, Math.abs(hot - curves.start));
      if (off > 0.02 * most) notes.push(`The curves over time are the first mesh's, and end at ${celsiusWords(hot)} where the finer mesh says ${celsiusWords(surfaceMost(last!.field))}: take a smaller mesh size for closer ones.`);
    }
    return { passes, flows: last!.flows, field: last!.field, notes, ...(curves ? { curves } : {}), stopped: s.stopped() };
  });
}
