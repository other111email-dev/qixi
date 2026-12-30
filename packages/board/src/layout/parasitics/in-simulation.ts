/**
 * The board's capacitance in a simulation (D0535): the stored results as SPICE capacitors between the circuit's nodes,
 * and in words what isn't in it. Resistance and inductance would need each net split at its pins; they are left out and
 * said, with the largest of each. Portable (D0019).
 */
import { engineering, type NetParasitics } from "./results.ts";

/** Smaller capacitances are left out, farads. Chosen: FasterCap's error on a net of 1 to 4 pF is larger than this. */
export const SMALLEST_IN_SIMULATION = 1e-14;

export interface CopperInSimulation { lines: string[]; said: string[] }

/** What the circuit that is about to run has: nodes in lower case, as ngspice reads them. */
export interface DeckNodes {
  /** Schematic net → SPICE node (the netlist's own). */
  nodes: Readonly<Record<string, string>>;
  /** Nodes a part in the circuit is on. */
  used: ReadonlySet<string>;
  /** Digital (XSPICE) nodes, which can't have a capacitor. */
  digital: ReadonlySet<string>;
}

interface Left { count: number; nets: Set<string>; most: { f: number; what: string } }
const left = (): Left => ({ count: 0, nets: new Set(), most: { f: 0, what: "" } });

/** Throws, in words, when there is nothing to add: never a run as drawn under another name. */
export function copperInSimulation(kept: readonly { result: NetParasitics; outOfDate: boolean }[], deck: DeckNodes): CopperInSimulation {
  const { nodes } = deck;
  const old = kept.filter((k) => k.outOfDate).map((k) => k.result.net), good = kept.filter((k) => !k.outOfDate).map((k) => k.result);
  const pairs = new Map<string, { a: string; b: string; f: number[] }>();
  let rest = 0, off = 0, apart = 0;
  const small = left(), unknown = left(), idle = left(), digital = left(), unsure = left();
  const none: string[] = [], unmeasured = new Set<string>();
  // The same pair from both nets counts once.
  const seen = new Set<string>();
  const leave = (l: Left, net: string, r: string, t: string, f: number) => {
    l.nets.add(net);
    const k = [r, t].sort().join("\n");
    if (!seen.has(k)) l.count++;
    seen.add(k);
    if (f > l.most.f) l.most = { f, what: `${r} to ${t}` };
  };
  const has = (n: string) => n === "0" || deck.used.has(n.toLowerCase());
  for (const r of good) {
    const c = r.capacitance;
    if (c.why !== undefined) {
      if (nodes[r.net] !== undefined) none.push(r.net);
      continue;
    }
    for (const t of c.small) leave(unsure, t.net, r.net, t.net, t.under);
    if (nodes[r.net] !== undefined) (rest += c.rest), (off = Math.max(off, c.error?.plane ?? 0, c.error?.between ?? 0));
    let own = 0;
    for (const t of c.to) {
      const a = nodes[r.net], b = nodes[t.net];
      if (a === undefined || b === undefined) { leave(unknown, a === undefined ? r.net : t.net, r.net, t.net, t.farads); continue; }
      if (a === b) continue;
      const bad = [a, b].map((n, i) => ({ n, net: i ? t.net : r.net }));
      const d = bad.find((x) => deck.digital.has(x.n.toLowerCase())), i = bad.find((x) => !has(x.n));
      if (d) { leave(digital, d.net, r.net, t.net, t.farads); continue; }
      if (i) { leave(idle, i.net, r.net, t.net, t.farads); continue; }
      if (t.farads < SMALLEST_IN_SIMULATION) { leave(small, t.net, r.net, t.net, t.farads); continue; }
      own = Math.max(own, t.off ?? 0);
      if (!c.error) unmeasured.add(r.net), (apart = Math.max(apart, t.apart ?? 0));
      const [p, q] = [a, b].sort() as [string, string], key = `${p}\n${q}`;
      (pairs.get(key) ?? pairs.set(key, { a: p, b: q, f: [] }).get(key)!).f.push(t.farads);
    }
    off = Math.max(off, own);
  }
  const names = (l: Iterable<string>, most = 8) => {
    const a = [...l];
    return `${a.slice(0, most).join(", ")}${a.length > most ? ` and ${a.length - most} more` : ""}`;
  };
  const say = (l: Left, why: string) => (l.count ? [`Left out, ${why}: ${l.count} capacitance${l.count > 1 ? "s" : ""} (${names(l.nets)}), the largest ${engineering(l.most.f, "F")}, ${l.most.what}.`] : []);
  const out = [
    ...say(unknown, "the layout's net has no net of that name on the schematic"),
    ...say(digital, "a digital node can't have a capacitor"),
    ...say(idle, "no part in this circuit is on the net"),
  ];
  if (!pairs.size) {
    const matched = good.filter((r) => nodes[r.net] !== undefined);
    const why = good.length && !matched.length
      ? `none of the nets worked out on the layout has the name of a net on the schematic (layout: ${names(good.map((r) => r.net))}; schematic: ${names(Object.keys(nodes))}). Update the layout's nets from the schematic, work them out again`
      : out.length ? `${out.join(" ")} Work out nets this circuit uses`
      : old.length && !good.length ? `what is kept is out of date (${old.join(", ")})${kept.some((k) => k.outOfDate && /from an earlier way/.test(k.result.capacitance.why ?? "")) ? ", from an earlier way of working it out, which could miss copper" : ""}; work it out again`
      : "work out the nets that matter first";
    throw new Error(`There is no board capacitance to simulate with: ${why}, in a net's card on the schematic, or choose Copper: as drawn.`);
  }
  // Two nets both worked out give the same capacitance twice, a little apart: the mean.
  const lines = [...pairs.values()].map((p, i) => `C_board_${i + 1} ${p.a} ${p.b} ${(p.f.reduce((s, v) => s + v, 0) / p.f.length).toExponential(4)}`);
  const missing = Object.keys(nodes).filter((n) => !kept.some((k) => k.result.net === n));
  const top = (of: (r: NetParasitics) => number, unit: string) => {
    const [net, v] = good.map((r) => [r.net, of(r)] as const).sort((x, y) => y[1] - x[1])[0]!;
    return v > 0 ? ` (largest ${engineering(v, unit)}, ${net})` : "";
  };
  const most = (m: (number | null)[][]) => Math.max(0, ...m.flat().map((v) => v ?? 0));
  return {
    lines,
    said: [
      `With the board's capacitance: ${lines.length} capacitor${lines.length === 1 ? "" : "s"} from the layout's copper added${off ? `, each up to ${off} % off${unmeasured.size ? " where that is measured" : ""}` : ""}.`,
      ...(unmeasured.size ? [`How far off they are isn't measured for ${names(unmeasured)}${apart ? `; the solver's own two answers differ by up to ${apart} %` : ""}.`] : []),
      `Not in this run: the copper's resistance${top((r) => (r.resistance.why === undefined ? most(r.resistance.ohms) : 0), "Ω")} and inductance${top((r) => (r.inductance.why === undefined ? most(r.inductance.henries) : 0), "H")}${rest > 0 ? `; ${engineering(rest, "F")} to nets farther away` : ""}.`,
      ...out,
      ...say(small, `under ${engineering(SMALLEST_IN_SIMULATION, "F")}`),
      ...say(unsure, "too small for the calculation to tell (each at most this)"),
      ...(old.length ? [`Left out, their copper has changed since: ${old.join(", ")}.`] : []),
      ...(none.length ? [`No capacitance of their own (what other nets have to them is in): ${none.join(", ")}.`] : []),
      ...(missing.length ? [`Not worked out: ${names(missing, 12)}.`] : []),
    ],
  };
}
