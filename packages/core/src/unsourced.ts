/**
 * Supply rails with nothing behind them in a simulation (batch 49, the first tester's visit): a power symbol only names
 * its net (connectivity.ts), so a VCC with no voltage source is a dead circuit, and the run still passes.
 *
 * Says it only when it is sure: from the rail through what conducts (resistors, inductors, diodes, transistors,
 * switches), any source, any test line or any subcircuit that isn't known to only draw from it (its symbol's pin is a
 * power input) counts as a source. Our own rule, not KiCad's. Portable (D0019).
 */
import type { SpiceNetlist } from "./spice.ts";
import type { Project } from "./model.ts";
import { endsControl, spiceLogicalLines, startsControl } from "./xspice.ts";

const PASSES = /^[RLDSWQMJZ]/i;
const isGroundNode = (node: string) => /^(0|gnd)$/i.test(node);
/** Element lines only: a control block's commands aren't parts. */
function elementLines(text: string): string[] {
  let control = false;
  return spiceLogicalLines(text).map((l) => l.text.trim()).filter((l) => {
    if (startsControl(l)) control = true;
    const part = !control && /^[a-z]/i.test(l);
    if (endsControl(l)) control = false;
    return part;
  });
}
const SAYS = "no source in this run";

/** The note for such rails; the Simulation window shows it by itself, not among the other notes. */
export const unsourcedText = (nets: readonly string[]): string =>
  `${nets.join(", ")} ${nets.length > 1 ? "have" : "has"} ${SAYS}, so ${nets.length > 1 ? "they give" : "it gives"} no voltage: a power symbol only names its net. Add a voltage source (A, then V) between ${nets.length > 1 ? "each" : nets[0]} and GND.`;
export const isUnsourcedText = (warning: string): boolean => warning.includes(` ${SAYS}, so `);

/** `more`: what else the run's deck has (its tests, devices), as SPICE text. */
export function unsourcedSupplies(project: Project, netlist: Pick<SpiceNetlist, "circuit" | "elements" | "nodes">, more: readonly string[] = []): string[] {
  const symbols = Object.values(project.sheets).flatMap((d) => d.symbols.map((s) => ({ s, lib: d.libSymbols[s.libId] })));
  const powerIn = new Map(symbols.map(({ s, lib }) => [s.uuid, new Set(lib?.pins.filter((p) => p.type === "power_in").map((p) => p.number))]));
  const rails = [...new Set(symbols.flatMap(({ s, lib }) => (lib && lib.power !== "none" ? [s.fields["Value"] ?? ""] : [])))];
  const known = new Set(Object.values(netlist.nodes).map((n) => n.toLowerCase()));
  for (const e of netlist.elements) for (const p of e.pins) known.add(p.node.toLowerCase());
  const lines = [netlist.circuit, ...more].flatMap(elementLines)
    .map((l) => ({ name: l.split(/\s+/)[0]!.toLowerCase(), nodes: [...new Set(l.toLowerCase().split(/[\s()[\],=]+/).slice(1).filter((x) => known.has(x) && !isGroundNode(x)))] }));
  const byName = new Map(netlist.elements.map((e) => [e.name.toLowerCase(), e]));
  const sourced = (start: string): boolean => {
    const seen = new Set([start]), todo = [start];
    let touched = false;
    for (let n = todo.pop(); n !== undefined; n = todo.pop()) {
      for (const l of lines) {
        if (!l.nodes.includes(n)) continue;
        // Zhinü's own tie to ground is no part of the circuit.
        if (l.name.startsWith("r_zhinu_dc")) continue;
        touched = true;
        if (l.name.startsWith("c")) continue;
        if (PASSES.test(l.name)) {
          for (const x of l.nodes) if (!seen.has(x)) (seen.add(x), todo.push(x));
          continue;
        }
        const e = l.name.startsWith("x") ? byName.get(l.name) : undefined, pins = e?.pins.filter((p) => p.node.toLowerCase() === n) ?? [];
        if (!pins.length || !pins.every((p) => powerIn.get(e!.symbolId)?.has(p.pin))) return true;
      }
    }
    return !touched;
  };
  return rails.filter((r) => {
    const node = netlist.nodes[r]?.toLowerCase();
    return node !== undefined && !isGroundNode(node) && !sourced(node);
  });
}
