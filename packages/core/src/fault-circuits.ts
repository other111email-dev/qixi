/**
 * The circuits behind "simulated" fault rows, as files a person can check
 * (D0182; batch 3 item 13, Ben 2026-11-22: "put the results in sim folder …
 * so that it is logged and auditable").
 *
 * One plain ngspice deck per neighbourhood (`sims/faults/<neighbourhood>.cir`
 * in the design's folder): for each simulated row, every circuit the
 * generator solved for it (with power on: the cluster with its rails held
 * at their voltages; with power off: the cluster with a DMM's 1 mA into the
 * rail), with what was injected and the values solved. Each circuit is a
 * section whose element and node names carry its prefix (`s3_…`), so the
 * sections share only ground and the whole file runs as one operating point:
 * `ngspice -b <file>` prints every `v(s3_…)`, to compare with the section's
 * `* expect` lines.
 *
 * `parseFaultDeck` reads a file back and `checkFaultDeck` solves each section
 * again (with the built-in solver, or a host's ngspice) and compares, so a
 * test (or a person, from the FMEA table's "Show circuit") can see that the
 * file says what the row says.
 *
 * Portable (D0019).
 */
import { deckLines, type Circuit, type Element, RSHUNT, solveLinearDc, type Solver } from "./debug-sim.ts";
import type { FaultSolver } from "./faults.ts";
import { formatSi } from "./sim.ts";

/** Folder of the fault circuits, inside the design's folder (next to the sim files, D0124). */
export const FAULT_CIRCUITS_DIR = "sims/faults";
/** First line of every file written here, so the server only ever removes its own. */
export const FAULT_DECK_MARK = "* Qixi fault circuits";
/** Whether a file is one of these decks; before Q0230 the mark said "Zhinü". */
export const isFaultDeck = (text: string): boolean => text.startsWith(FAULT_DECK_MARK) || text.startsWith("* Zhinü fault circuits");

/** One circuit solved for a row. */
export interface FaultSolve {
  /** "powered": rails held at their voltages; "ohms": power off, 1 mA into `rail` (volts = kΩ). */
  what: "powered" | "ohms";
  /** For "ohms": the rail net measured, and its node. */
  rail?: string;
  node?: string;
  elements: Element[];
  /** Solved node voltages. */
  values: Map<string, number>;
  via: FaultSolver;
  /** The good board's values for the same nodes (for the comments). */
  good: Map<string, number>;
  /** Element names (as in `elements`) the fault changed or added, with what they were. */
  changes: string[];
  /** Node → schematic net, for the comments. */
  nets: Map<string, string>;
}

export interface FaultDeckRow {
  id: string;
  /** "R5 open (injected: open R5)". */
  title: string;
  solves: FaultSolve[];
}

const num = (v: number) => v.toExponential(6);
const short = (v: number) => (v === 0 || !Number.isFinite(v) ? String(v) : String(Number(v.toPrecision(4))));
const MAX_EXPECT = 40;

/** A neighbourhood key ("/#+3V3", "/abcd-…/#signal") as a file name: readable, unique (a short hash of the key). */
export function faultCircuitFile(key: string, hash: (s: string) => string): string {
  const slug = key.replace(/^\/+/, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "root";
  return `${FAULT_CIRCUITS_DIR}/${slug}-${hash(key).slice(0, 6)}.cir`;
}

function elementLine(e: Element, sec: string): string {
  const name = `${e.name.toUpperCase().startsWith(e.kind) ? e.name : `${e.kind}${e.name}`}_${sec}`;
  const [a, b] = e.nodes.map((n) => (n === "0" ? "0" : `${sec}_${n}`));
  if (e.kind === "D") return `${name} ${a} ${b} DZHINU`;
  if (e.kind === "V" || e.kind === "I") return `${name} ${a} ${b} DC ${num(e.value)}`;
  return `${name} ${a} ${b} ${num(e.value)}`;
}

/**
 * The deck for one neighbourhood: a header, then per row its sections. Also
 * returns, per row, its first section and the line its block starts on (1-based).
 */
export function faultDeck(opts: { design: string; key: string; basis: string; at: string; by: string; rows: FaultDeckRow[] }): { text: string; refs: Map<string, { section: string; line: number; summary?: string[] }> } {
  const L: string[] = [
    `${FAULT_DECK_MARK}: ${opts.design}, neighbourhood ${opts.key}`,
    `* basis ${opts.basis} · generated ${opts.at} by ${opts.by} (zhinu-fault-circuits v1, D0182)`,
    "* Written by Qixi's fault library (Faults window, faults.generate); regenerated with it, so edits here are lost.",
    "* Each section is one circuit solved for one fault row, for DC: its element and node names carry the",
    "* section's prefix (s3_…), so the sections share only ground (0) and the file runs as one operating point:",
    "*   ngspice -b <this file>",
    "* prints every v(sN_…); compare with the section's \"expect\" lines. Capacitors are open, inductors 1 µΩ",
    "* in the built-in solver (a short in ngspice), every node has 1 TΩ to ground (rshunt) in both.",
    `.option rshunt=${num(RSHUNT)}`,
  ];
  const refs = new Map<string, { section: string; line: number; summary?: string[] }>();
  let n = 0;
  let diodes = false;
  for (const r of opts.rows) {
    if (!r.solves.length) continue;
    L.push("*");
    const line = L.length + 1;
    L.push(`* ==== row ${r.id}: ${r.title}`);
    for (const s of r.solves) {
      const sec = `s${++n}`;
      if (!refs.has(r.id)) {
        const summary = faultSolveSummary(r.solves);
        refs.set(r.id, { section: sec, line, ...(summary.length ? { summary } : {}) });
      }
      L.push(`* ---- ${sec}: ${s.what === "powered" ? "power on (rails held at their voltages)" : `power off, ohms of ${s.rail} to ground (1 mA in: volts = kΩ)`}; solved by ${s.via === "ngspice" ? "ngspice" : "the built-in DC solver"}`);
      for (const c of s.changes) L.push(`* change: ${c}`);
      const nets = [...s.nets].filter(([node]) => node !== "0" && s.elements.some((e) => e.nodes.includes(node))).map(([node, net]) => `${sec}_${node} = ${net}`);
      if (nets.length) L.push(`* nodes: ${nets.slice(0, 30).join(", ")}${nets.length > 30 ? ", …" : ""}`);
      for (const e of s.elements) {
        if (e.kind === "D") diodes = true;
        L.push(elementLine(e, sec));
      }
      const fixed = new Set(s.elements.filter((e) => e.kind === "V").map((e) => e.nodes[0]));
      const shown = s.what === "ohms" && s.node ? [[s.node, s.values.get(s.node) ?? 0] as const] : [...s.values].filter(([node]) => node !== "0" && !fixed.has(node) && s.elements.some((e) => e.nodes.includes(node))).sort(([a], [b]) => a.localeCompare(b));
      for (const [node, v] of shown.slice(0, MAX_EXPECT)) {
        const g = s.good.get(node);
        const note = s.what === "ohms" ? `${short(v / 1e-3)} Ω${g !== undefined ? `; good board ${Number.isFinite(g) ? `${short(g / 1e-3)} Ω` : "open"}` : ""}` : g !== undefined ? `good board ${short(g)} V` : "";
        L.push(`* expect v(${sec}_${node}) = ${num(v)}${note ? `   (${note})` : ""}`);
      }
    }
  }
  // FITTED: a generic silicon diode (ngspice's default model), as debug-sim's spiceDeck.
  if (diodes) L.push(".model DZHINU D");
  return { text: [...deckLines(L), "*", ".control", "op", "print all", ".endc", ".end", ""].join("\n"), refs };
}

// ---------- What was solved, in a few lines ----------

/** A net for people: "+3V3", "VREF", ground "GND". */
const netName = (net: string | undefined, node: string) => (node === "0" ? "GND" : (net ?? node).replace(/^\//, ""));
/** A solved value in the summary: SI units, open/infinite as "open". */
const si = (v: number, unit: string) => (!Number.isFinite(v) || Math.abs(v) >= 1e11 ? "open" : unit === "V" && Math.abs(v) < 1e-6 ? "0 V" : formatSi(v, unit, 3));

/**
 * A row's solves in a few lines, for the Faults window (batch 5 item 2, Ben
 * 2026-11-23: "wall of text hard for me to interpret"; he chose "Summary +
 * quiet link"): what the fault changed, what was measured where, and good
 * board vs this fault. E.g. "Changed R5: 1 kΩ → 10 kΩ", "Measure +3V3 to
 * GND, power off: good 1 kΩ vs fault 10 kΩ". When more than one measurement
 * is listed, the one that differs most says "(tells them apart)". Portable.
 */
export function faultSolveSummary(solves: readonly FaultSolve[]): string[] {
  if (!solves.length) return [];
  const nets = solves[0]!.nets;
  const node = (n: string) => (n === "0" || nets.has(n) ? netName(nets.get(n), n) : n);
  // The deck's change lines, in units people read and nets instead of node names.
  const changes = [...new Set(solves.flatMap((s) => s.changes))].map((c) =>
    c
      .replace(/(-?\d[\d.]*(?:e[+-]?\d+)?) (Ω|F|H)(?![A-Za-z])/g, (_, v: string, u: string) => formatSi(Number(v), u, 3))
      .replace(/ \(a pin lifted onto a node of its own\)/, "")
      .replace(/\b(open_[a-z0-9_]+)\b/gi, "a lifted pin")
      .replace(/(?<=[:\s]|^)([A-Za-z0-9_]+)–([A-Za-z0-9_]+)(?=\s|$)/g, (_, a: string, b: string) => `${node(a)}–${node(b)}`)
      .replace(/between (\S+) and (\S+?):/, (_, a: string, b: string) => `between ${node(a)} and ${node(b)}:`));
  const out: string[] = [];
  if (changes.length) out.push(`Changed ${changes.slice(0, 3).join("; ")}${changes.length > 3 ? "; …" : ""}`);
  const measures: { text: string; ratio: number }[] = [];
  for (const s of solves) {
    if (s.what === "ohms" && s.node) {
      const r = (s.values.get(s.node) ?? 0) / 1e-3;
      const g = s.good.get(s.node);
      const gr = g === undefined ? undefined : g / 1e-3;
      const where = `${s.rail ?? netName(s.nets.get(s.node), s.node)} to GND, power off`;
      measures.push({ text: `Measure ${where}: ${gr === undefined ? `fault ${si(r, "Ω")}` : `good ${si(gr, "Ω")} vs fault ${si(r, "Ω")}`}`, ratio: ratioOf(gr, r) });
      continue;
    }
    const fixed = new Set(s.elements.filter((e) => e.kind === "V").map((e) => e.nodes[0]));
    const moved = [...s.values]
      .filter(([node]) => node !== "0" && !fixed.has(node) && s.nets.has(node) && s.good.has(node))
      .map(([node, v]) => ({ node, v, g: s.good.get(node)! }))
      .filter((x) => Math.abs(x.v - x.g) > Math.max(1e-3, 0.01 * Math.abs(x.g)))
      .sort((a, b) => Math.abs(b.v - b.g) - Math.abs(a.v - a.g) || a.node.localeCompare(b.node));
    if (!moved.length) {
      measures.push({ text: "Power on: no net moves (good board and this fault read the same)", ratio: 1 });
      continue;
    }
    for (const x of moved.slice(0, 2)) measures.push({ text: `Measure ${netName(s.nets.get(x.node), x.node)} to GND, power on: good ${si(x.g, "V")} vs fault ${si(x.v, "V")}`, ratio: ratioOf(x.g, x.v) });
  }
  const shown = measures.slice(0, 3);
  if (shown.length > 1) {
    const best = shown.reduce((a, b) => (b.ratio > a.ratio ? b : a));
    if (best.ratio > 1.25) best.text += " (tells them apart)";
  }
  out.push(...shown.map((m) => m.text));
  return out;
}

/** How far apart two readings are, as a ratio ≥ 1 (open vs finite: very far). */
function ratioOf(a: number | undefined, b: number): number {
  if (a === undefined) return 1;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.isFinite(a) === Number.isFinite(b) ? 1 : 1e9;
  const x = Math.abs(a), y = Math.abs(b);
  if (Math.max(x, y) < 1e-3) return 1;
  return Math.max(x, y) / Math.max(Math.min(x, y), 1e-6);
}

// ---------- Reading a deck back ----------

export interface ParsedSection {
  id: string;
  row: string;
  circuit: Circuit;
  /** Node (with prefix, lower case as ngspice prints it) → value. */
  expect: Map<string, number>;
  line: number;
}

const ELEMENT = /^([RCLDVI])(\S*)\s+(\S+)\s+(\S+)\s+(?:DC\s+)?(\S+)/i;

/** The sections of a fault deck (comments carry the rows and expectations). */
export function parseFaultDeck(text: string): ParsedSection[] {
  const out: ParsedSection[] = [];
  let row = "";
  let cur: ParsedSection | undefined;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    const r = line.match(/^\* ==== row (\S+):/);
    if (r) return void (row = r[1]!);
    const s = line.match(/^\* ---- (s\d+):/);
    if (s) {
      cur = { id: s[1]!, row, circuit: { elements: [], netNode: new Map(), pinNode: new Map(), skipped: [] }, expect: new Map(), line: i + 1 };
      return void out.push(cur);
    }
    const x = line.match(/^\* expect v\(([^)]+)\) = (\S+)/);
    if (x && cur) return void cur.expect.set(x[1]!.toLowerCase(), Number(x[2]));
    if (!cur || !line || line.startsWith("*") || line.startsWith(".")) return;
    const e = line.match(ELEMENT);
    if (!e) return;
    const kind = e[1]!.toUpperCase() as Element["kind"];
    const value = kind === "D" ? 1 : Number(e[5]);
    cur.circuit.elements.push({ name: `${e[1]}${e[2]}`.toLowerCase(), kind, nodes: [e[3]!.toLowerCase(), e[4]!.toLowerCase()], value });
  });
  return out;
}

export interface DeckCheck {
  section: string;
  row: string;
  /** Solved again: by which solver (undefined: needs ngspice, which isn't there). */
  via?: FaultSolver;
  /** Largest relative difference between the file's expectations and the solve (0 = the same). */
  worst: number;
  matches: boolean;
  values: { node: string; expect: number; got?: number }[];
}

/** Within this, a value solved again matches the file (relative, with 1 µV / 1 µΩ·mA floor). FITTED. */
export const DECK_TOLERANCE = 1e-3;

/** Solve each section of a deck again and compare with its expectations. */
export async function checkFaultDeck(text: string, opts: { solve?: Solver; rows?: string[] } = {}): Promise<DeckCheck[]> {
  const out: DeckCheck[] = [];
  for (const s of parseFaultDeck(text)) {
    if (opts.rows && !opts.rows.includes(s.row)) continue;
    let v = solveLinearDc(s.circuit);
    let via: FaultSolver | undefined = v ? "builtin" : undefined;
    if (!v && opts.solve) {
      v = await opts.solve(s.circuit).catch(() => undefined);
      if (v) via = "ngspice";
    }
    const values = [...s.expect].map(([node, expect]) => ({ node, expect, ...(v?.has(node) ? { got: v.get(node)! } : {}) }));
    const worst = v ? Math.max(0, ...values.map((x) => (x.got === undefined ? Infinity : Math.abs(x.got - x.expect) / Math.max(Math.abs(x.expect), 1e-6)))) : Infinity;
    out.push({ section: s.id, row: s.row, ...(via ? { via } : {}), worst, matches: worst <= DECK_TOLERANCE, values });
  }
  return out;
}
