/**
 * Simulation setups and results (PLAN §5.11, D0097–D0099).
 *
 * - Analyses: operating point, DC sweep, AC, transient, optionally stepped
 *   over a part's values ("sweep R5").
 * - Stand-in assignments: which parts use a Zhinü stand-in model, with what
 *   parameters (D0097). Knowledge, not circuit: off the undo stack.
 * - Runs: what was simulated (netlist hash, design hash, models, stand-ins,
 *   simulator version) and what came out: operating-point voltages and
 *   currents, waveforms as Plot tab data (plot.ts). A run whose design hash
 *   differs from the design's is out of date (D0099).
 *
 * Saved as sim/setup/stand-ins.json and sim/runs/<uuid>.json (format v9).
 * Portable (D0019).
 */
import { z } from "zod";
import type { PlotData, PlotTrace } from "./plot.ts";
import { MOTOR_SPEED } from "./dc-motor.ts";
import { magDb, parseRaw, phaseDeg, type RawPlot } from "./sim-raw.ts";
import type { SpiceNetlist } from "./spice.ts";
import { LimitReport } from "./limit-report.ts";

// ---------- Analyses ----------

/**
 * One word of a deck line. These go into a simulation file's text, where a line break would start a line of its own, a
 * `.control` script too (batch 43 rs: `source: "V1\n.control\nshell …"` ran a shell for whoever could call sim.run).
 */
const word = (v: string) => /^[^\s;<>&|$`!\\'"]+$/.test(v);
const WORD = "must be one word: no spaces, line breaks, quotes or ; < > & | $ ! \\";
const Word = z.string().trim().min(1).refine(word, WORD);
const Num = z.union([z.string().trim().min(1), z.number()]).transform(String).refine(word, WORD);

export const SimAnalysis = z.discriminatedUnion("kind", [
  /** DC operating point: every node's voltage and every part's current. */
  z.object({ kind: z.literal("op") }),
  /** DC sweep of a source (or a resistor, ngspice allows it): `source` is its designator. */
  z.object({ kind: z.literal("dc"), source: Word, start: Num, stop: Num, step: Num }),
  /** Small-signal AC: every V/I source with an AC value drives it. */
  z.object({ kind: z.literal("ac"), start: Num.default("1"), stop: Num.default("1Meg"), points: z.number().int().positive().default(20), sweep: z.enum(["dec", "oct", "lin"]).default("dec") }),
  /** Transient: `stop` time, optional `step` (default stop/1000) and `start` (data before it isn't kept). */
  z.object({ kind: z.literal("tran"), stop: Num, step: Num.optional(), start: Num.optional() }),
]);
export type SimAnalysis = z.output<typeof SimAnalysis>;
export type SimAnalysisInput = z.input<typeof SimAnalysis>;

/** Step a part's value: one run per value, results side by side ("sweep R5"). */
export const SimStep = z.object({ ref: Word, values: z.array(Num).min(1).max(50) });
export type SimStep = z.output<typeof SimStep>;

/** The ngspice command for an analysis (ngspice manual §15.3 / §17). */
export function analysisCommand(a: SimAnalysis, elementName: (ref: string) => string | undefined = (r) => r): string {
  switch (a.kind) {
    case "op":
      return "op";
    case "dc": {
      const src = elementName(a.source);
      if (!src) throw new Error(`${a.source} isn't in the simulated circuit, so it can't be swept`);
      return `dc ${src} ${a.start} ${a.stop} ${a.step}`;
    }
    case "ac":
      return `ac ${a.sweep} ${a.points} ${a.start} ${a.stop}`;
    case "tran":
      return `tran ${a.step ?? defaultStep(a.stop)} ${a.stop}${a.start ? ` ${a.start}` : ""}`;
  }
}

const SI: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, m: 1e-3, k: 1e3, meg: 1e6, g: 1e9, t: 1e12 };
/** A SPICE number ("10m", "1Meg", "2.5e-3") as a number; NaN if it isn't one. */
export function spiceToNumber(s: string): number {
  const m = s.trim().match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(meg|[fpnuµmkgt])?/i);
  if (!m) return NaN;
  return Number(m[1]) * (m[2] ? SI[m[2].toLowerCase()]! : 1);
}
const defaultStep = (stop: string) => {
  const t = spiceToNumber(stop);
  return Number.isFinite(t) && t > 0 ? (t / 1000).toExponential(2) : "1u";
};

export function describeAnalysis(a: SimAnalysis, step?: SimStep): string {
  const base = {
    op: () => "operating point",
    dc: () => a.kind === "dc" && `DC sweep of ${a.source} from ${a.start} to ${a.stop} in steps of ${a.step}`,
    ac: () => a.kind === "ac" && `AC from ${a.start} Hz to ${a.stop} Hz`,
    tran: () => a.kind === "tran" && `transient to ${a.stop} s`,
  }[a.kind]() as string;
  return step ? `${base}, ${step.ref} = ${step.values.join(", ")}` : base;
}

// ---------- Stand-ins and runs ----------

/** A stand-in model picked for a part (D0097). Who picked it is in Project.provenance[uuid]. */
export const StandInAssignment = z.object({
  uuid: z.string(),
  /** The part (symbol uuid; every unit). */
  symbolId: z.string(),
  /** sim-standins.ts id: "opamp", "switch", "supply", … */
  standIn: z.string(),
  params: z.record(z.string(), z.string()).default({}),
  /** Symbol pin → stand-in port, when the automatic match isn't right. */
  pins: z.record(z.string(), z.string()).default({}),
  /** Why this stand-in (e.g. "no LM358 model; ideal is enough for DC bias"). */
  why: z.string().optional(),
});
export type StandInAssignment = z.infer<typeof StandInAssignment>;

const PlotJson = z.custom<PlotData>((v) => !!v && typeof v === "object" && Array.isArray((v as PlotData).traces));

export const SimRun = z.object({
  uuid: z.string(),
  at: z.string(),
  /** Who ran it (actor label); full provenance in Project.provenance[uuid]. */
  by: z.string(),
  analysis: SimAnalysis,
  step: SimStep.optional(),
  /** e.g. "ngspice-43 (shared library)". */
  simulator: z.string(),
  /** debug-sim.ts designHash when it ran: a different hash now means out of date. */
  designHash: z.string(),
  /** fnv1a64 of the SPICE deck. */
  netlistHash: z.string(),
  /** Each simulated part and where its model came from. */
  models: z.array(z.object({ ref: z.string(), name: z.string(), source: z.enum(["fields", "inferred", "stand-in", "library"]), model: z.string() })),
  /** Parts left out (no model) or disabled, with why. */
  leftOut: z.array(z.object({ ref: z.string(), why: z.string() })).default([]),
  /** Operating point (op analysis): net → volts; element (SPICE name) → amps; pin "R1.2" → amps into the pin, when ngspice gives it. */
  op: z.object({ voltages: z.record(z.string(), z.number()), currents: z.record(z.string(), z.number()) }).optional(),
  /** Waveforms (DC sweep, AC, transient, stepped runs): Plot tab data. AC: magnitude (dB) then phase (°). */
  plots: z.array(PlotJson).default([]),
  warnings: z.array(z.string()).default([]),
  /** ngspice's messages (trimmed), for when something went wrong. */
  log: z.string().optional(),
  /** The sim file it ran (D0124) and its run folder, relative to the design folder. */
  sim: z.string().optional(),
  dir: z.string().optional(),
  /** The run failed or its numbers can't be trusted (no DC solution, D0124): no values are shown. */
  error: z.string().optional(),
  /** circuit.cir and the sim file as they ran (D0124): a change in either makes the run out of date. */
  circuitHash: z.string().optional(),
  simHash: z.string().optional(),
  /** What the limit watcher found and looked at (D0599); none for a failed run or one from before it. */
  limits: LimitReport.optional(),
});
export type SimRun = z.infer<typeof SimRun>;

/** A simulation file of the design, sims/<name>.cir (D0124; helpers in sim-files.ts). */
export const SimFile = z.object({
  uuid: z.string(),
  name: z.string(),
  text: z.string(),
  /** Who last wrote it: an agent's .control script that touches files or the shell needs the person's approval (D0124). */
  author: z.enum(["human", "agent"]).default("human"),
  /** The person approved exactly this text (its hash) to run. */
  approved: z.object({ hash: z.string(), by: z.string(), at: z.string() }).optional(),
});
export type SimFile = z.infer<typeof SimFile>;

export const SimKnowledge = z.object({
  /** Stand-ins by symbol uuid (format ≤ 13 only; since v14 they are Zhinu.Sim.* fields on the part, D0124). */
  models: z.record(z.string(), StandInAssignment).default({}),
  /** The newest runs by uuid, in memory for hover, facts and the lab (the newest MAX_RUNS). Since v14 they aren't saved in the design: each run is a folder sims/<sim>/runs/<time>/ (D0124). */
  runs: z.record(z.string(), SimRun).default({}),
});
export type SimKnowledge = z.infer<typeof SimKnowledge>;

export const MAX_RUNS = 20;

/** Runs, newest first. */
export const runsOf = (p: { simulation?: SimKnowledge | undefined }) => Object.values(p.simulation?.runs ?? {}).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

/** Made for another version of the design (D0099). */
export const isRunStale = (run: Pick<SimRun, "designHash">, currentDesignHash: string) => run.designHash !== currentDesignHash;

// ---------- Results from ngspice vectors ----------

/** Node (lower-case, as ngspice names it) → schematic net. */
export function nodeNets(netlist: Pick<SpiceNetlist, "nodes">): Map<string, string> {
  return new Map(Object.entries(netlist.nodes).map(([net, node]) => [node.toLowerCase(), net]));
}

/** At most this many points per trace in a saved run (keeps designs small). */
export const MAX_POINTS = 2000;

/** Every k-th point (and the last), so a trace has at most `max` points. */
function thin<T>(xs: T[], max = MAX_POINTS): T[] {
  if (xs.length <= max) return xs;
  const k = Math.ceil(xs.length / max);
  return xs.filter((_, i) => i % k === 0 || i === xs.length - 1);
}

const isUnconnected = (net: string) => net.startsWith("unconnected-");

/** Operating point from ngspice's "Operating Point" plot. */
export function opResult(plot: RawPlot, netlist: Pick<SpiceNetlist, "nodes" | "elements">): { voltages: Record<string, number>; currents: Record<string, number> } {
  const nets = nodeNets(netlist);
  const voltages: Record<string, number> = {};
  const currents: Record<string, number> = {};
  for (const [net, node] of Object.entries(netlist.nodes)) if (/^(0|gnd)$/i.test(node)) voltages[net] = 0;
  const byName = new Map(netlist.elements.map((e) => [e.name.toLowerCase(), e]));
  for (const v of plot.vectors) {
    const val = v.real[0]!;
    const vm = v.name.match(/^v\((.+)\)$/);
    if (vm || (v.type === "voltage" && !v.name.includes("("))) {
      const net = nets.get(vm ? vm[1]! : v.name);
      if (net !== undefined && !isUnconnected(net)) voltages[net] = val;
      continue;
    }
    // Currents: i(r1) (.probe alli), v1#branch (sources), i(q1:c) / i(xu1:out) (pin currents).
    const im = v.name.match(/^i\(([^:)]+)(?::([^)]+))?\)$/) ?? v.name.match(/^()([^#]+)#branch$/);
    if (!im) continue;
    const el = byName.get((im[1] || im[2])!);
    if (!el) continue;
    if (im[2] && im[1]) {
      const pin = el.pins.find((p) => p.port.toLowerCase() === im[2]);
      if (pin?.pin) currents[`${el.ref}.${pin.pin}`] = val;
    } else currents[el.name] = val;
  }
  return { voltages, currents };
}

/** The x vector and node-voltage traces of a sweep, transient or AC plot (AC: magnitude dB and phase). */
export function plotsFrom(plot: RawPlot, netlist: Pick<SpiceNetlist, "nodes" | "elements">, title: string, opts: { saveAll?: boolean; /** Points per trace, default MAX_POINTS. */ max?: number } = {}): PlotData[] {
  const nets = nodeNets(netlist);
  const [xv, ...rest] = plot.vectors;
  if (!xv) return [];
  const isAc = plot.complex;
  const xName = /^time$/i.test(xv.name) ? "time" : /^frequency$/i.test(xv.name) ? "frequency" : xv.name.replace(/^v\((.+)\)$/, "$1").replace(/-sweep$/, "");
  const xUnit = xName === "time" ? "s" : xName === "frequency" ? "Hz" : /^i/i.test(xName) ? "A" : "V";
  const idx = thin(xv.real.map((_, i) => i), opts.max);
  const x = idx.map((i) => xv.real[i]!);
  const byName = new Map(netlist.elements.map((e) => [e.name.toLowerCase(), e]));
  const speeds = new Map(netlist.elements.flatMap((e) => (e.motor ? e.pins : []).filter((p) => p.port === MOTOR_SPEED).map((p) => [p.node.toLowerCase(), e.ref] as const)));
  const mag: PlotTrace[] = [];
  const ph: PlotTrace[] = [];
  for (const raw of rest) {
    // AC: a node with no AC signal at all (a DC rail) is -∞ dB: no points to draw (NaN, null in JSON), rather than -6000 dB that spoils the scale.
    // A signal whose values weren't read (raw-columns.ts) hands its own empty list on.
    const unread = !raw.real.length;
    const silent = isAc && !unread && raw.real.every((r, i) => r === 0 && !raw.imag?.[i]);
    // A device's internal node inside a sub-circuit, as ngspice names it: "n.xy1.n1#m1" (OSDI device N1 of XY1, node m1) → "xy1.n1#m1" (D0132).
    const v = { ...raw, name: raw.name.replace(/^v\([a-z]\.(x[^.()]*)\.([^()#]*#.*)\)$/i, "v($1.$2)") };
    const vm = v.name.match(/^v\((.+)\)$/);
    const net = vm ? nets.get(vm[1]!) : v.type === "voltage" ? nets.get(v.name) : undefined;
    let name: string | undefined;
    let unit = "V";
    // A DC motor's speed (Q0150), under the name the live run gives it.
    const motor = vm || v.type === "voltage" ? speeds.get((vm ? vm[1]! : v.name).toLowerCase()) : undefined;
    if (motor) [name, unit] = [`speed(${motor})`, "rpm"];
    else if (net !== undefined) {
      if (isUnconnected(net)) continue;
      name = `V(${net})`;
    } else {
      const im = v.name.match(/^i\(([^:)]+)\)$/) ?? v.name.match(/^()([^#]+)#branch$/) ?? v.name.match(/^()@([^[]+)\[i\]$/);
      const el = im ? byName.get((im[1] || im[2])!) : undefined;
      if (el) {
        name = `I(${el.name})`;
        unit = "A";
      } else if (opts.saveAll) {
        // Save all (D0123): pin currents i(q1:c) as I(Q1.<pin>), and a sub-circuit's inside (xu1.7) as V(XU1.7).
        const pm = v.name.match(/^i\(([^:)]+):([^)]+)\)$/);
        const pel = pm ? byName.get(pm[1]!) : undefined;
        const pin = pel?.pins.find((p) => p.port.toLowerCase() === pm![2]);
        const inner = v.name.replace(/^v\((.+)\)$/, "$1").match(/^([^.]+)\.(.+)$/);
        const iel = inner ? byName.get(inner[1]!) : undefined;
        if (pel) {
          // The pin number when the netlist knows it; a raw file read with only its deck has the port name (D0124).
          name = `I(${pel.ref}.${pin?.pin ?? pm![2]!.toUpperCase()})`;
          unit = "A";
        } else if (iel && (v.type === "voltage" || /^v\(/.test(v.name))) name = `V(${iel.name}.${inner![2]})`;
        else continue;
      } else continue;
    }
    if (isAc) {
      mag.push({ name: `${name} dB`, unit: "dB", y: unread ? raw.real : idx.map((i) => (silent ? NaN : magDb(v.real[i]!, v.imag![i]!))) });
      ph.push({ name: `${name} phase`, unit: "°", y: unread ? raw.real : idx.map((i) => (silent ? NaN : phaseDeg(v.real[i]!, v.imag![i]!))) });
    } else mag.push({ name, unit, y: unread ? raw.real : idx.map((i) => v.real[i]!) });
  }
  if (!mag.length) return [];
  // Voltages first, then currents.
  const order = (t: PlotTrace) => (t.name.startsWith("I(") ? 1 : 0);
  mag.sort((a, b) => order(a) - order(b));
  ph.sort((a, b) => order(a) - order(b));
  // AC on a log axis, unless the sweep was linear ("ac lin", e.g. a crystal's narrow band): equal steps in the raw file.
  const r = xv.real;
  const linear = r.length > 2 && Math.abs(r[r.length - 1]! - r[r.length - 2]! - (r[1]! - r[0]!)) <= 1e-6 * Math.abs(r[1]! - r[0]!);
  const xs = { name: xName, unit: xUnit, values: x, ...(isAc && !linear ? { log: true } : {}) };
  const saved = opts.saveAll ? { saved: "all" as const } : {};
  const out: PlotData[] = [{ schemaVersion: 1, title, x: xs, traces: mag, ...saved }];
  if (isAc) out.push({ schemaVersion: 1, title: `${title} (phase)`, x: xs, traces: ph, ...saved });
  return out;
}

/** The trace of a net in a plot ("V(/OUT)", AC: "V(/OUT) dB"). */
export function traceOfNet(plot: PlotData, net: string): PlotTrace | undefined {
  return plot.traces.find((t) => t.name === `V(${net})` || t.name === `V(${net}) dB`);
}

/** A run's DC voltage of a net (op runs), matching "/OUT" or "OUT". */
export function voltageOf(run: Pick<SimRun, "op">, net: string): { net: string; volts: number } | undefined {
  const v = run.op?.voltages;
  if (!v) return undefined;
  const strip = (s: string) => s.replace(/^\//, "").toLowerCase();
  const key = net in v ? net : Object.keys(v).find((k) => strip(k) === strip(net));
  return key === undefined ? undefined : { net: key, volts: v[key]! };
}

/** "2.500 V", "12.3 mA". */
export function formatSi(v: number, unit: string, digits = 4): string {
  if (!Number.isFinite(v)) return "—";
  if (Math.abs(v) < 1e-12) return `0 ${unit}`;
  const prefixes = ["f", "p", "n", "µ", "m", "", "k", "M", "G"];
  const e = Math.max(-5, Math.min(3, Math.floor(Math.log10(Math.abs(v)) / 3)));
  return `${Number((v / 10 ** (e * 3)).toPrecision(digits))} ${prefixes[e + 5]}${unit}`;
}

// ---------- A run from ngspice's output ----------

/** ngspice commands for an analysis, once or once per step value (`alter`, ngspice manual §17.5.3). */
export function runCommands(netlist: Pick<SpiceNetlist, "elements">, a: SimAnalysis, step?: SimStep): string[][] {
  const el = (ref: string) => netlist.elements.find((e) => e.ref.toUpperCase() === ref.toUpperCase() || e.name.toUpperCase() === ref.toUpperCase());
  const cmd = analysisCommand(a, (r) => el(r)?.name);
  if (!step) return [[cmd]];
  const e = el(step.ref);
  if (!e) throw new Error(`${step.ref} isn't in the simulated circuit, so it can't be stepped`);
  const letter = e.name[0]!.toUpperCase();
  if (!"RCLVI".includes(letter) || e.source === "stand-in") throw new Error(`Only resistors, capacitors, inductors and sources can be stepped (${step.ref} is ${e.model})`);
  return step.values.map((v) => [letter === "V" || letter === "I" ? `alter ${e.name} dc = ${v}` : `alter ${e.name} = ${v}`, cmd]);
}

const named = (net: string) => !/^(Net-|unconnected-)/.test(net);

/** The parts of a SimRun that come from the netlist and ngspice (uuid, time and who are added by sim.run.record). */
export function runFromOutput(
  netlist: SpiceNetlist,
  analysis: SimAnalysis,
  step: SimStep | undefined,
  plots: RawPlot[],
  simulator: string,
  log?: string,
  opts: { saveAll?: boolean } = {},
): Omit<SimRun, "uuid" | "at" | "by"> {
  const title = describeAnalysis(analysis, step);
  const base = {
    analysis,
    ...(step ? { step } : {}),
    simulator,
    designHash: netlist.designHash,
    netlistHash: netlist.hash,
    models: netlist.elements.map((e) => ({ ref: e.unit ? `${e.ref}${e.unit}` : e.ref, name: e.name, source: e.source, model: e.model })),
    leftOut: [...netlist.missing.map((m) => ({ ref: m.ref, why: m.why })), ...netlist.disabled.map((ref) => ({ ref, why: "Sim.Enable is off" }))],
    warnings: [...netlist.warnings],
    ...(log ? { log } : {}),
  };
  if (!step) {
    const p = plots[0];
    if (!p) throw new Error("ngspice gave no results");
    if (analysis.kind === "op") return { ...base, op: opResult(p, netlist), plots: [] };
    return { ...base, plots: plotsFrom(p, netlist, title, opts) };
  }
  const values = step.values;
  if (analysis.kind === "op") {
    // One point per step value: x = the value, a trace per net.
    const ops = plots.map((p) => opResult(p, netlist));
    const nets = Object.keys(ops[0]?.voltages ?? {}).filter((n) => !/^(\/)?(gnd|0)$/i.test(n));
    const traces = nets.map((net) => ({ name: `V(${net})`, unit: "V", y: ops.map((o) => o.voltages[net] ?? NaN) }));
    const x = values.map(spiceToNumber);
    return { ...base, plots: [{ schemaVersion: 1, title, x: { name: step.ref, values: x }, traces }] };
  }
  // Each step's waveforms, side by side ("V(/OUT) R5=2k").
  const per = plots.map((p) => plotsFrom(p, netlist, title, opts));
  const out: PlotData[] = [];
  for (let k = 0; k < (per[0]?.length ?? 0); k++) {
    const first = per[0]![k]!;
    const keep = (t: PlotTrace) => {
      const net = t.name.match(/^V\((.+)\)/)?.[1];
      return net === undefined ? false : named(net) || !first.traces.some((x) => named(x.name.match(/^V\((.+)\)/)?.[1] ?? ""));
    };
    const traces = per.flatMap((ps, i) => (ps[k]?.traces ?? []).filter(keep).map((t) => ({ ...t, name: `${t.name} ${step.ref}=${values[i]}`, x: ps[k]!.x.values })));
    out.push({ ...first, traces });
  }
  return { ...base, plots: out };
}

/** Plot tab data from an out.raw file (D0124): node names → nets when `nodes` (run.json) is given. Operating points (one point) are left out. */
export function plotsFromRaw(text: string, nodes?: Record<string, string>): PlotData[] {
  const plots = parseRaw(text);
  return plots.flatMap((p, i) => {
    if (p.points <= 1) return [];
    const map = nodes ?? Object.fromEntries(p.vectors.filter((v) => v.type === "voltage").map((v) => { const n = v.name.replace(/^v\((.+)\)$/, "$1"); return [n, n]; }));
    return plotsFrom(p, { nodes: map, elements: [] }, `${p.plotname}${plots.length > 1 ? ` (${i + 1})` : ""}`);
  });
}

/** The analysis a raw plot came from, for runs of a file's own .control script (D0124). */
export function analysisFromPlot(p: RawPlot): SimAnalysis {
  const x = p.vectors[0]?.real ?? [];
  const last = String(x[x.length - 1] ?? 0);
  if (/^operating point/i.test(p.plotname)) return { kind: "op" };
  if (/^transient/i.test(p.plotname)) return { kind: "tran", stop: last };
  if (/^ac/i.test(p.plotname)) return { kind: "ac", start: String(x[0] ?? 1), stop: last, points: 20, sweep: "dec" };
  return { kind: "dc", source: p.vectors[0]?.name.replace(/-sweep$/, "") ?? "?", start: String(x[0] ?? 0), stop: last, step: String(x.length > 1 ? x[1]! - x[0]! : 0) };
}

/**
 * A run from a sim file's deck (D0124): Zhinü's .control block ran each
 * analysis line (once per .step value), or the file's own script ran and
 * every plot it wrote is read as what it is.
 */
export function runFromDeck(
  netlist: SpiceNetlist,
  deck: { commands: string[][]; ownControl: boolean; analyses: { line: string; a?: SimAnalysis }[]; step?: SimStep },
  plots: RawPlot[],
  simulator: string,
  log?: string,
  opts: { saveAll?: boolean } = {},
): Omit<SimRun, "uuid" | "at" | "by"> {
  if (deck.ownControl || !deck.analyses.length) {
    const first = plots[0];
    if (!first) throw new Error("ngspice gave no results");
    const analysis = analysisFromPlot(first);
    const base = runFromOutput(netlist, analysis, undefined, [first], simulator, log, opts);
    const opPlot = plots.find((p) => p.points === 1 && /^operating point/i.test(p.plotname));
    const rest = plots.filter((p) => p !== first && p.points > 1).flatMap((p) => plotsFrom(p, netlist, p.plotname, opts));
    return { ...base, ...(opPlot ? { op: opResult(opPlot, netlist) } : {}), plots: [...base.plots, ...rest] };
  }
  const n = deck.analyses.length;
  const parts = deck.analyses.map((x, i) => {
    const mine = plots.filter((_, k) => k % n === i);
    if (!x.a) return { plots: mine.flatMap((p) => plotsFrom(p, netlist, `${x.line} (${p.plotname})`, opts)) };
    return runFromOutput(netlist, x.a, deck.step, mine, simulator, log, opts);
  });
  const main = parts.find((p): p is Omit<SimRun, "uuid" | "at" | "by"> => "analysis" in p);
  if (!main) {
    // Only analyses the form doesn't know (noise, tf…): an op-less run with their plots.
    const base = runFromOutput(netlist, analysisFromPlot(plots[0]!), undefined, [plots[0]!], simulator, log, opts);
    return { ...base, plots: parts.flatMap((p) => p.plots) };
  }
  const op = parts.find((p) => "op" in p && p.op) as { op?: SimRun["op"] } | undefined;
  return { ...main, ...(op?.op ? { op: op.op } : {}), plots: parts.flatMap((p) => p.plots) };
}
