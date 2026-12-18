/**
 * The fault library generator (D0117, PLAN §5.19): for every part and every
 * failure mode in the catalogue that applies to it, a `FaultRow` with what a
 * unit with that fault (and no other) would show.
 *
 * Two ways of predicting, strongest first:
 *  1. **Simulated** (D0068's circuit): the resistive part of the board as a DC
 *     circuit, cut into clusters at the supply rails and ground (with power
 *     on, a rail is an ideal source, so a fault only moves the nodes of its
 *     own cluster). Each fault is injected into its cluster and solved: node
 *     voltages powered, rail-to-ground resistance unpowered (a DMM's 1 mA),
 *     supply current, and each resistor's power against its rating (the
 *     `secondary` damage). The built-in linear solver does circuits without
 *     diodes; the host's ngspice (a `Solver`) does the rest when it has one.
 *  2. **Rules** for what the DC circuit can't model: the power tree from the
 *     netlist (regulators, series feeds: a dead rail kills everything it
 *     feeds), a rail shorted to ground (the supply current-limits, the rail
 *     collapses), a regulator shorted input to output (the loads see the
 *     input voltage), an MCU without power or clock, connectors feeding a
 *     rail through one pin.
 *
 * Rows carry a neighbourhood `basis` ("<sheet path>#<power domain>@<hash>"),
 * so after an edit only the changed neighbourhoods are regenerated.
 *
 * FITTED (agent estimates, D0117): detection thresholds (5 % / 50 mV, 1 A
 * overload), resistor ratings from the footprint size, severity and
 * detection scores, the rail voltage read from a net's name, neighbouring
 * pins = consecutive pin numbers, diodes treated as open when measuring ohms
 * unpowered with the built-in solver.
 *
 * Portable (D0019): no Node imports.
 */
import { computeNetlist, sheetInstances, type NetlistResult } from "./connectivity.ts";
import { type Circuit, circuitOf, type Element, fnv1a64, designHash, injectFault, OHMMETER_A, parseValue, type Solver, solveLinearDc } from "./debug-sim.ts";
import { type Expectation, type Fault, faultText } from "./debug.ts";
import { classifyPart, FAULT_CATALOGUE, modesFor, MULTIPIN } from "./fault-catalogue.ts";
import { faultCircuitFile, faultDeck, type FaultDeckRow, type FaultSolve } from "./fault-circuits.ts";
import { type BoardMode, type DiagnosisContext, FAULTS_SCHEMA_VERSION, type FailureMode, type FaultLevel, type FaultLibrary, type FaultRow, type FaultSolver, type Observable, observableKey, type OperatingState, type PartClass, type PinPairGroup, type Prediction, type SecondaryDamage } from "./faults.ts";
import { type PadLookup, padNeighbours } from "./fault-neighbours.ts";
import type { Project } from "./model.ts";

// ---------- Thresholds (FITTED) ----------

const V_REL = 0.05;
const V_ABS = 0.05;
/** Above this extra supply current, a real supply current-limits and the rail collapses. */
const OVERLOAD_A = 1;
/** Rail-to-ground below this is reported as a short. */
const SHORT_OHMS = 10;
const MAX_PREDICTIONS = 30;

// ---------- The design, analysed ----------

export interface FaultPartPin {
  pin: string;
  name: string;
  type: string;
  net: string;
}

export interface FaultPart {
  ref: string;
  uuid: string;
  libId: string;
  value: string;
  footprint: string;
  /** Sheet instance path ("/root/…"). */
  path: string;
  cls: PartClass;
  pins: FaultPartPin[];
}

export interface Feed {
  /** The rail it takes power from and the one it powers. */
  from: string;
  to: string;
  ref: string;
  kind: "regulator" | "series";
}

export interface DesignAnalysis {
  project: Project;
  netlist: NetlistResult;
  parts: FaultPart[];
  byRef: Map<string, FaultPart>;
  grounds: Set<string>;
  mainGround?: string;
  /** Rail net → volts (undefined: not known). */
  rails: Map<string, number | undefined>;
  feeds: Feed[];
  /** Rail → parts with a pin on it (not passives). */
  loads: Map<string, string[]>;
  /** Net → connector pins on it ("J1.3"). */
  connectorPins: Map<string, string[]>;
  testPointNets: Set<string>;
  resetNets: Set<string>;
  /** Crystal or oscillator ref → parts it clocks. */
  clocks: Map<string, string[]>;
  /** Neighbourhood key → hash; part ref → its key. */
  neighbourhoods: Record<string, string>;
  partKey: Map<string, string>;
}

const SKIP_PREFIX = /^(TP|H|MH|FID|LOGO|G|NT|REF|MK|#)/i;
const GROUND = /^(gnd|0|gnda|gndd|gndpwr|agnd|dgnd|pgnd|sgnd|vss|vssa|gnd_\w+|\w+_gnd|earth|chassis)$/i;
export const stripNet = (n: string) => n.replace(/^\//, "");
/** A net's own name without its sheet path ("/pic_sockets/VCC_PIC" → "VCC_PIC"), for matching by name. */
const baseName = (n: string) => n.split("/").pop() ?? n;
const isGround = (n: string) => GROUND.test(baseName(n));
const PASSIVE: ReadonlySet<PartClass> = new Set(["resistor", "capacitor_ceramic", "capacitor_electrolytic", "capacitor_tantalum", "inductor", "ferrite", "diode", "zener", "led", "tvs", "fuse", "crystal", "connector", "switch", "other"]);
const natural = new Intl.Collator("en", { numeric: true }).compare;

/**
 * A rail's voltage from its name: "+3V3" 3.3, "+5V" 5, "VCC_1V8" 1.8,
 * "-12V" -12, "+3.3V" 3.3, "VBUS" 5 (USB). FITTED: a naming convention, not
 * a fact; a knowledge fact (expected DC voltage on the net) wins.
 */
export function railVoltsFromName(name: string): number | undefined {
  const n = baseName(name);
  const sign = /^-|^n\d|neg/i.test(n) ? -1 : 1;
  const m = n.match(/(\d+)[vV](\d+)/) ?? n.match(/(\d+(?:\.\d+)?)[vV](?!\d)/) ?? n.match(/^p(\d+)v(\d*)$/i);
  if (m) return sign * Number(m[2] ? `${m[1]}.${m[2]}` : m[1]);
  if (/^\+?vbus$/i.test(n) || /usb_?vbus/i.test(n)) return 5;
  return undefined;
}

const POWER_NAME = /^[+-]\d|^\+|^v(cc|dd|in|bus|bat|sys|mot|aux|io|core|pwr|m\d|s\d)|(^|[^a-z0-9])\d+(\.\d+)?v(\d+|cc|dd|io|a|d)?($|[^a-z])|^p\d+v|_vin$|^vm$|^vs$|^pwr|^vpwr/i;

function factVolts(project: Project, net: string): number | undefined {
  for (const f of Object.values(project.knowledge ?? {})) {
    if (f.target.type !== "net" || f.target.name !== net || !f.expected) continue;
    if (/^v$/i.test(f.expected.unit) && /dc|volt/i.test(f.expected.quantity) && f.expected.nominal !== undefined) return f.expected.nominal;
  }
  return undefined;
}

/** A supply pin by name (on a power input): VCC, VDD, AVDD, Vc, V+, VS, VBAT … FITTED. */
const SUPPLY_PIN = /^[adp]?v(cc|dd|s|bat|io|core|c|\+)?\d*$/i;

/** A fixed regulator's output from its part number: "78L05" 5, "AMS1117-3.3" 3.3, "LM7812" 12. FITTED. */
export function regulatorVolts(value: string): number | undefined {
  const v = value.trim();
  const m = v.match(/^(?:[a-z]*)78[lm]?(\d\d)/i) ?? v.match(/^(?:[a-z]*)79[lm]?(\d\d)/i);
  if (m) return (/79/.test(v) ? -1 : 1) * Number(m[1]);
  const d = v.match(/[-_](\d{1,2}(?:\.\d)?)(?:v|y|$|[-_ ])/i) ?? v.match(/[-_](\d)(\d)(?:[a-z]|$)/i);
  if (!d) return undefined;
  const n = d[2] !== undefined ? Number(`${d[1]}.${d[2]}`) : Number(d[1]);
  return n > 0 && n <= 60 ? n : undefined;
}

const REG_IN = /^(v?in\d?|vi|pvin\d?|vcc|vdd|vbat|vs|v\+|vsup)$/i;
const REG_OUT = /^(v?out\d?|vo|output|vreg|vldo)$/i;

/** Analyse a design: parts and their classes, rails, the power tree, connectors, clocks, neighbourhoods. */
export function analyzeDesign(project: Project, netlist: NetlistResult = computeNetlist(project), pads?: PadLookup): DesignAnalysis {
  const netOfPin = new Map<string, string>();
  const pinInfo = new Map<string, { name: string; type: string }>();
  for (const n of netlist.nets) for (const x of n.nodes) {
    netOfPin.set(`${x.ref}.${x.pin}`, n.name);
    pinInfo.set(`${x.ref}.${x.pin}`, { name: x.pinName, type: x.pinType });
  }
  // Parts per instance (multi-unit parts merge by ref).
  const byRef = new Map<string, FaultPart>();
  const facts = new Map<string, string>();
  for (const f of Object.values(project.knowledge ?? {})) if (f.target.type === "symbol") facts.set(f.target.id, `${facts.get(f.target.id) ?? ""} ${f.text ?? ""}`);
  for (const inst of sheetInstances(project)) {
    const doc = project.sheets[inst.file]!;
    for (const s of doc.symbols) {
      const lib = doc.libSymbols[s.libId];
      if (lib && lib.power !== "none") continue;
      if (s.dnp || s.fields["Zhinu_Item"]) continue;
      const a = s.annotations.find((x) => x.path === inst.path) ?? s.annotations[0];
      const ref = a?.reference ?? s.fields["Reference"] ?? "";
      if (!ref || ref.includes("?") || SKIP_PREFIX.test(ref)) continue;
      let p = byRef.get(ref);
      if (!p) {
        p = { ref, uuid: s.uuid, libId: s.libId, value: s.fields["Value"] ?? "", footprint: s.fields["Footprint"] ?? "", path: inst.path, cls: "other", pins: [] };
        byRef.set(ref, p);
      }
      const have = new Set(p.pins.map((x) => x.pin));
      for (const lp of lib?.pins ?? []) {
        if (have.has(lp.number) || lp.type === "no_connect") continue;
        if (lp.unit && lp.unit !== (a?.unit ?? s.unit) && lib!.unitCount > 1) continue;
        have.add(lp.number);
        const net = netOfPin.get(`${ref}.${lp.number}`);
        if (net === undefined) continue;
        p.pins.push({ pin: lp.number, name: lp.name && lp.name !== "~" ? lp.name : "", type: lp.type, net });
      }
      p.cls = classifyPart({ ref, libId: p.libId, value: p.value, footprint: p.footprint, pinCount: p.pins.length, knowledge: facts.get(s.uuid) });
    }
  }
  for (const p of byRef.values()) p.pins.sort((a, b) => natural(a.pin, b.pin));
  const parts = [...byRef.values()].sort((a, b) => natural(a.ref, b.ref));

  const grounds = new Set(netlist.nets.filter((n) => isGround(n.name)).map((n) => n.name));
  const mainGround = [...grounds].find((n) => /^\/?gnd$/i.test(n)) ?? [...grounds].sort()[0];
  const rails = new Map<string, number | undefined>();
  const isUnconnected = (n: string) => n.startsWith("unconnected-");
  for (const n of netlist.nets) {
    if (grounds.has(n.name) || isUnconnected(n.name)) continue;
    if (n.power || POWER_NAME.test(baseName(n.name)) || n.nodes.some((x) => x.pinType === "power_in" && SUPPLY_PIN.test(x.pinName))) rails.set(n.name, factVolts(project, n.name) ?? railVoltsFromName(n.name));
  }
  // Regulator outputs are rails even when named like signals.
  const feeds: Feed[] = [];
  const netsOf = (p: FaultPart) => new Set(p.pins.map((x) => x.net));
  for (const p of parts) {
    if (p.cls !== "regulator_linear" && p.cls !== "regulator_switching" && p.cls !== "reference") continue;
    const inPin = p.pins.find((x) => REG_IN.test(x.name) && !grounds.has(x.net)) ?? p.pins.find((x) => x.type === "power_in" && !grounds.has(x.net));
    let out = p.pins.find((x) => REG_OUT.test(x.name))?.net ?? p.pins.find((x) => x.type === "power_out")?.net;
    if (!out) {
      // A switcher: SW pin → inductor → the output rail.
      const sw = p.pins.find((x) => /^(sw|lx|ph)\d?$/i.test(x.name))?.net;
      const l = sw ? parts.find((q) => q.cls === "inductor" && netsOf(q).has(sw)) : undefined;
      out = l?.pins.find((x) => x.net !== sw)?.net;
    }
    if (!inPin || !out || out === inPin.net || grounds.has(out)) continue;
    if (rails.get(out) === undefined) rails.set(out, factVolts(project, out) ?? railVoltsFromName(out) ?? regulatorVolts(p.value));
    if (!rails.has(inPin.net)) rails.set(inPin.net, factVolts(project, inPin.net) ?? railVoltsFromName(inPin.net));
    feeds.push({ from: inPin.net, to: out, ref: p.ref, kind: "regulator" });
  }
  // Series parts between two rails (ferrite, fuse, inductor, 0 Ω link) feed the one further from a source.
  for (const p of parts) {
    if (!["ferrite", "fuse", "inductor", "resistor"].includes(p.cls) || p.pins.length !== 2) continue;
    if (p.cls === "resistor" && (parseValue(p.value) ?? 1e9) > 1) continue;
    const [a, b] = p.pins.map((x) => x.net) as [string, string];
    if (!rails.has(a) || !rails.has(b) || a === b) continue;
    feeds.push({ from: a, to: b, ref: p.ref, kind: "series" });
  }
  orientSeriesFeeds(feeds, parts, rails);

  const loads = new Map<string, string[]>();
  const connectorPins = new Map<string, string[]>();
  const testPointNets = new Set<string>();
  for (const n of netlist.nets) for (const x of n.nodes) if (/^TP/i.test(x.ref)) testPointNets.add(n.name);
  for (const p of parts) {
    for (const x of p.pins) {
      if (rails.has(x.net) && !PASSIVE.has(p.cls)) loads.set(x.net, [...new Set([...(loads.get(x.net) ?? []), p.ref])]);
      if (p.cls === "connector" && !isUnconnected(x.net)) connectorPins.set(x.net, [...(connectorPins.get(x.net) ?? []), `${p.ref}.${x.pin}`]);
    }
  }
  const resetNets = new Set(netlist.nets.map((n) => n.name).filter((n) => /(^|[^a-z])n?(rst|reset|mclr|por)(n|_n|b)?($|[^a-z])/i.test(baseName(n)) && !rails.has(n)));
  const clocks = new Map<string, string[]>();
  for (const p of parts) {
    if (p.cls !== "crystal" && p.cls !== "oscillator") continue;
    const nets = [...netsOf(p)].filter((n) => !grounds.has(n) && !rails.has(n));
    clocks.set(p.ref, parts.filter((q) => q !== p && !PASSIVE.has(q.cls) && q.pins.some((x) => nets.includes(x.net))).map((q) => q.ref));
  }

  const { neighbourhoods, partKey } = neighbourhoodsOf(parts, rails, feeds, grounds, netlist, pads);
  return { project, netlist, parts, byRef, grounds, ...(mainGround ? { mainGround } : {}), rails, feeds, loads, connectorPins, testPointNets, resetNets, clocks, neighbourhoods, partKey };
}

/** Series feeds point away from the source: a rail fed by a regulator or a connector is upstream. */
function orientSeriesFeeds(feeds: Feed[], parts: FaultPart[], rails: Map<string, number | undefined>) {
  const sourced = new Set<string>(feeds.filter((f) => f.kind === "regulator").map((f) => f.to));
  for (const p of parts) if (p.cls === "connector") for (const x of p.pins) if (rails.has(x.net)) sourced.add(x.net);
  for (let pass = 0; pass < 4; pass++) {
    for (const f of feeds) {
      if (f.kind !== "series") continue;
      if (sourced.has(f.to) && !sourced.has(f.from)) [f.from, f.to] = [f.to, f.from];
      if (sourced.has(f.from)) sourced.add(f.to);
    }
  }
  // Two named rails with a series part between them where neither is sourced: "+5V" → "+5V_FILT" by name length.
  for (const f of feeds) if (f.kind === "series" && !sourced.has(f.from) && !sourced.has(f.to) && f.to.length < f.from.length) [f.from, f.to] = [f.to, f.from];
}

/**
 * Neighbourhoods: a part's sheet instance and power domain (the first rail on
 * its pins, else "signal"). The hash covers the power tree (rails, volts,
 * feeds), the neighbourhood's parts (symbol, value, which net each pin is on)
 * and the members of their signal nets. Power nets count by name only, so
 * adding a part on +3V3 elsewhere doesn't make every neighbourhood stale.
 * A part whose neighbouring pins come from its pads (D0198) also counts with
 * those pairs, so attaching a board (pin numbers → pads, or other pads) makes
 * its pin-pair rows stale; parts on pin numbers add nothing, so a library made
 * without pads keeps its hashes (batch-6 C).
 */
function neighbourhoodsOf(parts: FaultPart[], rails: Map<string, number | undefined>, feeds: Feed[], grounds: Set<string>, netlist: NetlistResult, pads?: PadLookup) {
  const power = [...[...rails].map(([n, v]) => `${n}=${v ?? "?"}`).sort(), ...feeds.map((f) => `${f.ref}:${f.from}>${f.to}`).sort()].join(";");
  const members = new Map(netlist.nets.map((n) => [n.name, n.nodes.map((x) => `${x.ref}.${x.pin}`).sort().join(",")]));
  const fp = (p: FaultPart) => `${p.ref}|${p.libId}|${p.value}|${p.footprint}|${p.pins.map((x) => `${x.pin}=${x.net}`).join(",")}`;
  // What a part's predictions depend on: the circuit its nets are part of, i.e. the nets joined
  // through two-pin parts with ground as the only boundary (the unpowered circuit the simulation
  // measures; powered clusters are smaller). Every part in it counts with its value and symbol.
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let r = a;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(a, r);
    return r;
  };
  for (const p of parts) {
    if (p.pins.length !== 2 || !PASSIVE.has(p.cls) || p.cls === "connector" || p.cls === "switch") continue;
    const [a, b] = p.pins.map((x) => x.net) as [string, string];
    if (grounds.has(a) || grounds.has(b)) continue;
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent.set(ra, rb);
  }
  const clusterParts = new Map<string, string[]>();
  for (const p of parts) {
    for (const r of new Set(p.pins.filter((x) => !grounds.has(x.net)).map((x) => find(x.net)))) clusterParts.set(r, [...(clusterParts.get(r) ?? []), fp(p)]);
  }
  const clusterHash = new Map([...clusterParts].map(([r, l]) => [r, fnv1a64(l.sort().join("\n"))]));
  const partKey = new Map<string, string>();
  const content = new Map<string, string[]>();
  for (const p of parts) {
    const domain = p.pins.map((x) => x.net).filter((n) => rails.has(n)).sort()[0] ?? "signal";
    const key = `${p.path}#${stripNet(domain)}`;
    partKey.set(p.ref, key);
    const lines = content.get(key) ?? [];
    lines.push(fp(p));
    if (pads && p.pins.length > 2) {
      const nb = pinNeighbours(p, pads);
      if (nb.source === "pads") lines.push(`neighbours:${p.ref}=pads:${nb.pairs.map(([a, b]) => `${a.pin}-${b.pin}`).join(",")}`);
    }
    for (const x of p.pins) {
      if (grounds.has(x.net)) continue;
      if (!rails.has(x.net)) lines.push(`${x.net}:${members.get(x.net) ?? ""}`);
      lines.push(`cluster:${clusterHash.get(find(x.net)) ?? ""}`);
    }
    content.set(key, lines);
  }
  const neighbourhoods: Record<string, string> = {};
  for (const [k, lines] of [...content].sort(([a], [b]) => a.localeCompare(b))) neighbourhoods[k] = fnv1a64(`${power}\n${[...new Set(lines)].sort().join("\n")}`);
  return { neighbourhoods, partKey };
}

/**
 * Basis of a reasoned row about nets rather than a part ("nets:/VREF,/+12V@<hash>"):
 * those nets' pins and the parts on them (symbol and value).
 */
export function netsBasis(d: Pick<DesignAnalysis, "netlist" | "byRef">, nets: readonly string[]): string {
  const names = [...new Set(nets)].sort();
  const lines = names.map((n) => {
    const net = d.netlist.nets.find((x) => x.name === n || stripNet(x.name) === stripNet(n));
    if (!net) return `${n}:missing`;
    return `${n}:${net.nodes.map((x) => `${x.ref}.${x.pin}|${d.byRef.get(x.ref)?.libId ?? ""}|${d.byRef.get(x.ref)?.value ?? ""}`).sort().join(",")}`;
  });
  return `nets:${names.join(",")}@${fnv1a64(lines.join("\n"))}`;
}

/** Whether a row's basis still holds on the design as it is now. */
export function basisHolds(d: Pick<DesignAnalysis, "netlist" | "byRef" | "neighbourhoods">, basis: string): boolean {
  if (basis === "") return true;
  if (basis.startsWith("nets:")) {
    const names = basis.slice(5, basis.lastIndexOf("@")).split(",").filter(Boolean);
    return netsBasis(d, names) === basis;
  }
  const at = basis.lastIndexOf("@");
  return at > 0 && d.neighbourhoods[basis.slice(0, at)] === basis.slice(at + 1);
}

// ---------- Simulation: clusters ----------

interface SimContext {
  powered?: Circuit;
  unpowered?: Circuit;
  /** Fixed nodes (powered): node → volts. */
  fixed: Map<string, number>;
  /** Node → cluster id (powered and unpowered). */
  pCluster: Map<string, number>;
  uCluster: Map<string, number>;
  pEls: Element[][];
  uEls: Element[][];
  /** Good node voltages per powered cluster (merged). */
  goodV: Map<string, number>;
  /** Good rail resistance to ground, unpowered (rail net → Ω). */
  goodR: Map<string, number>;
  /** Good supply current per rail (A), from the passive part of the board. */
  goodI: Map<string, number>;
  netOfNode: Map<string, string>;
  elByName: Map<string, Element>;
  pOfEl: Map<Element, number>;
  railNodes: Map<string, string>;
  solve: (c: Circuit) => Promise<Map<string, number> | undefined>;
  /** Which solver answered the last `solve` (D0182: rows say which). */
  lastVia: FaultSolver;
  usedHost: boolean;
  warnings: string[];
}

function clusters(els: Element[], isFixed: (n: string) => boolean): { of: Map<string, number>; groups: Element[][] } {
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let r = a;
    while (parent.get(r) !== undefined && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(a, r);
    return r;
  };
  const free = (e: Element) => e.nodes.filter((n) => !isFixed(n));
  for (const e of els) {
    const f = free(e);
    for (const n of f) if (!parent.has(n)) parent.set(n, n);
    if (f.length === 2) {
      const [a, b] = [find(f[0]!), find(f[1]!)];
      if (a !== b) parent.set(a, b);
    }
  }
  const ids = new Map<string, number>();
  const groups: Element[][] = [];
  const of = new Map<string, number>();
  for (const e of els) {
    const f = free(e);
    // Both ends on fixed nodes: a cluster of its own (a decoupling capacitor, a load resistor).
    const root = f.length ? find(f[0]!) : `fixed:${e.name}`;
    let id = ids.get(root);
    if (id === undefined) {
      id = groups.length;
      ids.set(root, id);
      groups.push([]);
    }
    groups[id]!.push(e);
    for (const n of f) of.set(n, id);
  }
  return { of, groups };
}

const withSources = (els: Element[], fixed: Map<string, number>): Element[] => {
  const used = new Set(els.flatMap((e) => e.nodes).filter((n) => n !== "0" && fixed.has(n)));
  return [...els, ...[...used].map((n, i) => ({ name: `Vsup${i + 1}`, kind: "V" as const, nodes: [n, "0"] as [string, string], value: fixed.get(n)! }))];
};

/** Current into each element from each fixed node (A), from node voltages. Inductors as 1 µΩ. */
function railCurrents(els: Element[], v: Map<string, number>, fixed: Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of els) {
    if (e.kind !== "R" && e.kind !== "L") continue;
    const g = e.kind === "R" ? 1 / e.value : 1e6;
    for (const [i, n] of e.nodes.entries()) {
      if (n === "0" || !fixed.has(n)) continue;
      const other = e.nodes[1 - i]!;
      out.set(n, (out.get(n) ?? 0) + ((v.get(n) ?? 0) - (v.get(other) ?? 0)) * g);
    }
  }
  return out;
}

async function buildSim(d: DesignAnalysis, solve: Solver | undefined, warnings: string[]): Promise<SimContext> {
  const supplies: Record<string, number> = {};
  for (const [n, v] of d.rails) if (v !== undefined) supplies[n] = v;
  for (const g of d.grounds) if (g !== d.mainGround) supplies[g] = 0;
  const ctx: SimContext = { fixed: new Map(), pCluster: new Map(), uCluster: new Map(), pEls: [], uEls: [], goodV: new Map(), goodR: new Map(), goodI: new Map(), netOfNode: new Map(), elByName: new Map(), pOfEl: new Map(), railNodes: new Map(), solve: async () => undefined, lastVia: "builtin", usedHost: false, warnings };
  let hostWorks = !!solve;
  ctx.solve = async (c) => {
    const v = solveLinearDc(c);
    ctx.lastVia = "builtin";
    if (v || !hostWorks || !solve) return v;
    try {
      const r = await solve(c);
      if (r) (ctx.usedHost = true), (ctx.lastVia = "ngspice");
      return r;
    } catch (e) {
      hostWorks = false;
      warnings.push(`ngspice failed, rules only for circuits with diodes: ${(e as Error).message}`);
      return undefined;
    }
  };
  let full: Circuit;
  try {
    full = circuitOf(d.project, { ...(d.mainGround ? { ground: d.mainGround } : {}), supplies }, d.netlist);
  } catch (e) {
    warnings.push(`No circuit: ${(e as Error).message}`);
    return ctx;
  }
  for (const [net, node] of full.netNode) ctx.netOfNode.set(node, net);
  const els = full.elements.filter((e) => e.kind !== "V");
  for (const e of full.elements) if (e.kind === "V") ctx.fixed.set(e.nodes[0], e.value);
  ctx.fixed.set("0", 0);
  ctx.powered = { ...full, elements: els };
  // Unpowered, measuring ohms: diodes open (FITTED: a DMM's ohms range mostly doesn't forward-bias them through the rest of the board).
  const uEls: Element[] = els.map((e) => (e.kind === "D" && !solve ? { ...e, kind: "R" as const, value: 1e12 } : e));
  ctx.unpowered = { ...full, elements: uEls };

  const p = clusters(els, (n) => ctx.fixed.has(n));
  ctx.pCluster = p.of;
  ctx.pEls = p.groups;
  p.groups.forEach((g, i) => g.forEach((e) => ctx.pOfEl.set(e, i)));
  for (const e of els) ctx.elByName.set(e.name.toUpperCase(), e);
  for (const [rail] of d.rails) if (full.netNode.get(rail)) ctx.railNodes.set(rail, full.netNode.get(rail)!);
  for (const g of p.groups) {
    const v = await ctx.solve({ ...full, elements: withSources(g, ctx.fixed) });
    if (!v) continue;
    for (const [n, x] of v) if (!ctx.fixed.has(n)) ctx.goodV.set(n, x);
    for (const [n, i] of railCurrents(g, v, ctx.fixed)) ctx.goodI.set(n, (ctx.goodI.get(n) ?? 0) + i);
  }
  const u = clusters(uEls, (n) => n === "0");
  ctx.uCluster = u.of;
  ctx.uEls = u.groups;
  for (const [rail] of d.rails) {
    const node = full.netNode.get(rail);
    if (!node) continue;
    const r = await railOhms(ctx, node, undefined);
    if (r !== undefined) ctx.goodR.set(rail, r);
  }
  return ctx;
}

/** Rail-to-ground resistance (Ω) with power off; `els` overrides the rail's cluster (a faulted one). */
async function railOhms(ctx: SimContext, node: string, els: Element[] | undefined, seen?: (c: Circuit, v: Map<string, number>) => void): Promise<number | undefined> {
  const id = ctx.uCluster.get(node);
  const base = els ?? (id === undefined ? [] : ctx.uEls[id]!);
  if (!base.some((e) => e.nodes.includes(node))) return Infinity;
  const c: Circuit = { ...ctx.unpowered!, elements: [...base, { name: "Imeter", kind: "I", nodes: ["0", node], value: OHMMETER_A }] };
  const v = await ctx.solve(c);
  if (!v) return undefined;
  seen?.(c, v);
  const r = (v.get(node) ?? 0) / OHMMETER_A;
  return r > 1e10 ? Infinity : r;
}

// ---------- Rows ----------

export interface GenerateOptions {
  /** Who predicts (D0016): default "zhinu-faults" (plain code, no model). */
  by?: string;
  /** The host's ngspice, for clusters with diodes (the built-in solver does the rest). */
  solve?: Solver;
  solverName?: string;
  /** The library before this run: rows of unchanged neighbourhoods are kept as they are (reasoned rows always). */
  previous?: FaultLibrary;
  /** Regenerate every generated row (reasoned rows of `previous` are still kept). */
  full?: boolean;
  /** Reasoned rows from elsewhere (the knowledge base's log); they win over every other row with the same id. */
  reasoned?: readonly FaultRow[];
  item?: string;
  now?: string;
  /**
   * The parts' pads (D0198): from the board when the design has one, else the footprint library.
   * Neighbouring pins for solder bridges come from them; without, consecutive pin numbers (FITTED).
   */
  pads?: PadLookup;
}

/** A neighbourhood's circuit file (D0182), for the host to write under the design's folder. */
export interface FaultCircuitFileOut {
  /** Neighbourhood key, and the basis its rows carry. */
  key: string;
  basis: string;
  /** Path in the design's folder ("sims/faults/…cir"). */
  file: string;
  text: string;
}

export interface GenerateStats {
  parts: number;
  rows: number;
  regenerated: number;
  kept: number;
  simulated: number;
  ms: number;
}

const round = (v: number) => (v === 0 || !Number.isFinite(v) ? v : Number(v.toPrecision(4)));
/** Below these a reading is zero (a DMM shows 0.000 V / 0.0 Ω). */
const ZERO: Record<string, number> = { V: 1e-4, "Ω": 1e-2, A: 1e-6 };
const exp = (value: number, unit: string, method: Expectation["method"]): Expectation => ({ value: Math.abs(value) < (ZERO[unit] ?? 0) ? 0 : round(value), unit, method });
const fail = (id: string, method: Expectation["method"] = "calculated"): Prediction => ({ observable: { type: "test", id }, state: id.startsWith("unpowered.") || id === "inspect.visual" ? "unpowered" : "powered_idle", expect: { outcome: "fail", method } });
const netObs = (net: string): { net: string } => ({ net });

/** Resistor power rating from the footprint size (W). FITTED: usual thick-film ratings. */
export function resistorRating(footprint: string, value?: string): number {
  const f = `${footprint} ${value ?? ""}`;
  const w = f.match(/(\d+(?:\.\d+)?)\s*W\b/i);
  if (w) return Number(w[1]);
  const sizes: [RegExp, number][] = [[/01005/, 0.03], [/0201/, 0.05], [/0402/, 0.0625], [/0603/, 0.1], [/0805/, 0.125], [/1206/, 0.25], [/1210/, 0.5], [/2010/, 0.75], [/2512/, 1]];
  for (const [re, r] of sizes) if (re.test(f)) return r;
  return 0.125;
}

interface Draft {
  id: string;
  fault: Fault;
  mode: FailureMode;
  part: FaultPart;
  predictions: Prediction[];
  by: Set<string>;
  deadRails: Set<string>;
  secondary: SecondaryDamage[];
  local: string[];
  board: string[];
  simulated: boolean;
  overvoltage: boolean;
  evidence?: string;
  weight: number;
  /** Rule ids (FAULT_RULES), in the order they applied. */
  rules: string[];
  /** The circuits solved for it (written to the neighbourhood's file, D0182). */
  solves: FaultSolve[];
}

const rule = (dr: Draft, id: string) => void (dr.rules.includes(id) || dr.rules.push(id));

/** What the fault changed in a circuit, element by element (for the circuit file's comments). */
function changesOf(good: readonly Element[], faulted: readonly Element[]): string[] {
  const by = new Map(good.map((e) => [e.name, e]));
  const out: string[] = [];
  const v = (e: Element) => (e.kind === "R" && e.value >= 1e12 ? "1 TΩ (open)" : e.kind === "R" && e.value <= 1e-3 ? `${e.value} Ω (short)` : `${Number(e.value.toPrecision(4))}${e.kind === "R" ? " Ω" : e.kind === "C" ? " F" : e.kind === "L" ? " H" : ""}`);
  for (const e of faulted) {
    const g = by.get(e.name);
    if (!g) out.push(`${e.name} added between ${e.nodes.join(" and ")}: ${v(e)}`);
    else if (g.kind !== e.kind || g.value !== e.value) out.push(`${e.name}: ${v(g)} → ${v(e)}`);
    else if (g.nodes[0] !== e.nodes[0] || g.nodes[1] !== e.nodes[1]) out.push(`${e.name}: ${g.nodes.join("–")} → ${e.nodes.join("–")}${e.nodes.some((n) => n.startsWith("open_")) ? " (a pin lifted onto a node of its own)" : ""}`);
  }
  const names = new Set(faulted.map((e) => e.name));
  for (const g of good) if (!names.has(g.name)) out.push(`${g.name} removed`);
  return out;
}

class Generator {
  readonly d: DesignAnalysis;
  readonly sim: SimContext;
  readonly resetPulls = new Map<string, string[]>();
  /** Parts in the DC circuit. */
  readonly modelled: Set<string>;
  /** The parts' pads, for neighbouring pins (D0198). */
  pads?: PadLookup;
  constructor(d: DesignAnalysis, sim: SimContext) {
    this.d = d;
    this.sim = sim;
    this.modelled = new Set((sim.powered?.elements ?? []).map((e) => e.name));
    // Reset lines and the rails pulling them up (through a resistor).
    for (const n of d.resetNets) {
      const from = d.parts.filter((p) => p.cls === "resistor" && p.pins.some((x) => x.net === n)).flatMap((p) => p.pins.map((x) => x.net).filter((x) => d.rails.has(x)));
      if (from.length) this.resetPulls.set(n, from);
    }
  }

  /** Rails dead when `dead` are: everything fed from them, transitively. */
  closure(dead: Iterable<string>): Set<string> {
    const out = new Set(dead);
    for (let grew = true; grew; ) {
      grew = false;
      for (const f of this.d.feeds) if (out.has(f.from) && !out.has(f.to)) (out.add(f.to), (grew = true));
    }
    return out;
  }

  /** Rail predictions and effects for dead rails (rules). */
  applyDead(dr: Draft, rails: Set<string>, why: string) {
    rule(dr, "dead_rail");
    const all = this.closure(rails);
    for (const r of all) {
      dr.deadRails.add(r);
      dr.predictions.push({ observable: { type: "dc_voltage", at: netObs(r) }, state: "powered_idle", expect: exp(0, "V", "calculated") });
      dr.by.add(`rail.${stripNet(r)}`);
    }
    // The parts feeding a dead rail still have their own input (unless that died too).
    const feeding = new Set(this.d.feeds.filter((f) => all.has(f.to) && !all.has(f.from)).map((f) => f.ref));
    const loads = [...new Set([...all].flatMap((r) => this.d.loads.get(r) ?? []))].filter((r) => !feeding.has(r)).sort(natural);
    const names = [...all].map(stripNet).join(", ");
    dr.board.push(`${names} dead (${why})${loads.length ? `: ${loads.slice(0, 12).join(", ")}${loads.length > 12 ? ` and ${loads.length - 12} more` : ""} unpowered` : ""}`);
    this.unpoweredParts(dr, new Set(loads));
    // Reset lines pulled up from a dead rail read low.
    for (const [n, from] of this.resetPulls) {
      if (from.some((r) => all.has(r))) {
        dr.predictions.push({ observable: { type: "dc_voltage", at: netObs(n) }, state: "powered_idle", expect: exp(0, "V", "calculated") });
        dr.by.add(`reset.${stripNet(n)}`);
      }
    }
  }

  /**
   * Two nets shorted where one is ground or a rail of known voltage: the other
   * is held there (rules), also where the DC circuit has nothing on it.
   */
  tieNets(dr: Draft, a: string, b: string) {
    for (const [fixed, other] of [[a, b], [b, a]] as const) {
      const v = this.d.grounds.has(fixed) ? 0 : this.d.rails.get(fixed);
      if (v === undefined || this.d.rails.has(other) || this.d.grounds.has(other) || other.startsWith("unconnected-")) continue;
      if (dr.predictions.some((x) => x.observable.type === "dc_voltage" && "net" in x.observable.at && x.observable.at.net === other)) return;
      rule(dr, "net_tied");
      dr.predictions.push({ observable: { type: "dc_voltage", at: netObs(other) }, state: "powered_idle", expect: exp(v, "V", "calculated") });
      if (this.d.resetNets.has(other)) dr.by.add(`reset.${stripNet(other)}`);
      dr.board.push(`${stripNet(other)} held at ${v} V (tied to ${stripNet(fixed)})`);
      return;
    }
  }

  /** Parts without power (or dead): their clocks stop, their outputs are low. */
  unpoweredParts(dr: Draft, refs: Set<string>) {
    for (const [osc, users] of this.d.clocks) {
      const o = this.d.byRef.get(osc)!;
      // A crystal stops when the part driving it is dead; an oscillator when it is unpowered itself.
      if ((o.cls === "crystal" && users.some((u) => refs.has(u))) || refs.has(osc)) {
        dr.by.add(`clock.${osc}`);
        dr.predictions.push({ observable: { type: "waveform", at: netObs(o.pins.find((x) => !this.d.grounds.has(x.net) && !this.d.rails.has(x.net))?.net ?? o.pins[0]!.net), feature: "present" }, state: "powered_idle", expect: { outcome: "absent", method: "calculated" } });
      }
    }
    const outs = new Set<string>();
    for (const r of refs) {
      const p = this.d.byRef.get(r);
      if (!p || PASSIVE.has(p.cls)) continue;
      for (const x of p.pins) if (x.type === "output" && !this.d.rails.has(x.net) && !this.d.grounds.has(x.net) && !x.net.startsWith("unconnected-")) outs.add(x.net);
    }
    for (const n of [...outs].sort().slice(0, 12)) dr.predictions.push({ observable: { type: "dc_voltage", at: netObs(n) }, state: "powered_idle", expect: exp(0, "V", "calculated") });
  }

  /** A rail shorted to ground (or overloaded): unpowered ohms low, supply current high, the rail collapses, the part runs hot. */
  railShort(dr: Draft, rail: string, ohms: number, method: Expectation["method"], hot?: string) {
    rule(dr, "rail_short");
    const n = stripNet(rail);
    dr.predictions.push({ observable: { type: "resistance", at: netObs(rail) }, state: "unpowered", expect: exp(ohms, "Ω", method) });
    dr.by.add(`unpowered.${n}`);
    dr.predictions.push({ observable: { type: "supply_current", rail }, state: "powered_idle", expect: { outcome: "current limit", unit: "A", method: "calculated" } });
    dr.by.add(`current.${n}`);
    if (hot) dr.predictions.push({ observable: { type: "sense", kind: "hot", at: hot }, state: "powered_idle", expect: { outcome: "hot", method: "estimated" } });
    this.applyDead(dr, new Set([rail]), `${n} shorted to ground`);
    // The parts feeding it take the overload.
    for (const f of this.d.feeds.filter((x) => x.to === rail)) {
      const fp = this.d.byRef.get(f.ref)!;
      dr.secondary.push({ ref: f.ref, ...(fp.cls === "fuse" ? { mode: "fuse.fails_open" } : {}), reason: f.kind === "regulator" ? `${f.ref} feeds ${n} into a short: current limit or thermal shutdown; it may be damaged if it has no protection` : fp.cls === "fuse" ? `${f.ref} carries the short-circuit current and opens` : `${f.ref} carries the short-circuit current` });
    }
  }

  /** Inject into the clusters the fault touches and compare with the good board. */
  async simulate(dr: Draft): Promise<void> {
    const s = this.sim;
    if (!s.powered) return;
    // Which nodes the fault touches: its elements' nodes and the bridged pins.
    const touched = new Set<string>();
    const own = new Set(dr.fault.refs.map((r) => r.split(".")[0]!.toUpperCase()));
    for (const r of dr.fault.refs) {
      const n = s.powered.pinNode.get(r);
      if (n) touched.add(n);
    }
    const pIds = new Set<number>();
    for (const o of own) {
      const e = s.elByName.get(o);
      if (!e) continue;
      e.nodes.forEach((x) => touched.add(x));
      pIds.add(s.pOfEl.get(e)!);
    }
    for (const n of touched) if (s.pCluster.has(n)) pIds.add(s.pCluster.get(n)!);
    const goodEls = [...pIds].flatMap((i) => s.pEls[i]!);
    let faulted: Circuit;
    try {
      faulted = injectFault({ ...s.powered, elements: goodEls }, dr.fault);
    } catch {
      return; // not in the DC circuit: rules only
    }
    const subEls = faulted.elements;
    const goodBy = new Map(goodEls.map((e) => [e.name, e]));
    const changed = subEls.filter((e) => {
      const g = goodBy.get(e.name);
      return !g || g.value !== e.value || g.kind !== e.kind || g.nodes[0] !== e.nodes[0] || g.nodes[1] !== e.nodes[1];
    });
    const changedDc = changed.length > 0 || subEls.length !== goodEls.length;
    if (!changedDc) return;
    const faultEls = subEls.filter((e) => e.name.startsWith("Rfault"));

    // A part (or bridge) straight across two fixed nodes at different voltages: a rail short.
    const fixedV = (n: string) => s.fixed.get(n);
    for (const e of changed) {
      if (e.kind !== "R" && e.kind !== "L") continue;
      const [a, b] = e.nodes.map(fixedV);
      if (a === undefined || b === undefined || a === b) continue;
      if ((e.kind === "L" ? 1e-6 : e.value) > 1) continue;
      const hi = Math.abs(a) >= Math.abs(b) ? e.nodes[0] : e.nodes[1];
      const lo = hi === e.nodes[0] ? e.nodes[1] : e.nodes[0];
      const rail = s.netOfNode.get(hi)!;
      if (lo === "0" || fixedV(lo) === 0) {
        if (!dr.deadRails.has(rail)) this.railShort(dr, rail, 0, "calculated", dr.part.ref);
        dr.local.push(`${stripNet(rail)} shorted to ground through ${dr.part.ref}`);
      } else {
        const other = s.netOfNode.get(lo)!;
        rule(dr, "rail_fight");
        dr.local.push(`${stripNet(rail)} shorted to ${stripNet(other)}`);
        dr.board.push(`${stripNet(rail)} (${a} V) and ${stripNet(other)} (${b} V) fight: both off nominal, the regulators current-limit`);
        dr.predictions.push({ observable: { type: "resistance", at: netObs(rail), ref: netObs(other) }, state: "unpowered", expect: exp(0, "Ω", "calculated") });
        for (const r of [rail, other]) dr.by.add(`rail.${stripNet(r)}`);
        for (const f of this.d.feeds.filter((x) => x.to === rail || x.to === other)) dr.secondary.push({ ref: f.ref, reason: `${f.ref} drives ${stripNet(f.to)} into another rail` });
        dr.overvoltage ||= true;
      }
      // Nothing was solved: the part sits straight across two held nodes, which is a rule (D0182: "simulated" means a circuit was solved).
      return;
    }

    // Unpowered rail resistance, for rails whose unpowered cluster the fault touches.
    const uIds = new Set([...touched].map((n) => s.uCluster.get(n)).filter((x): x is number => x !== undefined));
    for (const o of own) {
      const e = s.elByName.get(o);
      if (e) for (const n of e.nodes) if (s.uCluster.has(n)) uIds.add(s.uCluster.get(n)!);
    }
    const ufaulted = new Map<number, Element[] | undefined>();
    const uFault = (id: number) => {
      if (!ufaulted.has(id)) {
        try {
          // The fault's other clusters join in for a bridge.
          const els = [...new Set([id, ...uIds])].flatMap((i) => s.uEls[i]!);
          ufaulted.set(id, injectFault({ ...s.unpowered!, elements: els }, dr.fault).elements);
        } catch {
          ufaulted.set(id, undefined);
        }
      }
      return ufaulted.get(id);
    };
    let railShorted = false;
    if (s.unpowered) {
      for (const [rail, node] of s.railNodes) {
        if (!uIds.has(s.uCluster.get(node) ?? -1)) continue;
        const els = uFault(s.uCluster.get(node)!);
        if (!els) continue;
        const g = s.goodR.get(rail);
        const r = await railOhms(s, node, els, (c, v) => {
          const goodC = s.uEls[s.uCluster.get(node)!] ?? [];
          dr.solves.push({ what: "ohms", rail: stripNet(rail), node, elements: c.elements, values: v, via: s.lastVia, good: new Map(g === undefined ? [] : [[node, Number.isFinite(g) ? g * OHMMETER_A : Infinity]]), changes: changesOf(goodC, els), nets: s.netOfNode });
        });
        if (r === undefined || g === undefined) continue;
        dr.simulated = true;
        const differs = Number.isFinite(r) !== Number.isFinite(g) || (Number.isFinite(r) && (r < g * 0.8 || r > g * 1.25));
        if (!differs) continue;
        if (Number.isFinite(r)) dr.predictions.push({ observable: { type: "resistance", at: netObs(rail) }, state: "unpowered", expect: exp(r, "Ω", "simulated") });
        else dr.predictions.push({ observable: { type: "resistance", at: netObs(rail) }, state: "unpowered", expect: { min: 1e6, unit: "Ω", method: "simulated" } });
        if (Number.isFinite(r) && r < SHORT_OHMS && !(g < SHORT_OHMS)) {
          // Shorted to ground: whatever its voltage, the rail collapses when powered (rules).
          dr.predictions.pop();
          this.railShort(dr, rail, r, "simulated", dr.part.ref);
          railShorted = true;
        }
      }
    }
    if (railShorted || (!pIds.size && !faultEls.length)) return;
    const solved = withSources(subEls, s.fixed);
    const v = await s.solve({ ...faulted, elements: solved });
    if (!v) {
      if (subEls.some((e) => e.kind === "D")) dr.evidence = "needs ngspice (diodes): rules only";
      return;
    }
    dr.simulated = true;
    dr.solves.push({ what: "powered", elements: solved, values: v, via: s.lastVia, good: s.goodV, changes: changesOf(goodEls, subEls), nets: s.netOfNode });
    // Supply current and overload.
    const goodCurrents = new Map<string, number>();
    const gv = new Map([...s.goodV, ...s.fixed]);
    for (const [n, i] of railCurrents(goodEls, gv, s.fixed)) goodCurrents.set(n, i);
    for (const [n, i] of railCurrents(subEls, v, s.fixed)) {
      if (n === "0") continue;
      const rail = s.netOfNode.get(n);
      if (!rail || this.d.grounds.has(rail)) continue;
      const di = Math.abs(i) - Math.abs(goodCurrents.get(n) ?? 0);
      if (di > OVERLOAD_A) {
        if (!dr.deadRails.has(rail)) this.railShort(dr, rail, round(((s.fixed.get(n) ?? 0) / Math.max(Math.abs(i), 1e-9))), "simulated", dr.part.ref);
        dr.local.push(`${stripNet(rail)} overloaded: ${round(i)} A through ${dr.part.ref}'s cluster`);
        return;
      }
      if (Math.abs(di) > Math.max(0.01, 0.2 * Math.abs(goodCurrents.get(n) ?? 0))) {
        dr.predictions.push({ observable: { type: "supply_current", rail }, state: "powered_idle", expect: exp(Math.abs(s.goodI.get(n) ?? 0) + di, "A", "simulated") });
        dr.by.add(`current.${stripNet(rail)}`);
      }
    }
    // Node voltages that move.
    const moved: { net: string; good: number; now: number }[] = [];
    for (const [n, x] of v) {
      if (s.fixed.has(n) || n.startsWith("open_")) continue;
      const net = s.netOfNode.get(n);
      if (!net) continue;
      const g = s.goodV.get(n);
      if (g === undefined) {
        if (Math.abs(x) > V_ABS) moved.push({ net, good: NaN, now: x });
        continue;
      }
      if (Math.abs(x - g) > Math.max(V_ABS, V_REL * Math.abs(g))) moved.push({ net, good: g, now: x });
    }
    moved.sort((a, b) => Math.abs(b.now - (b.good || 0)) - Math.abs(a.now - (a.good || 0)));
    for (const m of moved.slice(0, MAX_PREDICTIONS)) {
      dr.predictions.push({ observable: { type: "dc_voltage", at: netObs(m.net) }, state: "powered_idle", expect: exp(m.now, "V", "simulated") });
      if (this.d.resetNets.has(m.net)) dr.by.add(`reset.${stripNet(m.net)}`);
    }
    if (moved[0]) dr.board.push(moved.slice(0, 4).map((m) => `${stripNet(m.net)} at ${round(m.now)} V`).join(", ") + (moved.length > 4 ? ` and ${moved.length - 4} more` : ""));
    if (moved[0]) dr.local.push(`${stripNet(moved[0].net)} ${Number.isNaN(moved[0].good) ? "" : `${round(moved[0].good)} V → `}${round(moved[0].now)} V${moved.length > 1 ? ` (and ${moved.length - 1} more net${moved.length > 2 ? "s" : ""})` : ""}`);
    // Secondary damage: resistors over their rating in the faulted circuit.
    for (const e of subEls) {
      if (e.kind !== "R" || e.name.startsWith("Rfault")) continue;
      const p = this.d.byRef.get(e.name);
      if (!p || p.cls !== "resistor" || p === dr.part) continue;
      const pw = ((v.get(e.nodes[0]) ?? 0) - (v.get(e.nodes[1]) ?? 0)) ** 2 / e.value;
      const rating = resistorRating(p.footprint, p.value);
      // Only damage the fault causes: a part already over its rating on a good board is a design finding, not this fault's effect.
      const before = ((gv.get(e.nodes[0]) ?? 0) - (gv.get(e.nodes[1]) ?? 0)) ** 2 / e.value;
      if (pw > rating && before <= rating) dr.secondary.push({ ref: p.ref, mode: "resistor.open", reason: `${p.ref} dissipates ${round(pw)} W against its ${rating} W rating (from its footprint, FITTED): it overheats and may open`, power: round(pw), rating });
    }
    dr.evidence = `${dr.solves.some((x) => x.via === "ngspice") ? "ngspice" : "built-in"} DC solver, ${subEls.length} element(s) around ${dr.part.ref}`;
  }
}

const decade = (value: string, f: number) => {
  const v = parseValue(value);
  return v === undefined ? undefined : String(Number((v * f).toPrecision(3)));
};

/** The D0068 fault for a part's mode (2-pin parts and whole-part faults). */
function faultFor(p: FaultPart, m: FailureMode): Fault | undefined {
  const k = m.kind;
  if (!k) return undefined;
  switch (m.mode) {
    case "drift_high":
      return { kind: "wrong_value", refs: [p.ref], detail: decade(p.value, 2) ?? "?" };
    case "wrong_part":
      return { kind: "wrong_value", refs: [p.ref], detail: decade(p.value, 10) ?? "?" };
    case "wrong_bom_value":
      return { kind: "wrong_value", refs: [p.ref], detail: decade(p.value, 0.1) ?? "?" };
    case "value_change":
    case "value_low":
      return { kind: "wrong_value", refs: [p.ref], detail: decade(p.value, 0.5) ?? "?" };
    case "tombstone":
    case "cold_joint":
      return { kind: "open", refs: [`${p.ref}.${p.pins[0]?.pin ?? "1"}`], ...(m.mode === "cold_joint" ? { detail: "intermittent" } : {}) };
    case "solder_bridge":
      return p.pins.length === 2 ? { kind: "short", refs: [p.ref], detail: "solder bridge" } : undefined;
    case "intermittent":
      return { kind: "open", refs: [p.ref], detail: "intermittent" };
    default:
      return { kind: k, refs: [p.ref], ...(k === "damaged" ? { detail: m.mode } : {}) };
  }
}

const VISUAL = new Set(["missing", "tombstone", "reversed", "rotated", "solder_bridge"]);

/** Severity 1–10 from what the row predicts. FITTED. */
function severityOf(dr: Draft): number {
  if (dr.overvoltage) return 9;
  if (dr.secondary.length && dr.deadRails.size) return 9;
  if (dr.deadRails.size) return 8;
  if (dr.secondary.length) return 8;
  if (dr.by.has(`clock.${dr.part.ref}`) || [...dr.by].some((b) => b.startsWith("clock.") || b.startsWith("reset."))) return 7;
  if (/supply_short|in_out_short|switch_short/.test(dr.mode.mode)) return 9;
  if (["mcu", "fpga"].includes(dr.part.cls)) return 7;
  if (dr.predictions.length) return 5;
  if (/fails_to_open|^open$/.test(dr.mode.mode) && dr.part.cls === "tvs") return 6;
  if (dr.mode.mode === "fails_to_open") return 6;
  if (MULTIPIN.has(dr.part.cls)) return 5;
  return 2;
}

/** Detection 1–10 (1 = certainly caught). FITTED. */
function detectionOf(dr: Draft, available: Set<string>): number {
  const steps = [...dr.by];
  if (steps.some((s) => /^(unpowered|rail|current)\./.test(s))) return 2;
  if (steps.some((s) => /^(clock|reset)\./.test(s))) return 3;
  if (steps.includes("inspect.visual")) return 5;
  if (dr.predictions.some((p) => available.has(observableKey(p.observable, p.state)))) return 5;
  if (dr.predictions.length) return 7;
  return 10;
}

/** Relative part prior per class (FITTED): ICs and electrolytics fail more often than chip resistors. */
const CLASS_BASE: Partial<Record<PartClass, number>> = { capacitor_electrolytic: 2, capacitor_tantalum: 2, mcu: 2, fpga: 2, regulator_switching: 2, regulator_linear: 1.5, connector: 1.5, crystal: 1.5, relay: 2, switch: 1.5, fuse: 0.5 };

const occurrenceOf = (m: FailureMode, cls: PartClass, weight: number): FaultRow["occurrence"] => {
  const out: FaultRow["occurrence"] = {};
  for (const c of ["bringup", "production", "field"] as DiagnosisContext[]) out[c] = round((m.ratio ?? 0.1) * (m.contextWeight?.[c] ?? 1) * (CLASS_BASE[cls] ?? 1) * weight);
  return out;
};

/** The observables the library treats as available: rails (volts, ohms, current), test points, connector pins, bring-up tests. */
function observablesOf(d: DesignAnalysis): { observable: Observable; state: OperatingState }[] {
  const out: { observable: Observable; state: OperatingState }[] = [];
  const tests = new Set<string>(["inspect.visual"]);
  for (const r of [...d.rails.keys()].sort()) {
    out.push({ observable: { type: "dc_voltage", at: netObs(r) }, state: "powered_idle" });
    out.push({ observable: { type: "resistance", at: netObs(r) }, state: "unpowered" });
    out.push({ observable: { type: "supply_current", rail: r }, state: "powered_idle" });
    for (const t of ["rail", "unpowered", "current"]) tests.add(`${t}.${stripNet(r)}`);
  }
  for (const n of [...new Set([...d.testPointNets, ...d.connectorPins.keys()])].sort()) {
    if (d.rails.has(n) || d.grounds.has(n)) continue;
    out.push({ observable: { type: "dc_voltage", at: netObs(n) }, state: "powered_idle" });
  }
  for (const c of d.clocks.keys()) tests.add(`clock.${c}`);
  for (const n of d.resetNets) tests.add(`reset.${stripNet(n)}`);
  for (const t of [...tests].sort()) out.push({ observable: { type: "test", id: t }, state: t.startsWith("unpowered.") || t === "inspect.visual" ? "unpowered" : "powered_idle" });
  return out;
}

/** Rows for one part. */
async function rowsForPart(g: Generator, p: FaultPart): Promise<Draft[]> {
  const d = g.d;
  const drafts: Draft[] = [];
  const make = (id: string, fault: Fault, m: FailureMode, weight = 1): Draft => ({ id, fault, mode: m, part: p, predictions: [], by: new Set(), deadRails: new Set(), secondary: [], local: [], board: [], simulated: false, overvoltage: false, weight, rules: [], solves: [] });
  const railsOn = p.pins.map((x) => x.net).filter((n) => d.rails.has(n));
  const signalPins = p.pins.filter((x) => !d.rails.has(x.net) && !d.grounds.has(x.net) && !x.net.startsWith("unconnected-"));
  for (const m of modesFor(p.cls)) {
    const pinPairs = (m.mode === "solder_bridge" || (p.cls === "connector" && m.mode === "short")) && (p.pins.length > 2 || !g.modelled.has(p.ref));
    if (pinPairs) {
      // One row per pair of neighbouring pins on different nets (from the pads when known, D0198).
      const { pairs, source } = pinNeighbours(p, g.pads);
      const w = pairs.length ? 1 / Math.sqrt(pairs.length) : 0;
      for (const [a, b] of pairs) {
        const dr = make(`${p.ref}.${a.pin}-${p.ref}.${b.pin}.${m.mode}`, { kind: m.mode === "short" ? "short" : "solder_bridge", refs: [`${p.ref}.${a.pin}`, `${p.ref}.${b.pin}`] }, m, w);
        rule(dr, "pin_bridge");
        rule(dr, source === "pads" ? "pads_adjacent" : "pins_consecutive");
        if (m.mode === "solder_bridge") dr.by.add("inspect.visual");
        dr.local.push(`${p.ref} pins ${a.pin}${a.name ? ` (${a.name})` : ""} and ${b.pin}${b.name ? ` (${b.name})` : ""} bridged: ${stripNet(a.net)} = ${stripNet(b.net)}`);
        const rail = [a, b].find((x) => d.rails.has(x.net));
        const gnd = [a, b].find((x) => d.grounds.has(x.net));
        if (rail && gnd) g.railShort(dr, rail.net, 0, "calculated", p.ref);
        else if (rail && [a, b].every((x) => d.rails.has(x.net))) await g.simulate(dr);
        else {
          await g.simulate(dr);
          if (!dr.deadRails.size) g.tieNets(dr, a.net, b.net);
        }
        drafts.push(dr);
      }
      continue;
    }
    if (m.mode === "cold_joint" && p.pins.length > 2) {
      // One row per supply pin (the joints whose loss is visible), one for the signal pins together.
      for (const x of p.pins.filter((q) => d.rails.has(q.net))) {
        const dr = make(`${p.ref}.${x.pin}.cold_joint`, { kind: "open", refs: [`${p.ref}.${x.pin}`], detail: "intermittent" }, m, 0.5);
        dr.local.push(`${p.ref} pin ${x.pin}${x.name ? ` (${x.name})` : ""} not soldered: no ${stripNet(x.net)} on it`);
        const others = p.pins.filter((q) => q !== x && q.net === x.net);
        if (!others.length && !PASSIVE.has(p.cls)) {
          rule(dr, "unsoldered_supply");
          dr.board.push(`${p.ref} unpowered`);
          g.unpoweredParts(dr, new Set([p.ref]));
          const f = d.feeds.find((q) => q.ref === p.ref && q.from === x.net);
          if (f) g.applyDead(dr, new Set([f.to]), `${p.ref} has no input`);
        }
        drafts.push(dr);
      }
      if (signalPins.length) {
        const dr = make(`${p.ref}.cold_joint`, { kind: "open", refs: [`${p.ref}.${signalPins[0]!.pin}`], detail: "intermittent; any signal pin" }, m, 1);
        dr.local.push(`A signal pin of ${p.ref} not soldered (which one decides the symptom)`);
        drafts.push(dr);
      }
      continue;
    }
    if (p.cls === "connector" && (m.mode === "open" || m.mode === "intermittent" || m.mode === "cold_joint")) {
      for (const x of p.pins.filter((q) => !q.net.startsWith("unconnected-") && !d.grounds.has(q.net))) {
        const dr = make(`${p.ref}.${x.pin}.${m.mode}`, { kind: "open", refs: [`${p.ref}.${x.pin}`], ...(m.mode !== "open" ? { detail: "intermittent" } : {}) }, m, 1 / Math.sqrt(p.pins.length));
        dr.local.push(`${p.ref}.${x.pin} (${stripNet(x.net)}) ${m.mode === "open" ? "open" : m.mode === "cold_joint" ? "not soldered" : "makes poor contact"}`);
        // A rail that comes in through this pin only.
        if (d.rails.has(x.net) && !d.feeds.some((f) => f.to === x.net)) {
          const entries = (d.connectorPins.get(x.net) ?? []).filter((c) => c !== `${p.ref}.${x.pin}`);
          if (!entries.length) (rule(dr, "connector_feed"), g.applyDead(dr, new Set([x.net]), `no supply through ${p.ref}.${x.pin}`));
        }
        drafts.push(dr);
      }
      continue;
    }
    const fault = faultFor(p, m) ?? { kind: "damaged" as const, refs: [p.ref], detail: m.mode };
    const dr = make(`${p.ref}.${m.mode}`, fault, m);
    dr.local.push(`${p.ref} (${p.value || p.libId}): ${m.description.charAt(0).toLowerCase()}${m.description.slice(1)}`);
    if (VISUAL.has(m.mode)) dr.by.add("inspect.visual");
    await rulesFor(g, p, m, dr, railsOn);
    if (m.kind && m.kind !== "damaged" && !dr.deadRails.size) await g.simulate(dr);
    if ((fault.kind === "short" || fault.kind === "solder_bridge") && p.pins.length === 2 && !dr.deadRails.size) g.tieNets(dr, p.pins[0]!.net, p.pins[1]!.net);
    drafts.push(dr);
  }
  return drafts;
}

/** What the rules say for modes the DC circuit can't model. */
async function rulesFor(g: Generator, p: FaultPart, m: FailureMode, dr: Draft, railsOn: string[]) {
  const d = g.d;
  const feedsOut = d.feeds.filter((f) => f.ref === p.ref);
  const mode = m.mode;
  // Regulators and series feeds.
  if (feedsOut.length) {
    const outs = new Set(feedsOut.map((f) => f.to));
    if (["no_output", "no_start", "open", "fails_open", "missing", "rotated", "pinout_swapped", "tombstone", "cold_joint", "intermittent"].includes(mode)) {
      rule(dr, "regulator_no_output");
      g.applyDead(dr, outs, `${p.ref} gives no output`);
      if (mode === "rotated" || mode === "pinout_swapped") rule(dr, "wrong_orientation"), dr.secondary.push({ ref: p.ref, reason: `${p.ref} powered on the wrong pins: it may be destroyed` });
      return;
    }
    if (mode === "out_of_reg" || mode === "drift") {
      rule(dr, "regulator_off_nominal");
      for (const o of outs) {
        dr.predictions.push({ observable: { type: "dc_voltage", at: netObs(o) }, state: "powered_idle", expect: { outcome: "out of limits", unit: "V", method: "calculated" } });
        dr.by.add(`rail.${stripNet(o)}`);
      }
      dr.board.push(`${[...outs].map(stripNet).join(", ")} off nominal: the loads may misbehave`);
      return;
    }
    if (mode === "in_out_short" || mode === "switch_short") {
      rule(dr, "regulator_in_out_short");
      for (const f of feedsOut) {
        const vin = d.rails.get(f.from);
        dr.predictions.push({ observable: { type: "dc_voltage", at: netObs(f.to) }, state: "powered_idle", expect: vin !== undefined ? exp(vin, "V", "calculated") : { outcome: "at the input voltage", unit: "V", method: "calculated" } });
        dr.by.add(`rail.${stripNet(f.to)}`);
        const vout = d.rails.get(f.to);
        if (vin !== undefined && vout !== undefined && Math.abs(vin) > Math.abs(vout) * 1.1) {
          dr.overvoltage = true;
          for (const l of (d.loads.get(f.to) ?? []).filter((x) => x !== p.ref)) dr.secondary.push({ ref: l, reason: `${l} on ${stripNet(f.to)} sees ${vin} V instead of ${vout} V (check its absolute maximum)` });
          dr.board.push(`${stripNet(f.to)} at ${vin} V instead of ${vout} V: overvoltage on ${(d.loads.get(f.to) ?? []).filter((x) => x !== p.ref).join(", ") || "its loads"}`);
        }
      }
      return;
    }
  }
  if (p.cls === "connector" && mode === "missing") {
    const only = new Set(p.pins.map((x) => x.net).filter((n) => d.rails.has(n) && !d.feeds.some((f) => f.to === n) && (d.connectorPins.get(n) ?? []).every((c) => c.startsWith(`${p.ref}.`))));
    if (only.size) (rule(dr, "connector_feed"), g.applyDead(dr, only, `no supply without ${p.ref}`));
    return;
  }
  if (p.cls === "fuse" && mode === "fails_to_open") {
    rule(dr, "no_protection");
    dr.board.push(`No symptom until an overcurrent: then ${railsOn.map(stripNet).join(", ") || "the circuit"} is not protected`);
    return;
  }
  if (p.cls === "tvs" && mode === "open") {
    rule(dr, "no_protection");
    dr.board.push("No symptom; the line is unprotected against the next surge");
    return;
  }
  // ICs: power, clocks, rotation.
  if (!PASSIVE.has(p.cls)) {
    if (mode === "supply_short") {
      const r = railsOn.find((x) => d.rails.get(x) !== undefined) ?? railsOn[0];
      rule(dr, "ic_supply_short");
      if (r) g.railShort(dr, r, 1, "estimated", p.ref);
      return;
    }
    if (["dead", "no_config", "no_output", "no_response", "missing", "rotated", "pinout_swapped"].includes(mode)) {
      rule(dr, mode === "rotated" || mode === "pinout_swapped" ? "wrong_orientation" : "ic_dead");
      g.unpoweredParts(dr, new Set([p.ref]));
      if (mode === "rotated" || mode === "pinout_swapped") {
        dr.secondary.push({ ref: p.ref, reason: `${p.ref} powered on the wrong pins: it may be destroyed` });
        if (railsOn.length) {
          dr.predictions.push({ observable: { type: "supply_current", rail: railsOn[0]! }, state: "powered_idle", expect: { outcome: "abnormal", unit: "A", method: "estimated" } });
          dr.by.add(`current.${stripNet(railsOn[0]!)}`);
          dr.predictions.push({ observable: { type: "sense", kind: "hot", at: p.ref }, state: "powered_idle", expect: { outcome: "hot", method: "estimated" } });
        }
      }
      if (mode !== "missing" || !dr.by.size) dr.board.push(`${p.ref} doesn't work${(d.clocks.get(p.ref) ?? []).length ? `; clocks of ${d.clocks.get(p.ref)!.join(", ")} stop` : ""}`);
      return;
    }
  }
  if (p.cls === "crystal" || p.cls === "oscillator") {
    if (["open", "no_oscillation", "no_output", "missing", "wrong_frequency", "cold_joint", "tombstone", "solder_bridge"].includes(mode)) {
      const n = p.pins.find((x) => !d.grounds.has(x.net) && !d.rails.has(x.net))?.net;
      if (mode === "wrong_frequency") {
        if (n) dr.predictions.push({ observable: { type: "waveform", at: netObs(n), feature: "frequency" }, state: "powered_idle", expect: { outcome: "off nominal", method: "calculated" } });
      } else if (n) dr.predictions.push({ observable: { type: "waveform", at: netObs(n), feature: "present" }, state: "powered_idle", expect: { outcome: "absent", method: "calculated" } });
      rule(dr, "clock_stop");
      dr.by.add(`clock.${p.ref}`);
      const users = d.clocks.get(p.ref) ?? [];
      dr.board.push(`No clock from ${p.ref}${users.length ? `: ${users.join(", ")} don't start` : ""}`);
    }
  }
  if (p.cls === "led" && ["open", "short", "reversed", "missing", "dim", "tombstone"].includes(mode)) {
    rule(dr, "led_off");
    dr.predictions.push({ observable: { type: "sense", kind: "led", at: p.ref }, state: "powered_idle", expect: { outcome: mode === "dim" ? "dim" : "off", method: "calculated" } });
  }
  if ((p.cls === "capacitor_electrolytic" || p.cls === "capacitor_tantalum") && mode === "reversed") {
    const r = railsOn[0];
    rule(dr, "cap_reversed");
    dr.board.push(`Reverse-biased ${p.cls === "capacitor_tantalum" ? "tantalum: likely to short and burn" : "electrolytic: leaks, heats, may vent"}`);
    dr.secondary.push({ ref: p.ref, mode: `${p.cls}.short`, reason: `${p.ref} reverse-biased${r ? ` on ${stripNet(r)}` : ""}` });
    dr.predictions.push({ observable: { type: "sense", kind: "hot", at: p.ref }, state: "powered_idle", expect: { outcome: "hot", method: "estimated" } });
  }
  if (p.cls === "capacitor_tantalum" && mode === "short") dr.predictions.push({ observable: { type: "sense", kind: "smoke", at: p.ref }, state: "powered_idle", expect: { outcome: "smoke", method: "estimated" } });
}

/** Ambiguity: rows with the same predictions over the available observables (rows predicting nothing observable are coverage gaps, not a group). */
export function ambiguityGroupsOf(rows: readonly FaultRow[], available: { observable: Observable; state: OperatingState }[]): string[][] {
  const keys = new Set(available.map((o) => observableKey(o.observable, o.state)));
  const sig = new Map<string, string[]>();
  for (const r of rows) {
    const parts: string[] = [];
    for (const p of r.predictions) {
      const k = observableKey(p.observable, p.state);
      if (!keys.has(k) || p.observable.type === "test") continue;
      parts.push(`${k}=${bucket(p.expect)}`);
    }
    for (const t of r.detection.by) parts.push(`test|${t}=fail`);
    if (!parts.length) continue;
    const s = [...new Set(parts)].sort().join(";");
    sig.set(s, [...(sig.get(s) ?? []), r.id]);
  }
  return [...sig.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length || natural(a[0]!, b[0]!));
}

/** An expectation, coarsely: what two predictions must share to be told apart only by more precise readings (2 significant digits). */
export function bucket(e: Expectation): string {
  if (e.outcome) return e.outcome;
  if (e.value !== undefined) return Math.abs(e.value) < 0.05 ? "0" : String(Number(e.value.toPrecision(2)));
  return e.min !== undefined && e.max === undefined ? `>${e.min}` : e.max !== undefined && e.min === undefined ? `<${e.max}` : `${e.min ?? ""}..${e.max ?? ""}`;
}

/**
 * Neighbouring pins of a part on different nets, for solder bridges (D0198):
 * from its pads when the lookup knows them (`fault-neighbours.ts`), else
 * consecutive pin numbers (FITTED: wrong for BGAs, and it misses the
 * exposed pad and the pin across a two-row part). Pins with no pad have no
 * neighbours when pads are known.
 */
export function pinNeighbours(p: Pick<FaultPart, "ref" | "footprint" | "pins">, pads?: PadLookup): { pairs: [FaultPartPin, FaultPartPin][]; source: "pads" | "numbers" } {
  const differ = (a: FaultPartPin, b: FaultPartPin) => a.net !== b.net && !(a.net.startsWith("unconnected-") && b.net.startsWith("unconnected-"));
  const geo = p.pins.length > 2 ? pads?.({ ref: p.ref, footprint: p.footprint }) : undefined;
  if (geo?.length) {
    const byPin = new Map(p.pins.map((x) => [x.pin, x]));
    const pairs: [FaultPartPin, FaultPartPin][] = [];
    for (const [a, b] of padNeighbours(geo)) {
      const x = byPin.get(a), y = byPin.get(b);
      if (x && y && differ(x, y)) pairs.push([x, y]);
    }
    return { pairs, source: "pads" };
  }
  const pairs: [FaultPartPin, FaultPartPin][] = [];
  for (let i = 1; i < p.pins.length; i++) {
    const [a, b] = [p.pins[i - 1]!, p.pins[i]!];
    if (differ(a, b)) pairs.push([a, b]);
  }
  return { pairs, source: "numbers" };
}

/** A part with more pin pairs than this gets its pair rows grouped in the table (D0198). FITTED: a QFP-32 and up. */
export const PIN_PAIR_GROUP_MIN = 24;

/**
 * Group big parts' pin-pair rows (D0198: "U1: 412 pin pairs, 3 matter"): one
 * group per part and mode, every row still in the library. A pair matters
 * when one of its nets is a rail (so rail–ground, rail–signal, rail–rail), a
 * clock or a reset: those stay visible; the rest fold into the group.
 * Applied to every row of a run (kept ones too), so a migrated library is
 * grouped on its next Update.
 */
export function groupPinPairs(rows: FaultRow[], d: Pick<DesignAnalysis, "byRef" | "rails" | "clocks" | "resetNets">, pads?: PadLookup): PinPairGroup[] {
  const clockNets = new Set<string>();
  for (const ref of d.clocks.keys()) for (const x of d.byRef.get(ref)?.pins ?? []) if (!d.rails.has(x.net)) clockNets.add(x.net);
  const isPair = (r: FaultRow) => r.method !== "reasoned" && r.fault.refs.length === 2 && (r.rules?.includes("pin_bridge") ?? ((r.fault.kind === "solder_bridge" || r.fault.kind === "short") && r.fault.refs.every((x) => x.includes("."))));
  const by = new Map<string, FaultRow[]>();
  for (const r of rows) {
    delete r.group;
    delete r.matters;
    if (!isPair(r)) continue;
    const k = `${partOfRow(r)}\u0000${r.mode}`;
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  const out: PinPairGroup[] = [];
  for (const [k, list] of by) {
    if (list.length <= PIN_PAIR_GROUP_MIN) continue;
    const [ref, mode] = k.split("\u0000") as [string, string];
    const part = d.byRef.get(ref);
    const netOf = new Map((part?.pins ?? []).map((x) => [`${ref}.${x.pin}`, x.net]));
    const id = `${ref}.${mode.split(".").pop()}.pairs`;
    const matter: string[] = [];
    for (const r of list) {
      const nets = r.fault.refs.map((x) => netOf.get(x) ?? "");
      r.group = id;
      r.matters = nets.some((n) => d.rails.has(n) || clockNets.has(n) || d.resetNets.has(n));
      if (r.matters) matter.push(r.id);
    }
    const source = list.some((r) => r.rules?.includes("pads_adjacent")) ? "pads" : list.some((r) => r.rules?.includes("pins_consecutive")) ? "numbers" : part && pads?.({ ref, footprint: part.footprint })?.length ? "pads" : "numbers";
    out.push({ id, ref, mode, pairs: list.length, matter, neighbours: source });
  }
  return out.sort((a, b) => natural(a.ref, b.ref) || a.mode.localeCompare(b.mode));
}

/**
 * The roll-up step (D0114, D0198): a block's rows whose predictions reach its
 * ports become the block's failure modes one level up, grouped by what the
 * ports show. `ports` maps a net (inside the block) to the port names on it;
 * for a board, its connector pins (`boardModesOf`). The same step will roll
 * an IC block's rows up to its pins, or a die's to its bumps.
 */
export function rollUp(rows: readonly FaultRow[], ports: ReadonlyMap<string, readonly string[]>, block: { id: string; level: FaultLevel }): BoardMode[] {
  const groups = new Map<string, { preds: Prediction[]; causes: string[]; occ: FaultRow["occurrence"]; text: string[] }>();
  for (const r of rows) {
    const preds: Prediction[] = [];
    const text: string[] = [];
    for (const p of r.predictions) {
      if (p.observable.type !== "dc_voltage" && p.observable.type !== "resistance") continue;
      const at = p.observable.at;
      if (!("net" in at) || p.observable.ref) continue;
      const pins = ports.get(at.net) ?? ports.get(`/${at.net}`);
      if (!pins?.length) continue;
      const pin = pins[0]!;
      preds.push({ ...p, observable: { ...p.observable, at: { pin } } });
      const what = p.observable.type === "resistance" ? `${p.expect.value === undefined ? `open (${bucket(p.expect)} Ω)` : p.expect.value < SHORT_OHMS ? "shorted to GND" : `${bucket(p.expect)} Ω`} (unpowered)` : bucket(p.expect) === "0" ? "dead (0 V)" : `at ${bucket(p.expect)} ${p.expect.unit ?? ""}`.trim();
      text.push(`${pin} (${stripNet(at.net)}) ${what}`);
    }
    if (!preds.length) continue;
    const key = [...new Set(text)].sort().join("; ");
    const g = groups.get(key) ?? { preds, causes: [], occ: {}, text: [...new Set(text)].sort() };
    g.causes.push(r.id);
    for (const [c, v] of Object.entries(r.occurrence) as [DiagnosisContext, number][]) g.occ[c] = round((g.occ[c] ?? 0) + v);
    groups.set(key, g);
  }
  return [...groups.entries()].map(([key, g]) => ({ id: `bm.${fnv1a64(key).slice(0, 12)}`, block: block.id, level: block.level, description: g.text.join("; "), predictions: g.preds, causes: g.causes, occurrence: g.occ }));
}

/** Board modes (D0114): the board's roll-up, its ports being the connector pins. */
export function boardModesOf(rows: readonly FaultRow[], d: Pick<DesignAnalysis, "connectorPins" | "rails"> & { project?: Pick<Project, "name"> }): BoardMode[] {
  return rollUp(rows, d.connectorPins, { id: d.project?.name || "board", level: "board" });
}

/** Generate the fault library of a design. Unchanged neighbourhoods of `previous` are kept. */
export async function generateFaultLibrary(project: Project, opts: GenerateOptions = {}): Promise<{ library: FaultLibrary; circuits: FaultCircuitFileOut[]; warnings: string[]; stats: GenerateStats }> {
  const t0 = Date.now();
  const netlist = computeNetlist(project);
  const d = analyzeDesign(project, netlist, opts.pads);
  const warnings: string[] = [];
  const by = opts.by ?? "zhinu-faults";
  const sim = await buildSim(d, opts.solve, warnings);
  const g = new Generator(d, sim);
  if (opts.pads) g.pads = opts.pads;
  const available = observablesOf(d);
  const availKeys = new Set(available.map((o) => observableKey(o.observable, o.state)));

  // Rows of unchanged neighbourhoods are kept.
  const fresh = new Set(Object.entries(d.neighbourhoods).map(([k, h]) => `${k}@${h}`));
  const prev = opts.previous?.rows ?? [];
  // A full regeneration keeps no generated row, but reasoned ones always survive.
  const keptRows = opts.full ? [] : prev.filter((r) => r.method !== "reasoned" && fresh.has(r.basis));
  const keptRefs = new Set(keptRows.map((r) => partOfRow(r)));
  // Reasoned rows (agents, people) are always kept: stale ones show up in faults.stale.
  const reasoned = prev.filter((r) => r.method === "reasoned");

  const rows: FaultRow[] = [];
  let regenerated = 0;
  let simulated = 0;
  const at = opts.now ?? new Date().toISOString();
  // Per regenerated neighbourhood, the rows it solved, for its circuit file (D0182).
  const decks = new Map<string, { rows: FaultDeckRow[]; made: FaultRow[] }>();
  for (const p of d.parts) {
    const key = d.partKey.get(p.ref)!;
    if (keptRefs.has(p.ref) && fresh.has(`${key}@${d.neighbourhoods[key]}`)) continue;
    const deck = decks.get(key) ?? { rows: [], made: [] };
    decks.set(key, deck);
    for (const dr of await rowsForPart(g, p)) {
      regenerated++;
      if (dr.simulated) simulated++;
      const row = finish(dr, `${key}@${d.neighbourhoods[key]}`, by, availKeys, d.connectorPins);
      rows.push(row);
      if (dr.simulated && dr.solves.length) {
        deck.rows.push({ id: row.id, title: `${dr.local[0] ?? dr.mode.description} (injected: ${faultText(dr.fault)})`, solves: dr.solves });
        deck.made.push(row);
      }
    }
  }
  const circuits: FaultCircuitFileOut[] = [];
  for (const [key, deck] of decks) {
    if (!deck.rows.length) continue;
    const basis = `${key}@${d.neighbourhoods[key]}`;
    const file = faultCircuitFile(key, fnv1a64);
    const { text, refs } = faultDeck({ design: project.name, key, basis, at, by, rows: deck.rows });
    for (const r of deck.made) {
      const ref = refs.get(r.id);
      if (ref) r.circuit = { file, ...ref };
    }
    circuits.push({ key, basis, file, text });
  }
  // Reasoned rows win over generated rows with the same id (a person's or agent's better reasoning replaces the generator's).
  const byId = new Map<string, FaultRow>();
  for (const r of keptRows) byId.set(r.id, r);
  for (const r of rows) byId.set(r.id, r);
  for (const r of [...reasoned, ...(opts.reasoned ?? [])]) byId.set(r.id, r);
  // Copies: grouping sets `group` / `matters` on them, and kept rows belong to the previous library.
  const all = [...byId.values()].sort((a, b) => natural(a.id, b.id)).map((r) => ({ ...r }));
  const pinPairGroups = groupPinPairs(all, d, opts.pads);

  const library: FaultLibrary = {
    faultsSchemaVersion: FAULTS_SCHEMA_VERSION,
    ...(opts.item ? { item: opts.item } : {}),
    design: project.name,
    designHash: designHash(project, netlist),
    neighbourhoods: d.neighbourhoods,
    observables: available,
    rows: all,
    ambiguityGroups: ambiguityGroupsOf(all, available),
    boardModes: boardModesOf(all, d),
    pinPairGroups,
    generatedAt: at,
    method: (`catalogue of ${FAULT_CATALOGUE.length} modes; ${sim.usedHost ? `simulated with ${opts.solverName ?? "ngspice"} and the built-in DC solver` : "simulated with the built-in DC solver"} + rules (power tree, clocks, resets)`),
  };
  warnings.push(...(sim.powered?.skipped.length ? [`${sim.powered.skipped.length} part(s) not in the DC circuit (rules only)`] : []));
  return { library, circuits, warnings, stats: { parts: d.parts.length, rows: all.length, regenerated, kept: all.length - regenerated, simulated, ms: Date.now() - t0 } };
}

/** The part a row is about (its first fault ref, pin stripped). */
export function partOfRow(r: Pick<FaultRow, "fault">): string {
  const ref = r.fault.refs[0] ?? "";
  return ref.startsWith("/") || ref.startsWith("net:") ? ref : ref.split(".")[0]!;
}

function finish(dr: Draft, basis: string, by: string, available: Set<string>, connectorPins: Map<string, string[]>): FaultRow {
  // One prediction per observable (the first wins: rules before simulation when the rail is dead).
  const seen = new Set<string>();
  const predictions = dr.predictions.filter((p) => {
    const k = observableKey(p.observable, p.state);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const reach = predictions.flatMap((p) => (p.observable.type === "dc_voltage" || p.observable.type === "resistance") && "net" in p.observable.at ? [p.observable.at.net] : []);
  const local = dr.local.join("; ") || undefined;
  const system = systemText(reach, connectorPins);
  const board = [...dr.board, ...(dr.secondary.length ? [`damage: ${dr.secondary.map((s) => s.ref).join(", ")}`] : [])].join("; ") || (predictions.length ? undefined : "No predicted electrical effect");
  const row: FaultRow = {
    id: dr.id,
    fault: dr.fault,
    mode: dr.mode.id,
    origin: dr.mode.origin,
    partClass: dr.part.cls,
    level: dr.mode.level,
    predictions,
    effects: { ...(local ? { local } : {}), ...(board ? { board } : {}), ...(system ? { system } : {}) },
    secondary: dr.secondary,
    severity: severityOf(dr),
    occurrence: occurrenceOf(dr.mode, dr.part.cls, dr.weight),
    detection: { by: [...dr.by].sort(), score: 10 },
    method: dr.simulated ? "simulated" : "rules",
    basis,
    ...(dr.evidence || dr.simulated ? { evidence: dr.evidence ?? `${dr.solves.some((x) => x.via === "ngspice") ? "ngspice" : "built-in"} DC solver, ${dr.solves.length} circuit(s) around ${dr.part.ref}` } : {}),
    ...(dr.simulated ? { solver: dr.solves.some((x) => x.via === "ngspice") ? "ngspice" as const : "builtin" as const } : {}),
    // The main rule first: a solved circuit, else the first rule that applied, else only the catalogue.
    rules: dr.simulated ? ["dc_solve", ...dr.rules] : dr.rules.length ? dr.rules : ["catalogue"],
    by,
  };
  row.detection.score = detectionOf(dr, available);
  return row;
}

function systemText(nets: string[], connectorPins: Map<string, string[]>): string | undefined {
  const pins = [...new Set(nets.flatMap((n) => connectorPins.get(n) ?? []))];
  return pins.length ? `Seen at the connectors: ${pins.slice(0, 8).join(", ")}${pins.length > 8 ? " …" : ""} (other boards on those pins are affected)` : undefined;
}

// ---------- Staleness ----------

export interface FaultStaleness {
  /** The design changed at all since generation. */
  designChanged: boolean;
  changed: string[];
  added: string[];
  removed: string[];
  /** Rows whose neighbourhood changed (reasoned rows too). */
  staleRows: string[];
}

/** Which neighbourhoods changed since the library was generated, and which rows that makes stale. */
export function faultLibraryStale(project: Project, lib: FaultLibrary, pads?: PadLookup): FaultStaleness {
  const netlist = computeNetlist(project);
  const d = analyzeDesign(project, netlist, pads);
  const now = d.neighbourhoods;
  const was = lib.neighbourhoods;
  const changed = Object.keys(now).filter((k) => k in was && was[k] !== now[k]).sort();
  const added = Object.keys(now).filter((k) => !(k in was)).sort();
  const removed = Object.keys(was).filter((k) => !(k in now)).sort();
  return { designChanged: designHash(project, netlist) !== lib.designHash, changed, added, removed, staleRows: lib.rows.filter((r) => !basisHolds(d, r.basis)).map((r) => r.id) };
}

/** A row an agent or a person reasoned out, checked and stamped (method "reasoned", the neighbourhood's current basis; `pads` as for generating). */
export function reasonedRow(project: Project, input: Omit<FaultRow, "method" | "basis" | "by" | "detection" | "occurrence" | "severity" | "level"> & Partial<Pick<FaultRow, "detection" | "occurrence" | "severity" | "level">>, by: string, pads?: PadLookup): FaultRow {
  const d = analyzeDesign(project, undefined, pads);
  const ref = partOfRow(input);
  const p = d.byRef.get(ref);
  // A row about a part takes its neighbourhood; one about nets (a bridge between nets, a net shorted) those nets.
  const nets = input.fault.refs.filter((r) => !d.byRef.has(r.split(".")[0]!)).map((r) => r.replace(/^net:/, ""));
  const basis = p ? `${d.partKey.get(ref)!}@${d.neighbourhoods[d.partKey.get(ref)!] ?? ""}` : nets.length ? netsBasis(d, nets) : "";
  const mode = FAULT_CATALOGUE.find((m) => m.id === input.mode);
  return {
    ...input,
    ...(p && !input.partClass ? { partClass: p.cls } : {}),
    level: input.level ?? mode?.level ?? "board",
    origin: input.origin ?? mode?.origin ?? "part",
    severity: input.severity ?? 5,
    occurrence: input.occurrence ?? (mode ? occurrenceOf(mode, p?.cls ?? "other", 1) : { bringup: 0.05, production: 0.05, field: 0.05 }),
    detection: input.detection ?? { by: [], score: 10 },
    method: "reasoned",
    basis,
    by,
  };
}

