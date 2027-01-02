/**
 * A part's limits, read from its datasheet record for the limit watcher (D0599): which quantity between or through which
 * pins may not pass which number, for how long, and the page that says so. Values come only from the record; a row that
 * doesn't say enough (which pin, a sentence instead of a number) becomes "not checked" with the reason, never a guess.
 *
 * Both forms of a record are read: format 2 marks a limit with `at.rating: "absolute maximum"` and names pins in
 * `at.pins`; the published form (schemaVersion 4) says it in the table's name, the row's label or its parameter.
 * Portable (D0019).
 */
import type { DatasheetView } from "./datasheet-records.ts";

/** One end of a limit: a number, or a number above a pin ("VDD + 4.0"). */
export interface LimitBound {
  value: number;
  /** Record pin names the number is counted from. */
  above?: string;
  /** The pin `above` is itself measured against, when it isn't the one the limit is: "VS + 0.2" with VS the whole supply. */
  to?: string;
}
/**
 * How long a limit holds. "moment": no longer than it takes to be measured (voltages, peak currents). "heat": a load that
 * goes on (rated power, an average current), compared with an average. "pulse": only for a pulse of at most `seconds`.
 */
export type LimitTime = { kind: "moment" } | { kind: "heat" } | { kind: "pulse"; seconds: number; duty?: number };

/** What is measured, in the record's own pin names. */
export type LimitOf =
  | { kind: "voltage"; plus: string[]; minus: string; /** Either way round: a transistor's polarity isn't in every record. */ size?: true }
  | { kind: "current"; pins: string[]; /** Together, not each. */ sum?: true; /** Out of the pin counts as positive. */ out?: true; size?: true }
  | { kind: "power" };

export interface PartLimit {
  /** The record's row. */
  id: string;
  /** In words: "reverse voltage", "VBUS voltage". */
  what: string;
  /** Limits with the same group are about the same thing (continuous and pulsed, at 25 and 70 °C). */
  group: string;
  of: LimitOf;
  min?: LimitBound;
  max?: LimitBound;
  unit: "V" | "A" | "W";
  time: LimitTime;
  /** The conditions and notes of the row, as the record has them. */
  given?: string;
  page?: number;
  source?: string;
}
export interface LimitNotChecked {
  what: string;
  why: string;
  page?: number;
}
export interface PartLimits {
  limits: PartLimit[];
  notChecked: LimitNotChecked[];
  /** The record has temperature or static (ESD) limits; a circuit simulation has neither. */
  notSimulated: string[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));

/** A record's pin, by the name the datasheet prints. */
export interface RecordPin {
  name: string;
  /** Its number in each package. */
  numbers: string[];
  type: string;
  description: string;
}
/** Datasheet pin names compared: KiCad's overbar and case don't count. */
export const pinKey = (n: string) => n.replace(/~\{([^}]*)\}/g, "$1").trim().toUpperCase();

export function recordPins(view: Pick<DatasheetView, "records">): RecordPin[] {
  return view.records.filter((r) => r.kind === "claim" && isObj(r.pin)).map((r) => {
    const p = r.pin as Obj;
    return { name: str(p.name), numbers: isObj(p.numbers) ? [...new Set(Object.values(p.numbers).map(str))] : [], type: str(p.type), description: str(p.description) };
  });
}

const GROUND = /^(GND\d*|[APD]GND|VSS[AD]?\d*|V-|VCC-|VEE|VS-|COM)$/;
const isGround = (p: RecordPin) => GROUND.test(pinKey(p.name));
const isSupply = (p: RecordPin) => p.type === "power_in" && !isGround(p);
/** The pin voltages are measured against: a ground if there is one, else the negative supply. */
const groundOf = (pins: RecordPin[]) => ([/^(GND|VSS)$/, /GND|^VSS/].map((re) => pins.find((p) => re.test(pinKey(p.name)) && isGround(p))).find(Boolean) ?? pins.find(isGround))?.name;
/** A simulation runs near 25 °C: of two rows for one thing the one for a hot part isn't compared (alone, it holds when cooler too). */
const HOT = 30;
const degrees = (at: Obj) => Math.max(...Object.entries(at).filter(([k]) => /temperature$/.test(k)).map(([, v]) => Number(/^\s*([-+]?\d+(?:\.\d+)?)/.exec(str(v))?.[1] ?? NaN)).filter(Number.isFinite), -Infinity);

// ---------- Numbers ----------

const SCALE: Record<string, [PartLimit["unit"], number]> = { V: ["V", 1], MV: ["V", 1e-3], KV: ["V", 1e3], A: ["A", 1], MA: ["A", 1e-3], UA: ["A", 1e-6], "µA": ["A", 1e-6], W: ["W", 1], MW: ["W", 1e-3], UW: ["W", 1e-6], KW: ["W", 1e3] };
const scaleOf = (unit: unknown) => {
  const u = str(unit).replace("μ", "µ");
  // "MW" would be megawatts: only a lower-case m is milli.
  if (/^M[VAW]$/.test(u)) return undefined;
  return SCALE[u.toUpperCase().replace("Μ", "µ")] ?? SCALE[u];
};
const NUM = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;
/** "5.8", "±20", "VCC + 0.3", "VCC": a bound (`both`: the other end is its negative), or undefined. */
function boundOf(v: unknown, scale: number, pins: RecordPin[], symbols: Symbols = new Map()): (LimitBound & { both?: true }) | undefined {
  const t = str(v).replace(/[−–]/g, "-").replace(/\s*V$/, "").trim();
  if (NUM.test(t)) return { value: Number(t) * scale };
  if (/^±/.test(t) && NUM.test(t.slice(1).trim())) return { value: Number(t.slice(1)) * scale, both: true };
  const m = /^\(?([A-Za-z][\w+\-]*?)\)?(?:\s*([-+])\s*(\d+\.?\d*|\.\d+))?$/.exec(t);
  const pin = m && pins.find((p) => pinKey(p.name) === pinKey(m[1]!));
  const from = pin ? { above: pin.name } : m ? symbols.get(m[1]!.toUpperCase()) : undefined;
  return m && from ? { value: (m[3] ? Number(`${m[2]}${m[3]}`) : 0) * scale, ...from } : undefined;
}
/** Voltages a formula may name that are no pin: the `printed.symbol` of a supply's own row, as the pins it lies between. */
type Symbols = Map<string, { above: string; to: string }>;
function symbolsOf(records: Obj[], pins: RecordPin[], ground: string | undefined): Symbols {
  const out: Symbols = new Map(), supplies = pins.filter(isSupply);
  for (const r of records) {
    const symbol = isObj(r.printed) ? str(r.printed.symbol).trim().toUpperCase() : "";
    const named = str(isObj(r.at) ? r.at.pins : "").split(",").map(pinKey).filter(Boolean);
    const of = named.length ? supplies.filter((p) => named.includes(pinKey(p.name))) : supplies;
    if (symbol && ground && str(r.quantity) === "supply_voltage" && of.length === 1) out.set(symbol, { above: of[0]!.name, to: ground });
  }
  return out;
}
const plain = (b: LimitBound & { both?: true }): LimitBound => ({ value: b.value, ...(b.above ? { above: b.above } : {}), ...(b.to ? { to: b.to } : {}) });

const SECONDS: Record<string, number> = { ns: 1e-9, us: 1e-6, "µs": 1e-6, ms: 1e-3, s: 1 };
/** How long, from `at` and the row's text: a pulse's length when the record gives one. */
function pulseOf(text: string): { seconds: number; duty?: number } | undefined {
  const m = /(\d+(?:\.\d+)?)\s*(ns|us|µs|ms|s)\b/.exec(text.replace("μ", "µ"));
  if (!m) return undefined;
  const d = /duty(?:\s*(?:cycle|factor))?\s*(?:<=|≤|<|=)?\s*(?:(\d+)\s*\/\s*(\d+)|(\d+(?:\.\d+)?)\s*%)/i.exec(text);
  return { seconds: Number(m[1]) * SECONDS[m[2]!]!, ...(d ? { duty: d[1] ? Number(d[1]) / Number(d[2]) : Number(d[3]) / 100 } : {}) };
}

// ---------- What a row is about ----------

/** Rows of a ratings table that describe the part rather than limit it. */
const DESCRIBES = /^(forward_voltage|reverse_current|capacitance|junction_capacitance|reverse_recovery_time|thermal_.*|working_voltage|derating|rms_voltage|fusing_rating|max_clock_frequency|max_drive_level|max_on_resistance|equation|test_method)$/;
const TEMPERATURE = /temperature/, STATIC = /^esd_|isolation_voltage/;
/** Limits that are limits by what they are, in records that don't say so (a resistor's rated power). */
const RATED = /^max_(power|voltage|current|drain_source_voltage|gate_source_voltage|drain_gate_voltage|drain_current|collector_emitter_voltage|collector_base_voltage|emitter_base_voltage|collector_current|reverse_voltage|forward_current|supply_voltage|input_voltage|output_voltage|output_current)$/;
/** The published form's rows without a quantity: what their parameter says. */
const PARAMETERS: [RegExp, string][] = [
  [/differential input voltage/i, "differential_input_voltage"], [/input.?output voltage differential/i, "input_output_voltage"], [/peak forward current/i, "peak_surge_current"],
  [/^(DC )?input voltage/i, "input_voltage"], [/^supply voltage/i, "supply_voltage"], [/^output voltage/i, "output_voltage"], [/^output current/i, "output_current"], [/^cathode voltage/i, "cathode_voltage"], [/cathode current/i, "cathode_current"],
  [/temperature/i, "junction_temperature"], [/^collector.emitter voltage/i, "collector_emitter_voltage"],
  [/voltage at|(FEEDBACK|OUTPUT).* voltage$/i, "pin_voltage"],
];

const PAIRS: Record<string, [RegExp, RegExp, string]> = {
  collector_emitter_voltage: [/^C(OLLECTOR)?$/, /^E(MITTER)?$/, "collector-emitter voltage"],
  collector_base_voltage: [/^C(OLLECTOR)?$/, /^B(ASE)?$/, "collector-base voltage"],
  emitter_base_voltage: [/^E(MITTER)?$/, /^B(ASE)?$/, "emitter-base voltage"],
  drain_source_voltage: [/^D(RAIN)?$/, /^S(OURCE)?$/, "drain-source voltage"],
  drain_gate_voltage: [/^D(RAIN)?$/, /^G(ATE)?$/, "drain-gate voltage"],
  gate_source_voltage: [/^G(ATE)?$/, /^S(OURCE)?$/, "gate-source voltage"],
};
const ANODE = /^(A|ANODE)$/, CATHODE = /^(K|CATHODE)$/;
const VIN = /^(V?IN|VI|INPUT|\+?VIN)$/, VOUT = /^(V?OUT|VO|OUTPUT)$/;

/** The diodes of a part by pin names: A and K; A1, K2 and K1/A2; A1, A2 and a shared K. */
function diodesOf(pins: RecordPin[]): { a: string; k: string }[] {
  const find = (re: RegExp) => pins.filter((p) => pinKey(p.name).split("/").some((n) => re.test(n))).map((p) => p.name);
  const [a, k] = [find(ANODE), find(CATHODE)];
  const as = [1, 2, 3, 4].map((i) => find(new RegExp(`^A(NODE)?${i}$`))[0] ?? (a.length === 1 ? a[0] : undefined));
  const ks = [1, 2, 3, 4].map((i) => find(new RegExp(`^(K|CATHODE)${i}$`))[0] ?? (k.length === 1 ? k[0] : undefined));
  const out = as.flatMap((x, i) => (x && ks[i] ? [{ a: x, k: ks[i]! }] : []));
  return out.filter((d, i) => out.findIndex((e) => e.a === d.a && e.k === d.k) === i);
}

/** Record pins a text names ("VDD and VDDA", "Q7S", "each of Q0 to Q7", "any I/O pin, VBUS and RST"). */
function pinsNamed(text: string, pins: RecordPin[]): string[] {
  const words = text.toUpperCase();
  const out = new Set<string>();
  const range = /\b([A-Z_]+)(\d+)\s*(?:TO|-|–|\.\.)\s*\1(\d+)\b/g;
  for (let m; (m = range.exec(words)); ) for (let i = Number(m[2]); i <= Number(m[3]); i++) for (const p of pins) if (pinKey(p.name) === `${m[1]}${i}`) out.add(p.name);
  for (const p of pins) {
    const k = pinKey(p.name);
    // One letter is a word as often as a pin.
    if (k.length < 2 || GROUND.test(k)) continue;
    const at = new RegExp(`(^|[^A-Z0-9_+\\-])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Z0-9_+\\-])`);
    if (at.test(words)) out.add(p.name);
  }
  const signal = pins.filter((p) => !isGround(p) && !/^power|no_connect|^nc$/i.test(p.type));
  const stands = (p: RecordPin) => (/(doesn't stand|not) 5 ?V|isn't 5 ?V/i.test(p.description) ? false : /stands 5 ?V|5 ?V.tolerant/i.test(p.description) ? true : undefined);
  // "5 V tolerant pins" and "any other pin": only as far as each pin's own row says which it is.
  if (/5 V TOLERANT/.test(words)) return signal.filter((p) => stands(p) === !/(AREN'T|NOT) 5 V/.test(words)).map((p) => p.name);
  if (/ANY OTHER PIN|OTHER PINS/.test(words)) return signal.filter((p) => stands(p) === false).map((p) => p.name);
  if (/\bANY I\/O PIN|\bALL I\/O|\bANY PIN|\bONE PIN\b/.test(words)) for (const p of signal) out.add(p.name);
  return [...out];
}

/** The rows of a family's table a placed part is: keys compared with what is known of it (package, value). */
function familyValue(view: DatasheetView, r: Obj, known: Record<string, string>): string | { why: string } {
  const [file, col] = str(r.column).split("#") as [string, string | undefined];
  const text = view.files[file];
  if (!text || !col) return { why: `its table ${file} isn't there` };
  const rows = text.trim().split(/\r?\n/).map(csvLine);
  const head = rows[0]!.map((h) => h.replace(/\s*\[.*\]$/, "").trim());
  const at = head.indexOf(col);
  const keys = head.flatMap((h, i) => (h.startsWith("when.") ? [{ key: h.slice(5), i }] : []));
  const values = new Set<string>(), open = new Set<string>();
  for (const row of rows.slice(1)) {
    const v = row[at]?.trim();
    if (!v) continue;
    const left = keys.filter(({ key, i }) => row[i]?.trim() && known[key] === undefined).map((k) => k.key);
    if (!keys.every(({ key, i }) => !row[i]?.trim() || known[key] === undefined || row[i]!.split("|").some((x) => sameValue(x, known[key]!)))) continue;
    values.add(v);
    for (const k of left) open.add(k);
  }
  if (values.size === 1) return [...values][0]!;
  return { why: values.size ? `it depends on the ${[...open].join(" and ") || "type"}, which this part doesn't say` : "the datasheet has no row for this part's values" };
}
const sameValue = (a: string, b: string) => {
  const n = (s: string) => s.trim().toLowerCase().replace(/(ohm|Ω|ω|f|h)$/i, "").replace(/^(\d+)(k|m|r|n|p|u|µ)(\d+)$/, "$1.$3$2").replace(/µ/g, "u").replace(/r$/, "");
  return n(a) === n(b);
};
function csvLine(l: string): string[] {
  const out: string[] = [];
  for (const m of l.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)) out.push((m[1]?.replace(/""/g, '"') ?? m[2] ?? "").trim());
  return out;
}

const samePackage = (a: string, b: string | undefined) => !!b && a.split(/[|,]/).some((x) => ((m, n) => m === n || m.startsWith(n) || n.startsWith(m))(x.replace(/[\s_-]/g, "").toUpperCase(), b.replace(/[\s_-]/g, "").toUpperCase()));

/** A sentence that is a range: "-0.3 V to VCC + 0.3 V", with what stands before it ("5 V tolerant pins:", "for less than 20 ns"). */
function rangesIn(text: string): { head: string; min: string; max: string }[] | undefined {
  const side = "(?:[-+−±]?\\d[\\d.]*|[A-Z][\\w]*(?:\\s*[-+−]\\s*\\d[\\d.]*)?)";
  const re = new RegExp(`^(.*?)(${side})\\s*V?\\s+to\\s+(${side})\\s*V?$`);
  const out = text.split(";").map((c) => re.exec(c.trim()));
  return out.every(Boolean) ? out.map((m) => ({ head: m![1]!.trim(), min: m![2]!, max: m![3]! })) : undefined;
}

const mayBeClaim = (line: string) => {
  try {
    const r = JSON.parse(line) as unknown;
    return !isObj(r) || r.kind === undefined || r.kind === "claim";
  } catch {
    return true;
  }
};

// ---------- The reader ----------

/**
 * The limits in a part's record. `known`: what the placed part says of itself (package, value, voltage), which picks the
 * row of a family.
 */
export function partLimits(view: DatasheetView, known: Record<string, string> = {}): PartLimits {
  const pins = recordPins(view);
  const ground = groundOf(pins);
  const partClass = str((view.header as unknown as Obj).partClass);
  const out: PartLimits = { limits: [], notChecked: [], notSimulated: [] };
  const diodes = diodesOf(pins);
  const repetitive = new Set((view.records as Obj[]).filter((r) => /^repetitive_peak_/.test(str(r.quantity))).map((r) => str(r.id)));
  // ±18 V supplies: the sheet counts from the middle of the two supplies, which is no pin of the part.
  const split = view.records.some((r) => (r as Obj).quantity === "negative_supply_voltage");
  const symbols = symbolsOf(view.records as Obj[], pins, ground);
  const twoEnds = pins.length === 2 ? pins : undefined;

  // A row that can't be read may be a limit.
  for (const k of view.kept ?? []) if (mayBeClaim(k.text)) out.notChecked.push({ what: "a row of its record", why: `it can't be read (${view.problems?.find((p) => p.line === k.line)?.message ?? `line ${k.line}`})` });
  for (const r of view.records as Obj[]) {
    if (r.kind !== "claim" || isObj(r.pin)) continue;
    const at = isObj(r.at) ? r.at : {}, from = isObj(r.from) ? r.from : {};
    const words = [from.table, from.figure, r.parameter, r.label].map(str).join(" ");
    let q = str(r.quantity) || PARAMETERS.find(([re]) => re.test(str(r.parameter)))?.[1] || "";
    // What a capacitor or a resistor is rated for is what may be across it.
    if (q === "rated_voltage" && twoEnds && /^(capacitor|resistor|varistor|ferrite_bead|inductor)/.test(partClass)) q = "max_voltage";
    const rated = RATED.test(q);
    const marked = str(at.rating) === "absolute maximum" || /absolute.max|limiting val|maximum rat|largest allowed/i.test(`${words} ${str(r.value)}`) || /limit that may not be passed|never to be passed/i.test(`${str(r.note)} ${str(r.value)}`) || /(^|[-.])abs($|[-.])/.test(str(r.id));
    if (str(at.rating) === "recommended" || (!at.rating && /recommended|operating conditions/i.test(words)) || !(marked || rated) || DESCRIBES.test(q)) continue;
    if (!/^max_(power|voltage|current)$/.test(q)) q = q.replace(/^max_/, "");
    // A marking code or a soldering profile in the same table.
    if (!q && !r.unit && !/voltage|current|power/i.test(words)) continue;
    const name = (q || str(r.parameter) || str(r.id)).replace(/_/g, " ").replace(/^max /, "");
    const page = typeof from.page === "number" ? from.page : undefined, where = { ...(page !== undefined ? { page } : {}) };
    if (TEMPERATURE.test(q) || STATIC.test(q)) {
      const k = TEMPERATURE.test(q) ? "temperature" : q === "isolation_voltage" ? "isolation" : "static (ESD)";
      if (!out.notSimulated.includes(k)) out.notSimulated.push(k);
      continue;
    }
    const label = [str(r.label), q === "pin_voltage" ? str(r.parameter) : "", str(at.pins), str(at.which)].filter(Boolean).join(", ");
    const no = (why: string) => out.notChecked.push({ what: label && !name.includes(label.toLowerCase()) ? `${name} (${label})` : name, why, ...where });
    const given = [...Object.entries(at).filter(([k]) => !["rating", "pins", "against"].includes(k)).map(([k, v]) => `${k.replace(/_/g, " ")} ${str(v).replace(/\bCel\b/g, "°C")}`), str(r.conditions), str(r.note)].map((t) => t.trim().replace(/\.$/, "")).filter(Boolean).join("; ");

    const pack = str(at.package);
    if (pack && !samePackage(pack, known["package"])) {
      const others = new Set((view.records as Obj[]).filter((x) => x.quantity === r.quantity && isObj(x.at) && x.at.package).map((x) => str((x.at as Obj).package)));
      // The only package a sheet has needs no saying; of several the part must say which.
      if (others.size > 1) { if (!known["package"] || ![...others].some((p) => samePackage(p, known["package"]))) no(`it is for the package ${pack}, and this part doesn't say which it is in`); continue; }
    }
    if (/between any two/i.test(label)) { no("it compares pins that carry the same name"); continue; }

    // The numbers: one range, or a sentence's.
    let ranges: { head: string; min?: unknown; max?: unknown }[];
    if (typeof r.column === "string") {
      const v = familyValue(view, r, known);
      if (typeof v !== "string") { no(v.why); continue; }
      ranges = [{ head: "", max: v }];
    } else if (r.min !== undefined || r.max !== undefined) ranges = [{ head: "", min: r.min, max: r.max }];
    else {
      const s = rangesIn(str(r.value).replace(/^largest allowed,?\s*/i, ""));
      if (!s) { no(/^not stated/i.test(str(r.value)) ? "the datasheet doesn't give it" : "the record has it as a sentence, not as numbers"); continue; }
      ranges = s;
    }
    const unit = scaleOf(r.unit ?? (/_voltage$|^voltage/.test(q) ? "V" : undefined)) ?? (/voltage/i.test(name) && !r.unit ? SCALE["V"] : undefined);
    if (!unit) { no(`its unit ${str(r.unit) || "is missing"}${r.unit ? " isn't one Qixi compares" : ""}`); continue; }

    for (const range of ranges) {
      const lo = range.min === undefined ? undefined : boundOf(range.min, unit[1], pins, symbols), hi = range.max === undefined ? undefined : boundOf(range.max, unit[1], pins, symbols);
      if ((range.min !== undefined && !lo) || (range.max !== undefined && !hi)) { no(`"${str(!lo && range.min !== undefined ? range.min : range.max)}" isn't a number, or a pin or supply of the record and a number`); continue; }
      const text = [label, range.head].filter(Boolean).join(", ");
      // "Pin Q7S." and "Each of Q0 to Q7." are said in a note as often as in the label.
      const fromNote = /^(pins?|each of|only)\b/i.test(str(r.note)) ? str(r.note).split(/\.(\s|$)/)[0]! : "";
      // `at.pins` is a list of the record's own names; anything else is read as text.
      const listed = str(at.pins).split(",").map((x) => pinKey(x)).filter(Boolean), exact = listed.map((k) => pins.find((p) => pinKey(p.name) === k)?.name);
      const named = listed.length && exact.every((x) => x !== undefined) ? [...new Set(exact as string[])] : pinsNamed([text.replace(/\bagainst\s+\S+/i, ""), fromNote].join(" "), pins);
      const against = str(at.against) || /\bagainst\s+(\S+)/i.exec(text)?.[1] || "";
      const ref = against ? pins.find((p) => pinKey(p.name) === pinKey(against))?.name : ground;
      const timeText = [str(at.pulse), str(at.duration), str(at.mode), range.head].join(" ");
      const pulse = pulseOf(timeText);
      const only = { ...(lo ? { min: plain(lo) } : hi?.both ? { min: { value: -hi.value } } : {}), ...(hi ? { max: plain(hi) } : lo?.both ? { max: { value: lo.value } } : {}) };
      const push = (what: string, group: string, of: LimitOf, time: LimitTime = pulse ? { kind: "pulse", ...pulse } : { kind: "moment" }, bounds: Pick<PartLimit, "min" | "max"> = only) =>
        out.limits.push({ id: str(r.id), what, group, of, ...bounds, unit: unit[0], time, ...(given ? { given } : {}), ...(page !== undefined ? { page } : {}), ...(from.source ? { source: str(from.source) } : {}) });
      /** One size for both directions: |x| at most the larger number. */
      const size = { max: { value: Math.max(Math.abs(hi?.value ?? 0), Math.abs(lo?.value ?? 0)) } };
      const voltages = (list: string[], what = "voltage") => {
        // ±22 V at an input counts from the middle of two supplies, unless the part has a real ground.
        const even = hi && lo && !hi.above && !lo.above && hi.value === -lo.value;
        if (ref && /^(V-|VCC-|VEE|VS-)$/.test(pinKey(ref)) && !at.against && (split || hi?.both || even)) return no("it is counted from the middle of the two supplies, which is no pin of the part");
        if (!ref) return no("the record doesn't say which pin it is measured against");
        const volts = list.filter((p) => p !== ref);
        if (!volts.length) return no("the record doesn't say which pin it is for");
        // "At most the supply, below a 32 V supply" stands beside "32 V": both hold, neither allows more than the other.
        const overSupply = only.max?.above !== undefined && pins.some((p) => p.name === only.max!.above && isSupply(p)) && at.supply_voltage !== undefined;
        for (const p of volts) push(`${p} ${what}`, overSupply ? `vs:${p}` : `v:${p}`, { kind: "voltage", plus: [p], minus: ref });
      };
      const signals = (type: RegExp) => pins.filter((p) => type.test(p.type) && !isGround(p)).map((p) => p.name);
      const pair = PAIRS[q];

      if (pair) {
        const [a, b] = [pins.filter((p) => pair[0].test(pinKey(p.name))), pins.filter((p) => pair[1].test(pinKey(p.name)))];
        if (a.length !== 1 || b.length !== 1) { no("the record doesn't say which pins these are"); continue; }
        push(pair[2], q, { kind: "voltage", plus: [a[0]!.name], minus: b[0]!.name, size: true }, undefined, size);
      } else if (/^(repetitive_peak_|non_repetitive_peak_)?reverse_voltage$/.test(q)) {
        if (!diodes.length) { no("the record doesn't say which pins are anode and cathode"); continue; }
        if (/^non_/.test(q) && !pulse) { no("it is for a single pulse whose length the record doesn't give"); continue; }
        diodes.forEach((d, i) => push("reverse voltage", `vr:${i}`, { kind: "voltage", plus: [d.k], minus: d.a }, undefined, { max: size.max }));
      } else if (/^(forward_current|average_forward_current|repetitive_peak_forward_current|peak_surge_current)$/.test(q)) {
        if (!diodes.length) { no("the record doesn't say which pins are anode and cathode"); continue; }
        if (q === "peak_surge_current" && !pulse) { no("it is for a single pulse whose length the record doesn't give"); continue; }
        diodes.forEach((d, i) => {
          // Of two pins take the one no other diode shares.
          const own = diodes.filter((x) => x.a === d.a).length === 1 && !diodes.some((x) => x.k === d.a), alone = diodes.filter((x) => x.k === d.k).length === 1 && !diodes.some((x) => x.a === d.k);
          if (!own && !alone) return no("its diodes share every pin, so no pin has one diode's current");
          push(q === "average_forward_current" ? "average forward current" : "forward current", `if:${i}`, { kind: "current", pins: [own ? d.a : d.k], ...(own ? {} : { out: true }) }, q === "average_forward_current" ? { kind: "heat" } : undefined, { max: size.max });
        });
      } else if (/^(pulsed_|peak_)?(collector|drain)_current$/.test(q)) {
        const c = q.endsWith("collector_current");
        const p = pins.filter((x) => (c ? /^C(OLLECTOR)?$/ : /^D(RAIN)?$/).test(pinKey(x.name)));
        if (p.length !== 1) { no("the record doesn't say which pin it is"); continue; }
        push(c ? "collector current" : "drain current", c ? "ic" : "id", { kind: "current", pins: [p[0]!.name], size: true }, /pulsed|peak/i.test(`${q} ${timeText}`) && !pulse ? { kind: "pulse", seconds: Infinity } : /continuous/i.test(timeText) ? { kind: "heat" } : undefined, size);
      } else if (q === "max_power" || q === "power_dissipation") {
        if (/^(tvs|zener)$/.test(partClass) && pulse) { no("a surge's power depends on its exact shape"); continue; }
        push("power", "power", { kind: "power" }, pulse && !/^\s*$/.test(str(at.pulse)) ? { kind: "pulse", ...pulse } : { kind: "heat" });
      } else if (q === "supply_voltage" || (q === "max_voltage" && !twoEnds)) {
        const supplies = pins.filter(isSupply).map((p) => p.name);
        // Split supplies (±18 V) say nothing of the whole unless the sheet does.
        if (hi?.both) { no("a split supply's two halves: the record doesn't say against which pin"); continue; }
        const list = named.length ? named : /feedback/i.test(text) ? pins.filter((p) => /^(FB|FEEDBACK|ADJ|VSENSE)$/.test(pinKey(p.name))).map((p) => p.name) : q === "max_voltage" && !/supply/i.test(text) ? [] : supplies;
        if (!named.length && list.length > 1) { no(`the part has ${list.length} supply pins and the record doesn't say which`); continue; }
        voltages(list, list.every((p) => supplies.includes(p)) && !named.length ? "supply voltage" : "voltage");
      } else if (q === "max_voltage" && twoEnds) {
        push("voltage across it", "v", { kind: "voltage", plus: ["#1"], minus: "#2", size: true }, undefined, size);
      } else if (q === "input_voltage" || q === "common_mode_voltage") {
        const reg = /regulator|ldo|converter/.test(partClass);
        const vin = pins.filter((p) => VIN.test(pinKey(p.name))).map((p) => p.name);
        const list = named.length ? named : reg || vin.length === 1 ? vin : range.head ? [] : signals(/^(input|bidirectional)$/);
        voltages(list);
        // "Below a 32 V supply at most the supply": a second limit, said in the row's note.
        const supplies = pins.filter(isSupply);
        if (ref && supplies.length === 1 && /at most the supply\b/i.test(str(r.note)) && !(split || hi?.both))
          for (const p of list) push(`${p} voltage above ${supplies[0]!.name}`, `vs:${p}`, { kind: "voltage", plus: [p], minus: ref }, undefined, { max: { value: 0, above: supplies[0]!.name } });
      } else if (q === "pin_voltage") voltages(named);
      else if (q === "output_voltage") voltages(named.length ? named : signals(/^(output|open_collector|open_emitter|tri_state|power_out)$/));
      else if (q === "input_output_voltage") {
        const [i, o] = [pins.find((p) => VIN.test(pinKey(p.name))), pins.find((p) => VOUT.test(pinKey(p.name)))];
        if (!i || !o) { no("the record doesn't say which pins are input and output"); continue; }
        push("voltage from input to output", "vio", { kind: "voltage", plus: [i.name], minus: o.name });
      } else if (q === "differential_input_voltage") {
        const n = out.limits.length;
        for (const p of pins) {
          const k = pinKey(p.name), other = /^(\d?IN\d?|V?INP?\d?)\+$|^(\d?IN\d?)\+$/.test(k) ? pins.find((x) => pinKey(x.name) === k.replace(/\+$/, "-")) : undefined;
          if (other) push(`${p.name} to ${other.name} voltage`, `vd:${p.name}`, { kind: "voltage", plus: [p.name], minus: other.name });
        }
        if (out.limits.length === n) no("the record doesn't say which inputs are a pair");
      } else if (q === "cathode_voltage" || q === "cathode_current") {
        const [a, k] = [pins.find((p) => ANODE.test(pinKey(p.name))), pins.find((p) => CATHODE.test(pinKey(p.name)))];
        if (!a || !k) { no("the record doesn't say which pins are anode and cathode"); continue; }
        if (q === "cathode_voltage") push("cathode voltage", "vka", { kind: "voltage", plus: [k.name], minus: a.name });
        else push("cathode current", "ik", { kind: "current", pins: [k.name] });
      } else if (/^(output_current|output_sink_current|output_source_current|max_current|supply_current|ground_current)$/.test(q)) {
        const outs = signals(/^(output|open_collector|open_emitter|tri_state|power_out)$/);
        const list = named.length ? named : q === "output_current" || q === "output_sink_current" ? outs : q === "ground_current" && ground ? [ground] : q === "supply_current" ? pins.filter(isSupply).map((p) => p.name) : [];
        if (!list.length) { no("the record doesn't say which pin it is for"); continue; }
        if (q === "output_sink_current") for (const p of list) push(`${p} current into the pin`, `i:${p}`, { kind: "current", pins: [p] }, undefined, { max: size.max });
        else if (/together|total|whole chip/i.test(`${text} ${str(r.note)}`) && list.length > 1) push(`current of ${list.join(", ")} together`, `i:${list.join()}`, { kind: "current", pins: list, sum: true, size: true }, undefined, size);
        else if (q === "output_source_current") for (const p of list) push(`${p} current out of the pin`, `io:${p}`, { kind: "current", pins: [p], out: true }, undefined, { max: size.max });
        else for (const p of list) push(`${p} current`, `i:${p}`, { kind: "current", pins: [p], size: true }, undefined, size);
      } else no("Qixi has no rule for this kind of limit yet");
    }
  }
  // A peak beside a continuous current: the peak is the limit at any moment, the continuous one a load that goes on.
  const peaks = out.limits.filter((l) => l.time.kind === "pulse" && l.time.seconds === Infinity);
  for (const l of out.limits) {
    if (l.of.kind !== "current" || l.time.kind !== "moment") continue;
    if (out.limits.some((x) => x.group === l.group && x !== l && (peaks.includes(x) || (x.time.kind === "moment" && repetitive.has(x.id) && (x.max?.value ?? 0) > (l.max?.value ?? 0))))) l.time = { kind: "heat" };
  }
  for (const l of peaks) l.time = { kind: "moment" };
  // The lower end both rows print is one limit, not two.
  for (const l of out.limits) if (l.group.startsWith("vs:") && l.min && out.limits.some((x) => x.group === l.group.replace("vs:", "v:") && x.min?.value === l.min!.value && x.min?.above === l.min!.above)) delete l.min;
  const heat = new Map((view.records as Obj[]).map((r) => [str(r.id), degrees(isObj(r.at) ? r.at : {})]));
  const hot = (l: PartLimit) => heat.get(l.id)! > HOT;
  const cooler = out.limits.filter((l) => !hot(l));
  out.limits = out.limits.filter((l) => {
    if (!hot(l) || !cooler.some((x) => x.group === l.group && x.time.kind === l.time.kind)) return true;
    const k = `limits given for ${heat.get(l.id)} °C`;
    if (!out.notSimulated.includes(k)) out.notSimulated.push(k);
    return false;
  });
  return out;
}
