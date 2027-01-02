/**
 * What a class of part is expected to have in its datasheet (Qixi Q0583): the one list of classes, of the chapters a
 * datasheet view is shown in, and of each class's main values, the ones parts are compared by.
 *
 * - **Chapters are derived, never stored**: what a record is (pin, rating, quantity, layout, topic, figure) says where it
 *   stands (`chapterOf`). The page link leads to the maker's own place, which may have another heading.
 * - **A chapter that is usual for the class and empty is shown**, as "not given by the maker" only when the inventory proves
 *   it, as "skipped" with what wasn't read, or as "not read yet" (`chapterStates`). One that isn't usual is shown when it has something. A class without
 *   chapters here shows what it has.
 * - **Main values** line up over a class in one unit, with their conditions (`compareClass`).
 *
 * This file has no imports: `scripts/shared-library-words.mjs` writes it, without its types, into the shared library as
 * `tools/part-classes.mjs`, so that the library's check and Qixi read the same lists. It is part of the numbered format:
 * a change here is a new number there, with a decision. Names of quantities are in packages/core/src/quantities.ts (a
 * test holds the two together).
 */

export const CHAPTERS = [
  ["features", "Features and description"],
  ["pins", "Pin configuration"],
  ["maximum", "Absolute maximum ratings"],
  ["recommended", "Recommended operating conditions"],
  ["electrical", "Electrical characteristics"],
  ["switching", "Switching and AC characteristics"],
  ["thermal", "Thermal information"],
  ["typical", "Typical characteristics"],
  ["interface", "Serial interface"],
  ["register-map", "Register map"],
  ["registers", "Register descriptions"],
  ["sequences", "Programming sequences"],
  ["application", "Application information"],
  ["package", "Package and packaging"],
  ["ordering", "Ordering information"],
  ["disagreements", "Where the datasheet disagrees"],
  ["reading", "About this reading"],
] as const;
export type ChapterId = (typeof CHAPTERS)[number][0];

/** A quantity's chapter, where it isn't "electrical". A rating comes first: an absolute maximum is one whatever it measures. */
const BY_QUANTITY: Partial<Record<ChapterId, string>> = {
  features: "application colour feature flammability function halogen_free lead_free material memory_size product_status qualification reach reliability rohs safety_approval use_restriction",
  pins: "pin",
  maximum: "derating esd_air esd_cdm esd_contact esd_hbm esd_mm",
  switching: "channel_separation chip_select_high_time cutoff_frequency data_rate delay_time disable_time emi_rejection enable_time erase_time fall_time gain_bandwidth hold_time input_noise_current input_noise_voltage input_noise_voltage_rms input_transition_rate max_clock_frequency min_on_time noise_figure output_noise_voltage overload_recovery_time overshoot phase_margin program_time propagation_delay pulse_width recovery_time reset_time response_time reverse_recovery_charge reverse_recovery_time rise_time settling_time setup_time skew slew_rate storage_time total_harmonic_distortion transition_frequency transition_time turn_off_delay_time turn_off_time turn_on_delay_time turn_on_time write_time",
  thermal: "thermal_characterization_junction_board thermal_characterization_junction_top thermal_resistance thermal_resistance_junction_ambient thermal_resistance_junction_board thermal_resistance_junction_case thermal_resistance_junction_lead thermal_resistance_junction_solder_point",
  application: "application_advice application_circuit equation handling",
  package: "height length marking moisture_sensitivity packing packing_quantity soldering soldering_temperature soldering_time storage_conditions temperature_ramp_rate terminal_gap terminal_length weight width",
  ordering: "ordering_code",
};
export const CHAPTER_OF_QUANTITY: ReadonlyMap<string, ChapterId> = new Map(Object.entries(BY_QUANTITY).flatMap(([c, names]) => names.split(" ").map((n) => [n, c as ChapterId] as const)));
export const CHAPTER_OF_RATING: Readonly<Record<string, ChapterId>> = { "absolute maximum": "maximum", recommended: "recommended" };
export const CHAPTER_OF_LAYOUT: Readonly<Record<string, ChapterId>> = { dimensions: "package", timing: "switching" };

/** What a table without a layout is about: its chapter, and what goes in it. */
export const TOPICS: Readonly<Record<string, readonly [ChapterId, string]>> = {
  function: ["features", "what the part does for each state of its inputs (a truth table)"],
  reliability: ["features", "the maker's tests of the part, and when it counts as failed"],
  bins: ["electrical", "the groups a part is sorted into, with their limits"],
  derating: ["maximum", "how much less is allowed, step by step"],
  thermal: ["thermal", "how well heat gets away, by copper or package"],
  commands: ["interface", "the commands: codes, clocks, bytes"],
  identification: ["interface", "the codes a part answers with"],
  bit_order: ["interface", "which bit travels on which line, clock by clock"],
  status_registers: ["register-map", "registers and their bits, where the cell has no registers.jsonl"],
  settings: ["registers", "what each value of a register field does"],
  marking: ["package", "what the letters on the part mean"],
  packing: ["package", "how the parts lie in tape, reel or tray"],
  soldering: ["package", "a soldering profile, step by step"],
  order_code: ["ordering", "what each place of the order code means"],
  revisions: ["reading", "what differs between two editions of the sheet that were both read; not the maker's own list of changes"],
};

export interface MainValue {
  label: string;
  /** The first of these that a part has. */
  quantities: readonly string[];
  /** The absolute maximum is what is wanted (a diode's voltage). */
  limit?: true;
  /** Only its size counts: "±60", "-4.5 to 4.5" and "3" are all a distance from zero, whichever way the sheet writes it. */
  size?: true;
  /** From the lowest to the highest: a supply of "±18" is 36 from end to end. */
  span?: true;
}
export interface PartClass {
  says: string;
  /** The `partKind`s it goes with; without it, an IC or something else. */
  kinds?: readonly string[];
  chapters: readonly ChapterId[];
  main: readonly MainValue[];
  /** Names it had: brought to this one by the migration, never used again. */
  was?: readonly string[];
}

const v = (label: string, ...quantities: string[]): MainValue => ({ label, quantities });
const limit = (label: string, ...quantities: string[]): MainValue => ({ label, quantities, limit: true });
const size = (label: string, ...quantities: string[]): MainValue => ({ label, quantities, size: true });
const SUPPLY: MainValue = { label: "Supply", quantities: ["supply_voltage"], span: true };
const TEMPERATURE = v("Temperature", "operating_temperature", "ambient_temperature", "junction_temperature");
const OWN_CURRENT = v("Own current", "quiescent_current", "supply_current");
const POWER = limit("Power", "max_power");

const IC: ChapterId[] = ["features", "pins", "maximum", "recommended", "electrical", "thermal", "typical", "application", "package", "ordering"];
const FAST_IC: ChapterId[] = [...IC, "switching"];
const SEMI: ChapterId[] = ["features", "pins", "maximum", "electrical", "thermal", "typical", "package", "ordering"];
const PASSIVE: ChapterId[] = ["features", "electrical", "typical", "package", "ordering"];
const PLAIN: ChapterId[] = ["features", "electrical", "package", "ordering"];

/** Every class there is. A part that is none of them: `other`, with a misfit that proposes one. */
export const PART_CLASSES: Readonly<Record<string, PartClass>> = {
  diode: { says: "a diode or rectifier, Schottky too", kinds: ["diode", "led"], chapters: SEMI, main: [limit("Reverse voltage", "repetitive_peak_reverse_voltage", "reverse_voltage"), limit("Current", "average_forward_current", "forward_current"), v("Forward voltage", "forward_voltage"), v("Leakage", "reverse_current")] },
  zener: { says: "a diode used at its breakdown voltage", kinds: ["diode"], chapters: [], main: [] },
  tvs: { says: "a diode that clamps surges", kinds: ["diode"], chapters: ["features", "pins", "maximum", "electrical", "typical", "package", "ordering"], main: [v("Working voltage", "working_voltage"), v("Breakdown", "breakdown_voltage"), v("Clamps at", "clamping_voltage"), v("Capacitance", "junction_capacitance", "capacitance")] },
  led: { says: "a light-emitting diode", kinds: ["led"], chapters: ["features", "pins", "maximum", "electrical", "typical", "application", "package", "ordering"], main: [v("Forward voltage", "forward_voltage"), limit("Current", "forward_current"), v("Brightness", "luminous_intensity"), v("Viewing angle", "viewing_angle")] },
  bjt: { says: "one bipolar transistor", kinds: ["bjt-npn", "bjt-pnp"], chapters: [...SEMI, "switching"], main: [limit("Collector voltage", "collector_emitter_voltage"), limit("Collector current", "collector_current"), POWER, v("Gain", "dc_current_gain"), v("Saturation", "collector_emitter_saturation_voltage"), v("Transition frequency", "transition_frequency")] },
  mosfet: { says: "one MOSFET, N or P channel", kinds: ["mosfet-n", "mosfet-p"], chapters: [...SEMI, "switching"], main: [limit("Drain voltage", "drain_source_voltage"), limit("Drain current", "drain_current"), { ...limit("Gate voltage", "gate_source_voltage"), size: true }, v("On resistance", "on_resistance"), v("Gate threshold", "gate_threshold_voltage"), POWER], was: ["pmos", "nmos"] },
  jfet: { says: "one junction FET", kinds: ["njf", "pjf"], chapters: [], main: [] },
  transistor_array: { says: "several transistors in one package", chapters: FAST_IC, main: [limit("Output voltage", "collector_emitter_voltage", "output_voltage"), limit("Output current", "collector_current", "output_current"), v("Saturation", "collector_emitter_saturation_voltage")] },
  optocoupler: { says: "a light source and a receiver, isolated", chapters: ["features", "pins", "maximum", "electrical", "switching", "typical", "package", "ordering"], main: [v("Transfer ratio", "current_transfer_ratio"), v("Isolation", "isolation_voltage"), v("Forward voltage", "forward_voltage"), limit("Collector voltage", "collector_emitter_voltage")] },
  opamp: { says: "an operational amplifier, one or several", kinds: ["opamp"], chapters: FAST_IC, main: [SUPPLY, size("Offset", "input_offset_voltage"), size("Bias current", "input_bias_current"), v("Slew rate", "slew_rate"), v("Bandwidth", "gain_bandwidth"), v("Noise", "input_noise_voltage"), OWN_CURRENT, TEMPERATURE] },
  comparator: { says: "a comparator, one or several", chapters: FAST_IC, main: [SUPPLY, size("Offset", "input_offset_voltage"), size("Bias current", "input_bias_current"), v("Response time", "propagation_delay", "response_time"), OWN_CURRENT, TEMPERATURE] },
  reference: { says: "a voltage reference", chapters: IC, main: [v("Reference voltage", "reference_voltage", "output_voltage"), v("Lowest current", "minimum_cathode_current"), TEMPERATURE] },
  linear_regulator: { says: "a linear regulator, low dropout or not, fixed or adjustable", chapters: IC, main: [v("Output", "output_voltage", "reference_voltage"), v("Input", "input_voltage", "input_output_voltage"), v("Current", "output_current", "current_limit"), v("Dropout", "dropout_voltage"), v("Own current", "quiescent_current", "adjustment_pin_current")], was: ["ldo"] },
  switching_regulator: { says: "a switching regulator: buck, boost or both", chapters: IC, main: [v("Input", "input_voltage"), v("Output current", "output_current", "current_limit"), v("Switching frequency", "switching_frequency"), v("Feedback voltage", "feedback_voltage"), v("Own current", "quiescent_current", "supply_current")], was: ["buck_converter"] },
  timer: { says: "a timer", chapters: FAST_IC, main: [SUPPLY, limit("Output current", "output_current"), OWN_CURRENT, TEMPERATURE] },
  logic: { says: "gates, buffers, registers, counters", chapters: ["features", "pins", "maximum", "recommended", "electrical", "switching", "package", "ordering"], main: [SUPPLY, v("Delay", "propagation_delay"), limit("Output current", "output_current"), v("Supply current", "supply_current", "quiescent_current"), TEMPERATURE] },
  transceiver: { says: "turns one interface's levels or protocol into another's (RS-485, RS-232, USB to serial)", chapters: FAST_IC, main: [SUPPLY, v("Data rate", "data_rate"), v("Supply current", "supply_current", "quiescent_current"), TEMPERATURE], was: ["rs485_transceiver", "rs232_transceiver", "usb_bridge"] },
  flash: { says: "flash memory", chapters: ["features", "pins", "maximum", "recommended", "electrical", "switching", "interface", "register-map", "registers", "package", "ordering"], main: [v("Size", "memory_size"), SUPPLY, v("Clock", "max_clock_frequency"), v("Erase and write cycles", "endurance"), v("Standby current", "standby_current"), TEMPERATURE] },
  microcontroller: { says: "a processor with memory and peripherals", chapters: ["features", "pins", "maximum", "recommended", "electrical", "switching", "thermal", "package", "ordering"], main: [SUPPLY, v("Clock", "max_clock_frequency"), TEMPERATURE] },
  digital_sensor: { says: "a sensor read over a serial interface", chapters: ["features", "pins", "maximum", "electrical", "interface", "register-map", "registers", "application", "package", "ordering"], main: [SUPPLY, OWN_CURRENT, TEMPERATURE] },
  resistor: { says: "a fixed resistor", kinds: ["resistor"], chapters: PASSIVE, main: [v("Resistance", "resistance"), size("Tolerance", "tolerance"), v("Power", "max_power"), v("Voltage", "max_voltage"), size("Temperature coefficient", "temperature_coefficient"), TEMPERATURE] },
  photoresistor: { says: "a resistor that light changes", kinds: ["resistor"], chapters: PASSIVE, main: [v("Resistance in light", "light_resistance"), v("Resistance in the dark", "dark_resistance"), v("Voltage", "max_voltage"), v("Power", "max_power"), TEMPERATURE] },
  thermistor: { says: "a resistor that heat changes", kinds: ["resistor"], chapters: [], main: [] },
  capacitor: { says: "a capacitor", kinds: ["capacitor"], chapters: PASSIVE, main: [v("Capacitance", "capacitance"), size("Tolerance", "tolerance"), v("Voltage", "rated_voltage", "max_voltage"), TEMPERATURE] },
  inductor: { says: "an inductor", kinds: ["inductor"], chapters: PASSIVE, main: [v("Inductance", "inductance"), v("Resistance", "dc_resistance"), v("Current", "max_current"), v("Self-resonance", "self_resonant_frequency"), TEMPERATURE] },
  ferrite_bead: { says: "a ferrite bead", kinds: ["inductor"], chapters: PASSIVE, main: [v("Impedance", "impedance"), v("Current", "max_current"), v("Resistance", "dc_resistance"), TEMPERATURE] },
  crystal: { says: "a crystal", kinds: ["crystal"], chapters: PLAIN, main: [v("Frequency", "nominal_frequency"), v("Load capacitance", "load_capacitance"), size("Tolerance", "frequency_tolerance"), v("Series resistance", "series_resistance"), TEMPERATURE] },
  switch: { says: "a switch or button", kinds: ["switch"], chapters: PLAIN, main: [v("Current", "max_current"), v("Contact resistance", "contact_resistance"), v("Operating force", "operating_force"), TEMPERATURE] },
  connector: { says: "a connector, USB too", chapters: PLAIN, main: [v("Current", "max_current"), v("Contact resistance", "contact_resistance"), TEMPERATURE], was: ["usb_connector"] },
  test_point: { says: "a place for a probe", chapters: [], main: [], was: ["test point"] },
  dc_motor: { says: "a brushed DC motor", chapters: [], main: [] },
  motor_driver: { says: "drives a motor", chapters: [], main: [] },
  actuator: { says: "moves something and is no motor: a solenoid", chapters: [], main: [] },
  solar_panel: { says: "a solar panel", kinds: ["source"], chapters: [], main: [] },
  battery: { says: "a cell or battery", kinds: ["source"], chapters: [], main: [] },
  source: { says: "another source of power", kinds: ["source"], chapters: [], main: [] },
};
const WAS = new Map(Object.entries(PART_CLASSES).flatMap(([name, c]) => (c.was ?? []).map((w) => [w, name] as const)));
/** Today's name of a class ("ldo" → "linear_regulator"); a name it doesn't know stays. */
export const classToday = (name: string): string => WAS.get(name) ?? name;
export const partClassOf = (name: unknown): PartClass | undefined => (typeof name === "string" && Object.hasOwn(PART_CLASSES, classToday(name)) ? PART_CLASSES[classToday(name)] : undefined);

// ---------------------------------------------------------------------------------------------------------------------
// Chapters

type Rec = { kind?: unknown; [k: string]: unknown };
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Where a record of datasheet.jsonl stands, or undefined: nowhere of its own (an inventory line, an edit), or a table that doesn't say what it is. */
export function chapterOf(r: Rec): ChapterId | undefined {
  if (r.kind === "issue") return "disagreements";
  if (r.kind === "misfit") return "reading";
  if (r.kind === "figure") return "typical";
  if (r.kind === "drawing") return "package";
  if (r.kind === "ordering") return "ordering";
  if (r.kind === "table") return CHAPTER_OF_LAYOUT[String(r.layout)] ?? TOPICS[String(r.topic)]?.[0];
  if (r.kind !== "claim") return undefined;
  const rating = isObj(r.at) ? CHAPTER_OF_RATING[String(r.at.rating)] : undefined, q = String(r.quantity ?? (r.pin ? "pin" : ""));
  return rating ?? CHAPTER_OF_QUANTITY.get(q) ?? "electrical";
}
/** Where a record of registers.jsonl stands. A register is in the map and has a description of its own. */
export function registerChapters(r: Rec): ChapterId[] {
  if (r.kind === "register") return ["register-map", "registers"];
  if (r.kind === "peripheral" || r.kind === "cluster") return ["register-map"];
  if (r.kind === "value") return ["registers"];
  if (r.kind === "bus" || r.kind === "command") return ["interface"];
  return r.kind === "sequence" ? ["sequences"] : [];
}

/**
 * "given": it has something. "not given": every page was looked at and nothing was there. "skipped": something is there and
 * isn't read, on purpose (`skipped` says what). "not read": nobody can say yet.
 */
export type ChapterState = "given" | "not given" | "skipped" | "not read";
/** What of a chapter isn't read on purpose: reels, other packages. Also beside a chapter that has something. */
export interface Skipped { name: string; why: string; source: string; pages: number[] }
/** The chapters to show for a part, in their order: those with something, and those usual for its class. */
export function chapterStates(head: { partClass?: unknown; sources?: unknown } | undefined, records: readonly Rec[], registers: readonly Rec[] = []): { chapter: ChapterId; title: string; state: ChapterState; skipped: Skipped[] }[] {
  // "Not stated" is an answer about one value; it gives the chapter nothing.
  const has = new Set<ChapterId | undefined>([...records.filter((r) => r.value !== "not stated").map(chapterOf), ...registers.flatMap(registerChapters)]);
  const usual = new Set<ChapterId>(partClassOf(head?.partClass)?.chapters ?? []);
  const skips = (c: ChapterId): Skipped[] => records.filter((r) => r.kind === "inventory" && r.taken === "skipped" && r.chapter === c).map((r) => {
    const from = (isObj(r.from) ? r.from : {}) as Record<string, unknown>;
    return { name: String(r.name), why: String(r.why), source: String(from.source ?? ""), pages: [from.page, ...(Array.isArray(r.pages) ? r.pages : [])].filter((x): x is number => typeof x === "number") };
  });
  return CHAPTERS.filter(([id]) => has.has(id) || usual.has(id)).map(([chapter, title]) => {
    const skipped = skips(chapter);
    return { chapter, title, skipped, state: has.has(chapter) ? "given" : !allRead(head?.sources, records, chapter) ? "not read" : skipped.length ? "skipped" : "not given" };
  });
}
/** Has every page of every source been looked at, with nothing left for later (that could be in this chapter)? */
export function allRead(sources: unknown, records: readonly Rec[], chapter?: ChapterId): boolean {
  const lines = records.filter((r) => r.kind === "inventory"), all = Array.isArray(sources) ? sources.filter((s) => isObj(s) && !s.replaced) as Record<string, unknown>[] : [];
  if (!lines.length || !all.length || lines.some((l) => l.taken === "later" && (!chapter || l.chapter === undefined || l.chapter === chapter))) return false;
  return all.every((s) => {
    const seen = new Set(lines.filter((l) => isObj(l.from) && l.from.source === s.id).flatMap((l) => [(l.from as Record<string, unknown>).page, ...(Array.isArray(l.pages) ? l.pages : [])]));
    return Number.isInteger(s.pages) && Array.from({ length: s.pages as number }, (_, i) => i + 1).every((p) => seen.has(p));
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Comparing

const SCALE: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, M: 1e6, G: 1e9, T: 1e12 };
const BARE = new Set(["V", "A", "W", "Ohm", "F", "H", "Hz", "s", "S", "C", "m", "g", "J", "N", "Pa", "cd", "lm", "lx", "T", "bit", "sqrt(Hz)"]);
const AS: Record<string, [string, number]> = { min: ["s", 60], h: ["s", 3600], cm: ["m", 0.01], mil: ["m", 25.4e-6], in: ["m", 0.0254], ppb: ["ppm", 1e-3], gf: ["N", 9.80665e-3], kgf: ["N", 9.80665] };
/** A unit of Qixi's without its prefixes, and what one of it is there: "mV/us" → V/s, 1000. */
export function baseUnit(unit: string): { unit: string; factor: number } {
  let factor = 1;
  const sides = unit.split("/").map((side, i) => side.split(".").map((a) => {
    const [, bare, power] = /^(.+?)([23]?)$/.exec(a) ?? [a, a, ""];
    const [u, f] = BARE.has(bare!) ? [bare!, 1] : AS[bare!] ?? (SCALE[bare![0]!] && BARE.has(bare!.slice(1)) ? [bare!.slice(1), SCALE[bare![0]!]!] : [bare!, 1]);
    factor *= (f ** Number(power || 1)) ** (i ? -1 : 1);
    return u + power;
  }).join("."));
  return { unit: sides.join("/"), factor };
}

const NUM = String.raw`[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?`;
/** "3" → 3 to 3; "±60" → -60 to 60; "-12 to 15"; undefined: words, or a formula that needs another value first. */
export function numbersOf(text: unknown): [number, number] | undefined {
  if (typeof text !== "string") return undefined;
  const t = text.trim().replace(/[−–]/g, "-"), both = new RegExp(`^±\\s*(${NUM})$`).exec(t), range = new RegExp(`^(${NUM})\\s*(?:to|~|-|\\.\\.\\.?|…)\\s*(${NUM})$`).exec(t);
  if (new RegExp(`^${NUM}$`).test(t)) return [Number(t), Number(t)];
  if (both) return [-Math.abs(Number(both[1])), Math.abs(Number(both[1]))];
  if (range) return [Number(range[1]), Number(range[2])];
  return undefined;
}

export interface ComparedValue {
  /** The record, and which of the main value's names it has. */
  id: string;
  quantity: string;
  /** In the base unit, signs as the main value wants them. */
  min?: number;
  typ?: number;
  max?: number;
  value?: number;
  /** What it holds for. */
  at: Record<string, unknown>;
  /** A family: how many part numbers have a number of their own, min and max being the lowest and highest of them. */
  variants?: number;
}
export interface ComparedRow {
  label: string;
  /** Without prefixes: V, A, V/s. */
  unit: string;
  parts: { part: string; values: ComparedValue[]; notStated?: true }[];
  /** Why it can't be compared for a part. */
  problems: string[];
}

const COLUMNS = ["min", "typ", "max", "value"] as const;
/** The cells of "data/family.csv#tolerance". */
export type ColumnOf = (ref: string) => readonly string[] | undefined;
/** One part's numbers for one main value, in the base unit. */
function valuesOf(m: MainValue, records: readonly Rec[], columnOf: ColumnOf): { values: (ComparedValue & { unit: string })[]; notStated: boolean; said: string[] } {
  const of = m.quantities.map((q) => records.filter((r) => r.kind === "claim" && r.quantity === q)), said: string[] = [];
  const round = (x: number) => Number(x.toPrecision(12));
  for (const rows of of) {
    const rating = (r: Rec) => (isObj(r.at) ? r.at.rating : undefined), limits = rows.filter((r) => rating(r) === "absolute maximum");
    // A limit when that is asked for; else what it works at, and only when the sheet has nothing else its limit, which `at` says.
    const wanted = m.limit ? (limits.length ? limits : rows) : rows.some((r) => rating(r) !== "absolute maximum") ? rows.filter((r) => rating(r) !== "absolute maximum") : rows;
    const values = wanted.flatMap((r) => {
      const { unit, factor } = baseUnit(String(r.unit ?? "")), out: ComparedValue & { unit: string } = { id: String(r.id), quantity: String(r.quantity), unit, at: isObj(r.at) ? r.at : {} };
      const cells = typeof r.column === "string" ? (columnOf(r.column) ?? []).map(numbersOf).filter((n) => n !== undefined) : [];
      if (cells.length) {
        const ends = cells.flat().map((x) => (m.size ? Math.abs(x) : x));
        return [{ ...out, min: round(Math.min(...ends) * factor), max: round(Math.max(...ends) * factor), variants: cells.length }];
      }
      const got = COLUMNS.flatMap((c) => { const n = numbersOf(r[c]); return n ? [[c, n] as const] : []; });
      if (!got.length) return (r.value !== "not stated" && said.push(`${String(r.id)} has no plain number`), []);
      const put = (c: (typeof COLUMNS)[number], x: number) => { out[c] = round(x * factor); };
      if (m.size) {
        // A lower and an upper limit are one distance from zero: the larger.
        const far = (n: readonly [number, number]) => Math.max(Math.abs(n[0]), Math.abs(n[1])), ends = got.filter(([c]) => c === "min" || c === "max");
        for (const [c, n] of got) if (c === "typ" || c === "value") put(c, far(n));
        if (ends.length) put("max", Math.max(...ends.map(([, n]) => far(n))));
      } else {
        for (const [c, n] of got) {
          const both = n[0] === -n[1] && n[1] > 0;
          if (n[0] === n[1]) put(c, n[0]);
          else if (m.span && both) put(c, n[1] - n[0]);
          else (put("min", n[0]), put("max", n[1]));
        }
      }
      return [out];
    });
    if (values.length) return { values, notStated: false, said };
  }
  return { values: [], notStated: of.flat().some((r) => r.value === "not stated"), said };
}

/** The main values of parts of one class, side by side: one unit each, every number with what it holds for. Nothing is filled in. */
export function compareClass(partClass: string, parts: readonly { name: string; records: readonly Rec[]; columnOf?: ColumnOf }[]): ComparedRow[] {
  return (partClassOf(partClass)?.main ?? []).map((m) => {
    const got = parts.map((p) => ({ part: p.name, ...valuesOf(m, p.records, p.columnOf ?? (() => undefined)) })), units = [...new Set(got.flatMap((g) => g.values.map((x) => x.unit)))], problems: string[] = [];
    if (units.length > 1) problems.push(`different units: ${units.map((u) => `${u || "none"} (${got.filter((g) => g.values.some((x) => x.unit === u)).map((g) => g.part).join(", ")})`).join("; ")}`);
    for (const g of got) if (!g.values.length && !g.notStated) problems.push(`${g.part}: ${g.said.length ? g.said.join(", ") : `no ${m.quantities.join(" or ")}, and no claim that says "not stated"`}`);
    return { label: m.label, unit: units[0] ?? "", parts: got.map((g) => ({ part: g.part, values: g.values.map(({ unit: _, ...x }) => x), ...(g.notStated && !g.values.length ? { notStated: true as const } : {}) })), problems };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The nearest existing ones

/** Letters to change from one word to another. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}
/** The words of a list most like this one, best first: rare words in common count most, then letters. `good` says more for one (the same unit). */
export function nearest(word: string, list: Iterable<string>, n = 4, good: (w: string) => boolean = () => false): string[] {
  const split = (w: string) => w.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t && !["to", "of", "the", "at", "in"].includes(t)), mine = split(word), all = [...list];
  const often = new Map<string, number>();
  for (const w of all) for (const t of new Set(split(w))) often.set(t, (often.get(t) ?? 0) + 1);
  // "hysteresis" says more than "voltage", which half of the names have.
  const weight = (t: string) => 1 / (1 + Math.log(often.get(t) ?? 1)), mass = (ts: string[]) => Math.sqrt(ts.reduce((s, t) => s + weight(t) ** 2, 0)) || 1;
  const alike = (a: string, b: string) => (a === b ? 1 : Math.min(a.length, b.length) > 3 && a[0] === b[0] && distance(a, b) <= Math.max(a.length, b.length) / 4 ? 0.7 : 0);
  const score = (w: string) => {
    const theirs = split(w), shared = theirs.reduce((s, t) => s + Math.max(0, ...mine.map((u) => alike(t, u))) * weight(t) ** 2, 0);
    const letters = 1 - distance(word.toLowerCase(), w.toLowerCase()) / Math.max(word.length, w.length, 1);
    return (2 * shared) / (mass(mine) * mass(theirs)) + letters + (good(w) ? 0.3 : 0);
  };
  return all.map((w) => [w, score(w)] as const).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n).map(([w]) => w);
}
