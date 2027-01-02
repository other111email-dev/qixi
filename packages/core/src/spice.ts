/**
 * SPICE netlist from a design (PLAN §5.11, D0097), for ngspice.
 *
 * Follows KiCad's simulation model convention so a design simulated in KiCad
 * gives the same netlist here (checked against `kicad-cli sch export netlist
 * --format spice`, D0014). Read in KiCad 9.0.8 and reimplemented (D0023):
 *
 * - Fields: `Sim.Device`, `Sim.Type`, `Sim.Pins`, `Sim.Params`, `Sim.Library`,
 *   `Sim.Name`, `Sim.Enable` (eeschema/sim/sim_model_serializer.cpp
 *   `SIM_MODEL_SERIALIZER::ParseParams`, `ParsePins`, `ParseEnable`):
 *   params are space-separated `name=value` (values may be "quoted", `\"`
 *   escapes) or bare flags (= "1"); pins are `symbolPin=modelPin` pairs; a
 *   Sim.Enable starting with n, f or 0 leaves the part out.
 * - No Sim fields: `SIM_MODEL::InferSimModel` (sim_model.cpp) infers R, C, L,
 *   V, I from the reference prefix and Value, two-pin symbols only; a leading
 *   "DC " / "AC " on a source's value becomes its dc / ac parameter; pins in
 *   number order map to the model's (+, −).
 * - Default pin map: `SIM_MODEL::createPins` maps model pins to the symbol's
 *   pins sorted by number; `AssignSymbolPinNumberToModelPin` accepts a model
 *   pin name or a 1-based index. Sim.Pins only overrides the ports it names
 *   (`SIM_MODEL::ReadDataFields` calls `createPins` first, then
 *   `SIM_MODEL_SERIALIZER::ParsePins`), so a port it leaves out keeps the
 *   symbol pin in its position.
 * - Pin checks (g2): KiCad writes the netlist above without a word about a
 *   port with no pin, a symbol pin no port uses, or a port matched only by
 *   position. Zhinü writes the same netlist and lists those per part in the
 *   warnings (`modelPinCheck`); a warning, never an error.
 * - Element names: `SPICE_GENERATOR::ItemName` (sim/spice_generator.cpp)
 *   prefixes the device letter unless the reference already starts with it
 *   (U1 → XU1). Unconnected model pins: `ItemPins` writes `NC-<ref>-<n>`.
 * - Node names: `NETLIST_EXPORTER_SPICE::GenerateItemPinNetName` and
 *   `ConvertToSpiceMarkup` (netlist_exporters/netlist_exporter_spice.cpp):
 *   unescape, flatten overbar/sub/superscript markup, replace % ( ) , [ ] < > ~
 *   and space with "_", a leading "//" becomes "/root/". GND stays "GND"
 *   (ngspice treats gnd as node 0), as kicad-cli writes it.
 * - Sources: `SPICE_GENERATOR_SOURCE::ItemLine` (sim/sim_model_source.cpp):
 *   "DC <dc>", or "[DC <dc>] FUNC( <non-empty params> )", then "AC <ac> <ph>"
 *   when ac is set. Values via `SIM_VALUE::ToSpice` (M → Meg).
 * - Order: title, .include, models, schematic directives, elements, .end
 *   (`NETLIST_EXPORTER_SPICE::DoWriteNetlist`).
 *
 * Parts with no model are left out with a clear reason and stand-in
 * suggestions (sim-standins.ts); a stand-in picked with `sim.model.set` is
 * used instead and named as one in the result.
 *
 * Portable (D0019): library files are read through `readLibrary`, given by the host.
 */
import { NPORT_MODEL_LIBRARY } from "./nport.ts";
import { genericSimElement } from "./generic-sim.ts";
import { isDcMotor, maybeMotor, MOTOR_SPEED, motorConstants, motorData, motorPins, motorSubckt, readFigure } from "./dc-motor.ts";
import { DRIVER_LIMIT, driverLimits, driverOf, driverPins, driverPorts, driverSubckt, supplyTrouble } from "./motor-driver.ts";
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import { designHash, fnv1a64, parseValue } from "./debug-sim.ts";
import type { LibSymbol, Project, SymbolInstance } from "./model.ts";
import type { PartBinding } from "./library-stack.ts";
import { docHash, modelDeckText, unsafeSpice, modelForPart, modelPinMatch, partNames, type PinMatch, reviewLevel, type SimModelDoc, type SimModelEntry } from "./sim-models.ts";
import type { PartModelUse } from "./model-entries.ts";
import { type PartPin, standInById, standInParams, suggestStandIns } from "./sim-standins.ts";
import { spiceToNumber, type StandInAssignment } from "./sim.ts";
import { digitalNodes, floatingNodes, subcktDigitalPorts, voltageLoops } from "./spice-dc.ts";
import { bridgeLevels, bridgeModels, type BridgeUse, DEFAULT_FAMILY, type LogicFamily, logicFamilyOf, endsControl, startsControl, xspiceRisk } from "./xspice.ts";
import { includePathOf, simFileRisks } from "./sim-files.ts";
import { FIRMWARE_CHIPS, FIRMWARE_FIELD, firmwareHash, firmwareKey, firmwarePins, firmwareSubckt, type FirmwareUse, firmwareNameOk, parseIntelHex } from "./firmware.ts";
import { chooseModule, matchVerilogPins, parseVerilog, parseVerilogPins, VERILOG_ELEMENT, VERILOG_FIELD, VERILOG_MODULE_FIELD, VERILOG_PINS_FIELD, verilogKey, verilogLine, verilogMainOk, type VerilogPinMatch, type VerilogModule, type VerilogUse, verilogWires } from "./verilog.ts";

// ---------- Fields ----------

export interface SimFields {
  device?: string;
  type?: string;
  pins?: string;
  params?: string;
  library?: string;
  name?: string;
  enable?: string;
}

/**
 * The Sim.* fields of a placed symbol. Only the symbol's own fields count, as
 * in KiCad (a placed symbol carries copies of its library's fields; Zhinü's
 * symbol.place copies them too).
 */
export function simFieldsOf(sym: Pick<SymbolInstance, "fields">): SimFields {
  const get = (k: string) => {
    const v = sym.fields[k];
    return v === undefined || v === "" ? undefined : v;
  };
  const out: SimFields = {};
  const set = (k: keyof SimFields, f: string) => {
    const v = get(f);
    if (v !== undefined) out[k] = v;
  };
  set("device", "Sim.Device");
  set("type", "Sim.Type");
  set("pins", "Sim.Pins");
  set("params", "Sim.Params");
  set("library", "Sim.Library");
  set("name", "Sim.Name");
  set("enable", "Sim.Enable");
  return out;
}

// ---------- Zhinü's stand-in fields (D0124) ----------

/**
 * A stand-in is part of the design: Zhinü's own fields on the part, so it is
 * undoable, in the history, visible on the info card and kept in KiCad
 * exports. They never use KiCad's `Sim.` names, so KiCad's own simulator
 * ignores them (it sees a part with no model, as before) and a part with
 * KiCad Sim.* fields keeps using those (they win, D0124).
 */
export const STAND_IN_FIELD = "Zhinu.Sim.StandIn";
export const STAND_IN_PARAMS_FIELD = "Zhinu.Sim.Params";
export const STAND_IN_PINS_FIELD = "Zhinu.Sim.Pins";
/** Who chose it and why ("Zhinü's automatic choice …"). */
export const STAND_IN_NOTE_FIELD = "Zhinu.Sim.Note";
/** The note on a stand-in Zhinü picked by itself before a run (D0124): it steps aside when a library model for the part appears. */
export const AUTO_STAND_IN_NOTE = "Zhinü's automatic choice when simulating (unverified): check it fits";
/** A library model picked for this part by id (D0122), instead of the part number's default. */
export const LIBRARY_MODEL_FIELD = "Zhinu.Sim.Model";
export const ZHINU_SIM_FIELDS = [STAND_IN_FIELD, STAND_IN_PARAMS_FIELD, STAND_IN_PINS_FIELD, STAND_IN_NOTE_FIELD, LIBRARY_MODEL_FIELD, FIRMWARE_FIELD, VERILOG_FIELD, VERILOG_MODULE_FIELD, VERILOG_PINS_FIELD];

/** Params as a field: `volts=250 note="a b"` (KiCad's Sim.Params syntax, read back by parseSimParams). */
export const paramsText = (p: Record<string, string>) => Object.entries(p).map(([k, v]) => (/[\s"=]/.test(v) || v === "" ? `${k}="${v.replace(/"/g, '\\"')}"` : `${k}=${v}`)).join(" ");

/** The stand-in a part's fields pick, if any. */
export function standInOfFields(sym: Pick<SymbolInstance, "uuid" | "fields">): StandInAssignment | undefined {
  const id = sym.fields[STAND_IN_FIELD]?.trim();
  if (!id) return undefined;
  const params = sym.fields[STAND_IN_PARAMS_FIELD] ? parseSimParams(sym.fields[STAND_IN_PARAMS_FIELD]!) : {};
  const pins = Object.fromEntries(sym.fields[STAND_IN_PINS_FIELD] ? parseSimPins(sym.fields[STAND_IN_PINS_FIELD]!) : []);
  const why = sym.fields[STAND_IN_NOTE_FIELD];
  return { uuid: sym.uuid, symbolId: sym.uuid, standIn: id, params, pins, ...(why ? { why } : {}) };
}

/** `Sim.Params`: `a=1 b="x y" flag` → {a: "1", b: "x y", flag: "1"} (KiCad `ParseParams`). Names are lower-cased. */
export function parseSimParams(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /\s*([A-Za-z_][\w.]*)(?:\s*=\s*(?:"((?:[^"\\]|\\.)*)"|(\S+)))?/y;
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i]!)) {
      i++;
      continue;
    }
    re.lastIndex = i;
    const m = re.exec(text);
    if (!m) throw new Error(`Can't read Sim.Params near "${text.slice(i, i + 20)}"`);
    out[m[1]!.toLowerCase()] = m[2] !== undefined ? m[2].replace(/\\"/g, '"') : (m[3] ?? "1");
    i = re.lastIndex;
  }
  return out;
}

/** `Sim.Pins`: "1=+ 2=-" → [["1", "+"], ["2", "-"]] (KiCad `ParsePins`). */
export function parseSimPins(text: string): [string, string][] {
  return text.trim().split(/\s+/).filter(Boolean).map((t) => {
    const m = t.match(/^([^=]+)=(.+)$/);
    if (!m) throw new Error(`Can't read Sim.Pins entry "${t}" (expected symbolPin=modelPin)`);
    return [m[1]!, m[2]!];
  });
}

/** KiCad's StrNumCmp-like order for pin numbers: "2" < "10". */
const pinOrder = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

// ---------- Values ----------

/**
 * A value as SPICE text (KiCad `SIM_VALUE::ToSpice`): units dropped, "M" is
 * mega ("Meg"), "4k7" style accepted (Zhinü reads it too). Text that is
 * already a SPICE number is kept as written, so netlists read like KiCad's.
 */
export function toSpiceValue(text: string): string | undefined {
  const t = text.trim().replace(/\s+/g, "");
  if (/^\{.*\}$/.test(t)) return t; // a SPICE expression
  // A trailing f/F right after a digit is SPICE's femto ("is=6.734f" in a model), not farads: only "100nF",
  // "4.7uF" lose their F (batch 7: the generic NPN's is=6.734f reached ngspice as 6.734 A). FITTED: SPICE
  // reads f/F as 1e-15 (ngspice manual, scale factors); a bare "1F" capacitor is rare.
  const plain = t.replace(/(ohms?|Ω|H|V|A|Hz|s)$/i, "").replace(/(?<=[pnuµmkg]|meg)F$/i, "");
  if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?(meg|[fpnumkgt])?$/i.test(plain) && !/\d[M]$/.test(plain)) return plain.replace(/µ/g, "u");
  const v = parseValue(t);
  return v === undefined ? undefined : spiceNumber(v);
}

/** A number in SPICE engineering notation: 10000 → "10k", 1e6 → "1Meg". */
export function spiceNumber(v: number): string {
  if (v === 0 || !Number.isFinite(v)) return String(v);
  const prefixes: [number, string][] = [[1e12, "T"], [1e9, "G"], [1e6, "Meg"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "u"], [1e-9, "n"], [1e-12, "p"], [1e-15, "f"]];
  const a = Math.abs(v);
  const [scale, p] = prefixes.find(([s]) => a >= s * 0.9999999) ?? prefixes[prefixes.length - 1]!;
  return `${Number((v / scale).toPrecision(6))}${p}`;
}

// ---------- Node names ----------

/** A schematic net name as a SPICE node (KiCad `GenerateItemPinNetName` + `ConvertToSpiceMarkup`). */
export function spiceNodeName(net: string): string {
  let s = net
    .replace(/\{slash\}/g, "/")
    .replace(/\{space\}/g, " ")
    .replace(/\{dblquote\}/g, '"')
    .replace(/\{quote\}/g, "'")
    .replace(/\{backslash\}/g, "\\")
    .replace(/\{comma\}/g, ",")
    .replace(/\{lt\}/g, "<")
    .replace(/\{gt\}/g, ">");
  s = s.replace(/~\{([^}]*)\}/g, "~$1").replace(/[_^]\{([^}]*)\}/g, "$1");
  s = s.replace(/[%(),[\]<>~ ]/g, "_");
  if (s.startsWith("//")) s = `/root/${s.slice(2)}`;
  return s;
}

const isGroundNode = (node: string) => node === "0" || node.toLowerCase() === "gnd";

// ---------- Analyses directives on the schematic ----------

const ANALYSIS = /^\.(ac|dc|tran|op|disto|noise|pz|sens|tf)\b/i;

/** Dot-directives written as text on the sheets (KiCad `ReadDirectives`): includes, models, params. Analysis lines are returned apart. */
export function sheetDirectives(project: Project): { directives: string[]; analyses: string[] } {
  const directives: string[] = [];
  const analyses: string[] = [];
  for (const doc of Object.values(project.sheets)) {
    for (const note of doc.notes) {
      if (note.kind !== "text" || !/^[^\S\r\n\u2028\u2029]*\./m.test(note.text)) continue;
      let inControl = false;
      for (const raw of note.text.split(/\r?\n/)) {
        const line = raw.trim();
        if (startsControl(raw)) inControl = true;
        if (inControl) {
          if (endsControl(raw)) inControl = false;
          continue;
        }
        if (!line.startsWith(".") && !line.startsWith("+")) continue;
        if (/^\.end\b/i.test(line)) continue;
        if (ANALYSIS.test(line)) analyses.push(line);
        else directives.push(line);
      }
    }
  }
  return { directives, analyses };
}

/** The whole statement line i belongs to: the line it continues (`+`) and the lines continuing it. */
function statementAt(lines: string[], i: number): string {
  let a = i;
  while (a > 0 && lines[a]!.startsWith("+")) a--;
  let b = i + 1;
  while (b < lines.length && lines[b]!.startsWith("+")) b++;
  return lines.slice(a, b).join("\n");
}

// ---------- Netlist ----------

/** fields: Sim.* fields; inferred: from prefix and value (KiCad); stand-in: Zhinü stand-in (D0097); library: a validated model from the knowledge base's model library (D0122). */
export type ModelSource = "fields" | "inferred" | "stand-in" | "library";

export interface SpiceElement {
  /** Designator (U1). */
  ref: string;
  /** Unit letter, for a per-unit stand-in (U1A, U1B). */
  unit?: string;
  symbolId: string;
  /** SPICE element name (R1, XU1, XU1A…). */
  name: string;
  source: ModelSource;
  /** In words: "R 10k", "SUBCKT AD8051 (ad8051.lib)", "stand-in: opamp". */
  model: string;
  /** Element's pins: symbol pin, SPICE node, schematic net (undefined: not connected). */
  pins: { pin: string; port: string; node: string; net?: string }[];
  lines: string[];
  /** The stand-in assignment used, if any. */
  standIn?: { id: string; assignment: string };
  /** The model library entry used (D0122), if any: its id, form and verification. */
  library?: { id: string; form: string; verification: string };
  /** The .model / .subckt text (or .include) this element needs, for the info card (D0124). */
  defs?: string[];
  /** Made from a motor's or a motor driver's numbers (Q0150), as the live run has it: not a model someone chose. */
  motor?: true;
}

export interface MissingModel {
  ref: string;
  symbolId: string;
  libId: string;
  value: string;
  why: string;
  /** Stand-ins that probably fit, best first. */
  suggestions: string[];
}

export interface SimPart {
  ref: string;
  symbol: string;
  libId: string;
  value: string;
  fields: Record<string, string>;
  /** The library cell it is, when it was placed from a library. */
  binding?: PartBinding;
  pins: { number: string; name: string; node?: string }[];
}

export interface SpiceNetlist {
  /** The deck: title, includes, models, directives, elements, .end. No analysis or .control (the runner adds those). */
  text: string;
  /** fnv1a64 of `text`: which netlist a result came from. */
  hash: string;
  /** The design's hash (debug-sim.ts `designHash`): what makes results out of date. */
  designHash: string;
  elements: SpiceElement[];
  /** Schematic net → SPICE node. */
  nodes: Record<string, string>;
  /** Library files included, as written in Sim.Library (the host resolves them). */
  includes: string[];
  /** Parts without a model, left out. */
  missing: MissingModel[];
  /** Parts left out on purpose (Sim.Enable = 0, power symbols are never counted). */
  disabled: string[];
  /** Analysis directives written on the sheets (e.g. ".tran 1u 10m"), for the UI to offer. */
  sheetAnalyses: string[];
  warnings: string[];
  /** Per part (g2): model ports with no pin, wired symbol pins no port uses, ports matched only by position. Their text is also in `warnings`. */
  pinChecks: ModelPinCheck[];
  /** What every part used (Qixi Q0020): its model entry (cell, entry, hash), its KiCad fields, a stand-in, or why it was left out. Recorded in run.json. */
  partModels: PartModelUse[];
  /** Every placed part with its symbol's pins and the node each is on, whether it has a model or not (the limit watcher, D0599). */
  placed: SimPart[];
  /** Verilog-A modules (by name) the deck needs loaded with pre_osdi (D0122); the host compiles them. */
  osdi: string[];
  /** Parts with no electrical role (fewer than two connected pins: mounting holes, logos, test points), left out quietly (D0124). */
  inert: string[];
  /** Nodes with no DC path to ground, tied to it through a large resistor Zhinü added (D0124). */
  ties: { node: string; nets: string[]; pins: string[]; element: string; ohms: string }[];
  /** circuit.cir (D0124): the deck without its title and .end, to be included by sim files. */
  circuit: string;
  /** Voltage sources (or inductors) forcing the same nodes: ngspice can't solve them (D0124). In words, with the parts. */
  loops: { elements: string[]; parts: string[]; nets: string[]; text: string }[];
  /**
   * XSPICE (D0510): the deck's top-level digital nodes (lower-case), what ngspice's `eprvcd` writes after a transient,
   * with the name each is shown by (`D(<net>)`). Empty when nothing is digital.
   */
  digital: { node: string; name: string }[];
  /** The bridges Zhinü put between digital pins and analog nets (D0510, D0130 step 5), with the facts each used. */
  bridges: BridgeUse[];
  /** The deck or a library it includes has XSPICE `A` elements (D0510): the runner points ngspice's code-model input path at the cell's folder. */
  xspice: boolean;
  /** Parts that run firmware with the circuit (D0526): the host starts a program for each and adds its `.model` line (`firmwareModelLine`). */
  firmware: FirmwareUse[];
  /** Parts whose model is a Verilog file (D0527): the host compiles them together and adds the one `.model` line of their `d_cosim`. */
  verilog: VerilogUse[];
  /**
   * What in the finished deck would reach outside the simulation (`simFileRisks`, D0124): a `.control` line, backquotes,
   * a `*ng_script` title, an `.include` Zhinü didn't write. Never there from a design's own parts (their lines are
   * refused first); when not empty, the deck must not run (`netlistRefusal`) or be written as circuit.cir.
   */
  risks: { line: number; text: string; why: string }[];
}

/**
 * Why an element line can't go in the deck (D0124 review, batch 33): a newline or CR would start a line of the part's
 * own text (a Value of `SIN(0 1 1k)\n.control\nshell …` would run a shell), a backquote runs a shell command.
 */
export function unsafeElementLine(lines: string[]): string | undefined {
  for (const l of lines) {
    if (/[\r\n]/.test(l)) return "a field (Value, Reference, a Sim field or a net name) has a line break in it, which would put its own lines in the netlist";
    if (l.includes("`")) return "a field has a backquote in it, which ngspice runs as a shell command";
  }
  return undefined;
}

/** The error a run gives for a deck with risks in it (undefined: it can run). */
export function netlistRefusal(n: Pick<SpiceNetlist, "risks">): string | undefined {
  if (!n.risks?.length) return undefined;
  return `The netlist has lines that would reach outside the simulation, so it won't run (D0124): ${n.risks.map((r) => `${r.text.trim().slice(0, 60)} (${r.why})`).join("; ")}. Check the parts' Value, Reference and Sim fields, net names and the text on the sheet.`;
}

export interface SpiceOptions {
  /** Read a model library (Sim.Library, as written; the host resolves ${…} and relative paths). */
  readLibrary?: (path: string) => string | undefined;
  /** Path to write in `.include` (default: as written). */
  includePath?: (path: string) => string;
  /** Stand-in assignments by symbol uuid (default: each part's Zhinu.Sim.* fields, D0124). */
  standIns?: Record<string, StandInAssignment>;
  /** Replace parts' values for a sweep step: designator → value text. */
  values?: Record<string, string>;
  title?: string;
  /** The model library (D0122): a part without Sim.* fields uses its validated default model. */
  libraryModels?: Pick<SimModelEntry, "doc" | "text">[];
  /**
   * A model entry chosen per part (Qixi Q0020; g9's configs resolve their rule into this): symbol uuid or designator →
   * the entry's id (`model:<cell>:<entry>`, `<cell>:<entry>`, an old `sim-model:<slug>`). It wins over the part's
   * `Zhinu.Sim.Model` field and the auto match, never over KiCad Sim.* fields; it need not be the cell's default.
   */
  entries?: Record<string, string>;
  /** Don't tie nodes without a DC path to ground (D0124). */
  noTies?: boolean;
  /**
   * DC sources outside the design that the run adds (a test file's `V… <node> 0 5` lines, D0510): lower-case node →
   * volts and the source's name. Bridges read a logic part's supply from them when the design has no source on it.
   */
  dcSources?: Record<string, { volts: number; source: string }>;
  /** Read a `.hex` file of the open cell (`views/simulation/firmware/<name>`, D0526); absent where firmware can't run (a cell placed inside another). */
  readFirmware?: (name: string) => string | undefined;
  /** Read a Verilog file of the open cell (`views/simulation/verilog/<name>`, D0527) with the hash of all it reads, or why not; absent where Verilog can't run. */
  readVerilog?: (name: string) => { text: string; hash: string } | string;
}

interface Part {
  ref: string;
  sym: SymbolInstance;
  lib: LibSymbol | undefined;
  /** Every pin of the part (all units). */
  pins: PartPin[];
}

/** Model pin order of the built-in device kinds (KiCad SIM_MODEL pin names; FITTED for MOS bulk, see below). */
const DEVICE_PINS: Record<string, string[]> = {
  R: ["+", "-"], C: ["+", "-"], L: ["+", "-"], V: ["+", "-"], I: ["+", "-"],
  D: ["A", "K"],
  NPN: ["C", "B", "E"], PNP: ["C", "B", "E"],
  NJFET: ["D", "G", "S"], PJFET: ["D", "G", "S"],
  NMES: ["D", "G", "S"], PMES: ["D", "G", "S"],
  NMOS: ["D", "G", "S"], PMOS: ["D", "G", "S"],
};
const LETTER: Record<string, string> = { R: "R", C: "C", L: "L", V: "V", I: "I", D: "D", NPN: "Q", PNP: "Q", NJFET: "J", PJFET: "J", NMES: "Z", PMES: "Z", NMOS: "M", PMOS: "M", SUBCKT: "X" };
const MODEL_TYPE: Record<string, string> = { D: "D", NPN: "NPN", PNP: "PNP", NJFET: "NJF", PJFET: "PJF", NMES: "NMF", PMES: "PMF", NMOS: "NMOS", PMOS: "PMOS" };

/** KiCad `SPICE_GENERATOR::ItemName`: the device letter first, unless the reference starts with it. */
export const itemName = (letter: string, ref: string) => (ref.toUpperCase().startsWith(letter.toUpperCase()) ? ref : `${letter}${ref}`);

/** The parts of a design by designator (every unit of a multi-unit part together). */
function partsOf(project: Project): Map<string, Part> {
  const parts = new Map<string, Part>();
  for (const doc of Object.values(project.sheets)) {
    for (const sym of doc.symbols) {
      const lib = doc.libSymbols[sym.libId];
      if (lib && lib.power !== "none") continue;
      for (const a of sym.annotations) {
        if (a.reference.startsWith("#")) continue;
        if (!parts.has(a.reference)) {
          const pins = (lib?.pins ?? []).filter((p) => p.bodyStyle === 0 || p.bodyStyle === sym.bodyStyle);
          const seen = new Set<string>();
          parts.set(a.reference, {
            ref: a.reference,
            sym,
            lib,
            pins: pins.filter((p) => !seen.has(p.number) && seen.add(p.number)).map((p) => ({ number: p.number, name: p.name, type: p.type, unit: p.unit })),
          });
        }
      }
    }
  }
  return parts;
}

/** Find a `.subckt NAME pins…` (or `.model NAME`) in library text; case-insensitive like SPICE. */
export function findInLibrary(text: string, name: string): { kind: "subckt"; pins: string[] } | { kind: "model"; type: string } | undefined {
  const lines = text.replace(/\r/g, "").split("\n");
  // Join "+" continuation lines.
  const joined: string[] = [];
  for (const l of lines) {
    if (/^\s*\+/.test(l) && joined.length) joined[joined.length - 1] += ` ${l.replace(/^\s*\+/, "")}`;
    else joined.push(l);
  }
  const want = name.toLowerCase();
  for (const l of joined) {
    const sub = l.match(/^\s*\.subckt\s+(\S+)\s*(.*)$/i);
    if (sub && sub[1]!.toLowerCase() === want) {
      const pins = sub[2]!.replace(/\s(params:|[\w]+\s*=).*/i, "").trim().split(/\s+/).filter(Boolean);
      return { kind: "subckt", pins };
    }
    const mod = l.match(/^\s*\.model\s+(\S+)\s+([A-Za-z]+)/i);
    if (mod && mod[1]!.toLowerCase() === want) return { kind: "model", type: mod[2]!.toUpperCase() };
  }
  return undefined;
}

/** Source line after the nodes (KiCad SPICE_GENERATOR_SOURCE::ItemLine). */
function sourceSpec(type: string, p: Record<string, string>): string {
  // FITTED (kicad-cli 9.0.9 output; the source reads as if empty params are skipped): when ac is
  // set, KiCad writes the unset parameters whose default is zero as 0 (SIN td/theta/phase, PULSE np, …).
  if (p["ac"] !== undefined && p["ac"] !== "") {
    const zeros: Record<string, string[]> = { SIN: ["td", "theta", "phase"], PULSE: ["np"], EXP: ["td1"], AM: ["td", "phasem", "phasec"], SFFM: ["phasem", "phasec"] };
    p = { ...Object.fromEntries((zeros[type.toUpperCase()] ?? []).map((k) => [k, "0"])), ...p };
  }
  const v = (k: string) => (p[k] !== undefined && p[k] !== "" ? (toSpiceValue(p[k]!) ?? p[k]!) : undefined);
  const ac = v("ac") !== undefined ? ` AC ${v("ac")} ${v("ph") ?? ""}`.trimEnd() : "";
  const fn = (name: string, keys: string[]) => {
    const args = keys.map(v).filter((x): x is string => x !== undefined);
    const dc = v("dc") !== undefined ? `DC ${v("dc")} ` : "";
    return `${dc}${name}( ${args.join(" ")} )${ac}`;
  };
  switch (type.toUpperCase()) {
    case "":
    case "DC":
      return `DC ${v("dc") ?? "0"}${ac}`;
    case "SIN":
      return fn("SIN", ["dc", "ampl", "f", "td", "theta", "phase"]);
    case "PULSE":
      return fn("PULSE", ["y1", "y2", "td", "tr", "tf", "tw", "per", "np"]);
    case "EXP":
      return fn("EXP", ["y1", "y2", "td1", "tau1", "td2", "tau2"]);
    case "PWL":
      return `PWL( ${(p["pwl"] ?? "").replace(/[(),]/g, " ").trim().split(/\s+/).map((x) => toSpiceValue(x) ?? x).join(" ")} )${ac}`;
    case "AM":
      return fn("AM", ["vo", "vmo", "vma", "fm", "fc", "td", "phasem", "phasec"]);
    case "SFFM":
      return fn("SFFM", ["vo", "va", "fm", "mdi", "fc", "phasem", "phasec"]);
    default:
      throw new Error(`source type ${type} isn't supported yet`);
  }
}

/** A source's value inferred from its Value field (KiCad InferSimModel): "5", "DC 5", "AC 1", "SIN(0 1 1k)". */
function inferredSource(value: string): string | undefined {
  const t = value.trim();
  if (/^(sin|pulse|exp|pwl|sffm|am|trnoise|trrandom)\s*\(/i.test(t)) return t;
  const p: Record<string, string> = {};
  const rest = t.replace(/^(dc|ac)\s+(\S+)/i, (_m, k: string, x: string) => {
    p[k.toLowerCase()] = x;
    return "";
  }).trim();
  if (rest) {
    if (p["dc"] === undefined && toSpiceValue(rest) !== undefined) p["dc"] = rest;
    else return undefined;
  }
  return sourceSpec("DC", p);
}

/** Build the SPICE deck for a design. */
export function buildSpice(project: Project, opts: SpiceOptions = {}, netlist: NetlistResult = computeNetlist(project)): SpiceNetlist {
  const warnings: string[] = [];
  const nodes: Record<string, string> = {};
  const used = new Map<string, string>();
  for (const net of netlist.nets) {
    let node = spiceNodeName(net.name);
    const key = node.toLowerCase();
    if (used.has(key) && used.get(key) !== net.name) {
      warnings.push(`Nets ${used.get(key)} and ${net.name} have the same SPICE name; the second is called ${node}_2`);
      node = `${node}_2`;
    }
    used.set(node.toLowerCase(), net.name);
    nodes[net.name] = node;
  }
  const pinNet = new Map<string, string>();
  for (const net of netlist.nets) for (const x of net.nodes) pinNet.set(`${x.ref}.${x.pin}`, net.name);

  const parts = partsOf(project);
  const netSize = new Map(netlist.nets.map((n) => [n.name, n.nodes.length]));
  const inert: string[] = [];
  const elements: SpiceElement[] = [];
  const models: string[] = [];
  const includes: string[] = [];
  const missing: MissingModel[] = [];
  const disabled: string[] = [];
  const osdi: string[] = [];
  const pinChecks: ModelPinCheck[] = [];
  const partModels: PartModelUse[] = [];
  const placed: SimPart[] = [];
  /** Parts placed with a functional (XSPICE) entry: their digital ports get nodes after every part is placed (bridges). */
  const functional: { part: Part; el: SpiceElement; subckt: string; ports: Map<string, "in" | "out"> }[] = [];
  /** Parts running firmware (D0526), and the supplies their boards give, added once every part is placed. */
  const firmware: FirmwareUse[] = [];
  /** Parts running Verilog (D0527). */
  const verilog: { use: VerilogUse; el: SpiceElement }[] = [];
  const boards: BoardSupply[] = [];
  /** Motor drivers, added once every part is placed: their current limit follows from a resistor beside them. */
  const later: (() => void)[] = [];
  /** An entry by any of its ids. */
  const entryById = (id: string) => {
    const k = id.trim().toLowerCase();
    return opts.libraryModels?.find((m) => m.doc.id.toLowerCase() === k || `sim-model:${k}` === m.doc.id.toLowerCase() || (m.doc.formerIds ?? []).some((f) => f.toLowerCase() === k || f.toLowerCase() === `sim-model:${k}`) || (!!m.doc.cell && !!m.doc.entry && `${m.doc.cell}:${m.doc.entry}`.toLowerCase() === k));
  };
  const libCache = new Map<string, string | undefined>();
  /** Libraries whose XSPICE use can't run (D0510 review): read as missing, with the reason. */
  const libRisk = new Map<string, string>();
  const readLib = (path: string) => {
    if (!libCache.has(path)) {
      const text = opts.readLibrary?.(path);
      const risk = text === undefined ? undefined : xspiceRisk(text);
      if (risk) libRisk.set(path, risk);
      libCache.set(path, risk ? undefined : text);
    }
    return libCache.get(path);
  };
  const include = (path: string) => {
    if (!includes.includes(path)) includes.push(path);
  };

  for (const part of [...parts.values()].sort((a, b) => pinOrder(a.ref, b.ref))) {
    const { ref, sym, lib } = part;
    const value = opts.values?.[ref] ?? sym.fields["Value"] ?? "";
    const f = simFieldsOf(sym);
    const symPins = [...part.pins].sort((a, b) => pinOrder(a.number, b.number));
    const node = (pin: string) => {
      const net = pinNet.get(`${ref}.${pin}`);
      return net === undefined ? undefined : { net, node: nodes[net]! };
    };
    const binding = project.libraries?.bindings[sym.uuid];
    placed.push({ ref, symbol: sym.uuid, libId: sym.libId, value, fields: sym.fields, ...(binding ? { binding } : {}), pins: symPins.map((p) => ((at) => ({ number: p.number, name: p.name, ...(at ? { node: at.node } : {}) }))(node(p.number))) });
    // Connected pins: on a net with another pin. A part with fewer than two has no electrical role (D0124).
    const wired = (p: { number: string }) => (netSize.get(pinNet.get(`${ref}.${p.number}`) ?? "") ?? 0) > 1;
    const connected = symPins.filter(wired).length;
    const checkPins: CheckPins = (ports, matches, convention = false) => {
      const c = modelPinCheck(ref, ports, matches, symPins, wired, convention);
      if (c) pinChecks.push(c);
    };
    const miss = (why: string) => {
      if (connected < 2) {
        inert.push(ref);
        partModels.push({ ref, symbol: sym.uuid, source: "inert", why: "fewer than two connected pins" });
      } else {
        missing.push({ ref, symbolId: sym.uuid, libId: sym.libId, value, why, suggestions: suggestStandIns(ref, sym.libId, value, symPins.length) });
        partModels.push({ ref, symbol: sym.uuid, source: "missing", why });
      }
    };
    const before = models.length;
    const includesBefore = includes.length;
    const defs = () => models.slice(before);
    /** A part whose lines (or the models it adds) carry its own text out of its line is left out, its models with it (D0124 review). */
    const refused = (lines: string[], extra: string[] = defs()) => {
      const why = unsafeElementLine(lines) ?? extra.map((d) => simFileRisks(d, { pathOk: () => true })[0]?.why).find(Boolean);
      if (!why) return false;
      models.length = before;
      includes.length = includesBefore;
      miss(`it can't be simulated: ${why}`);
      return true;
    };
    // An n-port block's subcircuit (D0212) is kept with its binding and goes inline, not as an .include.
    const bound = f.library === NPORT_MODEL_LIBRARY ? project.libraries?.bindings[sym.uuid]?.parameters["subckt"] : undefined;
    const readLibP = (path: string) => (path === NPORT_MODEL_LIBRARY ? bound : readLib(path));
    const includeP = (path: string) => {
      if (path !== NPORT_MODEL_LIBRARY) include(path);
      else if (bound && !models.includes(bound.trim())) models.push(bound.trim());
    };

    if (f.enable && /^[nf0]/i.test(f.enable)) {
      disabled.push(ref);
      partModels.push({ ref, symbol: sym.uuid, source: "disabled", why: "Sim.Enable is off" });
      continue;
    }
    // Firmware (D0526): the part runs its .hex; it was set on this part on purpose, so it wins over any other model.
    const hexName = sym.fields[FIRMWARE_FIELD]?.trim();
    if (hexName) {
      // A pin with only a label counts as connected: the test's own lines may drive that net.
      const named = (p: { number: string }) => wired(p) || !(pinNet.get(`${ref}.${p.number}`) ?? "unconnected-").startsWith("unconnected-");
      const fw = firmwareElement(part, hexName, value, opts.readFirmware, named, node, new Set(firmware.map((x) => x.key)));
      if (typeof fw === "string") miss(fw);
      else if (!refused(fw.elements.flatMap((e) => e.lines), [])) {
        models.push(fw.text);
        elements.push(...fw.elements);
        firmware.push(fw.use);
        boards.push(...fw.supplies);
        warnings.push(...fw.warnings);
        partModels.push({ ref, symbol: sym.uuid, source: "firmware", model: `${fw.use.file} on ${FIRMWARE_CHIPS[fw.use.chip]}`, hash: fw.use.hash, why: `its ${FIRMWARE_FIELD} field` });
      }
      continue;
    }
    // Verilog (D0527): set on this part on purpose too, so it wins over any other model.
    const vName = sym.fields[VERILOG_FIELD]?.trim();
    if (vName) {
      const named = (p: { number: string }) => wired(p) || !(pinNet.get(`${ref}.${p.number}`) ?? "unconnected-").startsWith("unconnected-");
      const v = verilogElement(part, vName, value, opts.readVerilog, named, node, new Set(verilog.map((x) => x.use.key)));
      if (typeof v === "string") miss(v);
      else {
        elements.push(v.el);
        functional.push({ part, el: v.el, subckt: "", ports: v.ports });
        verilog.push({ use: v.use, el: v.el });
        warnings.push(...v.warnings);
        partModels.push({ ref, symbol: sym.uuid, source: "verilog", model: `${vName}, module ${v.use.module}`, hash: v.use.hash, why: `its ${VERILOG_FIELD} field` });
      }
      continue;
    }
    // An entry chosen for this part (Q0020: a config's rule, g9), else none.
    const chosenId = !f.device && !f.library ? (opts.entries?.[sym.uuid] ?? opts.entries?.[ref]) : undefined;
    const chosen = chosenId ? entryById(chosenId) : undefined;
    if (chosenId && !chosen) {
      miss(`the model entry ${chosenId} chosen for it isn't in the knowledge base`);
      continue;
    }
    // A stand-in on this part (Zhinu.Sim.* fields, D0124) is used unless it has KiCad Sim.* fields, which win.
    let assigned = chosen ? undefined : (opts.standIns?.[sym.uuid] ?? (!f.device && !f.library ? standInOfFields(sym) : undefined));
    // Zhinü's own automatic stand-in steps aside for a usable library model of the part (a person's or agent's choice doesn't).
    if (assigned && !opts.standIns?.[sym.uuid] && assigned.why === AUTO_STAND_IN_NOTE && opts.libraryModels?.length && modelForPart(opts.libraryModels, sym.libId, value, sym.fields)) assigned = undefined;
    if (assigned) {
      try {
        const els = standInElements(part, assigned, node, models).map((e) => ({ ...e, defs: defs() }));
        if (refused(els.flatMap((e) => e.lines))) continue;
        elements.push(...els);
        partModels.push({ ref, symbol: sym.uuid, source: "stand-in", model: assigned.standIn, hash: fnv1a64([...els.flatMap((e) => e.lines), ...defs()].join("\n")), fallback: true, why: assigned.why ?? "a stand-in" });
      } catch (e) {
        miss(`stand-in ${assigned.standIn}: ${(e as Error).message}`);
      }
      continue;
    }
    // No Sim.* fields: a validated default model from the model library (D0122).
    const picked = sym.fields[LIBRARY_MODEL_FIELD]?.trim();
    const pickedModel = picked ? entryById(picked) : undefined;
    // A config's chosen entry wins over a stale field (D0510 review): the field is only read when nothing was chosen.
    if (picked && !f.device && !f.library && !pickedModel && !chosen) {
      miss(`its library model ${picked} isn't in the model library`);
      continue;
    }
    const lm = !f.device && !f.library ? (chosen ?? pickedModel ?? (opts.libraryModels?.length ? modelForPart(opts.libraryModels, sym.libId, value, sym.fields) : undefined)) : undefined;
    if (lm) {
      const match = modelPinMatch(lm.doc, symPins);
      const pins = connect(ref, lm.doc.ports, match.map((m) => m.pin), node);
      checkPins(lm.doc.ports, match);
      const name = itemName("X", ref);
      const deck = modelDeckText(lm);
      // Every entry's deck is checked here, whatever its language says (D0510 review): an entry on disk may not have
      // been written through sim_model_write. XSPICE: only ngspice's built-in code models, no file paths.
      const xs = lm.doc.form === "verilog-a" ? xspiceRisk(deck) : unsafeSpice(deck);
      if (xs) {
        miss(`its model ${lm.doc.id} can't run: ${xs}`);
        continue;
      }
      if (!models.includes(deck)) models.push(deck);
      if (lm.doc.form === "verilog-a" && !osdi.includes(lm.doc.name)) osdi.push(lm.doc.name);
      const el: SpiceElement = {
        ref, symbolId: sym.uuid, name, source: "library",
        model: `library: ${lm.doc.part.mpn} (${lm.doc.form}${lm.doc.level === "functional" ? ", functional" : ""}, ${reviewLevel(lm)})`,
        pins, lines: [`${name} ${pins.map((p) => p.node).join(" ")} ${lm.doc.name}`],
        library: { id: lm.doc.id, form: lm.doc.form, verification: reviewLevel(lm) },
        defs: [deck],
      };
      if (refused(el.lines, [])) continue;
      elements.push(el);
      const dports = lm.doc.language === "xspice" ? subcktDigitalPorts(deck, lm.doc.name) : undefined;
      if (dports?.size) functional.push({ part, el, subckt: lm.doc.name, ports: dports });
      const how = chosen ? "chosen for this part" : pickedModel ? `picked in its ${LIBRARY_MODEL_FIELD} field` : undefined;
      partModels.push({
        ref, symbol: sym.uuid, source: "entry", id: lm.doc.id, ...(lm.doc.cell ? { cell: lm.doc.cell } : {}), ...(lm.doc.entry ? { entry: lm.doc.entry } : {}), ...(lm.doc.level ? { level: lm.doc.level } : {}),
        model: `${lm.doc.form} ${lm.doc.name}`, hash: docHash(lm), verification: reviewLevel(lm),
        // A deliberate choice is said as such, never called a fallback (D0510 review).
        ...(chosen ? { via: "config" as const } : pickedModel ? { via: "field" as const } : !lm.doc.default ? { fallback: true } : {}), ...(how ? { why: how } : !lm.doc.cell ? { why: "from the old common/sim-models/ (not migrated yet)" } : {}),
      });
      continue;
    }
    // A DC motor from its numbers, and a motor driver from its data sheet (Q0150), the same as in the live run.
    const bare = !f.device && !f.library, sheet = bare ? driverOf(sym.libId, value) : undefined, legs = sheet && driverPins(sheet, symPins);
    const own = (name: string, pins: SpiceElement["pins"], def: string, model: string, why: string) => {
      models.push(def);
      const lines = [`${name} ${pins.map((x) => x.node).join(" ")} ${/^\.subckt (\S+)/.exec(def)![1]}`];
      elements.push({ ref, symbolId: sym.uuid, name, source: "inferred", model, pins, lines, defs: [def], motor: true });
      partModels.push({ ref, symbol: sym.uuid, source: "kicad-fields", model, hash: fnv1a64([...lines, def].join("\n")), why });
    };
    const word = `${ref.replace(/[^A-Za-z0-9_]/g, "_")}_${sym.uuid.replace(/[^A-Za-z0-9]/g, "").slice(0, 8)}`;
    const motor = () => { const { data, wrong } = motorData(sym.fields), c = motorConstants(data); return "why" in c ? { why: [c.why, ...wrong].join("; ") } : c; };
    if (bare && connected > 1 && isDcMotor(sym, symPins.length)) {
      const c = motor();
      if ("why" in c) miss(c.why);
      else own(itemName("X", ref), motorPins(symPins)!.map((pin, i) => ({ pin, port: i ? "-" : "+", node: node(pin)?.node ?? `NC-${ref}-${i + 1}`, ...(node(pin) ? { net: node(pin)!.net } : {}) })).concat({ pin: "", port: MOTOR_SPEED, node: `rpm_${word}` }), motorSubckt(`QIXI_MOTOR_${word}`, c.is), "DC motor, from its numbers", "its data sheet's numbers in its fields (Q0150)");
      continue;
    }
    if (sheet && legs && connected > 1) {
      later.push(() => {
        const on = (r: string) => { const p = (legs[r] ?? []).find((x) => node(x) && wired({ number: x })); return p === undefined ? undefined : { pin: p, ...node(p)! }; };
        const nets: Record<string, string> = {}, gnd = on("gnd");
        for (const r of Object.keys(legs)) { const x = on(r); if (x) nets[r] = x.node; }
        const ohms = (n: string) => { let s = 0; for (const e of elements) for (const l of e.lines) { const [name, a, b, r] = l.trim().split(/\s+/), v = /^R/i.test(name ?? "") ? spiceToNumber(r ?? "") : NaN; if (v > 0 && ((a === n && b === gnd?.node) || (b === n && a === gnd?.node))) s += 1 / v; } return s ? 1 / s : undefined; };
        const has = { sleep: !!legs["sleep"], sense: Object.keys(legs).some((r) => r.endsWith("sense")) };
        const limits = driverLimits(sheet, nets, ohms, sym.fields[DRIVER_LIMIT]?.trim() ? readFigure("stall", sym.fields[DRIVER_LIMIT]!)?.value : undefined);
        const from = elements.find((e) => /^V/i.test(e.lines[0] ?? "") && e.pins[0]?.node === nets["vm"] && e.pins[1]?.node === gnd?.node)?.lines[0]!.trim().split(/\s+/), volts = from && spiceToNumber((/^dc$/i.test(from[3] ?? "") ? from[4] : from[3]) ?? "");
        const trouble = volts === undefined || !Number.isFinite(volts) ? undefined : supplyTrouble(sheet, volts);
        if (trouble) warnings.push(`${ref}: ${trouble}.`);
        let nc = 1;
        // Awake where its symbol has no sleep pin: held at its supply. A board's sense pins are its ground.
        const pins = driverPorts(sheet).map((port) => {
          const x = on(port), as = !x && port === "sleep" && !has.sleep ? on("vm") : !x && port.endsWith("sense") && !has.sense ? gnd : undefined;
          return x ? { pin: x.pin, port, node: x.node, net: x.net } : { pin: legs[port]?.[0] ?? "", port, node: as?.node ?? `NC-${ref}-${nc++}` };
        });
        own(itemName("X", ref), pins, driverSubckt(`QIXI_DRIVER_${word}`, { model: sheet.id, pins: nets, has, limits }), `${sheet.id}, from its data sheet`, `${sheet.source} (Q0150)`);
      });
      continue;
    }
    // A generic switch, controlled source, battery or fuse with no Sim fields (D0511): its lines from its inputs.
    const gb = !f.device && !f.library ? project.libraries?.bindings[sym.uuid] : undefined;
    const gen = gb?.library === "generic" ? genericSimElement({ ref, binding: gb, fields: { ...sym.fields, ...(opts.values?.[ref] !== undefined ? { Value: value } : {}) }, node: (pin) => node(pin)?.node, toSpiceValue }, spiceNumber, parseValue) : undefined;
    if (typeof gen === "string") {
      miss(gen);
      continue;
    }
    if (gen) {
      if (refused(gen.lines, gen.defs)) continue;
      for (const d of gen.defs) if (!models.includes(d)) models.push(d);
      const pins = gen.pins.map((x) => ({ ...x, ...(pinNet.has(`${ref}.${x.pin}`) ? { net: pinNet.get(`${ref}.${x.pin}`)! } : {}) }));
      elements.push({ ref, symbolId: sym.uuid, name: gen.name, source: "inferred", model: gen.model, pins, lines: gen.lines, defs: gen.defs });
      partModels.push({ ref, symbol: sym.uuid, source: "kicad-fields", model: gen.model, hash: fnv1a64([...gen.lines, ...gen.defs].join("\n")), why: `the generic ${gb!.cell}'s inputs (no Sim fields needed, D0511)` });
      continue;
    }
    try {
      const el = fieldElement(part, f, value, symPins, node, models, includeP, readLibP, opts.values?.[ref] !== undefined, checkPins);
      if (typeof el === "string") {
        const risky = [...libRisk].find(([p]) => el.includes(p));
        // Nothing else models it, and it has some of a motor's numbers: which are missing (Q0150).
        const m = bare && maybeMotor(sym, symPins.length) && !suggestStandIns(ref, sym.libId, value, 2).length ? motor() : undefined;
        miss(risky ? `its model library ${risky[0]} can't run: ${risky[1]}` : m && "why" in m ? m.why : el);
      }
      else if (refused([...el.lines, ...(f.library ? [`.include "${f.library}"`] : [])])) continue;
      else {
        const d = [...defs(), ...includes.filter((x) => f.library === x).map((x) => `.include "${x}"${f.name ? `   (${f.name})` : ""}`)];
        elements.push({ ...el, defs: d });
        partModels.push({ ref, symbol: sym.uuid, source: "kicad-fields", model: el.model, hash: fnv1a64([...el.lines, ...d, ...(f.library ? [readLibP(f.library) ?? ""] : [])].join("\n")) });
      }
    } catch (e) {
      miss((e as Error).message);
    }
  }

  for (const f of later) f();

  // An Uno powers its own +5V and 3V3 (from USB) unless the design or the test already puts a source there (D0526).
  for (const b of boards) {
    const n = b.node.toLowerCase();
    const has = opts.dcSources?.[n] ?? elements.flatMap((e) => e.lines).find((l) => /^V\S*\s/i.test(l) && l.split(/\s+/).slice(1, 3).some((x) => x.toLowerCase() === n));
    if (!has) elements.push({ ref: b.ref, symbolId: b.symbol, name: b.name, source: "fields", model: b.what, pins: [{ pin: b.pin, port: "+", node: b.node, net: b.net }, { pin: "", port: "-", node: b.gnd }], lines: [`${b.name} ${b.node} ${b.gnd} DC ${b.volts}`] });
  }
  // Digital ports of functional parts (D0510, D0130 step 5): a net only digital ports use stays digital; where one
  // meets anything analog, Zhinü adds a bridge with levels from the part's logic family and its supply.
  const { lines: bridgeLines, bridges } = functional.length ? placeBridges(functional, elements, opts.dcSources ?? {}, warnings) : { lines: [], bridges: [] };
  // Verilog parts (D0527): their pins' digital nodes are known now; one `d_cosim` line runs them all.
  for (const { use, el } of verilog) {
    use.bits = use.bits.map((b) => {
      const node = b.node ? el.pins.find((p) => p.pin === b.pin && p.port === b.label)?.node : undefined;
      return node ? { ...b, node } : b;
    });
    el.lines = [`* ${use.ref}: Verilog ${use.file}, module ${use.module} (${use.hash.slice(0, 16)}), in ${VERILOG_ELEMENT}`];
  }
  const uses = verilog.map((v) => v.use);
  const vLine = uses.length ? verilogLine(uses) : undefined;
  if (vLine) verilog.at(-1)!.el.lines.push("* Only Qixi runs this line: it adds the model when it has checked the Verilog (D0527)", vLine);
  // The checks below read `A` lines by their model, which this one doesn't have here: stand-ins say that its nodes are digital.
  const wires = verilogWires(uses);
  const digitalStandIn = [".model zhinu_vd d_buffer", ...[...new Set([...wires.ins, ...wires.outs])].map((n, i) => `Azhinu_vd${i} ${n} zhinu_vd_${i} zhinu_vd`)];
  const checked = (b: string[]) => (vLine ? b.flatMap((l) => (l === vLine ? digitalStandIn : [l])) : b);
  for (const c of pinChecks) warnings.push(c.text);
  const sheet = sheetDirectives(project);
  const analyses = sheet.analyses;
  // Directives on the sheets are SPICE text too (D0510 review): a `.model` of a refused code model or one reading a
  // path is left out, with a warning. Checked whole, so a `.model` continued on `+` lines is seen as ngspice joins it.
  const directiveRisk = sheet.directives.length ? xspiceRisk(sheet.directives.join("\n")) : undefined;
  const directives = directiveRisk ? sheet.directives.filter((_d, i, all) => !xspiceRisk(statementAt(all, i))) : sheet.directives;
  if (directiveRisk) warnings.push(`A directive on the sheet was left out: ${directiveRisk}`);
  if (!Object.values(nodes).some(isGroundNode)) warnings.push("No ground: ngspice needs a net called GND (or 0). Add a GND symbol.");
  if (!elements.length) warnings.push("Nothing to simulate: no part has a model.");
  const includePath = opts.includePath ?? ((p: string) => p);
  const body = [
    ...includes.map((p) => `.include "${includePath(p)}"`),
    ...models,
    ...directives,
    ...elements.flatMap((e) => e.lines),
    ...bridgeLines,
  ];
  const ties = opts.noTies ? [] : dcTies(checked(body), elements, nodes, [...libCache.values()].filter((t): t is string => !!t));
  for (const t of ties) {
    const what = t.nets.length ? `${t.nets.join(", ")} ${t.nets.length > 1 ? "have" : "has"} no DC path to ground (only ${t.pins.join(", ")} ${t.pins.length === 1 ? "connects" : "connect"} to ${t.nets.length > 1 ? "them" : "it"})` : `${t.pins.join(", ")} ${t.pins.length === 1 ? "isn't" : "aren't"} connected, and the model has no DC path to ground there`;
    warnings.push(`${what}. Zhinü tied it to ground through ${t.ohms}Ω (${t.element}, only in the simulation, not in your design) so the operating point can be solved.`);
  }
  const tieLines = ties.length ? ["* Added by Zhinü: nodes with no DC path to ground, tied through a large resistor so ngspice can solve them (not in the design)", ...ties.map((t) => `${t.element} ${t.node} 0 ${t.ohms}`)] : [];
  const circuit = [`* ${CIRCUIT_HEADER}`, ...body, ...tieLines, ""].join("\n");
  const netOfNode = new Map(Object.entries(nodes).map(([net, node]) => [node.toLowerCase(), net]));
  const loops = voltageLoops(["* deck", ...checked(body)].join("\n")).map((l) => {
    const els = l.elements.map((name) => elements.find((e) => e.name.toLowerCase() === name.toLowerCase())).filter((e): e is SpiceElement => !!e);
    const parts = [...new Set(els.map((e) => e.ref))];
    const nets = l.nodes.map((n) => (n === "0" ? "GND" : (netOfNode.get(n) ?? n)));
    const who = els.map((e) => `${e.ref} (${e.source === "stand-in" ? e.model : e.model.replace(/^([VL]) /, (_m, k: string) => (k === "V" ? "source " : "inductor "))})`).join(" and ");
    return { elements: l.elements, parts, nets, text: `${who} both set the voltage between ${nets.join(" and ")} (a loop of voltage sources${els.some((e) => e.name[0]!.toUpperCase() === "L") ? " or inductors, which are shorts at DC" : ""}): ngspice can't solve that. Remove one of them${els.some((e) => e.source === "stand-in") ? ", e.g. the stand-in (Model on its info card)" : ""}.` };
  });
  for (const l of loops) warnings.push(l.text);
  // Digital nodes (D0510): the deck's own and its libraries' XSPICE parts, named by their net where they have one.
  const libTexts = [...libCache.values()].filter((t): t is string => !!t);
  const dnodes = [...digitalNodes(["* deck", ...checked(body)].join("\n"), libTexts)].filter((x) => !x.startsWith("zhinu_vd_")).sort();
  const digital = dnodes.map((node) => ({ node, name: `D(${digitalNetOf(node, netOfNode, bridges)})` }));
  const nameLines = digital.length ? ["* Zhinü: digital nodes and their names (D0510)", ...digital.map((d) => `* zhinu-digital ${d.node} ${d.name.replace(/\s+/g, "_")}`)] : [];
  const title = (opts.title ?? "KiCad schematic").replace(/[\r\n`]+/g, " ");
  const text = [`.title ${title}`, ...body, ...tieLines, ...nameLines, ".end", ""].join("\n");
  // The finished deck, checked as a sim file an agent wrote (D0124 review, batch 33): nothing in it may reach outside.
  // Its own .include lines (Sim.Library, resolved by the host) and the sheet's are the design's; anything else isn't.
  const ownIncludes = new Set([...includes.map(includePath), ...directives.map(includePathOf).filter((p): p is string => p !== undefined)]);
  const risks = simFileRisks(text, { pathOk: (p) => ownIncludes.has(p) });
  for (const b of bridges) {
    const u = partModels.find((m) => m.ref === b.ref);
    if (u && !/bridges/.test(u.why ?? "")) u.why = `${u.why ? `${u.why}; ` : ""}${u.source === "verilog" ? "" : "functional (XSPICE), "}bridges: ${bridges.filter((x) => x.ref === b.ref).map((x) => `${x.pin} ${x.dir} ${x.family}`).join(", ")}`;
  }
  return { text, hash: fnv1a64(text), designHash: designHash(project, netlist), elements, nodes, includes, missing, disabled, sheetAnalyses: analyses, warnings, pinChecks, partModels, placed, osdi, inert, ties, circuit: circuit.replace(/\n$/, `\n${nameLines.map((l) => `${l}\n`).join("")}`), loops, digital, bridges, xspice: [body.join("\n"), ...libTexts].some((t) => /^[^\S\r\n\u2028\u2029]*a\S*\s/im.test(t)), firmware, verilog: uses, risks };
}

interface BoardSupply { ref: string; symbol: string; name: string; node: string; net: string; gnd: string; pin: string; volts: number; what: string }

/** A part with a firmware field (D0526) as elements and its chip's subcircuit, or why it can't run. */
function firmwareElement(part: Part, file: string, value: string, read: SpiceOptions["readFirmware"], wired: (p: { number: string }) => boolean, node: NodeOf, taken: Set<string>): string | { elements: SpiceElement[]; text: string; use: FirmwareUse; supplies: BoardSupply[]; warnings: string[] } {
  const { ref, sym } = part;
  const fp = firmwarePins([sym.libId.split(":").pop(), value, part.lib?.fields["Value"]], part.pins);
  if (!fp) return `its firmware ${file} runs only on an Arduino Uno or Nano, or an ATmega328P (known by the symbol's name and pin names)`;
  if (!firmwareNameOk(file)) return `its firmware field isn't a .hex file's name (${file.slice(0, 80)})`;
  if (!read) return "firmware runs only for parts on the open cell's own schematic, not inside a cell it places";
  const text = read(file);
  if (text === undefined) return `its firmware ${file} isn't in the cell (views/simulation/firmware/)`;
  try {
    parseIntelHex(text);
  } catch (e) {
    return `its firmware ${file} can't run: ${(e as Error).message}`;
  }
  const hash = firmwareHash(text);
  // Two references can give one key ("U-1" and "U_1"): each part keeps its own files and code.
  const plain = firmwareKey(ref);
  let key = plain;
  for (let i = 2; taken.has(key); i++) key = `${plain}_${i}`;
  const at = (role: string) => (fp.roles.get(role) ?? []).filter((number) => wired({ number })).map((pin) => ({ pin, ...node(pin)! }));
  const gnd = at("gnd")[0];
  if (!gnd) return "its GND isn't connected";
  const vcc = at("vcc")[0];
  if (!vcc && fp.chip === "atmega328p") return "its VCC isn't connected";
  const warnings: string[] = [];
  const io = [...fp.roles.keys()].filter((r) => /^p[bcd]\d$|^adc[67]$/.test(r) && at(r).length).sort();
  // The crystal's pins and the reset pin aren't I/O here.
  const usable = fp.chip === "atmega328p" ? io.filter((r) => r !== "pb6" && r !== "pb7" && r !== "pc6") : io;
  const avcc = at("avcc")[0];
  if (fp.chip === "atmega328p" && !avcc) warnings.push(`${ref}: AVCC isn't connected; the simulation takes it as VCC (the datasheet asks for it to be connected, also when the ADC isn't used).`);
  if (at("vin").length) warnings.push(`${ref}: the board's regulator from VIN isn't simulated; its +5V is taken as 5 V from USB unless something else drives it.`);
  const aref = at("aref")[0];
  const sub = firmwareSubckt(key, usable.map((role) => ({ role, name: fp.names.get(role)! })), { avcc: !!avcc, aref: !!aref }, `${FIRMWARE_CHIPS[fp.chip]} running ${file} (${hash})`);
  const el = itemName("X", ref);
  const supplies: BoardSupply[] = [];
  const own = `zhinu_${key}_5v`;
  const supply = (role: string, volts: number, what: string) => {
    const s = at(role)[0];
    if (s && !isGroundNode(s.node)) supplies.push({ ref, symbol: sym.uuid, name: `V${key}_${role}`, node: s.node, net: s.net, gnd: gnd.node, pin: s.pin, volts, what });
  };
  const extra: SpiceElement[] = [];
  const src = (name: string, plus: string, minus: string, volts: number, what: string) => extra.push({ ref, symbolId: sym.uuid, name, source: "fields", model: what, pins: [{ pin: "", port: "+", node: plus }, { pin: "", port: "-", node: minus }], lines: [`${name} ${plus} ${minus} DC ${volts}`] });
  if (fp.chip !== "atmega328p") {
    if (vcc) supply("vcc", 5, "the board's +5V, from USB");
    else src(`V${key}_vcc`, own, gnd.node, 5, "the board's +5V, from USB");
    supply("v3v3", 3.3, "the board's 3V3");
    if (at("ioref")[0] && at("ioref")[0]!.node !== vcc?.node) supply("ioref", 5, "the board's IOREF (+5V)");
  }
  // One function on several pins (three GNDs, A4 twice): joined in the chip, so joined here when they are on different nets.
  for (const [role, pins] of fp.roles) {
    if (pins.length < 2 || !(role === "gnd" || role === "vcc" || usable.includes(role))) continue;
    const on = at(role);
    const seen = new Set([on[0]?.node]);
    on.slice(1).forEach((o, i) => {
      if (seen.has(o.node)) return;
      seen.add(o.node);
      src(`V${key}_${role}${i + 2}`, o.node, on[0]!.node, 0, `${fp.names.get(role)}'s pins, joined on the part`);
    });
  }
  const pins = sub.ports.map((role) => {
    const o = role === "vcc" ? (vcc ?? { pin: "", node: own, net: undefined }) : at(role)[0]!;
    return { pin: o.pin, port: fp.names.get(role) ?? role, node: o.node, ...(o.net ? { net: o.net } : {}) };
  });
  const main: SpiceElement = { ref, symbolId: sym.uuid, name: el, source: "fields", model: `firmware ${file} on ${FIRMWARE_CHIPS[fp.chip]}`, pins, lines: [`${el} ${pins.map((p) => p.node).join(" ")} ${sub.name}`], defs: [sub.text] };
  const use: FirmwareUse = {
    ref, symbol: sym.uuid, chip: fp.chip, file, hash, key, layout: sub.layout, vcc: vcc?.node ?? own, gnd: gnd.node,
    meters: sub.meters.map((m) => ({ name: fp.names.get(m.role)!, vector: `v.${el.toLowerCase()}.${m.element}`, node: at(m.role)[0]!.node, net: at(m.role)[0]!.net })),
  };
  return { elements: [main, ...extra], text: sub.text, use, supplies, warnings };
}

const V_GROUND = /^(gnd|vss|vee|dgnd|agnd|gndio|gndint)\d*$/i;

/** What a part's Verilog field gives: its module with each port on a pin, for the card too. A string says why it can't. */
export function verilogOnPins(file: string, text: string, value: string, fields: Record<string, string>, pins: { number: string; name: string }[]): string | { module: VerilogModule; matches: VerilogPinMatch[]; problems: string[] } {
  const m = chooseModule(text, parseVerilog(text), fields[VERILOG_MODULE_FIELD]?.trim() || undefined, [file.replace(/\.[^.]*$/, ""), value]);
  if (typeof m === "string") return `its Verilog ${file} ${m}`;
  if (m.error) return `module ${m.name} of its Verilog ${file} can't be read: ${m.error}`;
  if (!m.ports.length) return `module ${m.name} of its Verilog ${file} has no ports, so nothing to connect`;
  return { module: m, ...matchVerilogPins(m, [...pins].sort((a, b) => pinOrder(a.number, b.number)), parseVerilogPins(fields[VERILOG_PINS_FIELD])) };
}

/** A part with a Verilog field (D0527) as an element whose ports are digital, or why it can't run. */
function verilogElement(part: Part, file: string, value: string, read: SpiceOptions["readVerilog"], wired: (p: { number: string }) => boolean, node: NodeOf, taken: Set<string>): string | { el: SpiceElement; use: VerilogUse; ports: Map<string, "in" | "out">; warnings: string[] } {
  const { ref, sym } = part;
  if (!verilogMainOk(file)) return `its Verilog field isn't a .v or .sv file's name (${file.slice(0, 80)})`;
  if (!read) return "Verilog runs only for parts on the open cell's own schematic, not inside a cell it places";
  const src = read(file);
  if (typeof src === "string") return `its Verilog ${file} can't run: ${src}`;
  const got = verilogOnPins(file, src.text, value, sym.fields, part.pins);
  if (typeof got === "string") return got;
  const { module, matches, problems } = got;
  if (problems.length) return problems.join("; ");
  const both = matches.filter((m) => m.dir === "inout" && m.pin);
  if (both.length) return `port${both.length > 1 ? "s" : ""} ${both.map((m) => m.label).join(", ")} of module ${module.name} go${both.length > 1 ? "" : "es"} both ways (inout), which isn't simulated yet: use an input and an output`;
  // SPICE doesn't tell capitals apart, Verilog does.
  const same = matches.find((m, i) => matches.findIndex((o) => o.label.toLowerCase() === m.label.toLowerCase()) !== i);
  if (same) return `module ${module.name} has two ports that differ only in capitals (${same.label}): rename one`;
  const warnings: string[] = [];
  const bits: VerilogUse["bits"] = matches.map((m) => {
    const at = m.pin ? node(m.pin) : undefined;
    // An input nobody drives is left floating in the Verilog; an output is kept, so it can be seen.
    return at && (m.dir === "output" || wired({ number: m.pin! })) ? { ...m, node: at.node, net: at.net } : m;
  });
  if (!bits.some((b) => b.node)) return `no port of module ${module.name} (${module.ports.map((p) => p.name).join(", ")}) is on a pin by name: put them on pins on its card`;
  const open = bits.filter((b) => b.dir === "input" && !b.node);
  if (open.length) warnings.push(`${ref}: ${open.map((b) => b.label).join(", ")} of its Verilog ${open.length > 1 ? "are inputs" : "is an input"} on no connected pin, so ${open.length > 1 ? "they float" : "it floats"} (z), and what depends on ${open.length > 1 ? "them" : "it"} becomes unknown (x).`);
  const nowhere = bits.filter((b) => b.dir === "output" && !b.pin);
  if (nowhere.length) warnings.push(`${ref}: ${nowhere.map((b) => b.label).join(", ")} of its Verilog ${nowhere.length > 1 ? "are outputs" : "is an output"} on no pin.`);
  // Supplies: only for the pins' logic levels (placeBridges reads the DC source on VCC, less the one on GND).
  const used = new Set(bits.map((b) => b.pin));
  const rest = part.pins.filter((p) => !used.has(p.number) && wired(p));
  const power = rest.filter((p) => p.type === "power_in" || SUPPLY_PORT.test(p.name) || V_GROUND.test(p.name));
  const gnd = power.find((p) => V_GROUND.test(p.name) || isGroundNode(node(p.number)!.node));
  const plus = power.filter((p) => !V_GROUND.test(p.name) && !isGroundNode(node(p.number)!.node)).sort((a, b) => Number(/IO/i.test(b.name)) - Number(/IO/i.test(a.name)))[0];
  const left = rest.filter((p) => !power.includes(p) && p.type !== "passive" && p.type !== "no_connect" && p.type !== "free");
  if (left.length) warnings.push(`${ref}: connected pin${left.length > 1 ? "s" : ""} ${left.map((p) => (p.name && p.name !== "~" ? `${p.number} (${p.name})` : p.number)).join(", ")} ${left.length > 1 ? "have" : "has"} no port in module ${module.name}, so nothing in the simulation drives or reads ${left.length > 1 ? "them" : "it"} for this part.`);
  const pinOf = (p: { number: string }, port: string) => ({ pin: p.number, port, ...node(p.number)! });
  const pins = [...bits.filter((b) => b.node).map((b) => ({ pin: b.pin!, port: b.label, node: b.node!, net: b.net! })), ...(plus && !bits.some((b) => SUPPLY_PORT.test(b.label)) ? [pinOf(plus, "VCC")] : []), ...(gnd && !bits.some((b) => GROUND_PORT.test(b.label)) ? [pinOf(gnd, "GND")] : [])];
  // Two references can give one key ("U-1" and "U_1"): each part is its own instance.
  const plain = verilogKey(ref);
  let key = plain;
  for (let i = 2; taken.has(key); i++) key = `${plain}_${i}`;
  const el: SpiceElement = { ref, symbolId: sym.uuid, name: itemName("X", ref), source: "fields", model: `Verilog ${file}, module ${module.name}`, pins, lines: [] };
  return { el, warnings, ports: new Map(bits.filter((b) => b.node).map((b) => [b.label.toLowerCase(), b.dir === "input" ? "in" : "out"])), use: { ref, symbol: sym.uuid, file, module: module.name, hash: src.hash, key, ports: module.ports, bits } };
}

/** A digital node's net, for its name: the net itself, the analog net a bridge reads, or the part pin a bridge drives from. */
function digitalNetOf(node: string, netOfNode: Map<string, string>, bridges: BridgeUse[]): string {
  const own = netOfNode.get(node);
  if (own) return own;
  const b = bridges.find((x) => x.digitalNode.toLowerCase() === node);
  if (b) return b.dir === "adc" ? b.net : `${b.ref}.${b.pin}`;
  return node;
}

/** DC sources in SPICE text (a test file's lines, D0510): `V… <node> 0 [DC] <value>`, lower-case node → volts. */
export function dcSourcesIn(text: string): Record<string, { volts: number; source: string }> {
  const out: Record<string, { volts: number; source: string }> = {};
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const m = raw.trim().match(/^(V\S*)\s+(\S+)\s+(\S+)\s+(?:DC\s+)?([-+]?[\d.]+(?:e[-+]?\d+)?[a-z]*)(\s|$)/i);
    if (!m) continue;
    const v = parseValue(m[4]!);
    if (v === undefined) continue;
    const g = (x: string) => x === "0" || x.toLowerCase() === "gnd";
    if (g(m[3]!) && !g(m[2]!)) out[m[2]!.toLowerCase()] ??= { volts: v, source: m[1]! };
    else if (g(m[2]!) && !g(m[3]!)) out[m[3]!.toLowerCase()] ??= { volts: -v, source: m[1]! };
  }
  return out;
}

/** The DC voltage of a source straight between a node and ground in these elements (V lines), if any. */
function dcVoltageOn(node: string, elements: SpiceElement[]): { volts: number; source: string } | undefined {
  const n = node.toLowerCase();
  for (const e of elements) {
    for (const l of e.lines) {
      const m = l.match(/^(V\S*)\s+(\S+)\s+(\S+)\s+(?:DC\s+)?([-+]?[\d.]+(?:e[-+]?\d+)?[a-z]*)\s*$/i);
      if (!m) continue;
      const a = m[2]!.toLowerCase();
      const b = m[3]!.toLowerCase();
      const g = (x: string) => x === "0" || x === "gnd";
      const v = parseValue(m[4]!);
      if (v === undefined) continue;
      if (a === n && g(b)) return { volts: v, source: e.ref };
      if (b === n && g(a)) return { volts: -v, source: e.ref };
    }
  }
  return undefined;
}

const SUPPLY_PORT = /^(vdd|vcc|v\+|vp|vpos|pwr)$/i;
const GROUND_PORT = /^(vss|gnd|v-|vn|vneg|vee)$/i;

/**
 * Bridges for functional parts' digital ports (D0510; D0130 step 5). For every digital port's net: only digital ports
 * on it → it stays a digital node, no bridge; anything analog on it → an input reads it through one `adc_bridge` per
 * net and level set, an output drives it through its own `dac_bridge`. Levels: the part's logic family (its
 * Zhinu.Logic.Family field, else its Value / MPN / symbol name) at its supply (the DC source on its VDD-like pin's net);
 * with no family, the FITTED default (CMOS at the supply, 30 / 70 %), with no supply source the family's nominal
 * supply, each said in the bridge's `used` and in a warning. Sets each functional element's line.
 */
function placeBridges(functional: { part: Part; el: SpiceElement; subckt: string; ports: Map<string, "in" | "out"> }[], elements: SpiceElement[], extra: Record<string, { volts: number; source: string }>, warnings: string[]): { lines: string[]; bridges: BridgeUse[] } {
  const dcOn = (node: string) => dcVoltageOn(node, elements) ?? extra[node.toLowerCase()];
  // Who uses each node: digital ports of functional parts, and everything else (analog).
  const digitalUse = new Map<string, number>();
  const analogUse = new Set<string>();
  const isDigitalPort = (f: (typeof functional)[number], port: string) => f.ports.has(port.toLowerCase());
  for (const e of elements) {
    const f = functional.find((x) => x.el === e);
    for (const p of e.pins) {
      const n = p.node.toLowerCase();
      if (f && isDigitalPort(f, p.port)) digitalUse.set(n, (digitalUse.get(n) ?? 0) + 1);
      else analogUse.add(n);
    }
  }
  const lines: string[] = [];
  const bridges: BridgeUse[] = [];
  const modelLines = new Set<string>();
  const adcFor = new Map<string, string>();
  /** Names given to outputs' nodes: "U-1" and "U_1" (or ports `d[1]` and `d_1_`) come out alike, and would be shorted. */
  const dacNodes = new Set<string>();
  let fittedSaid = false;
  for (const f of functional) {
    const { part, el } = f;
    const fam = logicFamilyOf(part.sym.fields, part.sym.libId);
    const family: LogicFamily = fam?.family ?? DEFAULT_FAMILY;
    const used: string[] = [fam ? `family ${family.label} from ${fam.from}` : "no logic family known: FITTED default CMOS, thresholds 30 / 70 % of the supply"];
    // Supply: the DC source on the net of its supply-like port (relative to its ground-like port, when that has one).
    const sup = el.pins.find((p) => SUPPLY_PORT.test(p.port));
    const gnd = el.pins.find((p) => GROUND_PORT.test(p.port));
    const sv = sup ? dcOn(sup.node) : undefined;
    const gv = gnd && !/^(0|gnd)$/i.test(gnd.node) ? dcOn(gnd.node) : undefined;
    let supply = family.supply;
    let fitted = !fam;
    if (sv) {
      supply = sv.volts - (gv?.volts ?? 0);
      used.push(`supply ${supply} V from ${sv.source} on ${sup!.net ?? sup!.node}${gv ? ` (minus ${gv.source} on ${gnd!.net ?? gnd!.node})` : ""}`);
    } else {
      fitted = true;
      used.push(`supply ${supply} V: ${sup ? `no DC source found on ${sup.net ?? sup.node}` : "the model has no supply pin"}, so the family's nominal supply (FITTED)`);
    }
    const levels = bridgeLevels(family, supply);
    const bm = bridgeModels(family.id, levels);
    for (const m of bm.lines) modelLines.add(m);
    if (fitted && !fittedSaid) {
      warnings.push(`Bridges between digital pins and analog nets use FITTED levels for ${functional.filter((x) => !logicFamilyOf(x.part.sym.fields, x.part.sym.libId) || !dcOn(x.el.pins.find((p) => SUPPLY_PORT.test(p.port))?.node ?? "")).map((x) => x.part.ref).join(", ")}: give the part's logic family (Value or part number like 74HC00 or CD4011, or a ${"Zhinu.Logic.Family"} field) and a DC supply on its VDD pin. The run's bridges list says which facts each used.`);
      fittedSaid = true;
    }
    let n = 0;
    el.pins = el.pins.map((p) => {
      const dir = f.ports.get(p.port.toLowerCase());
      if (!dir) return p;
      const node = p.node.toLowerCase();
      if (!analogUse.has(node)) return p; // only digital ports here: a digital node of its own
      const net = p.net ?? p.node;
      if (dir === "in") {
        const key = `${node}|${bm.adc}`;
        let dn = adcFor.get(key);
        if (!dn) {
          dn = `${p.node}__d${adcFor.size ? `_${adcFor.size}` : ""}`;
          adcFor.set(key, dn);
          const element = `AZB_ADC${adcFor.size}`;
          lines.push(`${element} [${p.node}] [${dn}] ${bm.adc}`);
          bridges.push({ element, dir: "adc", ref: part.ref, pin: p.pin || p.port, net, digitalNode: dn, family: family.label, levels, used, ...(fitted ? { fitted } : {}) });
        } else {
          const b = bridges.find((x) => x.digitalNode === dn)!;
          if (!b.alsoFor) b.alsoFor = [];
          b.alsoFor.push(`${part.ref}.${p.pin || p.port}`);
        }
        return { ...p, node: dn };
      }
      if ((digitalUse.get(node) ?? 0) > 1 && [...functional].filter((x) => x.el.pins.some((q) => q.node.toLowerCase() === node && x.ports.get(q.port.toLowerCase()) === "out")).length > 1) {
        warnings.push(`${net}: more than one digital output drives it through a bridge; each bridge is an ideal source, so ngspice may not solve it`);
      }
      const plain = `${part.ref}_${p.port}__d`.replace(/[^\w]/g, "_");
      let dn = plain;
      for (let i = 2; dacNodes.has(dn.toLowerCase()); i++) dn = `${plain}${i}`;
      dacNodes.add(dn.toLowerCase());
      const element = `AZB_DAC_${part.ref}_${p.port}_${n++}${dn.slice(plain.length) && `_${dn.slice(plain.length)}`}`.replace(/[^\w]/g, "_");
      lines.push(`${element} [${dn}] [${p.node}] ${bm.dac}`);
      bridges.push({ element, dir: "dac", ref: part.ref, pin: p.pin || p.port, net, digitalNode: dn, family: family.label, levels, used, ...(fitted ? { fitted } : {}) });
      return { ...p, node: dn };
    });
    el.lines = [`${el.name} ${el.pins.map((p) => p.node).join(" ")} ${f.subckt}`];
  }
  return { lines: lines.length ? ["* Zhinü: bridges between digital pins and analog nets (D0510)", ...modelLines, ...lines] : [], bridges };
}

export const CIRCUIT_HEADER = "circuit.cir: generated by Zhinü from the design (parts, nets, models, stand-ins, directives on the sheets). Read-only: it is written again when the design changes. Simulations include it (sims/*.cir).";

/** Ties for nodes with no DC path to ground (spice-dc.ts): one resistor per island, on its best-named node. */
function dcTies(body: string[], elements: SpiceElement[], nodes: Record<string, string>, libs: string[]): SpiceNetlist["ties"] {
  const islands = floatingNodes(["* deck", ...body].join("\n"), libs);
  const netOf = new Map(Object.entries(nodes).map(([net, node]) => [node.toLowerCase(), net]));
  const out: SpiceNetlist["ties"] = [];
  islands.forEach((island, i) => {
    const known = island.filter((n) => netOf.has(n) || elements.some((e) => e.pins.some((p) => p.node.toLowerCase() === n)));
    if (!known.length) return; // a subcircuit's internal node: not ours to tie
    const named = known.find((n) => netOf.has(n) && !/^(net-|unconnected-)/i.test(netOf.get(n)!)) ?? known.find((n) => netOf.has(n)) ?? known[0]!;
    const node = Object.values(nodes).find((x) => x.toLowerCase() === named) ?? elements.flatMap((e) => e.pins).find((p) => p.node.toLowerCase() === named)!.node;
    const nets = known.map((n) => netOf.get(n)).filter((x): x is string => !!x);
    const pins = elements.flatMap((e) => e.pins.filter((p) => island.includes(p.node.toLowerCase())).map((p) => `${e.ref}${e.unit ?? ""} pin ${p.pin || p.port}`));
    out.push({ node, nets, pins: [...new Set(pins)], element: `R_ZHINU_DC${i + 1}`, ohms: "1G" });
  });
  return out;
}

type NodeOf = (pin: string) => { net: string; node: string } | undefined;

/**
 * Model pin → symbol pin (KiCad 9.0.8, eeschema/sim/sim_model.cpp): `createPins`
 * gives model pin i the symbol pin i (pins sorted by number), then
 * `SIM_MODEL_SERIALIZER::ParsePins` (sim_model_serializer.cpp) moves only the
 * ports Sim.Pins names, through `AssignSymbolPinNumberToModelPin` (a model pin
 * name, else a 1-based index). Ports Sim.Pins leaves out keep their position.
 */
function pinMatch(modelPins: string[], symPins: PartPin[], simPins: string | undefined, ref: string): PinMatch[] {
  const out: PinMatch[] = modelPins.map((_, i) => (symPins[i] ? { pin: symPins[i]!.number, how: "position" } : {}));
  if (!simPins) return out;
  for (const [symPin, modelPin] of parseSimPins(simPins)) {
    let i = modelPins.findIndex((m) => m.toLowerCase() === modelPin.toLowerCase());
    if (i < 0 && /^\d+$/.test(modelPin)) i = Number(modelPin) - 1;
    if (i < 0 || i >= modelPins.length) throw new Error(`Sim.Pins names model pin "${modelPin}", which ${ref}'s model doesn't have (${modelPins.join(" ")})`);
    out[i] = { pin: symPin, how: "map" };
  }
  return out;
}

type CheckPins = (ports: string[], matches: PinMatch[], convention?: boolean) => void;

/** One part's pin check (g2), for the run's warnings and the model tools. */
export interface ModelPinCheck {
  ref: string;
  /** Model ports with no symbol pin: each floats on a node of its own (NC-<ref>-n, as KiCad). `mapNamed`: the map named a pin the symbol doesn't have. */
  unconnected: { port: string; mapNamed?: string }[];
  /** Symbol pins wired in the design that no model port uses: left out of the simulation. */
  unused: { number: string; name: string }[];
  /** Ports matched to a pin only by its position, with names that don't confirm it (a guess). */
  guessed: { port: string; pin: string; name: string }[];
  /** "U3: model port VEE has no pin; …" */
  text: string;
}

/** Names compared as SPICE does (case-insensitive), ignoring spaces and underscores; "-" and "+" stay ("IN-" isn't "IN"). */
const pinNorm = (s: string) => s.toUpperCase().replace(/[\s_]+/g, "");
/** A pin name that says nothing (KiCad's "~", empty, or its number). */
const bareName = (p: { number: string; name: string }) => !p.name.trim() || p.name.trim() === "~" || p.name.trim() === p.number;
const pinLabel = (p: { number: string; name: string }) => (bareName(p) ? p.number : `${p.number} (${p.name})`);

/**
 * Check how a part's symbol pins meet its model's ports (g2). Only reports;
 * the netlist is KiCad's either way. `convention`: an R, C, L, V or I, where
 * pin 1 → "+" by position is KiCad's convention (`createPins`), not a guess,
 * unless a pin is named for the other port. A symbol pin that isn't wired, or is a
 * no-connect pin, is not reported as unused.
 */
export function modelPinCheck(
  ref: string,
  ports: string[],
  matches: PinMatch[],
  symPins: { number: string; name: string; type?: string }[],
  wired: (p: { number: string; name: string; type?: string }) => boolean = () => true,
  convention = false,
): ModelPinCheck | undefined {
  const byNumber = new Map(symPins.map((p) => [p.number, p]));
  const unconnected: ModelPinCheck["unconnected"] = [];
  const guessed: ModelPinCheck["guessed"] = [];
  const usedPins = new Set<string>();
  ports.forEach((port, i) => {
    const m = matches[i] ?? {};
    const sp = m.pin === undefined ? undefined : byNumber.get(m.pin);
    if (!sp) {
      const named = m.mapNamed ?? (m.how === "map" ? m.pin : undefined);
      unconnected.push({ port, ...(named !== undefined ? { mapNamed: named } : {}) });
      return;
    }
    usedPins.add(sp.number);
    if (m.how !== "position") return;
    const confirmed = pinNorm(port) === pinNorm(sp.name) || port === sp.number;
    // KiCad's convention (pin 1 → "+"): a guess only when the pin's name is another port's (pins named "-" then "+").
    // …or when another port is on the same pin (a Sim.Pins naming only some ports, as KiCad keeps the rest by position).
    const contradicted = (!bareName(sp) && ports.some((q, j) => j !== i && pinNorm(q) === pinNorm(sp.name))) || matches.some((o, j) => j !== i && o.pin === sp.number);
    if (confirmed || (convention && !contradicted)) return;
    guessed.push({ port, pin: sp.number, name: bareName(sp) ? "" : sp.name });
  });
  const unused = symPins.filter((p) => !usedPins.has(p.number) && p.type !== "no_connect" && wired(p)).map((p) => ({ number: p.number, name: p.name }));
  if (!unconnected.length && !unused.length && !guessed.length) return undefined;
  const parts: string[] = [];
  const list = (xs: string[]) => xs.join(", ");
  if (unconnected.length) {
    const named = unconnected.filter((u) => u.mapNamed !== undefined);
    const plain = unconnected.filter((u) => u.mapNamed === undefined);
    if (plain.length) parts.push(`model ${plain.length === 1 ? "port" : "ports"} ${list(plain.map((u) => u.port))} ${plain.length === 1 ? "has" : "have"} no pin`);
    for (const u of named) parts.push(`model port ${u.port} has no pin (its map names pin ${u.mapNamed}, which the symbol doesn't have)`);
  }
  if (unused.length) parts.push(`${unused.length === 1 ? "pin" : "pins"} ${list(unused.map(pinLabel))} ${unused.length === 1 ? "isn't" : "aren't"} in the model`);
  if (guessed.length) parts.push(`${guessed.length === 1 ? "port" : "ports"} ${list(guessed.map((g) => `${g.port} → pin ${pinLabel({ number: g.pin, name: g.name })}`))} only by position (a guess)`);
  return { ref, unconnected, unused, guessed, text: `${ref}: ${parts.join("; ")}` };
}

/**
 * Check a model against the symbols of the parts in a design that would use
 * it (by part number or alias, or picked by id), for `sim.model.write` and
 * `sim.model.validate` (g2). Parts with KiCad Sim.* fields use those instead
 * and are skipped.
 */
export function modelPinChecksFor(project: Project, doc: Pick<SimModelDoc, "id" | "ports" | "pins" | "part">, netlist: NetlistResult = computeNetlist(project)): { refs: string[]; checks: ModelPinCheck[] } {
  const netSize = new Map<string, number>();
  for (const net of netlist.nets) for (const x of net.nodes) netSize.set(`${x.ref}.${x.pin}`, net.nodes.length);
  const mpnNorm = (s: string) => s.toUpperCase().replace(/[\s_-]+/g, ""); // as modelForPart
  const names = [doc.part.mpn, ...doc.part.aliases].map(mpnNorm);
  const refs: string[] = [];
  const checks: ModelPinCheck[] = [];
  for (const part of [...partsOf(project).values()].sort((a, b) => pinOrder(a.ref, b.ref))) {
    const f = simFieldsOf(part.sym);
    if (f.device || f.library) continue;
    const picked = part.sym.fields[LIBRARY_MODEL_FIELD]?.trim();
    const uses = picked ? picked === doc.id || `sim-model:${picked}` === doc.id : partNames(part.sym.libId, part.sym.fields["Value"] ?? "", part.sym.fields).some((n) => names.includes(mpnNorm(n)));
    if (!uses) continue;
    refs.push(part.ref);
    const symPins = [...part.pins].sort((a, b) => pinOrder(a.number, b.number));
    const c = modelPinCheck(part.ref, doc.ports, modelPinMatch(doc, symPins), symPins, (p) => (netSize.get(`${part.ref}.${p.number}`) ?? 0) > 1);
    if (c) checks.push(c);
  }
  return { refs, checks };
}

/** In words, for `sim.model.write` / `sim.model.validate` (g2): which symbols the model was checked against, and what was found. */
export function modelPinCheckText(r: { refs: string[]; checks: ModelPinCheck[] }, where = "the open cell"): string {
  if (!r.refs.length) return `Pins: no part in ${where} uses this model, so its ports weren't checked against a symbol.`;
  const ok = r.refs.filter((ref) => !r.checks.some((c) => c.ref === ref));
  return [
    `Pins checked against the ${r.refs.length === 1 ? "symbol" : "symbols"} of ${r.refs.join(", ")} in ${where}.`,
    ...r.checks.map((c) => c.text),
    ...(ok.length && r.checks.length ? [`${ok.join(", ")}: every port has its pin by name or map.`] : []),
    ...(!r.checks.length ? ["Every port has its pin by name or map, and every wired pin is in the model."] : []),
  ].join(" ");
}

function connect(ref: string, modelPins: string[], map: (string | undefined)[], node: NodeOf): SpiceElement["pins"] {
  let nc = 0;
  return modelPins.map((port, i) => {
    const pin = map[i];
    const n = pin === undefined ? undefined : node(pin);
    // KiCad ItemPins: a model pin with no symbol pin (or an unconnected one) gets a node of its own.
    return { pin: pin ?? "", port, node: n?.node ?? `NC-${ref}-${nc++}`, ...(n ? { net: n.net } : {}) };
  });
}

function fieldElement(
  part: Part,
  f: SimFields,
  value: string,
  symPins: PartPin[],
  node: NodeOf,
  models: string[],
  include: (p: string) => void,
  readLib: (p: string) => string | undefined,
  valueOverride: boolean,
  checkPins: CheckPins = () => {},
): SpiceElement | string {
  const { ref, sym } = part;
  const prefix = ref.match(/^[A-Za-z]+/)?.[0]?.toUpperCase() ?? "";
  const params = f.params ? parseSimParams(f.params) : {};
  const realValue = value.startsWith("${") ? "" : value;
  const base = { ref, symbolId: sym.uuid };

  let device = f.device?.toUpperCase();
  let source: ModelSource = "fields";
  if (!device) {
    // KiCad InferSimModel: two-pin R, C, L, V, I from the prefix and Value.
    if (f.library) device = "SUBCKT";
    else if (["R", "C", "L", "V", "I"].includes(prefix[0] ?? "") && prefix.length === 1 && symPins.length === 2) {
      device = prefix;
      source = "inferred";
    } else {
      return symPins.length === 2 && /^(R|C|L|V|I)$/.test(prefix[0] ?? "") ? `no model (Sim.Device not set and "${prefix}" isn't a SPICE prefix)` : "no simulation model (no Sim.Device or Sim.Library field)";
    }
  }

  if (device === "R" || device === "C" || device === "L") {
    const type = (f.type ?? "").toUpperCase();
    if (type && type !== "=") return `${device} type ${f.type} isn't supported yet`;
    const primary = valueOverride ? value : params[device.toLowerCase()] ?? realValue;
    const val = type === "=" ? `{${primary}}` : toSpiceValue(primary);
    if (val === undefined) return `can't read the value "${primary}"`;
    const match = pinMatch(DEVICE_PINS[device]!, symPins, f.pins, ref);
    const pins = connect(ref, DEVICE_PINS[device]!, match.map((m) => m.pin), node);
    checkPins(DEVICE_PINS[device]!, match, true);
    const name = itemName(device, ref);
    return { ...base, name, source, model: `${device} ${val}`, pins, lines: [`${name} ${pins.map((p) => p.node).join(" ")} ${val}`] };
  }

  if (device === "V" || device === "I") {
    let spec: string | undefined;
    if (source === "inferred" || (!f.type && !f.params)) spec = inferredSource(realValue);
    else spec = sourceSpec(f.type ?? "DC", { ...(realValue && !params["dc"] && (f.type ?? "DC").toUpperCase() === "DC" ? { dc: realValue } : {}), ...params });
    if (spec === undefined) return `can't read the source value "${realValue}"`;
    const match = pinMatch(DEVICE_PINS[device]!, symPins, f.pins, ref);
    const pins = connect(ref, DEVICE_PINS[device]!, match.map((m) => m.pin), node);
    checkPins(DEVICE_PINS[device]!, match, true);
    const name = itemName(device, ref);
    return { ...base, name, source, model: `${device} ${spec}`, pins, lines: [`${name} ${pins.map((p) => p.node).join(" ")} ${spec}`] };
  }

  if (DEVICE_PINS[device] && MODEL_TYPE[device]) {
    // Semiconductors: a library model by name, or a .model from Sim.Params.
    const modelPins = DEVICE_PINS[device]!;
    const match = pinMatch(modelPins, symPins, f.pins, ref);
    const pins = connect(ref, modelPins, match.map((m) => m.pin), node);
    let modelName: string;
    let what: string;
    if (f.library && f.name) {
      const text = readLib(f.library);
      if (text === undefined) return `can't read its model library ${f.library}`;
      if (!findInLibrary(text, f.name)) return `model ${f.name} isn't in ${f.library}`;
      include(f.library);
      modelName = f.name;
      what = `${device} ${f.name} (${f.library})`;
    } else {
      // KiCad ModelName: "__<ref>" when there is no base model.
      modelName = `__${ref}`;
      const kv = Object.entries(params).filter(([k]) => k !== "type").map(([k, v]) => `${k}=${toSpiceValue(v) ?? v}`);
      const vdmos = (f.type ?? "").toUpperCase() === "VDMOS";
      const mtype = vdmos ? "VDMOS" : MODEL_TYPE[device];
      const all = [...(vdmos && device === "PMOS" ? ["pchan"] : []), ...kv];
      models.push(`.model ${modelName} ${mtype}${all.length ? `(${all.join(" ")})` : ""}`);
      what = `${device} (built-in defaults${kv.length ? `, ${kv.join(" ")}` : ""})`;
    }
    checkPins(modelPins, match);
    const name = itemName(LETTER[device]!, ref);
    // FITTED: ngspice MOSFETs other than VDMOS need a bulk node; we tie it to the source.
    const extra = (device === "NMOS" || device === "PMOS") && (f.type ?? "").toUpperCase() !== "VDMOS" && !f.library ? [pins[2]!.node] : [];
    return { ...base, name, source, model: what, pins, lines: [`${name} ${[...pins.map((p) => p.node), ...extra].join(" ")} ${modelName}`] };
  }

  if (device === "SUBCKT") {
    if (!f.library || !f.name) return "Sim.Device SUBCKT needs Sim.Library and Sim.Name";
    const text = readLib(f.library);
    if (text === undefined) return `can't read its model library ${f.library}`;
    const found = findInLibrary(text, f.name);
    if (!found || found.kind !== "subckt") return `subcircuit ${f.name} isn't in ${f.library}`;
    include(f.library);
    const match = pinMatch(found.pins, symPins, f.pins, ref);
    const pins = connect(ref, found.pins, match.map((m) => m.pin), node);
    checkPins(found.pins, match);
    const name = itemName("X", ref);
    const kv = Object.entries(params).map(([k, v]) => `${k.toUpperCase()}=${toSpiceValue(v) ?? v}`);
    return { ...base, name, source, model: `SUBCKT ${f.name} (${f.library})`, pins, lines: [`${name} ${pins.map((p) => p.node).join(" ")} ${f.name}${kv.length ? ` ${kv.join(" ")}` : ""}`] };
  }

  if (device === "SPICE") {
    // KiCad's raw SPICE element: Sim.Params type=<letter> model=<name> [lib=<file>].
    const letter = params["type"];
    if (!letter) return "Sim.Device SPICE needs type= in Sim.Params";
    if (params["lib"]) {
      if (readLib(params["lib"]) === undefined) return `can't read its model library ${params["lib"]}`;
      include(params["lib"]);
    }
    const ports = symPins.map((p) => p.number);
    const match = pinMatch(ports, symPins, f.pins, ref);
    const pins = connect(ref, ports, match.map((m) => m.pin), node);
    checkPins(ports, match);
    const name = itemName(letter, ref);
    return { ...base, name, source, model: `SPICE ${letter} ${params["model"] ?? ""}`.trim(), pins, lines: [`${name} ${pins.map((p) => p.node).join(" ")} ${params["model"] ?? realValue}`] };
  }

  // KiCad 9.0.8 has no Sim.Device XSPICE (sim_model.cpp: TYPE::XSPICE is never read from fields); its XSPICE parts are SPICE type=A or a SUBCKT.
  if (device === "XSPICE") return "Sim.Device XSPICE isn't a KiCad device: KiCad writes an XSPICE part as Sim.Device SPICE with Sim.Params type=A model=<name> lib=<file>, or as a SUBCKT whose inside holds A lines (D0510)";
  return `Sim.Device ${f.device} isn't supported yet (supported: R, C, L, V, I, D, NPN, PNP, NJFET, PJFET, NMOS, PMOS, SUBCKT, SPICE)`;
}

/** Elements for a stand-in assignment (one per unit for per-unit stand-ins). */
function standInElements(part: Part, a: StandInAssignment, node: NodeOf, models: string[]): SpiceElement[] {
  const s = standInById(a.standIn);
  if (!s) throw new Error(`unknown stand-in "${a.standIn}"`);
  const params = standInParams(s, part.sym.fields["Value"] ?? "", part.sym.fields, a.params);
  const explicit = new Map(Object.entries(a.pins ?? {}).map(([pin, port]) => [port, pin]));
  const pick = (pins: PartPin[], used: Set<string>) =>
    s.ports.map((port) => {
      const e = explicit.get(port.name);
      if (e !== undefined) return part.pins.some((p) => p.number === e) ? e : undefined;
      const p = pins.find((x) => !used.has(x.number) && port.match(x));
      if (p) used.add(p.number);
      return p?.number;
    });
  const groups: { suffix: string; pins: PartPin[] }[] = [];
  const units = [...new Set(part.pins.map((p) => p.unit))].filter((u) => u !== 0).sort((x, y) => x - y);
  if (s.perUnit && units.length > 1) {
    // A unit with the signal ports gets its own element; the others (power units) are shared.
    const signal = s.ports.filter((p) => !p.optional);
    const signalUnits = new Set(units.filter((u) => signal.every((port) => part.pins.some((p) => p.unit === u && port.match(p)))));
    const shared = part.pins.filter((p) => p.unit === 0 || !signalUnits.has(p.unit));
    // A unit whose signal pins aren't wired at all isn't used (a spare amplifier): leave it out.
    const wired = (pin: PartPin) => {
      const net = node(pin.number)?.net;
      return net !== undefined && !net.startsWith("unconnected-");
    };
    for (const u of signalUnits) {
      const own = part.pins.filter((p) => p.unit === u);
      if (own.some(wired)) groups.push({ suffix: String.fromCharCode(64 + u), pins: [...own, ...shared] });
    }
    if (!groups.length) throw new Error("none of its units is wired");
  }
  if (!groups.length) groups.push({ suffix: "", pins: part.pins });
  const out: SpiceElement[] = [];
  for (const g of groups) {
    const map = pick(g.pins, new Set());
    s.ports.forEach((port, i) => {
      if (map[i] === undefined && !port.optional) throw new Error(`no pin for its ${port.description} (${port.name}); give the pins, e.g. {"3": "${port.name}"}`);
    });
    const ref = `${part.ref}${g.suffix}`;
    const conn = s.ports.map((port, i) => {
      const pin = map[i];
      const n = pin === undefined ? undefined : node(pin);
      return { pin: pin ?? "", port: port.name, node: n?.node, net: n?.net };
    });
    // An optional port on a pin that isn't wired (KiCad names its net "unconnected-…") stays out.
    let nc = 0;
    const nodesFor = conn.map((c, i) => {
      const wired = c.node !== undefined && !(c.net ?? "").startsWith("unconnected-");
      if (wired) return c.node;
      return s.ports[i]!.optional ? undefined : (c.node ?? `NC-${ref}-${nc++}`);
    });
    const { lines, models: m } = s.spice(itemName("X", ref), nodesFor, params);
    models.push(...m);
    // The element's own name (a stand-in may be a plain R or V, not a subcircuit).
    const name = lines[0]!.split(/\s+/)[0]!;
    out.push({
      ref: part.ref,
      ...(g.suffix ? { unit: g.suffix } : {}),
      symbolId: part.sym.uuid,
      name,
      source: "stand-in",
      model: `stand-in: ${s.label}${s.params.length ? ` (${s.params.map((p) => `${p.name}=${params[p.name]}`).join(", ")})` : ""}`,
      pins: conn.map((c, i) => ({ pin: c.pin, port: c.port, node: nodesFor[i] ?? "", ...(c.net ? { net: c.net } : {}) })),
      lines,
      standIn: { id: s.id, assignment: a.uuid },
    });
  }
  return out;
}
