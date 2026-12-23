/**
 * Debug trees and the design (D0068): the design hash that makes a tree stale,
 * and fault simulation for building trees: turn the schematic into a DC
 * circuit, inject each hypothesis's fault, solve the operating point, and
 * record what each measurement step would read under that fault.
 *
 * Two solvers fill the same interface: ngspice (the host runs it, PLAN
 * Phase 5; packages/agent/src/debug-tools.ts) and a small built-in linear DC
 * solver here (resistors, sources; capacitors open, inductors shorted), so
 * resistive circuits can be simulated with nothing installed. Parts the
 * circuit can't model (ICs, transistors, connectors) are left out and
 * reported, never guessed silently; diodes need ngspice.
 *
 * Portable (D0019).
 */
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import type { DebugTree, Expectation, Fault, Hypothesis, MeasureNode, ProbeRef } from "./debug.ts";
import type { Project } from "./model.ts";

// ---------- Design hash ----------

/**
 * What a debug tree depends on, as a string: every part's library symbol and
 * value, and every net with its pins (the same idea as a fact's basis,
 * enrich.ts `targetBasis`, for the whole design). Moving things doesn't change
 * it; changing a value, a part or the wiring does.
 */
export function designBasis(project: Project, netlist: NetlistResult = computeNetlist(project)): string {
  const parts = new Set<string>();
  for (const doc of Object.values(project.sheets)) {
    for (const s of doc.symbols) {
      if (doc.libSymbols[s.libId]?.power !== "none") continue;
      for (const a of s.annotations) parts.add(`${a.reference}|${s.libId}|${s.fields["Value"] ?? ""}`);
    }
  }
  const nets = netlist.nets.map((n) => `${n.name}:${n.nodes.map((x) => `${x.ref}.${x.pin}`).sort().join(",")}`);
  return [...[...parts].sort(), ...nets.sort()].join("\n");
}

/** 64-bit FNV-1a over a string's UTF-16 code units (two bytes each), as 16 hex digits. */
export function fnv1a64(s: string): string {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h = BigInt.asUintN(64, (h ^ BigInt(c & 0xff)) * 0x100000001b3n);
    h = BigInt.asUintN(64, (h ^ BigInt(c >> 8)) * 0x100000001b3n);
  }
  return h.toString(16).padStart(16, "0");
}

export const designHash = (project: Project, netlist?: NetlistResult) => fnv1a64(designBasis(project, netlist));

/** Built for another version of the design: its steps and expectations may be wrong. */
export const isTreeStale = (project: Project, tree: DebugTree, netlist?: NetlistResult) => tree.designHash !== designHash(project, netlist);

// ---------- Circuit ----------

export interface Element {
  name: string;
  kind: "R" | "C" | "L" | "D" | "V" | "I";
  /** [n+, n-]; for diodes [anode, cathode]. "0" is ground. */
  nodes: [string, string];
  value: number;
}

export interface Circuit {
  elements: Element[];
  /** Schematic net name → circuit node. */
  netNode: Map<string, string>;
  /** "R1.2" → circuit node. */
  pinNode: Map<string, string>;
  /** Parts left out, with why. */
  skipped: string[];
}

const SI: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, R: 1, r: 1 };

/** "10k", "4k7", "100n", "2.2uF", "1Meg", "0R" → number; undefined if not a value. */
export function parseValue(text: string): number | undefined {
  const t = text.trim().replace(/\s+/g, "").replace(/(ohm|Ω|F|H|V|A)$/i, "");
  if (/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(t)) return Number(t);
  const meg = t.match(/^([-+]?\d*\.?\d+)meg$/i);
  if (meg) return Number(meg[1]) * 1e6;
  const m = t.match(/^([-+]?\d*\.?\d*)([fpnuµmkKMGRr])(\d*)$/);
  if (!m || (m[1] === "" && m[3] === "")) return undefined;
  const whole = m[1] === "" ? "0" : m[1]!;
  const n = m[3] ? Number(`${whole.replace(/\.$/, "")}.${m[3]}`) : Number(whole);
  return Number.isFinite(n) ? n * SI[m[2]!]! : undefined;
}

const nodeName = (net: string) => net.replace(/^\//, "").toLowerCase().replace(/[^a-z0-9_]+/g, "_") || "n";

export interface CircuitOptions {
  /** Ground net (default: a net named GND, /GND, 0 or GNDA, case-insensitive). */
  ground?: string;
  /** Supplies present when power is on: net → volts above ground (e.g. {"+12V": 12}). */
  supplies?: Record<string, number>;
}

/** Match a net by name with or without the sheet prefix ("VREF" finds "/VREF"). */
export function findNet(names: Iterable<string>, name: string): string | undefined {
  const list = [...names];
  const strip = (s: string) => s.replace(/^\//, "").toLowerCase();
  return list.find((n) => n === name) ?? list.find((n) => strip(n) === strip(name));
}

/** The schematic as a DC circuit (power on: with the supplies). */
export function circuitOf(project: Project, opts: CircuitOptions = {}, netlist: NetlistResult = computeNetlist(project)): Circuit {
  const names = netlist.nets.map((n) => n.name);
  const gnd = opts.ground !== undefined ? findNet(names, opts.ground) : names.find((n) => /^\/?(gnd|0|gnda|gndd|vss)$/i.test(n));
  const netNode = new Map<string, string>();
  const used = new Set(["0"]);
  for (const n of names) {
    if (n === gnd) {
      netNode.set(n, "0");
      continue;
    }
    let base = nodeName(n);
    if (base === "0") base = "n0";
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}_${i}`;
    used.add(id);
    netNode.set(n, id);
  }
  const pinNode = new Map<string, string>();
  const pins = new Map<string, { pin: string; pinName: string; node: string }[]>();
  for (const n of netlist.nets) {
    for (const x of n.nodes) {
      const node = netNode.get(n.name)!;
      pinNode.set(`${x.ref}.${x.pin}`, node);
      const list = pins.get(x.ref) ?? [];
      list.push({ pin: x.pin, pinName: x.pinName, node });
      pins.set(x.ref, list);
    }
  }
  const values = new Map<string, string>();
  for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) for (const a of s.annotations) values.set(a.reference, s.fields["Value"] ?? "");

  const elements: Element[] = [];
  const skipped: string[] = [];
  for (const [ref, ps] of [...pins].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))) {
    if (ref.startsWith("#")) continue;
    const kind = ref.match(/^[A-Za-z]+/)?.[0]?.toUpperCase();
    if (kind !== "R" && kind !== "C" && kind !== "L" && kind !== "D") {
      skipped.push(`${ref}: not modelled (only R, C, L, D)`);
      continue;
    }
    if (ps.length !== 2) {
      skipped.push(`${ref}: ${ps.length} pins, expected 2`);
      continue;
    }
    const sorted = [...ps].sort((a, b) => a.pin.localeCompare(b.pin, "en", { numeric: true }));
    let nodes: [string, string] = [sorted[0]!.node, sorted[1]!.node];
    if (kind === "D") {
      // KiCad's Device:D: pin 1 = K, pin 2 = A; prefer the pin names when present.
      const a = ps.find((p) => /^a(node)?$/i.test(p.pinName));
      const k = ps.find((p) => /^(k|cathode)$/i.test(p.pinName));
      nodes = a && k ? [a.node, k.node] : [sorted[1]!.node, sorted[0]!.node];
    }
    const v = kind === "D" ? 1 : parseValue(values.get(ref) ?? "");
    if (v === undefined) {
      skipped.push(`${ref}: can't read value "${values.get(ref)}"`);
      continue;
    }
    elements.push({ name: ref, kind, nodes, value: v });
  }
  let i = 0;
  for (const [net, volts] of Object.entries(opts.supplies ?? {})) {
    const n = findNet(names, net);
    if (!n) throw new Error(`No net ${net} for a supply`);
    elements.push({ name: `Vsup${++i}`, kind: "V", nodes: [netNode.get(n)!, "0"], value: volts });
  }
  return { elements, netNode, pinNode, skipped };
}

// ---------- Faults ----------

const OPEN_R = 1e12;
const SHORT_R = 1e-3;

/** Circuit node of a probe point or fault ref ("R1.2", "/VREF"). */
export function nodeOf(c: Circuit, ref: ProbeRef | string): string | undefined {
  if (typeof ref !== "string") return "pin" in ref ? c.pinNode.get(ref.pin) : nodeOf(c, `net:${ref.net}`);
  if (ref.startsWith("net:")) {
    const n = findNet(c.netNode.keys(), ref.slice(4));
    return n === undefined ? undefined : c.netNode.get(n);
  }
  return c.pinNode.get(ref) ?? nodeOf(c, `net:${ref}`);
}

/** The circuit with a fault injected. Throws if the fault names something the circuit doesn't have. */
export function injectFault(c: Circuit, fault: Fault): Circuit {
  const els = c.elements.map((e) => ({ ...e, nodes: [...e.nodes] as [string, string] }));
  const out: Circuit = { ...c, elements: els };
  const el = (ref: string) => {
    const e = els.find((x) => x.name.toUpperCase() === ref.toUpperCase());
    if (!e) throw new Error(`${ref} isn't in the simulated circuit${c.skipped.some((s) => s.startsWith(`${ref}:`)) ? ` (${c.skipped.find((s) => s.startsWith(`${ref}:`))})` : ""}`);
    return e;
  };
  const between = (a: string, b: string) => {
    const na = nodeOf(c, a);
    const nb = nodeOf(c, b);
    if (na === undefined || nb === undefined) throw new Error(`No node for ${na === undefined ? a : b}`);
    els.push({ name: `Rfault${els.length}`, kind: "R", nodes: [na, nb], value: SHORT_R });
  };
  const kind = fault.kind === "damaged" ? (/^short/i.test(fault.detail ?? "") ? "short" : "open") : fault.kind;
  switch (kind) {
    case "open":
      for (const r of fault.refs) {
        const pin = r.match(/^(.+)\.([^.]+)$/);
        if (pin && !els.some((x) => x.name.toUpperCase() === r.toUpperCase())) {
          // One pin lifted: it moves to a node of its own.
          const e = el(pin[1]!);
          const node = c.pinNode.get(r);
          const idx = e.nodes.indexOf(node ?? "");
          if (idx < 0) throw new Error(`No pin ${r}`);
          e.nodes[idx] = `open_${nodeName(r)}`;
        } else {
          const e = el(r);
          Object.assign(e, { kind: "R", value: OPEN_R });
        }
      }
      break;
    case "missing":
      for (const r of fault.refs) els.splice(els.indexOf(el(r)), 1);
      break;
    case "short":
    case "solder_bridge":
      if (fault.refs.length === 1) Object.assign(el(fault.refs[0]!), { kind: "R", value: SHORT_R });
      else for (let i = 1; i < fault.refs.length; i++) between(fault.refs[0]!, fault.refs[i]!);
      break;
    case "wrong_value": {
      const v = parseValue(fault.detail ?? "");
      if (v === undefined) throw new Error(`wrong_value needs the value in detail (e.g. "1k"), got "${fault.detail ?? ""}"`);
      for (const r of fault.refs) el(r).value = v;
      break;
    }
    case "reversed":
      for (const r of fault.refs) el(r).nodes.reverse();
      break;
  }
  return out;
}

// ---------- Measurements ----------

/** Measuring current into the red probe for ohms (a DMM does the same). */
export const OHMMETER_A = 1e-3;

export type MeasureKind = "voltage" | "resistance";

export function measureKind(n: MeasureNode): MeasureKind | undefined {
  if (/^(ohm|ω|kω|mω|kohm|mohm)$/i.test(n.unit) || /resist/i.test(n.quantity)) return "resistance";
  if (/^(v|mv)$/i.test(n.unit) || /volt/i.test(n.quantity)) return "voltage";
  return undefined;
}

const unitScale = (u: string) => (/^m(v|ohm)$/i.test(u) || u === "mΩ" ? 1e-3 : /^k(ohm|ω)$/i.test(u) || u === "kΩ" ? 1e3 : /^m(ohm|ω)$/i.test(u) || u === "MΩ" ? 1e6 : 1);

/** The circuit for a measurement: supplies off for ohms, with the meter's current source. */
export function measurementCircuit(c: Circuit, n: MeasureNode): { circuit: Circuit; red: string; black: string; kind: MeasureKind } {
  const kind = measureKind(n);
  if (!kind) throw new Error(`${n.id}: can only simulate voltage and resistance steps (unit "${n.unit}")`);
  const red = nodeOf(c, n.probe.red);
  const black = nodeOf(c, n.probe.black);
  if (red === undefined || black === undefined) throw new Error(`${n.id}: no circuit node for the ${red === undefined ? "red" : "black"} probe`);
  let els = c.elements;
  if (kind === "resistance" || n.conditions.power === "off") els = els.filter((e) => !e.name.startsWith("Vsup"));
  if (kind === "resistance") els = [...els, { name: "Imeter", kind: "I", nodes: [black, red], value: OHMMETER_A }];
  return { circuit: { ...c, elements: els }, red, black, kind };
}

/** Node voltages of an operating point (ground "0" may be absent). undefined: the solver can't do this circuit. */
export type Solver = (c: Circuit) => Promise<Map<string, number> | undefined>;

// ---------- Built-in linear DC solver ----------

/** Every node has 1 TΩ to ground, like ngspice's `.option rshunt`, so floating nodes have a solution. */
export const RSHUNT = 1e12;

/**
 * Modified nodal analysis of a linear DC circuit. Capacitors are open,
 * inductors 1 µΩ; diodes aren't linear, so a circuit with one returns
 * undefined (use ngspice).
 */
export function solveLinearDc(c: Circuit): Map<string, number> | undefined {
  if (c.elements.some((e) => e.kind === "D")) return undefined;
  const nodes = new Map<string, number>();
  for (const e of c.elements) for (const n of e.nodes) if (n !== "0" && !nodes.has(n)) nodes.set(n, nodes.size);
  const vs = c.elements.filter((e) => e.kind === "V");
  const N = nodes.size + vs.length;
  const A = Array.from({ length: N }, () => new Array<number>(N + 1).fill(0));
  const idx = (n: string) => (n === "0" ? -1 : nodes.get(n)!);
  const stamp = (a: number, b: number, g: number) => {
    if (a >= 0) A[a]![a]! += g;
    if (b >= 0) A[b]![b]! += g;
    if (a >= 0 && b >= 0) {
      A[a]![b]! -= g;
      A[b]![a]! -= g;
    }
  };
  for (const i of nodes.values()) A[i]![i]! += 1 / RSHUNT;
  for (const e of c.elements) {
    const [a, b] = [idx(e.nodes[0]), idx(e.nodes[1])];
    if (e.kind === "R") stamp(a, b, 1 / e.value);
    else if (e.kind === "L") stamp(a, b, 1e6);
    else if (e.kind === "I") {
      // Current flows from n+ through the source to n-: out of a, into b.
      if (a >= 0) A[a]![N]! -= e.value;
      if (b >= 0) A[b]![N]! += e.value;
    }
  }
  vs.forEach((e, k) => {
    const row = nodes.size + k;
    const [a, b] = [idx(e.nodes[0]), idx(e.nodes[1])];
    if (a >= 0) (A[a]![row] = 1), (A[row]![a] = 1);
    if (b >= 0) (A[b]![row] = -1), (A[row]![b] = -1);
    A[row]![N] = e.value;
  });
  // Gaussian elimination with partial pivoting.
  for (let col = 0; col < N; col++) {
    let p = col;
    for (let r = col + 1; r < N; r++) if (Math.abs(A[r]![col]!) > Math.abs(A[p]![col]!)) p = r;
    if (Math.abs(A[p]![col]!) < 1e-30) return undefined;
    [A[col], A[p]] = [A[p]!, A[col]!];
    for (let r = 0; r < N; r++) {
      if (r === col) continue;
      const f = A[r]![col]! / A[col]![col]!;
      if (f === 0) continue;
      for (let k = col; k <= N; k++) A[r]![k]! -= f * A[col]![k]!;
    }
  }
  const out = new Map<string, number>([["0", 0]]);
  for (const [n, i] of nodes) out.set(n, A[i]![N]! / A[i]![i]!);
  return out;
}

export const builtinSolver: Solver = async (c) => solveLinearDc(c);

// ---------- SPICE (for ngspice) ----------

const spiceValue = (v: number) => v.toExponential(6);

/** An ngspice deck for an operating point; prints every node voltage. */
export function spiceDeck(c: Circuit, title = "zhinu fault simulation"): string {
  const L = [`* ${title}`, `.option rshunt=${spiceValue(RSHUNT)}`];
  let models = false;
  for (const e of c.elements) {
    if (e.kind === "D") {
      L.push(`${e.name.startsWith("D") ? e.name : `D${e.name}`} ${e.nodes[0]} ${e.nodes[1]} DZHINU`);
      models = true;
    } else if (e.kind === "V" || e.kind === "I") {
      L.push(`${e.name.startsWith(e.kind) ? e.name : `${e.kind}${e.name}`} ${e.nodes[0]} ${e.nodes[1]} DC ${spiceValue(e.value)}`);
    } else {
      L.push(`${e.name.startsWith(e.kind) ? e.name : `${e.kind}${e.name}`} ${e.nodes[0]} ${e.nodes[1]} ${spiceValue(e.value)}`);
    }
  }
  // FITTED: a generic silicon diode (ngspice's default model); real parts need their own model.
  if (models) L.push(".model DZHINU D");
  return [...deckLines(L), ".control", "op", "print all", ".endc", ".end", ""].join("\n");
}

/**
 * Lines of a deck, each kept to one line and without backquotes: a designator or a net name goes in as the design has it,
 * and `R1<line break>.control` in one would be ngspice's commands (batch 43 rs).
 */
export const deckLines = (lines: string[]): string[] => lines.map((l) => l.replace(/[\r\n`]+/g, " "));

/**
 * Node voltages from ngspice's batch output. `print all` writes lines like
 * `v(vref) = 6.000000e+00` (and some versions print `vref = …`); FITTED to
 * ngspice's documented output format (manual §17.5 "print"), not checked
 * against every version.
 */
export function parseNgspiceOp(output: string, c: Circuit): Map<string, number> {
  const known = new Set(c.elements.flatMap((e) => e.nodes));
  const out = new Map<string, number>([["0", 0]]);
  for (const line of output.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:v\(([^)]+)\)|([a-z0-9_]+))\s*=\s*([-+]?\d*\.?\d+(?:e[-+]?\d+)?)\s*$/i);
    if (!m) continue;
    const name = (m[1] ?? m[2]!).toLowerCase();
    if (m[1] !== undefined || known.has(name)) out.set(name, Number(m[3]));
  }
  return out;
}

// ---------- Building expectations ----------

export interface SimulationResult {
  /** Good board's reading per step. */
  good: Map<string, Expectation>;
  /** Step → hypothesis → expected reading. */
  expected: Map<string, Map<string, Expectation>>;
  /** What couldn't be simulated, and why. */
  warnings: string[];
}

/**
 * Fault simulation: for each step and each hypothesis, the reading the step
 * would give with that fault, as that hypothesis's expected value
 * (method "simulated", ±5 % tolerance in the runner).
 */
export async function simulateExpectations(
  project: Project,
  hypotheses: readonly Hypothesis[],
  nodes: readonly MeasureNode[],
  opts: CircuitOptions,
  solve: Solver = builtinSolver,
): Promise<SimulationResult> {
  const base = circuitOf(project, opts);
  const warnings = [...base.skipped];
  const good = new Map<string, Expectation>();
  const expected = new Map<string, Map<string, Expectation>>();
  const read = async (c: Circuit, n: MeasureNode): Promise<number | undefined> => {
    const m = measurementCircuit(c, n);
    const v = await solve(m.circuit);
    if (!v) return undefined;
    const d = (v.get(m.red) ?? 0) - (v.get(m.black) ?? 0);
    return (m.kind === "resistance" ? d / OHMMETER_A : d) / unitScale(n.unit);
  };
  const circuits = new Map<string, Circuit>();
  for (const h of hypotheses) {
    try {
      circuits.set(h.id, injectFault(base, h.fault));
    } catch (e) {
      warnings.push(`${h.id}: ${(e as Error).message}`);
    }
  }
  for (const n of nodes) {
    if (!measureKind(n)) {
      warnings.push(`${n.id}: not a voltage or resistance step; expectations left to the builder`);
      continue;
    }
    try {
      const g = await read(base, n);
      if (g === undefined) {
        warnings.push(`${n.id}: the solver can't do this circuit${base.elements.some((e) => e.kind === "D") ? " (diodes need ngspice)" : ""}`);
        continue;
      }
      good.set(n.id, { value: round(g), unit: n.unit, method: "simulated" });
      const per = new Map<string, Expectation>();
      for (const [id, c] of circuits) {
        const v = await read(c, n);
        if (v !== undefined) per.set(id, { value: round(v), unit: n.unit, method: "simulated" });
      }
      expected.set(n.id, per);
    } catch (e) {
      warnings.push((e as Error).message);
    }
  }
  return { good, expected, warnings };
}

const round = (v: number) => (v === 0 ? 0 : Number(v.toPrecision(6)));
