/**
 * A part's natural frequencies from a STEP to an answer (Niulang 0261), with the strength simulation's own solver
 * (strength-solve.ts: the meshes, the programs, the bounds, Stop). Two meshes: the finer one's frequencies are the
 * answer, and how far they moved says how sure it is. They compare one by one: both lists are the lowest, in order.
 */
import { join } from "node:path";
import { MODES, type VibrationField, type VibrationPass, type VibrationShape } from "@niulang/core";
import { MESH_NAMES, type SolverInput, withSolver } from "./strength-solve.ts";
import type { ModesDeckAnswer, ModesReadAnswer } from "./strength-worker.ts";

export interface VibrationAnswer { passes: VibrationPass[]; shapes: VibrationShape[]; wholeBody: string[]; field: VibrationField; notes: string[]; stopped: boolean }

export function frequencies(o: SolverInput): Promise<VibrationAnswer> {
  return withSolver(o, async (s) => {
    const passes: VibrationPass[] = [], notes: string[] = [];
    let last: ModesReadAnswer | undefined;
    for (const [i, m] of (await s.plan()).entries()) {
      try {
        await s.solve<ModesDeckAnswer>(m, MESH_NAMES[i] ?? `${i + 1}th`, (msh, deck) => ({ do: "modes-deck", msh, deck, count: MODES }));
        last = await s.ask<ModesReadAnswer>({ do: "modes-read", frd: join(o.dir, "run.frd"), dat: join(o.dir, "run.dat"), size: m.size });
      } catch (e) {
        if (!last) throw e;
        notes.push(`Only one mesh was solved. The finer one wasn't: ${s.why(e)}. So these weren't checked on a finer mesh, and how far off they are isn't known.`);
        break;
      }
      passes.push(last.pass);
    }
    const before = passes.at(-2)?.hz;
    return { passes, shapes: last!.shapes.map((x, i) => ({ ...x, ...(before?.[i] ? { changed: Math.abs(x.hz - before[i]) / x.hz } : {}) })), wholeBody: last!.wholeBody, field: last!.field, notes, stopped: s.stopped() };
  });
}
