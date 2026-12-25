/**
 * A part's steady temperatures from a STEP to an answer (Niulang 0261), with the strength simulation's own solver
 * (strength-solve.ts: the meshes, the programs, the bounds, Stop). Two meshes; the finer one is the answer. An answer
 * whose heat in isn't its heat out is no answer.
 */
import { join } from "node:path";
import { balanceOf, type HeatField, type HeatPass } from "@niulang/core";
import { MESH_NAMES, type SolverInput, withSolver } from "./strength-solve.ts";
import type { HeatDeckAnswer, HeatReadAnswer } from "./strength-worker.ts";

export interface HeatAnswer { passes: HeatPass[]; /** W into the part, in the order asked: sources, fixed, air. */ flows: number[]; field: HeatField; notes: string[]; stopped: boolean }

export function temperatures(o: SolverInput): Promise<HeatAnswer> {
  return withSolver(o, async (s) => {
    const passes: HeatPass[] = [], notes: string[] = [];
    let last: HeatReadAnswer | undefined;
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
    }
    return { passes, flows: last!.flows, field: last!.field, notes, stopped: s.stopped() };
  });
}
