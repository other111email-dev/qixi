/**
 * Datasheet → KiCad symbol (D0135): the pin table of one package becomes a
 * KiCad 9 library symbol, with plain-code checks, as a proposal a person keeps
 * or drops. Each pin keeps the datasheet row it came from (PLAN §5.9).
 *
 * The file format follows KiCad 9.0.8's writer,
 * `eeschema/sch_io/kicad_sexpr/sch_io_kicad_sexpr_lib_cache.cpp`
 * (`SCH_IO_KICAD_SEXPR_LIB_CACHE::SaveSymbol`, `savePin`, `saveField`):
 * `(kicad_symbol_lib (version 20241209) …)` (SEXPR_SYMBOL_LIB_FILE_VERSION in
 * `sch_file_versions.h`), the root symbol with `exclude_from_sim` / `in_bom` /
 * `on_board`, its properties, then one `(symbol "NAME_<unit>_<bodyStyle>" …)`
 * per unit with its drawing and pins; a pin is
 * `(pin <type> <shape> (at x y angle) (length l) (name …) (number …))` with y
 * up in the file (the writer negates KiCad's internal y), and the electrical
 * type tokens are those of `getPinElectricalTypeToken`
 * (`sch_io_kicad_sexpr_common.cpp`). Reimplemented, not copied (D0023).
 *
 * Layout follows the KiCad Library Conventions (KLC S4: pins on a 100 mil
 * grid, 100 mil long; positive supplies at the top, ground at the bottom,
 * inputs on the left, outputs on the right; stacked power pins: one visible,
 * the others hidden and passive). Those conventions are KiCad's library
 * documentation, not source code; where this reading of them is ours it is
 * marked FITTED.
 *
 * Portable (D0019).
 */
import type { PinType } from "./model.ts";
import { type DatasheetDoc, type DsPinRow, PACKAGE_RE, type DsPartClass } from "./datasheet.ts";

/** The project library that kept datasheet symbols go into (the design's folder, D0135). */
export const DATASHEET_LIB = "Zhinu_Datasheet";

/** The grid, and every pin's length: KiCad 9.0.8's default pin length, DEFAULT_PIN_LENGTH = 100 mil (eeschema/default_values.h), D0390's minimum. */
const G = 2.54;

export type PinSide = "left" | "right" | "top" | "bottom";

export interface GenPin {
  number: string;
  name: string;
  type: PinType;
  side: PinSide;
  unit: number;
  /** A stacked pin under the visible one with the same name (KLC: hidden, passive). */
  hidden: boolean;
  /** The datasheet row (DsPinRow.id). */
  row: string;
  /** Why it has this type, when it isn't the datasheet's type column. */
  note?: string;
}

export interface SymbolCheck {
  id: "pins" | "pin-count" | "duplicates" | "missing" | "power-typed" | "unused-marked" | "names" | "left-out" | "kicad" | "placed" | "stacked";
  level: "error" | "warning" | "info";
  ok: boolean;
  message: string;
}

export interface SymbolPlan {
  name: string;
  libId: string;
  package: string;
  units: number;
  /** "A", "B", "power"…, per unit (1-based index - 1). */
  unitNames: string[];
  pins: GenPin[];
  footprint: string;
  checks: SymbolCheck[];
  /** The `.kicad_sym` text (a whole library holding this one symbol). */
  kicad: string;
  /** The root symbol block alone (for adding to an existing library). */
  block: string;
}

// ---------- Pin types ----------

const isGround = (n: string) => /^(A|D|P|S)?GND\d*$|^V(SS|EE)[A-Z]?\d*$|^V-$|^-VS$|^GROUND$|^0V$|^COM$|^AGND|^PGND|^DGND/i.test(n.replace(/[\s_]/g, ""));
const isSupply = (n: string) => /^(A|D|P)?V(CC|DD|IN|BAT|S|\+|BUS|SUP|SUPPLY|DDIO|CCIO)\d*[A-Z]?$|^V\+$|^\+VS$|^(P)?VIN\d*$|^VIN[A-Z]$/i.test(n.replace(/[\s_]/g, ""));
const isNc = (n: string) => /^(N\.?\/?C\.?|DNC|NIC|NO ?CONNECT|NOT CONNECTED|RSVD|RESERVED|DO NOT CONNECT)$/i.test(n.trim());
const isPad = (n: string) => /^(EP|E\.?P\.?|PAD|EPAD|THERMAL[ _]?PAD|EXPOSED[ _]?PAD|TAB|PowerPAD|DAP)$/i.test(n.trim());
const isRegOut = (n: string) => /^(V?OUT|VO|VREG|OUTPUT)\d*$/i.test(n.replace(/[\s_]/g, ""));

/** The datasheet's type column → a KiCad electrical type (undefined: not one we know). */
export function typeFromDatasheet(t: string): PinType | undefined {
  const s = t.trim().toLowerCase().replace(/\(\d+\)$/, "").trim();
  if (!s) return undefined;
  if (/^(nc|n\/c|dnc|no connect|not connected|—|-)$/.test(s)) return "no_connect";
  if (/^(i\/o|io|bidir|bidirectional|b|i\/o\/z)$/.test(s)) return "bidirectional";
  if (/^(od|oc|o\/od|open[- ]?drain|open[- ]?collector|o \(od\)|o-od)/.test(s)) return "open_collector";
  if (/^(t|tri|3-?state|tri[- ]?state|o\/z|oz)$/.test(s)) return "tri_state";
  if (/^(p|pwr|power|s|supply|power supply|g|gnd|ground|pi|power in|—p)$/.test(s)) return "power_in";
  if (/^(po|power out|power output)$/.test(s)) return "power_out";
  if (/^(i|in|input|ai|di|analog input|digital input|a\/i|i \(analog\))$/.test(s)) return "input";
  if (/^(o|out|output|ao|do|analog output|digital output)$/.test(s)) return "output";
  if (/^(a|analog|passive|—a)$/.test(s)) return "passive";
  return undefined;
}

/** The pin's KiCad type: power and NC names decide (KLC), then the datasheet's type column, then the name. */
export function pinType(row: Pick<DsPinRow, "name" | "type" | "description">, cls: DsPartClass): { type: PinType; note?: string } {
  const n = row.name.trim();
  const ds = typeFromDatasheet(row.type);
  const say = (type: PinType, why: string) => ({ type, ...(ds && ds !== type ? { note: `${why} (the datasheet's type column says "${row.type}")` } : {}) });
  if (isNc(n)) return say("no_connect", "not connected");
  if (isPad(n)) return /gnd|ground|vss/i.test(row.description) ? say("power_in", "exposed pad to ground") : say("passive", "exposed pad");
  if (cls === "ldo" && isRegOut(n)) return say("power_out", "regulator output");
  if (isGround(n) || isSupply(n)) return say("power_in", "power pin");
  if (ds) return { type: ds };
  if (/^(V?OUT|VO|Q)\d*[A-D]?$|OUT$/i.test(n)) return { type: "output", note: "from the name: no type column" };
  if (/^[+-]?IN[+-]?|^IN\d|^EN|^SHDN|^CS|^SCK|^SCL|^RST|^RESET|^CLK|^FB|^ADJ|^SET|^MODE|^SEL/i.test(n)) return { type: "input", note: "from the name: no type column" };
  if (/^(SDA|DQ|DIO|IO\d*|GPIO\d*|D\d+)$/i.test(n)) return { type: "bidirectional", note: "from the name: no type column" };
  return { type: "passive", note: "no type column, nothing in the name: passive" };
}

// ---------- Pin numbers per package ----------

/** Pins a package name promises: "SOT-23-5" → 5, "SOIC-8" → 8, "SOT-23" → 3, "SOT-223" → 4 (with tab). Undefined when the name doesn't say. FITTED: KiCad footprint naming. */
export function packagePinCount(pkg: string): number | undefined {
  const p = pkg.toUpperCase().replace(/\s+/g, "");
  const tail = p.match(/-(\d+)(?:-\d*EP)?$/) ?? p.match(/^(?:[A-Z]+)(\d{1,3})$/);
  if (/^SOT-?223/.test(p)) return 4;
  if (/^SOT-?89/.test(p)) return 4;
  if (/^SOT-?23$|^SC-?59$/.test(p)) return 3;
  if (/^SOD-?\d+|^SMA$|^SMB$|^SMC$|MELF$|^DO-?\d+/.test(p)) return 2;
  if (/^TO-?\d+$/.test(p)) return undefined;
  if (tail && !/^SO(D|T)/.test(p)) return Number(tail[1]);
  if (tail && /^SOT-?23-\d+$/.test(p)) return Number(tail[1]);
  return undefined;
}

/** Numbers of one row in one package: "3, 4" → ["3","4"], "5-8" → 5…8, "—" → [], "EP" → the pad's number (N + 1 when N is known, KiCad's footprints number it so; FITTED). */
export function pinNumbers(text: string | undefined, pkgPins?: number): string[] {
  const t = (text ?? "").trim();
  if (!t || /^(—|–|-|n\/?a|x)$/i.test(t)) return [];
  const out: string[] = [];
  for (const part of t.split(/\s*(?:,|;|\/|\band\b|\s)\s*/i).filter(Boolean)) {
    const r = part.match(/^(\d+)[-–](\d+)$/);
    if (r && Number(r[2]) > Number(r[1]) && Number(r[2]) - Number(r[1]) < 64) for (let i = Number(r[1]); i <= Number(r[2]); i++) out.push(String(i));
    else if (isPad(part) || /^(thermal|exposed|pad|power ?pad)$/i.test(part)) out.push(pkgPins ? String(pkgPins + 1) : "EP");
    else if (/^[A-Z]?\d+[A-Z]?$/i.test(part)) out.push(part.toUpperCase());
  }
  return [...new Set(out)];
}

/** KiCad footprints for common packages (only offered when that footprint is installed; the host checks). FITTED: names from KiCad 9's footprint libraries. */
export function footprintFor(pkg: string): string | undefined {
  const p = pkg.toUpperCase().replace(/\s+/g, "");
  const table: [RegExp, string][] = [
    [/^SOT-?23-?5$|^SOT-?23-5$/, "Package_TO_SOT_SMD:SOT-23-5"],
    [/^SOT-?23-?6$/, "Package_TO_SOT_SMD:SOT-23-6"],
    [/^TSOT-?23-?5$/, "Package_TO_SOT_SMD:TSOT-23-5"],
    [/^SOT-?23(-3)?$/, "Package_TO_SOT_SMD:SOT-23"],
    [/^SOT-?223(-3)?$/, "Package_TO_SOT_SMD:SOT-223"],
    [/^SOT-?89(-3)?$/, "Package_TO_SOT_SMD:SOT-89-3"],
    [/^SC-?70-?5$/, "Package_TO_SOT_SMD:SOT-353_SC-70-5"],
    [/^SOIC-?8$|^SO-?8$/, "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm"],
    [/^SOIC-?14$|^SO-?14$/, "Package_SO:SOIC-14_3.9x8.7mm_P1.27mm"],
    [/^MSOP-?8$|^VSSOP-?8$/, "Package_SO:MSOP-8_3x3mm_P0.65mm"],
    [/^TSSOP-?8$/, "Package_SO:TSSOP-8_4.4x3mm_P0.65mm"],
    [/^TSSOP-?14$/, "Package_SO:TSSOP-14_4.4x5mm_P0.65mm"],
    [/^SOD-?123$/, "Diode_SMD:D_SOD-123"],
    [/^SOD-?323$/, "Diode_SMD:D_SOD-323"],
    [/^SMA$/, "Diode_SMD:D_SMA"],
    [/^SMB$/, "Diode_SMD:D_SMB"],
  ];
  return table.find(([re]) => re.test(p))?.[1];
}

// ---------- Units (multi-unit parts) ----------

/** Split a pin name into base and channel, one way per pattern: "1IN+" → IN+/1, "OUT2" → OUT/2, "OUTA" → OUT/A, "A_OUT" → OUT/A. */
function channelSplit(name: string, pattern: number): { base: string; ch: string } | undefined {
  const n = name.trim().toUpperCase();
  let m: RegExpMatchArray | null;
  switch (pattern) {
    case 0:
      m = n.match(/^([1-4])([A-Z+-][A-Z0-9+-]*)$/);
      return m ? { base: m[2]!, ch: m[1]! } : undefined;
    case 1:
      m = n.match(/^([A-Z+-]+?)_?([1-4])([+-]?)$/);
      return m ? { base: `${m[1]}${m[3]}`, ch: m[2]! } : undefined;
    case 2:
      m = n.match(/^([+-]?[A-Z]+?)_?([A-D])([+-]?)$/);
      return m && m[1]!.replace(/[+-]/g, "").length >= 2 ? { base: `${m[1]}${m[3]}`, ch: m[2]! } : undefined;
    default:
      m = n.match(/^([A-D])_?([+-]?[A-Z]+[+-]?)$/);
      return m && m[2]!.replace(/[+-]/g, "").length >= 2 ? { base: m[2]!, ch: m[1]! } : undefined;
  }
}

/** Channels when the signal pins split into ≥ 2 identical groups (a dual op-amp's A and B) by one pattern; else undefined. */
export function findChannels(names: string[]): Map<string, string> | undefined {
  if (names.length < 4) return undefined;
  for (const pattern of [0, 1, 2, 3]) {
    const by = new Map<string, string>();
    const sets = new Map<string, Set<string>>();
    let ok = true;
    for (const n of names) {
      const s = channelSplit(n, pattern);
      if (!s) {
        ok = false;
        break;
      }
      by.set(n, s.ch);
      if (!sets.has(s.ch)) sets.set(s.ch, new Set());
      sets.get(s.ch)!.add(s.base);
    }
    if (!ok || sets.size < 2) continue;
    const bases = [...sets.values()].map((s) => [...s].sort().join("|"));
    if (bases.every((b) => b === bases[0]) && [...sets.values()][0]!.size >= 2) return by;
  }
  return undefined;
}

// ---------- The plan ----------

/** Lay out the symbol for one package of a reading. */
export function planSymbol(doc: Pick<DatasheetDoc, "part" | "pins" | "partClass" | "packages" | "source">, pkg: string, opts: { name?: string; units?: "auto" | "single"; footprint?: string } = {}): SymbolPlan {
  const name = (opts.name ?? doc.part.mpn).replace(/[^\w.+-]+/g, "_");
  const checks: SymbolCheck[] = [];
  const expected = packagePinCount(pkg);
  type P = Omit<GenPin, "side" | "unit" | "hidden">;
  const raw: P[] = [];
  const leftOut: string[] = [];
  const seen = new Map<string, string[]>();
  for (const r of doc.pins) {
    const text = r.numbers[pkg] ?? (Object.keys(r.numbers).length === 1 && doc.packages.length <= 1 ? Object.values(r.numbers)[0] : undefined);
    const nums = pinNumbers(text, expected);
    if (!nums.length) {
      leftOut.push(r.name || r.id);
      continue;
    }
    const { type, note } = pinType(r, doc.partClass);
    for (const number of nums) {
      seen.set(number, [...(seen.get(number) ?? []), r.name]);
      // KiCad pin names have no spaces: KiCad 9.0.8 eeschema/sch_pin.cpp SCH_PIN::SetName replaces them with "_".
      raw.push({ number, name: r.name.trim().replace(/\s+/g, "_") || "~", type, row: r.id, ...(note ? { note } : {}) });
    }
  }
  // Checks before layout (KLC-style; plain code).
  checks.push({ id: "pins", level: "error", ok: raw.length > 0, message: raw.length ? `${raw.length} pins in ${pkg}` : `No pins have a number in ${pkg}` });
  const dups = [...seen].filter(([, v]) => v.length > 1);
  checks.push({ id: "duplicates", level: "error", ok: !dups.length, message: dups.length ? `Pin number used twice: ${dups.map(([n, v]) => `${n} (${v.join(", ")})`).join("; ")}` : "No pin number used twice" });
  const numbers = new Set(raw.map((p) => p.number));
  const pad = raw.some((p) => isPad(p.name) || (expected !== undefined && p.number === String(expected + 1)));
  if (expected !== undefined) {
    const n = numbers.size - (pad ? 1 : 0);
    checks.push({ id: "pin-count", level: "error", ok: n === expected, message: n === expected ? `${expected} pins, as ${pkg} has${pad ? " (and the exposed pad)" : ""}` : `${pkg} has ${expected} pins, the table gives ${n}${pad ? " (not counting the exposed pad)" : ""}` });
    const missing = Array.from({ length: expected }, (_, i) => String(i + 1)).filter((x) => !numbers.has(x));
    checks.push({ id: "missing", level: "warning", ok: !missing.length, message: missing.length ? `No row for pin ${missing.join(", ")}` : "Every pin number has a row" });
  } else checks.push({ id: "pin-count", level: "warning", ok: true, message: `The package name "${pkg}" doesn't say how many pins it has: count them against the package drawing` });
  const badPower = raw.filter((p) => (isGround(p.name) || isSupply(p.name)) && p.type !== "power_in" && p.type !== "power_out");
  checks.push({ id: "power-typed", level: "error", ok: !badPower.length, message: badPower.length ? `Power pins not typed as power: ${badPower.map((p) => p.name).join(", ")}` : "Power pins are typed power in / power out" });
  const badNc = raw.filter((p) => isNc(p.name) && p.type !== "no_connect");
  checks.push({ id: "unused-marked", level: "error", ok: !badNc.length, message: badNc.length ? `Unused pins not marked not-connected: ${badNc.map((p) => p.number).join(", ")}` : `${raw.filter((p) => p.type === "no_connect").length} unused pin(s) marked not connected` });
  const noName = raw.filter((p) => p.name === "~");
  checks.push({ id: "names", level: "warning", ok: !noName.length, message: noName.length ? `Pins without a name: ${noName.map((p) => p.number).join(", ")}` : "Every pin has a name" });
  if (leftOut.length) checks.push({ id: "left-out", level: "info", ok: true, message: `Not in ${pkg}: ${leftOut.join(", ")}` });

  // Stacked pins: same name and power type → one visible, the rest hidden passive (KLC S4.3; FITTED reading).
  const firstOf = new Map<string, P>();
  const pins: GenPin[] = [];
  for (const p of raw) {
    const key = `${p.name}|${p.type}`;
    const stack = (p.type === "power_in" || p.type === "power_out") && firstOf.has(key);
    if (!stack) firstOf.set(key, p);
    pins.push({ ...p, side: "left", unit: 1, hidden: stack, ...(stack ? { type: "passive" as const, note: `stacked under pin ${firstOf.get(key)!.number}` } : {}) });
  }

  // Units: signal pins split into identical channels → one unit each, power and unused pins in a last unit (KiCad's dual op-amps).
  const signal = pins.filter((p) => p.type !== "power_in" && p.type !== "power_out" && p.type !== "no_connect" && !p.hidden);
  const channels = opts.units === "single" ? undefined : findChannels([...new Set(signal.map((p) => p.name))]);
  let unitNames = ["A"];
  if (channels) {
    const chs = [...new Set(channels.values())].sort();
    const others = pins.filter((p) => !channels.has(p.name));
    unitNames = [...chs.map((c) => (/^\d$/.test(c) ? String.fromCharCode(64 + Number(c)) : c)), ...(others.length ? ["power"] : [])];
    for (const p of pins) {
      const c = channels.get(p.name);
      p.unit = c !== undefined ? chs.indexOf(c) + 1 : chs.length + 1;
    }
  }
  const hasRegOut = pins.some((p) => p.type === "power_out");
  for (const p of pins) p.side = sideOf(p, hasRegOut);
  // Passive and bidirectional pins: on the emptier side of their unit.
  for (let u = 1; u <= unitNames.length; u++) {
    const mine = pins.filter((p) => p.unit === u && !p.hidden);
    const flexible = (x: GenPin) => x.type === "passive" || x.type === "bidirectional" || x.type === "no_connect" || x.type === "unspecified";
    // Counted as they are placed: the fixed pins first, then each flexible one.
    const placed = mine.filter((x) => !flexible(x));
    const count = (s: PinSide) => placed.filter((x) => x.side === s).length;
    for (const p of mine.filter(flexible)) {
      if (/^(K|KA|CATHODE)$/i.test(p.name)) p.side = "right";
      else if (/^(A|AN|ANODE)$/i.test(p.name)) p.side = "left";
      else p.side = count("right") < count("left") ? "right" : "left";
      placed.push(p);
    }
  }
  const footprint = opts.footprint ?? "";
  const plan: SymbolPlan = { name, libId: `${DATASHEET_LIB}:${name}`, package: pkg, units: unitNames.length, unitNames, pins, footprint, checks, kicad: "", block: "" };
  plan.block = symbolBlock(plan, doc);
  plan.kicad = `(kicad_symbol_lib\n\t(version 20241209)\n\t(generator "zhinu")\n\t(generator_version "9.0")\n${plan.block}\n)\n`;
  return plan;
}

function sideOf(p: GenPin, regulator: boolean): PinSide {
  if (p.type === "power_in") {
    if (isGround(p.name) || (isPad(p.name) && p.type === "power_in")) return "bottom";
    return regulator ? "left" : "top";
  }
  if (p.type === "power_out" || p.type === "output" || p.type === "open_collector" || p.type === "open_emitter" || p.type === "tri_state") return "right";
  return "left";
}

// ---------- KiCad text ----------

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const f = (n: number) => String(Math.round(n * 1e4) / 1e4 || 0);
const font = "(effects (font (size 1.27 1.27)))";

/** An op-amp section: one output and two inputs marked + and −; drawn as a triangle. */
const isAmpSection = (ps: GenPin[]) => ps.length === 3 && ps.filter((p) => p.type === "output").length === 1 && ps.some((p) => /\+/.test(p.name)) && ps.some((p) => /-|−/.test(p.name));

function symbolBlock(plan: SymbolPlan, doc: Pick<DatasheetDoc, "part" | "source" | "partClass">, reference?: string): string {
  const nm = esc(plan.name);
  const ref = reference ?? (doc.partClass === "diode" ? "D" : "U");
  let top = 0, bottom = 0;
  const units: string[] = [];
  // KiCad's op-amps show + and − in the triangle, not pin names; names are per symbol, so the other units get them as text.
  const amps = Array.from({ length: plan.units }, (_, i) => isAmpSection(plan.pins.filter((p) => p.unit === i + 1 && !p.hidden))).some(Boolean);
  for (let u = 1; u <= plan.units; u++) {
    const mine = plan.pins.filter((p) => p.unit === u);
    const g = unitGeometry(mine, amps);
    top = Math.max(top, g.top);
    bottom = Math.max(bottom, g.bottom);
    units.push(`\t\t(symbol "${nm}_${u}_1"\n${g.lines.map((l) => `\t\t\t${l}`).join("\n")}\n\t\t)`);
  }
  const prop = (k: string, v: string, y: number, hide = false) => `\t\t(property "${esc(k)}" "${esc(v)}" (at 0 ${f(y)} 0) (effects (font (size 1.27 1.27))${hide ? " (hide yes)" : ""}))`;
  const desc = doc.part.description ? doc.part.description.slice(0, 160) : `${doc.part.mpn}${doc.part.manufacturer ? ` (${doc.part.manufacturer})` : ""}`;
  return [
    `\t(symbol "${nm}"`,
    ...(amps ? [`\t\t(pin_names (hide yes))`] : []),
    `\t\t(exclude_from_sim no)`,
    `\t\t(in_bom yes)`,
    `\t\t(on_board yes)`,
    prop("Reference", ref, top + 2.54),
    prop("Value", doc.part.mpn, -bottom - 2.54),
    prop("Footprint", plan.footprint, -bottom - 5.08, true),
    prop("Datasheet", doc.source.url ?? doc.source.file ?? doc.source.name, 0, true),
    prop("Description", plan.package === "box" ? desc : `${desc} (drawn by Zhinü from the datasheet's pin table, ${plan.package})`, 0, true),
    prop("ki_keywords", [doc.part.mpn, doc.part.manufacturer, plan.package === "box" ? "" : plan.package].filter(Boolean).join(" "), 0, true),
    ...(plan.units > 1 ? [`\t\t(property "ki_locked" "" (at 0 0 0) (effects (font (size 1.27 1.27))))`] : []),
    ...units,
    `\t\t(embedded_fonts no)`,
    `\t)`,
  ].join("\n");
}

/** One unit's body and pins, centred on the origin, connection points on the 2.54 mm grid. */
function unitGeometry(pins: GenPin[], labels = false): { lines: string[]; top: number; bottom: number } {
  const pinLine = (p: GenPin, x: number, y: number, angle: number) =>
    `(pin ${p.type} line (at ${f(x)} ${f(y)} ${angle}) (length ${f(G)})${p.hidden ? " (hide yes)" : ""} (name "${esc(p.name)}" ${font}) (number "${esc(p.number)}" ${font}))`;
  const visible = pins.filter((p) => !p.hidden);
  if (isAmpSection(visible)) {
    // KiCad's op-amp drawing: triangle, + above −, output on the right.
    const plus = visible.find((p) => /\+/.test(p.name))!, minus = visible.find((p) => /-|−/.test(p.name))!, out = visible.find((p) => p.type === "output")!;
    return {
      top: 5.08,
      bottom: 5.08,
      lines: [
        `(polyline (pts (xy -5.08 5.08) (xy 5.08 0) (xy -5.08 -5.08) (xy -5.08 5.08)) (stroke (width 0.254) (type default)) (fill (type background)))`,
        `(text "+" (at -3.81 2.54 0) ${font})`,
        `(text "-" (at -3.81 -2.54 0) ${font})`,
        pinLine(plus, -7.62, 2.54, 0),
        pinLine(minus, -7.62, -2.54, 0),
        pinLine(out, 7.62, 0, 180),
      ],
    };
  }
  const by = (s: PinSide) => visible.filter((p) => p.side === s);
  const L = by("left"), R = by("right"), T = by("top"), B = by("bottom");
  const len = (ps: GenPin[]) => Math.max(0, ...ps.map((p) => p.name.length));
  const charW = 1.15; // ~ width of a 1.27 mm KiCad stroke-font character, with room (FITTED from kicad-cli's drawings)
  const rows = Math.max(L.length, R.length, 1);
  // Top and bottom names run vertically into the body: they need its height between them…
  const vertNames = (T.length ? len(T) * charW + 1 : 0) + (B.length ? len(B) * charW + 1 : 0) + 1;
  const halfH = Math.max(Math.ceil((rows + 1) / 2) * G, Math.ceil(vertNames / 2 / G) * G, G);
  // …and the top and bottom pins sit between the left and right names, so they don't cross them.
  const across = Math.max(T.length, B.length);
  const span = across ? (across - 1) * 2 * G + 2 : 0;
  const side = Math.max(len(L), len(R)) * charW + 1;
  const halfW = Math.max(Math.ceil(((len(L) + len(R)) * charW + 3) / 2 / G) * G, Math.ceil((across ? side + span / 2 + 1 : 0) / G) * G, 2 * G);
  const lines = [`(rectangle (start ${f(-halfW)} ${f(halfH)}) (end ${f(halfW)} ${f(-halfH)}) (stroke (width 0.254) (type default)) (fill (type background)))`];
  const place = (unsorted: GenPin[], side: PinSide) => {
    // Unused (NC) pins after the ones that do something.
    const ps = [...unsorted.filter((p) => p.type !== "no_connect"), ...unsorted.filter((p) => p.type === "no_connect")];
    ps.forEach((p, i) => {
      if (side === "left") lines.push(pinLine(p, -halfW - G, halfH - G * (i + 1), 0));
      else if (side === "right") lines.push(pinLine(p, halfW + G, halfH - G * (i + 1), 180));
      else {
        const x = (i - (ps.length - 1) / 2) * 2 * G;
        lines.push(pinLine(p, x, side === "top" ? halfH + G : -halfH - G, side === "top" ? 270 : 90));
      }
      // Pin names hidden for the whole symbol (it has op-amp sections): the name as text inside the body.
      if (labels) {
        const w = p.name.length * 0.6 + 1;
        const at = side === "left" ? [-halfW + w, halfH - G * (i + 1)] : side === "right" ? [halfW - w, halfH - G * (i + 1)] : [(i - (ps.length - 1) / 2) * 2 * G, side === "top" ? halfH - 1.5 : -halfH + 1.5];
        lines.push(`(text "${esc(p.name)}" (at ${f(at[0]!)} ${f(at[1]!)} 0) ${font})`);
      }
    });
  };
  place(L, "left");
  place(R, "right");
  place(T, "top");
  place(B, "bottom");
  // Hidden stacked pins sit on their visible pin (same position).
  for (const h of pins.filter((p) => p.hidden)) {
    const v = visible.find((p) => p.name === h.name);
    const m = v && lines.find((l) => l.includes(`(number "${esc(v.number)}"`))?.match(/\(at (\S+) (\S+) (\d+)\)/);
    if (m) lines.push(pinLine(h, Number(m[1]), Number(m[2]), Number(m[3])));
  }
  // Fields go beyond the pins' ends (and their numbers).
  return { lines, top: halfH + (T.length ? G + 1.27 : 0), bottom: halfH + (B.length ? G + 1.27 : 0) };
}

/** Add or replace a symbol block in a library's text (or start a library). */
export function upsertLibrarySymbol(libText: string | undefined, name: string, block: string): string {
  const head = `(kicad_symbol_lib\n\t(version 20241209)\n\t(generator "zhinu")\n\t(generator_version "9.0")\n`;
  if (!libText?.trim()) return `${head}${block}\n)\n`;
  const starts = [...libText.matchAll(/^\t\(symbol "((?:[^"\\]|\\.)*)"/gm)];
  const blocks = starts.map((m, i) => ({ name: m[1]!, text: libText.slice(m.index, starts[i + 1]?.index ?? libText.lastIndexOf(")")).trimEnd() }));
  const kept = blocks.filter((b) => b.name !== esc(name)).map((b) => b.text);
  const pre = starts.length ? libText.slice(0, starts[0]!.index).trimEnd() : head.trimEnd();
  return `${pre}\n${[...kept, block].join("\n")}\n)\n`;
}

/** A `sym-lib-table` with an entry for the datasheet library (KiCad's project table format; existing entries kept). */
export function symLibTableWith(table: string | undefined, lib = DATASHEET_LIB): string {
  const entry = `\t(lib (name "${lib}") (type "KiCad") (uri "\${KIPRJMOD}/${lib}.kicad_sym") (options "") (descr "Symbols drawn by Zhinü from datasheets"))`;
  if (!table?.trim()) return `(sym_lib_table\n\t(version 7)\n${entry}\n)\n`;
  if (new RegExp(`\\(name "?${lib}"?\\)`).test(table)) return table;
  return table.replace(/\)\s*$/, `${entry}\n)\n`);
}

export const isPackageName = (s: string) => PACKAGE_RE.test(s);

// ---------- A plain box symbol from a pin list (make_symbol, item 23) ----------

/** One pin of a box symbol: its number (any text, as printed: "1", "BR", "R1"), name, type and side. */
export interface BoxPinSpec {
  number: string;
  name?: string;
  type?: PinType;
  side?: PinSide;
  /**
   * Drawn symbols (the symbol editor, D0166): where the pin's connection point is, in library mm
   * (y up), anywhere (on the body's edge, inside it, outside it); `angle` is the direction it
   * points from there (0 right, 90 up, as KiCad's pin `at` angle), `length` its line (0: a dot).
   */
  at?: { x: number; y: number };
  angle?: number;
  length?: number;
}

/** A drawing of a drawn symbol (library mm, y up): the body is whatever these draw. */
export type DrawnShape =
  | { kind: "rect"; a: { x: number; y: number }; b: { x: number; y: number }; fill?: boolean }
  | { kind: "line"; pts: { x: number; y: number }[] }
  | { kind: "circle"; center: { x: number; y: number }; radius: number; fill?: boolean }
  | { kind: "text"; at: { x: number; y: number }; text: string; size?: number };

export interface BoxSymbolSpec {
  /** Symbol name in the library (letters, digits, _ . + -; anything else becomes _). */
  name: string;
  pins: BoxPinSpec[];
  /** Reference prefix ("U", "S", "K"…; default "U"). */
  reference?: string;
  /** Default Value field (default: the name). */
  value?: string;
  description?: string;
  /** Library nickname for its libId (default the project library, DATASHEET_LIB). */
  lib?: string;
  /** Drawn freely (the symbol editor, D0166): its drawings; pins then need `at`. */
  shapes?: DrawnShape[];
}

/**
 * A plain rectangle with the pins given, on the sides given (else: inputs and passives left,
 * outputs right, power in top, ground bottom, as planSymbol does). The same checks as a datasheet
 * symbol where they apply (pins, duplicates, names, power typed) and the same KiCad text, so
 * kicad-cli can check it and a person can keep it into the project library. Kept small on
 * purpose: the symbol editor (item 27) builds on it.
 */
export function planBoxSymbol(spec: BoxSymbolSpec): SymbolPlan {
  const name = spec.name.trim().replace(/[^\w.+-]+/g, "_") || "Box";
  const checks: SymbolCheck[] = [];
  const pins: GenPin[] = spec.pins.map((p, i) => {
    // KiCad pin names and numbers have no spaces (sch_pin.cpp SCH_PIN::SetName / SetNumber replace them).
    const number = p.number.trim().replace(/\s+/g, "_") || String(i + 1);
    const pinName = (p.name ?? p.number).trim().replace(/\s+/g, "_") || "~";
    const type: PinType = p.type ?? (isGround(pinName) || isSupply(pinName) ? "power_in" : "passive");
    return { number, name: pinName, type, side: "left", unit: 1, hidden: false, row: `pin ${i + 1}` };
  });
  for (const [i, p] of pins.entries()) p.side = spec.pins[i]!.side ?? sideOf(p, false);
  // Passive pins spread over left and right, in the order given, when no side was said (FITTED).
  const free = pins.filter((p, i) => !spec.pins[i]!.side && p.type === "passive");
  if (free.length > 1 && !pins.some((p, i) => spec.pins[i]!.side === "right")) free.slice(Math.ceil(free.length / 2)).forEach((p) => (p.side = "right"));
  checks.push({ id: "pins", level: "error", ok: pins.length > 0, message: pins.length ? `${pins.length} pins` : "No pins" });
  const seen = new Map<string, number>();
  for (const p of pins) seen.set(p.number, (seen.get(p.number) ?? 0) + 1);
  const dups = [...seen].filter(([, n]) => n > 1).map(([k]) => k);
  checks.push({ id: "duplicates", level: "error", ok: !dups.length, message: dups.length ? `Pin number used twice: ${dups.join(", ")}` : "No pin number used twice" });
  const noName = pins.filter((p) => p.name === "~");
  checks.push({ id: "names", level: "warning", ok: !noName.length, message: noName.length ? `Pins without a name: ${noName.map((p) => p.number).join(", ")}` : "Every pin has a name" });
  const badPower = pins.filter((p) => (isGround(p.name) || isSupply(p.name)) && p.type !== "power_in" && p.type !== "power_out");
  checks.push({ id: "power-typed", level: "warning", ok: !badPower.length, message: badPower.length ? `Power-looking pins not typed as power: ${badPower.map((p) => p.name).join(", ")}` : "Power pins are typed power" });
  const drawn = !!spec.shapes?.length || spec.pins.some((p) => p.at);
  if (drawn) {
    // A pin's side is where it points from (a pin pointing right sits on the left), for the list.
    for (const [i, p] of pins.entries()) {
      const a = ((Math.round(spec.pins[i]!.angle ?? 0) % 360) + 360) % 360;
      if (!spec.pins[i]!.side) p.side = a === 0 ? "left" : a === 180 ? "right" : a === 90 ? "bottom" : "top";
    }
    const unplaced = spec.pins.filter((p) => !p.at).map((p) => p.number);
    checks.push({ id: "placed", level: "error", ok: !unplaced.length, message: unplaced.length ? `Pins not placed on the drawing: ${unplaced.join(", ")}` : "Every pin is placed" });
    const where = new Map<string, string>();
    const stacked: string[] = [];
    for (const [i, p] of spec.pins.entries()) {
      if (!p.at) continue;
      const k = `${f(p.at.x)},${f(p.at.y)}`;
      if (where.has(k)) stacked.push(`${where.get(k)} and ${pins[i]!.number}`);
      else where.set(k, pins[i]!.number);
    }
    checks.push({ id: "stacked", level: "warning", ok: !stacked.length, message: stacked.length ? `Pins on the same spot (they'd be joined): ${stacked.join("; ")}` : "No two pins on the same spot" });
  }
  const plan: SymbolPlan = { name, libId: `${spec.lib ?? DATASHEET_LIB}:${name}`, package: drawn ? "drawn" : "box", units: 1, unitNames: ["A"], pins, footprint: "", checks, kicad: "", block: "" };
  const value = spec.value ?? spec.name;
  if (drawn) {
    plan.block = drawnBlock(name, spec, pins, spec.reference ?? "U", value);
    plan.kicad = `(kicad_symbol_lib\n\t(version 20241209)\n\t(generator "zhinu")\n\t(generator_version "9.0")\n${plan.block}\n)\n`;
    return plan;
  }
  plan.block = symbolBlock(plan, { part: { mpn: value, description: spec.description ?? `${value}: a box symbol from a pin list (drawn by Zhinü)` }, source: { name: "pin list" }, partClass: "other" } as Pick<DatasheetDoc, "part" | "source" | "partClass">, spec.reference ?? "U");
  plan.kicad = `(kicad_symbol_lib\n\t(version 20241209)\n\t(generator "zhinu")\n\t(generator_version "9.0")\n${plan.block}\n)\n`;
  return plan;
}

/**
 * A drawn symbol's KiCad text (D0166): its shapes in unit 0 ("_0_1", drawn for every unit), its
 * pins where they were put ("_1_1"), as KiCad 9.0.8 writes them (sch_io_kicad_sexpr_lib_cache.cpp
 * saveSymbol / saveSymbolDrawItem / savePin: rectangle start/end, polyline pts, circle center
 * radius, text, pin `(at x y angle) (length l)`). KiCad accepts a pin anywhere, so nothing moves.
 */
function drawnBlock(name: string, spec: BoxSymbolSpec, pins: GenPin[], reference: string, value: string): string {
  const nm = esc(name);
  const stroke = "(stroke (width 0.254) (type default))";
  const fill = (on?: boolean) => `(fill (type ${on ? "background" : "none"}))`;
  const shapes = (spec.shapes ?? []).map((g) =>
    g.kind === "rect" ? `(rectangle (start ${f(g.a.x)} ${f(g.a.y)}) (end ${f(g.b.x)} ${f(g.b.y)}) ${stroke} ${fill(g.fill)})`
    : g.kind === "line" ? `(polyline (pts ${g.pts.map((q) => `(xy ${f(q.x)} ${f(q.y)})`).join(" ")}) ${stroke} ${fill(false)})`
    : g.kind === "circle" ? `(circle (center ${f(g.center.x)} ${f(g.center.y)}) (radius ${f(g.radius)}) ${stroke} ${fill(g.fill)})`
    : `(text "${esc(g.text)}" (at ${f(g.at.x)} ${f(g.at.y)} 0) (effects (font (size ${f(g.size ?? 1.27)} ${f(g.size ?? 1.27)}))))`);
  const pinLines = spec.pins.map((sp, i) => {
    const p = pins[i]!, at = sp.at ?? { x: 0, y: 0 };
    return `(pin ${p.type} line (at ${f(at.x)} ${f(at.y)} ${f(((Math.round(sp.angle ?? 0) % 360) + 360) % 360)}) (length ${f(sp.length ?? G)}) (name "${esc(p.name)}" ${font}) (number "${esc(p.number)}" ${font}))`;
  });
  let top = 0, bottom = 0;
  const ys = [...(spec.shapes ?? []).flatMap((g) => (g.kind === "rect" ? [g.a.y, g.b.y] : g.kind === "line" ? g.pts.map((q) => q.y) : g.kind === "circle" ? [g.center.y + g.radius, g.center.y - g.radius] : [g.at.y])), ...spec.pins.map((p) => p.at?.y ?? 0)];
  if (ys.length) (top = Math.max(...ys)), (bottom = Math.min(...ys));
  const prop = (k: string, v: string, y: number, hide = false) => `\t\t(property "${esc(k)}" "${esc(v)}" (at 0 ${f(y)} 0) (effects (font (size 1.27 1.27))${hide ? " (hide yes)" : ""}))`;
  return [
    `\t(symbol "${nm}"`,
    `\t\t(pin_names (offset 0.508))`,
    `\t\t(exclude_from_sim no)`,
    `\t\t(in_bom yes)`,
    `\t\t(on_board yes)`,
    prop("Reference", reference, top + 2.54),
    prop("Value", value, bottom - 2.54),
    prop("Footprint", "", 0, true),
    prop("Datasheet", "", 0, true),
    prop("Description", spec.description ?? `${value}: a symbol drawn in Zhinü's symbol editor`, 0, true),
    `\t\t(symbol "${nm}_0_1"`,
    ...shapes.map((l) => `\t\t\t${l}`),
    `\t\t)`,
    `\t\t(symbol "${nm}_1_1"`,
    ...pinLines.map((l) => `\t\t\t${l}`),
    `\t\t)`,
    `\t\t(embedded_fonts no)`,
    `\t)`,
  ].join("\n");
}
