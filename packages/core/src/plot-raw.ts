/**
 * A simulation run kept as files (D0124: `sims/<name>/runs/<time>/` with
 * `deck.cir`, ngspice's own `out.raw`, `run.json`) as Plot tab data (D0123):
 * the raw file, ASCII or binary, with the deck naming nodes and elements, so
 * the signal browser and strips work the same as for runs kept in the design.
 * The plot's view is its own file beside it (plotViewPathFor), not tied to
 * the design.
 *
 * Binary raw format FITTED to the ngspice manual's description of rawfiles
 * (§17.5 "write"): the same header as ASCII, then "Binary:" and, per point,
 * every variable as a little-endian float64 (complex: real then imaginary).
 *
 * Portable (D0019).
 */
import type { PlotData } from "./plot.ts";
import { parseRaw, RAW_MAX, readRaw, type RawPlot } from "./sim-raw.ts";
import { plotsFrom } from "./sim.ts";
import { busValues, digitalBuses, digitalTrace, parseVcd } from "./xspice.ts";

/** Bytes as Latin-1 text (portable: no TextDecoder in core). */
function latin1(bytes: Uint8Array, start = 0, end = bytes.length): string {
  let s = "";
  for (let i = start; i < end; i += 8192) s += String.fromCharCode(...bytes.subarray(i, Math.min(end, i + 8192)));
  return s;
}

/** Find `needle` (ASCII) in bytes from `from`; -1 if absent. */
function indexOfAscii(bytes: Uint8Array, needle: string, from = 0): number {
  const n = [...needle].map((c) => c.charCodeAt(0));
  outer: for (let i = from; i <= bytes.length - n.length; i++) {
    for (let k = 0; k < n.length; k++) if (bytes[i + k] !== n[k]) continue outer;
    return i;
  }
  return -1;
}

/** Is it a binary one? The first plot's header says. */
function isBinary(bytes: Uint8Array): boolean {
  const text = indexOfAscii(bytes, "Values:"), b = indexOfAscii(text < 0 ? bytes : bytes.subarray(0, text), "Binary:");
  return b >= 0;
}

/** An ngspice raw file, ASCII or binary (several plots possible). */
export const parseRawBytes = (bytes: Uint8Array): RawPlot[] => (isBinary(bytes) ? readBinary(bytes, latin1) : parseRaw(latin1(bytes)));

declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };

/**
 * What a run of Qixi's own left (D0587): binary since then, text before and from scripts. As `parseRaw` does, a run that
 * was stopped has the points that are there, and `said` hears what was left out (RAW_MAX).
 */
export function parseRun(bytes: Uint8Array, said: string[] = []): RawPlot[] {
  const utf8 = (b: Uint8Array, from = 0, to = b.length) => new TextDecoder().decode(b.subarray(from, to));
  return isBinary(bytes) ? readBinary(bytes, utf8, said) : parseRaw(utf8(bytes), said);
}

/** `said`: read what is there, as far as RAW_MAX allows; without it a file cut short is refused. */
function readBinary(bytes: Uint8Array, decode: (b: Uint8Array, from?: number, to?: number) => string, said?: string[]): RawPlot[] {
  const plots: RawPlot[] = [];
  let at = 0, values = 0;
  while (at < bytes.length) {
    const b = indexOfAscii(bytes, "Binary:", at);
    if (b < 0) break;
    const nl = bytes.indexOf(10, b);
    if (nl < 0 && said) break; // it ends in its header
    const headerText = `${decode(bytes, at, b)}Values:\n`;
    // The header parsed as an ASCII plot with no values gives names, types and counts.
    const head = readRaw(headerText, true)[0];
    if (!head) throw new Error("This isn't a simulation's waveform file (its start is missing)");
    if (plots.length >= RAW_MAX.plots) {
      said?.push(`only the first ${plots.length} plots were read`);
      break;
    }
    const width = head.complex ? 16 : 8;
    const start = nl + 1, row = head.vectors.length * width;
    const need = head.points * row;
    if (start + need > bytes.length && !said) throw new Error(`The file is cut short: ${Math.floor((100 * (bytes.length - start)) / need)} % of its values are there`);
    const there = row ? Math.min(head.points, Math.floor((bytes.length - start) / row)) : 0;
    const points = said && row ? Math.min(there, Math.max(1, Math.floor((RAW_MAX.values - values) / head.vectors.length))) : head.points;
    const view = new DataView(bytes.buffer, bytes.byteOffset + start, row ? points * row : 0);
    const vectors = head.vectors.map((v) => ({ ...v, real: [] as number[], ...(head.complex ? { imag: [] as number[] } : {}) }));
    let o = 0;
    if (row) for (let p = 0; p < points; p++) {
      for (const v of vectors) {
        v.real.push(view.getFloat64(o, true));
        if (head.complex) v.imag!.push(view.getFloat64(o + 8, true));
        o += width;
      }
    }
    values += points * head.vectors.length;
    if (points || !said) plots.push({ ...head, points, vectors });
    if (said && points < there) {
      said.push(`only the first ${RAW_MAX.values} values were read`);
      break;
    }
    at = start + need;
  }
  return plots;
}

/** How many node tokens follow an element's name, by its letter (SPICE syntax); X: all but the sub-circuit name. */
const NODES: Record<string, number> = { r: 2, c: 2, l: 2, d: 2, v: 2, i: 2, b: 2, f: 2, h: 2, e: 4, g: 4, q: 3, j: 3, m: 4, s: 4, w: 2, t: 4, z: 3 };

/** Nodes and elements of a SPICE deck, enough to name a raw file's vectors (net = node as written in the deck). */
export function deckNetlist(deck: string): { nodes: Record<string, string>; elements: { name: string; ref: string; pins: { port: string; pin: string }[] }[] } {
  const nodes: Record<string, string> = {};
  const elements: { name: string; ref: string; pins: { port: string; pin: string }[] }[] = [];
  let depth = 0;
  for (const raw of deck.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (/^\.subckt\b/i.test(line)) depth++;
    else if (/^\.ends\b/i.test(line)) depth = Math.max(0, depth - 1);
    if (depth || !line || /^[*.+;]/.test(line)) continue;
    const toks = line.split(/\s+/);
    const name = toks[0]!;
    const letter = name[0]!.toLowerCase();
    let ns: string[];
    if (letter === "x") ns = toks.slice(1).filter((t) => !t.includes("=")).slice(0, -1);
    else if (NODES[letter]) ns = toks.slice(1, 1 + NODES[letter]!);
    else continue;
    for (const n of ns) nodes[n] = n;
    elements.push({ name, ref: letter === "x" ? name.slice(1) : name, pins: [] });
  }
  return { nodes, elements };
}

/**
 * A raw file as Plot tab data: one PlotData per analysis plot (AC: magnitude
 * and phase), named like runs kept in the design (V(net), I(R1), I(Q1.3),
 * V(XU1A.oi)). `nodes` (net → SPICE node, from sim.netlist) gives the
 * design's net names where the deck had to change them ("Net-(R1-Pad2)" →
 * "Net-_R1-Pad2_"); without it the deck's own names are used.
 */
export function plotFromRaw(bytes: Uint8Array, opts: RawNaming = {}): PlotData[] {
  return plotFromRaws(parseRawBytes(bytes), opts);
}

/** What names a raw file's signals: its deck, the design's nets (net → SPICE node), and a title for the plot. */
export interface RawNaming {
  deck?: string;
  nodes?: Record<string, string>;
  title?: string;
  /** The run's digital.vcd (D0510): its signals join the first transient plot as digital traces. */
  vcd?: string | undefined;
}

/** `plotFromRaw` for plots already read; a signal whose values weren't read stays empty (raw-columns.ts). `max`: points per trace. */
export function plotFromRaws(read: RawPlot[], opts: RawNaming & { max?: number } = {}): PlotData[] {
  const raws = read.filter((p) => p.points > 1 || !/operating point/i.test(p.plotname));
  if (!raws.length) throw new Error("There are no waveforms in this file, only an operating point");
  const deck = opts.deck ? deckNetlist(opts.deck) : { nodes: {}, elements: [] };
  // Every node of the raw file is a net when nothing names it.
  const nodes: Record<string, string> = { ...deck.nodes, ...opts.nodes };
  const known = new Set(Object.values(nodes).map((n) => n.toLowerCase()));
  for (const p of raws) for (const v of p.vectors) {
    const n = v.name.match(/^v\((.+)\)$/)?.[1] ?? (v.type === "voltage" && !v.name.includes("(") && !v.name.includes(".") ? v.name : undefined);
    // Not a net: a device's internal node inside a sub-circuit ("n.xy1.n1#m1", a Verilog-A model's node; plotsFrom files it under the part).
    if (n && !known.has(n) && !/^[a-z]\.x[^.]*\..*#/i.test(n)) {
      nodes[n] = n;
      known.add(n);
    }
  }
  const plots = raws.flatMap((p) => plotsFrom(p, { nodes, elements: deck.elements as never }, opts.title ?? (p.plotname || "Simulation"), { saveAll: true, ...(opts.max ? { max: opts.max } : {}) }));
  return opts.vcd ? withDigital(plots, opts.vcd, opts.deck) : plots;
}

/** Bits written out for all buses together (chosen, Q0095); a bus beyond it is there as its single bits only. */
const BUS_WORK = 20_000_000;

/**
 * A run's digital signals (D0510: ngspice's eprvcd output) added to its first transient plot as digital traces
 * (D0464 "steps", with their levels 0 / 1 / X / Z in `logic`), named as the deck's `* zhinu-digital <node> <name>`
 * lines say (spice.ts), else `D(<node>)`.
 */
export function withDigital(plots: PlotData[], vcd: string, deck?: string): PlotData[] {
  const i = plots.findIndex((p) => /^time$/i.test(p.x.name));
  if (i < 0) return plots;
  const names = new Map<string, string>();
  for (const m of (deck ?? "").matchAll(/^\*\s*zhinu-digital\s+(\S+)\s+(\S+)/gim)) names.set(m[1]!.toLowerCase(), m[2]!);
  const p = plots[i]!;
  const end = p.x.values[p.x.values.length - 1];
  const have = new Set(p.traces.map((t) => t.name));
  const traces = parseVcd(vcd)
    .filter((s) => s.t.length)
    .map((s) => digitalTrace(s, names.get(s.name.toLowerCase()) ?? `D(${s.name})`, end))
    .filter((t) => !have.has(t.name));
  // Buses (Q0 Q1 Q2 …): one value trace each, its members MSB first, beside the bits.
  const byName = new Map(traces.map((t) => [t.name, t]));
  let room = BUS_WORK;
  const buses = digitalBuses(traces.map((t) => t.name)).flatMap((b) => {
    const members = b.members.map((m) => byName.get(m)!);
    room -= members.length * members.reduce((n, m) => n + m.x.length, 0);
    if (room < 0) return [];
    const v = busValues(members);
    const x = end !== undefined && v.t.length && end > v.t[v.t.length - 1]! ? [...v.t, end] : v.t;
    const labels = x.length > v.v.length ? [...v.v, v.v[v.v.length - 1]!] : v.v;
    return [{ name: b.name, x, y: x.map(() => 0.5), kind: "steps" as const, labels }];
  });
  return plots.map((x, k) => (k === i ? { ...x, traces: [...x.traces, ...traces, ...buses] } : x));
}

/** Where a plot file's view is kept (D0123): `plot-view.json` beside a run's `out.raw`, else `<file>.view.json`. */
export function plotViewPathFor(path: string): string {
  return /(^|\/)out\.raw$/i.test(path) ? path.replace(/out\.raw$/i, "plot-view.json") : `${path}.view.json`;
}
