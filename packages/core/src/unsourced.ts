/**
 * Supply rails with nothing behind them in a simulation (batch 49, the first tester's visit): a power symbol only names
 * its net (connectivity.ts), so a VCC with no voltage source is a dead circuit, and the run still passes.
 *
 * Two things must both hold, so that it never says it wrongly. **The circuit** has nothing that could feed the rail
 * (`unsourcedRails`): whatever can't be followed here (a source, a subcircuit, coupled inductors, an initial condition,
 * an included file, a part that is left out, a board) counts as something that could. And **the result** kept the rail
 * at 0 V all the time (`railLevel`). Our own rule, not KiCad's. Portable (D0019).
 */
import { computeNetlist } from "./connectivity.ts";
import type { Project } from "./model.ts";
import { boardsOf } from "./quick-circuit.ts";
import type { RawPlot } from "./sim-raw.ts";
import type { SpiceNetlist } from "./spice.ts";
import { endsControl, spiceLogicalLines, startsControl } from "./xspice.ts";

const SAYS = "no source in this run";
/** A rail this near 0 V (V) all the time is dead: what the 1 GΩ ties and gmin leave is far below it. */
const DEAD = 1e-3;
const GROUND = /^(0V?|VSS[A-Z]?|.*GND.*|.*(EARTH|CHASSIS).*)$/i;
/** How many nodes each part that only conducts has (SPICE's own order: nodes first). */
const NODES: Record<string, number> = { r: 2, l: 2, c: 2, d: 2, s: 2, w: 2, q: 3, j: 3, z: 3, m: 4 };
/** Lines that give a node a voltage, bring in text that isn't read here, or work by a script. */
const UNREAD = /^\.(ic\b|nodeset|inc|lib|control)/i;
/** A test's line for the circuit itself, which is read. */
const CIRCUIT = /^\.include\s+"?[^"]*circuit\.cir"?$/;

export interface UnfedRail { net: string; node: string }

/** The note for such rails; the Simulation window shows it by itself, not among the other notes. */
export const unsourcedText = (nets: readonly string[]): string =>
  `${nets.join(", ")} ${nets.length > 1 ? "have" : "has"} ${SAYS}, so ${nets.length > 1 ? "they give" : "it gives"} no voltage: a power symbol only names its net. Add a voltage source (A, then V) between ${nets.length > 1 ? "each" : nets[0]} and GND.`;
export const isUnsourcedText = (warning: string): boolean => warning.includes(` ${SAYS}, so `);

/** Rails nothing could feed. `more`: what else the run's deck has (its tests, devices), as SPICE text. */
export function unsourcedRails(project: Project, netlist: Pick<SpiceNetlist, "circuit" | "nodes" | "missing" | "disabled">, more: readonly string[] = []): UnfedRail[] {
  const left = unfedRails(project, netlist, more);
  if (!left.length) return [];
  // Parts the simulation leaves out, boards (built or not) and pins that give power may feed it in the real circuit.
  const unread = new Set([...netlist.missing.map((m) => m.ref), ...netlist.disabled, ...boardsOf(project).map((b) => b.ref)]);
  const nets = new Map(computeNetlist(project).nets.map((n) => [n.name, n.nodes]));
  return left.filter((r) => {
    const pins = (nets.get(r.net) ?? []).filter((p) => !p.ref.startsWith("#"));
    return pins.length > 0 && pins.every((p) => !unread.has(p.ref) && (p.pinType === "passive" || p.pinType === "power_in"));
  });
}

/** The same by the deck's lines alone. */
export function unfedRails(project: Pick<Project, "sheets">, netlist: Pick<SpiceNetlist, "circuit" | "nodes">, more: readonly string[] = []): UnfedRail[] {
  const named = new Set(Object.values(project.sheets).flatMap((d) => d.symbols.flatMap((s) => ((d.libSymbols[s.libId]?.power ?? "none") !== "none" ? [s.fields["Value"] ?? ""] : []))));
  const rails = [...named].flatMap((net) => (netlist.nodes[net] && !GROUND.test(net) && !GROUND.test(netlist.nodes[net]) ? [{ net, node: netlist.nodes[net].toLowerCase() }] : []));
  if (!rails.length) return [];
  const all = [netlist.circuit, ...more].flatMap((t) => spiceLogicalLines(t).map((l) => l.text.trim().toLowerCase())).filter((l) => !CIRCUIT.test(l));
  if (all.some((l) => UNREAD.test(l) || startsControl(l) || endsControl(l) || /\bic\s*=/.test(l) || /^k/.test(l))) return [];
  const lines = all.filter((l) => /^[a-z]/.test(l) && !l.startsWith("r_zhinu_dc")).map((l) => {
    const t = l.split(/[\s(),=]+/).filter(Boolean), n = NODES[t[0]![0]!];
    return n ? { feeds: false, nodes: t.slice(1, 1 + n) } : { feeds: true, nodes: t.slice(1) };
  });
  const fed = (start: string): boolean => {
    const seen = new Set([start]), todo = [start];
    for (let n = todo.pop(); n !== undefined; n = todo.pop()) {
      for (const l of lines) {
        if (!l.nodes.includes(n)) continue;
        if (l.feeds) return true;
        for (const x of l.nodes) if (!GROUND.test(x) && !seen.has(x)) (seen.add(x), todo.push(x));
      }
    }
    return false;
  };
  return rails.filter((r) => !fed(r.node));
}

/** What the results say of a rail: "dead" (0 V in every operating point, sweep and transient), "live", or undefined when none kept it. */
export function railLevel(plots: readonly RawPlot[], node: string): "dead" | "live" | undefined {
  let kept = false;
  for (const p of plots) {
    if (p.complex) continue;
    const v = p.vectors.find((x) => [`v(${node})`, node].includes(x.name.toLowerCase()));
    if (!v) continue;
    kept = true;
    for (const x of v.real) if (!(Math.abs(x) < DEAD)) return "live";
  }
  return kept ? "dead" : undefined;
}
