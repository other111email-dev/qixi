/**
 * A stretch of a live run in full SPICE (D0530): what a `sim.run` started by Qixi itself takes beside its text. It is
 * under a symbol, which nothing that arrives over the session's JSON can carry.
 */
import { writeFileSync } from "node:fs";
import { type LiveInput, plainNet, type RawPlot, type SpiceNetlist, spiceToNumber, writeRaw } from "@zhinu/core";
import type { LiveWay } from "../code/detail-chip.ts";

export const STRETCH = Symbol("stretch");
export interface Stretch {
  /** The program's time (s) at ngspice's time 0. */
  from: number;
  /** Parts that start in mid-program, by reference. */
  starts: Record<string, LiveWay>;
  /** The live run's volts at that moment, by net: what the capacitors start at. */
  nets: Record<string, number>;
  /** How far each knob was turned and which buttons were pressed, by reference. */
  inputs: Record<string, LiveInput>;
}

/** The deck lines and element values that put the circuit where the live run was. */
export function stretchCircuit(n: Pick<SpiceNetlist, "elements"> & Partial<Pick<SpiceNetlist, "firmware">>, s: Pick<Stretch, "nets" | "inputs">): { lines: string[]; alters: [string, string][] } {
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
  const alters: [string, string][] = [];
  for (const [ref, input] of Object.entries(s.inputs)) {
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
        if (e.standIn.id === "switch" && input.kind === "pressed") alters.push([name, input.value ? "10m" : "1G"]);
      }
    }
  }
  return { lines: ic.size ? [`.ic ${[...ic].map(([node, v]) => `v(${node})=${Number(v.toPrecision(9))}`).join(" ")}`] : [], alters };
}

/** Put the program's own time in the results (ngspice begins at 0), so they line up with the live run and the serial text. */
export function shiftTime(plots: RawPlot[], from: number, file: string): void {
  if (!plots.length) return;
  for (const p of plots) for (const v of p.vectors) if (v.name.toLowerCase() === "time") v.real = v.real.map((t) => t + from);
  writeFileSync(file, writeRaw(plots));
}
