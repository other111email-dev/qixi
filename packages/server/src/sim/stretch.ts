/**
 * A stretch of a live run in full SPICE (D0530): what a `sim.run` started by Qixi itself takes beside its text. It is
 * under a symbol, which nothing that arrives over the session's JSON can carry.
 */
import { writeFileSync } from "node:fs";
import { type LiveInput, motorConstants, plainNet, type QuickNetlist, type RawPlot, type SpiceNetlist, spiceToNumber, writeRaw } from "@zhinu/core";
import type { LiveWay } from "../code/detail-chip.ts";
import { jobs } from "../jobs.ts";

export const STRETCH = Symbol("stretch");
export interface Stretch {
  /** The program's time (s) at ngspice's time 0. */
  from: number;
  /** Parts that start in mid-program, by reference. */
  starts: Record<string, LiveWay>;
  /** The live run's volts at that moment, by net: what the capacitors start at. */
  nets: Record<string, number>;
  /** How fast its DC motors turned (rad/s), by reference (Q0150). */
  motors?: Record<string, number>;
  /** How far each knob was turned and which buttons were pressed, by reference. */
  inputs: Record<string, LiveInput>;
  /** The live run's circuit: what full SPICE must have too. */
  quick?: QuickNetlist;
  /** Throws when the open schematic isn't the one the live run plays any more: asked once more just before ngspice starts. */
  check?(): void;
  /** The live run went, or this stretch of it: ngspice is stopped. */
  signal?: AbortSignal;
  /** Filled in by the run: what stood in for a part, and what is left out. */
  notes?: string[];
}

const why = (n: Partial<Pick<SpiceNetlist, "missing">>, ref: string) => ((m) => (m ? `: ${m.why}` : ""))(n.missing?.find((x) => x.ref === ref));

/** A buzzer or servo that changes no voltage, so it may be missing: it takes no current here, or only from a rail that is held. */
function noLoad(p: QuickNetlist["parts"][number], s: Pick<Stretch, "quick"> & Partial<Pick<Stretch, "starts">>): boolean {
  // A motor without its numbers is open in the live run too, which says so.
  if (p.kind === "buzzer" || (p.kind === "motor" && "why" in motorConstants(p.data))) return true;
  if (p.kind !== "servo") return false;
  const held = (net: string) => s.quick!.fixed[net] !== undefined;
  // What another simulation set last: a number, or NaN when it was handed back.
  const set = Object.values(s.starts ?? {}).some((x) => { const last = x.works.findLast(([, ref, kind]) => ref === p.ref && kind === "draw"); return !!last && !Number.isNaN(last[3]); });
  const draws = !!p.data.rest || !!p.data.moving || set;
  return !draws || (held(p.p) && held(p.n));
}

/** The deck lines and element values that put the circuit where the live run was. */
export function stretchCircuit(n: Pick<SpiceNetlist, "elements"> & Partial<Pick<SpiceNetlist, "firmware" | "missing">>, s: Pick<Stretch, "nets" | "inputs" | "quick" | "motors"> & Partial<Pick<Stretch, "starts">>): { lines: string[]; alters: [string, string][] } {
  // The same circuit and program, or none: a part silently missing would make its curves look like the run's.
  for (const ref of Object.keys(s.starts ?? {})) if (!n.firmware?.some((f) => f.ref === ref)) throw new Error(`${ref} runs no program in this simulation${why(n, ref)}`);
  for (const p of s.quick?.parts ?? []) if (!noLoad(p, s) && !n.elements.some((e) => e.ref === p.ref)) throw new Error(`${p.ref} is in the live run, but not in the SPICE circuit${why(n, p.ref)}`);
  // Only nets with a capacitor hold a voltage; every other one follows from them in the first instant.
  const ic = new Map<string, number>();
  for (const e of n.elements) if (/^c/i.test(e.name)) for (const p of e.pins) {
    const v = p.net === undefined ? undefined : s.nets[plainNet(p.net)] ?? s.nets[p.net];
    if (v !== undefined && Number.isFinite(v) && !/^(0|gnd)$/i.test(p.node)) ic.set(p.node, v);
  }
  // The chip's own sampling capacitor (core firmware.ts Csh) still holds what it last sampled. Known only where one
  // analog input is wired; with more it starts empty and fills within a fraction of a µs of the next sample.
  for (const u of n.firmware ?? []) {
    const x = n.elements.find((e) => e.ref === u.ref && /^x/i.test(e.name)), only = u.layout.adc.channels.length === 1 ? u.layout.adc.channels[0]! : undefined;
    const net = only && x?.pins.find((p) => p.port === only.name)?.net;
    const v = net === undefined ? undefined : s.nets[plainNet(net)] ?? s.nets[net];
    if (x && v !== undefined && Number.isFinite(v)) ic.set(`${x.name}.sh`, v);
  }
  for (const [ref, w] of Object.entries(s.motors ?? {})) {
    const x = n.elements.find((e) => e.ref === ref);
    if (!x?.motor) throw new Error(`${ref} has a SPICE model of its own, which can't be set to the speed it has in the live run`);
    ic.set(`${x.name}.x`, w);
  }
  const alters: [string, string][] = [];
  for (const [ref, input] of Object.entries(s.inputs)) {
    const set = alters.length, part = s.quick?.parts.find((p) => p.ref === ref);
    const closed = part?.kind === "button" && !!part.closed;
    for (const e of n.elements) {
      if (e.ref !== ref || !e.standIn) continue;
      for (const l of e.lines) {
        const [name = "", , , ...value] = l.split(/\s+/);
        if (e.standIn.id === "pot" && input.kind === "position") {
          // Its line reads {max(<total>*<position>, 1m)} (core sim-standins.ts).
          const m = /^\{max\(([\w.+-]+)\*[\d.e+-]+, *1m\)\}$/i.exec(value.join(" "));
          const at = Math.min(1, Math.max(0, input.value));
          if (!m || !/_[ab]$/i.test(name)) throw new Error(`${ref}: its model can't be set to the knob's position`);
          alters.push([name, String(Math.max(1e-3, Number((spiceToNumber(m[1]!) * (/_a$/i.test(name) ? at : 1 - at)).toPrecision(9))))]);
        }
        if (e.standIn.id === "switch" && input.kind === "pressed") alters.push([name, input.value !== closed ? "10m" : "1G"]);
      }
    }
    if (alters.length === set) throw new Error(`${ref} has a SPICE model of its own, which can't be set to where the ${input.kind === "position" ? "knob" : "button"} is in the live run`);
  }
  return { lines: ic.size ? [`.ic ${[...ic].map(([node, v]) => `v(${node})=${Number(v.toPrecision(9))}`).join(" ")}`] : [], alters };
}

/** Put the program's own time in the results (ngspice begins at 0), so they line up with the live run and the serial text. */
export function shiftTime(plots: RawPlot[], from: number, file: string): void {
  if (!plots.length) return;
  for (const p of plots) for (const v of p.vectors) if (v.name.toLowerCase() === "time") v.real = v.real.map((t) => t + from);
  writeFileSync(file, writeRaw(plots));
}

/** Ends a job (jobs.ts) when `signal` says so. */
export function stopWith(signal: AbortSignal | undefined, job: string): void {
  if (signal?.aborted) jobs.cancel(job);
  else signal?.addEventListener("abort", () => jobs.cancel(job), { once: true });
}
