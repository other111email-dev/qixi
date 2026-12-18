/**
 * The fault catalogue (D0117, PLAN §5.19): failure modes per part class, with
 * how to inject each one into the D0068 circuit, where it comes from (part,
 * assembly, design, overstress, wear), its share of the class's failures and
 * how much more or less likely it is per context (bring-up, production,
 * field). Plus the mapping from a part (library id, designator prefix, value,
 * knowledge) to its part class.
 *
 * Sources: only freely usable ones (D0117 §6). The part failure-mode shares
 * follow the distributions printed in MIL-HDBK-338B (Electronic Reliability
 * Design Handbook, US DoD, public domain) §7.8 "failure mode distribution";
 * they were written down from memory, not checked against the document here,
 * so every number is `fitted: true` until someone checks it against the PDF.
 * Assembly and design fault rates have no free source at all: they are the
 * agent's estimates (fitted), meant to be replaced by the team's own
 * findings (D0068 effectivePriors).
 *
 * Context weights (fitted): a first-article build fails mostly by assembly and
 * design; production by assembly; field returns by part, overstress and wear.
 *
 * Portable (D0019).
 */
import type { FailureMode, FaultOrigin, PartClass } from "./faults.ts";

const MIL338 = "MIL-HDBK-338B §7.8 failure mode distribution (from memory; check against the handbook)";
const EST = "agent estimate (claude-opus-5-5); no free source";
const S338 = { name: MIL338, fitted: true };
const SEST = { name: EST, fitted: true };

/** Context weights per origin (multiply a mode's ratio). FITTED. */
export const ORIGIN_WEIGHT: Record<FaultOrigin, { bringup: number; production: number; field: number }> = {
  part: { bringup: 0.2, production: 0.3, field: 1 },
  assembly: { bringup: 3, production: 2, field: 0.3 },
  design: { bringup: 2, production: 0.3, field: 0.1 },
  overstress: { bringup: 0.5, production: 0.3, field: 1 },
  wear: { bringup: 0, production: 0, field: 1 },
};

type ModeSpec = [mode: string, kind: FailureMode["kind"] | undefined, origin: FaultOrigin, ratio: number | undefined, description: string, fitted?: "est"];

/** Part failure modes per class (MIL-HDBK-338B shares, fitted). */
const PART: Record<PartClass, ModeSpec[]> = {
  resistor: [
    ["open", "open", "part", 0.59, "Element open (cracked film, broken termination)"],
    ["drift_high", "wrong_value", "part", 0.36, "Value drifted high (parameter change)"],
    ["short", "short", "part", 0.05, "Shorted across"],
  ],
  capacitor_ceramic: [
    ["crack_short", "short", "part", 0.49, "Flex crack or dielectric breakdown: shorted"],
    ["value_change", "wrong_value", "part", 0.29, "Capacitance changed (no DC effect)"],
    ["open", "open", "part", 0.22, "Open (cracked termination)"],
  ],
  capacitor_electrolytic: [
    ["short", "short", "part", 0.53, "Shorted (dielectric breakdown)"],
    ["open", "open", "part", 0.35, "Open"],
    ["leak", undefined, "wear", 0.1, "Electrolyte leak / dried out: ESR high, ripple up"],
    ["value_low", "wrong_value", "wear", 0.02, "Capacitance decreased"],
  ],
  capacitor_tantalum: [
    ["short", "short", "part", 0.57, "Shorted (can burn: tantalum failure is often violent)"],
    ["open", "open", "part", 0.32, "Open"],
    ["value_change", "wrong_value", "part", 0.11, "Capacitance changed"],
  ],
  inductor: [
    ["open", "open", "part", 0.42, "Winding open"],
    ["short", "short", "part", 0.42, "Turns shorted (inductance low, saturates)"],
    ["value_change", undefined, "part", 0.16, "Inductance changed"],
  ],
  ferrite: [
    ["open", "open", "part", 0.6, "Open (cracked)", "est"],
    ["short", "short", "part", 0.4, "No filtering (bead saturated or bypassed)", "est"],
  ],
  diode: [
    ["short", "short", "part", 0.49, "Junction shorted"],
    ["open", "open", "part", 0.36, "Open"],
    ["leaky", undefined, "part", 0.15, "Parameter change: reverse leakage high"],
  ],
  zener: [
    ["short", "short", "part", 0.5, "Shorted: clamps the node to ground"],
    ["open", "open", "part", 0.4, "Open: no regulation or clamping"],
    ["drift", undefined, "part", 0.1, "Zener voltage drifted"],
  ],
  led: [
    ["open", "open", "part", 0.7, "Open: LED dark", "est"],
    ["short", "short", "part", 0.2, "Shorted: LED dark, series resistor carries more current", "est"],
    ["dim", undefined, "wear", 0.1, "Dim (degraded)", "est"],
  ],
  tvs: [
    ["short", "short", "overstress", 0.7, "Shorted after a surge: clamps the line to ground", "est"],
    ["open", "open", "part", 0.2, "Open: no protection (no symptom until the next surge)", "est"],
    ["leaky", undefined, "part", 0.1, "Leakage high", "est"],
  ],
  bjt: [
    ["short", "short", "part", 0.73, "Collector-emitter shorted"],
    ["open", "open", "part", 0.27, "Open"],
  ],
  mosfet: [
    ["short", "short", "part", 0.51, "Drain-source shorted"],
    ["output_low", undefined, "part", 0.22, "Output stuck low (doesn't switch on)"],
    ["drift", undefined, "part", 0.17, "Parameter change (Rds(on), threshold)"],
    ["open", "open", "part", 0.05, "Open"],
    ["output_high", undefined, "part", 0.05, "Output stuck high (doesn't switch off)"],
  ],
  regulator_linear: [
    ["no_output", undefined, "part", 0.5, "No output (output at 0 V)", "est"],
    ["out_of_reg", undefined, "part", 0.3, "Output out of regulation (wrong voltage)", "est"],
    ["in_out_short", undefined, "part", 0.2, "Input shorted to output: the input voltage reaches the loads", "est"],
  ],
  regulator_switching: [
    ["no_start", undefined, "part", 0.5, "Doesn't start (output at 0 V)", "est"],
    ["out_of_reg", undefined, "part", 0.3, "Output out of regulation", "est"],
    ["switch_short", undefined, "part", 0.2, "Internal switch shorted: input reaches the output", "est"],
  ],
  reference: [
    ["drift", undefined, "part", 0.6, "Reference voltage drifted", "est"],
    ["no_output", undefined, "part", 0.4, "No output", "est"],
  ],
  opamp: [
    ["degraded", undefined, "part", 0.5, "Degraded output (offset, gain)"],
    ["no_output", undefined, "part", 0.5, "No output (stuck at a rail)"],
  ],
  comparator: [
    ["stuck", undefined, "part", 0.6, "Output stuck", "est"],
    ["degraded", undefined, "part", 0.4, "Threshold shifted", "est"],
  ],
  ic_analog: [
    ["improper_output", undefined, "part", 0.77, "Improper output"],
    ["no_output", undefined, "part", 0.23, "No output"],
  ],
  ic_digital: [
    ["stuck_high", undefined, "part", 0.28, "Output stuck high"],
    ["stuck_low", undefined, "part", 0.28, "Output stuck low"],
    ["input_open", undefined, "part", 0.22, "Input open"],
    ["output_open", undefined, "part", 0.22, "Output open"],
  ],
  mcu: [
    ["dead", undefined, "part", 0.4, "Doesn't run (damaged, or no firmware)", "est"],
    ["pin_stuck", undefined, "part", 0.4, "An I/O pin stuck (damaged driver)", "est"],
    ["supply_short", undefined, "overstress", 0.2, "Supply pin shorted inside (after ESD or overvoltage): rail dragged down, part hot", "est"],
  ],
  fpga: [
    ["no_config", undefined, "part", 0.5, "Doesn't configure", "est"],
    ["pin_stuck", undefined, "part", 0.3, "An I/O pin stuck", "est"],
    ["supply_short", undefined, "overstress", 0.2, "Core supply shorted inside", "est"],
  ],
  memory: [
    ["data_error", undefined, "part", 0.6, "Data errors", "est"],
    ["no_response", undefined, "part", 0.4, "Doesn't respond", "est"],
  ],
  crystal: [
    ["open", "open", "part", 0.8, "Open: no oscillation"],
    ["no_oscillation", undefined, "part", 0.2, "Doesn't oscillate (wrong load caps, cracked blank)"],
  ],
  oscillator: [
    ["no_output", undefined, "part", 0.7, "No clock output", "est"],
    ["wrong_frequency", undefined, "part", 0.3, "Frequency off", "est"],
  ],
  connector: [
    ["open", "open", "part", 0.61, "Contact open"],
    ["intermittent", "open", "wear", 0.23, "Poor contact (intermittent)"],
    ["short", "short", "part", 0.16, "Adjacent contacts shorted"],
  ],
  fuse: [
    ["fails_open", "open", "overstress", 0.6, "Blown (open) after overcurrent", "est"],
    ["fails_to_open", undefined, "part", 0.4, "Doesn't open on overcurrent (no symptom until a fault)"],
  ],
  switch: [
    ["open", "open", "part", 0.33, "Contact doesn't close", "est"],
    ["short", "short", "part", 0.33, "Contact stuck closed", "est"],
    ["intermittent", "open", "wear", 0.34, "Contact bounce / intermittent", "est"],
  ],
  relay: [
    ["fails_to_switch", "open", "part", 0.55, "Fails to switch"],
    ["spurious", undefined, "part", 0.26, "Spurious operation"],
    ["contact_short", "short", "part", 0.19, "Contacts shorted"],
  ],
  transformer: [
    ["open", "open", "part", 0.42, "Winding open"],
    ["short", "short", "part", 0.42, "Winding shorted"],
    ["value_change", undefined, "part", 0.16, "Parameter change"],
  ],
  sensor: [
    ["no_output", undefined, "part", 0.5, "No output", "est"],
    ["drift", undefined, "wear", 0.5, "Reading drifted", "est"],
  ],
  other: [["failed", undefined, "part", 1, "Failed (mode unknown)", "est"]],
};

/** Classes with polarity, where reversed placement matters (2-terminal: simulated). */
export const POLARIZED: ReadonlySet<PartClass> = new Set(["diode", "zener", "led", "tvs", "capacitor_electrolytic", "capacitor_tantalum"]);
/** Multi-pin parts whose rotation or pinout matter (rules, not simulation). */
export const MULTIPIN: ReadonlySet<PartClass> = new Set(["bjt", "mosfet", "regulator_linear", "regulator_switching", "reference", "opamp", "comparator", "ic_analog", "ic_digital", "mcu", "fpga", "memory", "oscillator", "sensor", "relay", "transformer"]);
const TWO_PIN: ReadonlySet<PartClass> = new Set(["resistor", "capacitor_ceramic", "capacitor_electrolytic", "capacitor_tantalum", "inductor", "ferrite", "diode", "zener", "led", "tvs", "fuse", "crystal"]);

/**
 * Assembly and design faults (fitted rates, D0117). `bridge` on a 2-pin part
 * shorts it; on a multi-pin part the generator makes one row per pair of
 * neighbouring pins on different nets (pin n and n+1: FITTED, true for
 * SOIC/QFP sides but not at corners or for BGAs).
 */
function assemblyModes(cls: PartClass): ModeSpec[] {
  const out: ModeSpec[] = [
    ["missing", "missing", "assembly", 0.05, "Not placed (missing)", "est"],
    ["cold_joint", "open", "assembly", 0.1, "Cold or dry joint on one pin: open or intermittent", "est"],
    ["solder_bridge", "solder_bridge", "assembly", TWO_PIN.has(cls) ? 0.05 : 0.15, TWO_PIN.has(cls) ? "Solder bridge across the part" : "Solder bridge between neighbouring pins", "est"],
  ];
  if (TWO_PIN.has(cls) && cls !== "crystal") out.push(["tombstone", "open", "assembly", 0.05, "Tombstoned: one end lifted off its pad", "est"]);
  if (cls === "resistor" || cls === "capacitor_ceramic" || cls === "inductor") out.push(["wrong_part", "wrong_value", "assembly", 0.05, "Wrong part placed (a decade off: reel mix-up)", "est"]);
  if (POLARIZED.has(cls)) out.push(["reversed", "reversed", "assembly", 0.1, "Placed reversed (polarity)", "est"]);
  if (MULTIPIN.has(cls)) out.push(["rotated", "damaged", "assembly", 0.05, "Placed rotated: pin 1 in the wrong corner (wrong pins powered)", "est"]);
  // Design faults: found at first article, then fixed.
  if (MULTIPIN.has(cls)) out.push(["pinout_swapped", "damaged", "design", 0.05, "Symbol pinout doesn't match the footprint/part (pins swapped)", "est"]);
  if (cls === "resistor" || cls === "capacitor_ceramic" || cls === "capacitor_electrolytic" || cls === "capacitor_tantalum" || cls === "inductor" || cls === "zener") {
    out.push(["wrong_bom_value", "wrong_value", "design", 0.03, "Wrong value in the BOM", "est"]);
  }
  if (cls === "connector") out.push(["pinout_swapped", undefined, "design", 0.05, "Connector pinout mirrored or swapped against the mating part", "est"]);
  return out;
}

function build(): FailureMode[] {
  const out: FailureMode[] = [];
  for (const [cls, specs] of Object.entries(PART) as [PartClass, ModeSpec[]][]) {
    for (const [mode, kind, origin, ratio, description, est] of [...specs, ...assemblyModes(cls)]) {
      out.push({
        id: `${cls}.${mode}`,
        partClass: cls,
        mode,
        ...(kind ? { kind } : {}),
        origin,
        description,
        ...(ratio !== undefined ? { ratio } : {}),
        contextWeight: { ...ORIGIN_WEIGHT[origin] },
        source: est || origin === "assembly" || origin === "design" ? SEST : S338,
        level: "board",
      });
    }
  }
  return out;
}

/** Every failure mode, all classes. */
export const FAULT_CATALOGUE: readonly FailureMode[] = build();

const byClass = new Map<PartClass, FailureMode[]>();
for (const m of FAULT_CATALOGUE) byClass.set(m.partClass, [...(byClass.get(m.partClass) ?? []), m]);

/** The catalogue's modes for one part class. */
export const modesFor = (cls: PartClass): FailureMode[] => byClass.get(cls) ?? [];

export const catalogueMode = (id: string): FailureMode | undefined => FAULT_CATALOGUE.find((m) => m.id === id);

// ---------- Part → class ----------

export interface PartInfo {
  ref: string;
  libId?: string;
  value?: string;
  /** Free text from knowledge facts (role, behaviour), lower-cased or not. */
  knowledge?: string;
  pinCount?: number;
  /** Footprint field, e.g. "Capacitor_Tantalum_SMD:CP_EIA-3216". */
  footprint?: string;
}

/**
 * The part class of a part: the library id first (KiCad's Device:R,
 * Device:C_Polarized, Regulator_Linear:…), then the value (part numbers like
 * "AMS1117", "STM32F4…"), then the designator prefix, then knowledge text.
 * FITTED: patterns from KiCad's standard library names and common part
 * numbers, not a complete list; anything unknown is "other".
 */
export function classifyPart(p: PartInfo): PartClass {
  const lib = (p.libId ?? "").toLowerCase();
  const [libName = "", sym = ""] = lib.split(":");
  const value = (p.value ?? "").toLowerCase();
  const fp = (p.footprint ?? "").toLowerCase();
  const text = `${lib} ${value} ${(p.knowledge ?? "").toLowerCase()}`;
  const prefix = (p.ref.match(/^[A-Za-z]+/)?.[0] ?? "").toUpperCase();

  // By library, then by well-known part numbers (FITTED: a list, not complete).
  if (/^(78l?\d\d|79l?\d\d|lm317|lm337|lm1117|ams1117|ld1117|ncp1117|lm2937|lm7\d{3}|mic5\d{3}|mcp17\d\d|ap2112|ap2127|ap7\d{3}|xc62\d\d|lp59\d\d|lp2985|lp3878|tlv7\d+|tps7\d+|ht7\d{3}|rt90\d\d|me62\d\d|spx3819|adp1[57]\d|lt1763|lt3045|ncv\d+)/.test(value)) return "regulator_linear";
  if (/^(tps5\d+|tps6\d+|lm259\d|lm257\d|lm267\d|lmr\d+|mp1\d{3}|mp2\d{3}|mp\d{4}|rt8\d{3}|ltc?3\d{3}|ltm4\d{3}|max1\d{3}|ncp3\d{3}|sy8\d{3}|aoz\d+|tps563|xl\d{4}|lm5\d{3}|lmz\d+|tlv62\d+)/.test(value)) return "regulator_switching";
  if (/^(tl431|lm4040|lm385|ref\d+|adr\d+|lt6656|max6\d{3})/.test(value)) return "reference";
  if (libName === "regulator_linear" || /\b(ldo|linear regulator)\b/.test(text)) return "regulator_linear";
  if (libName === "regulator_switching" || /\b(buck|boost|dc-?dc|switching regulator|converter)\b/.test(text)) return "regulator_switching";
  if (libName === "reference_voltage" || /\bvoltage reference\b/.test(text)) return "reference";
  if (libName === "mcu" || libName.startsWith("mcu_") || /\b(stm32|atmega|attiny|pic1[268]|pic32|esp32|esp8266|rp2040|nrf5\d|samd\d|msp430|lpc\d|efm32|gd32|ch32|atsam)/.test(text) || /\bmicrocontroller\b/.test(text)) return "mcu";
  if (libName === "fpga" || libName.startsWith("fpga_") || /\b(xc[3-7]|ice40|ecp5|lfe5|10m\d|ep4c|cyclone|spartan|artix|max10)/.test(text)) return "fpga";
  if (libName.startsWith("memory_") || /\b(eeprom|flash|sram|dram|ddr\d?|24c\d|25q\d|w25|at24|is62)/.test(text)) return "memory";
  if (libName === "amplifier_operational" || /\b(op-?amp|lm358|lm324|tl07\d|tl08\d|opa\d|ad86\d|mcp60\d)/.test(text)) return "opamp";
  if (libName === "comparator" || /\b(comparator|lm393|lm339)\b/.test(text)) return "comparator";
  if (libName === "oscillator" || /\b(oscillator|xo|tcxo)\b/.test(value)) return "oscillator";
  if (sym.startsWith("crystal") || sym === "resonator" || prefix === "Y" || /\bcrystal\b/.test(text) || /\d+(\.\d+)?\s*mhz/.test(value) && prefix === "X") return "crystal";
  if (sym.startsWith("led") || prefix === "LED" || /\bled\b/.test(sym)) return "led";
  if (sym.startsWith("d_tvs") || /\btvs\b|\bsmbj|\bsmaj|\besd\d|\bpesd/.test(text)) return "tvs";
  if (sym.startsWith("d_zener") || /\bzener\b|\bbzx|\bmmsz|\bbzt/.test(text)) return "zener";
  if (lib.startsWith("transistor_fet") || /^(q_[np]mos|q_[np]jfet)/.test(sym) || /\bmosfet\b/.test(text)) return "mosfet";
  if (lib.startsWith("transistor_bjt") || /^q_(npn|pnp)/.test(sym) || /\b(2n3904|2n3906|bc8[45]\d|mmbt)/.test(text)) return "bjt";
  if (sym === "d" || sym.startsWith("d_") || libName === "diode" || /\b1n4\d{3}|\b1n58\d\d|\bbat5\d|\bss[1-3]\d/.test(text)) return "diode";
  if (sym.startsWith("fuse") || sym.startsWith("polyfuse") || prefix === "F" && !/^fb/i.test(p.ref)) return "fuse";
  if (sym.startsWith("ferritebead") || sym.startsWith("ferrite") || prefix === "FB" || /\bferrite\b|\bbead\b|\bblm\d/.test(text)) return "ferrite";
  if (sym.startsWith("transformer") || prefix === "T" && libName !== "connector") return "transformer";
  if (libName === "relay" || libName.startsWith("relay_") || prefix === "K" || /\brelay\b/.test(text)) return "relay";
  if (libName === "switch" || sym.startsWith("sw_") || prefix === "SW" || prefix === "S") return "switch";
  if (sym === "c_polarized" || sym.startsWith("cp") || sym.startsWith("c_polarized")) {
    return /tantal/.test(fp + text) ? "capacitor_tantalum" : "capacitor_electrolytic";
  }
  if (sym === "c" || sym.startsWith("c_") || prefix === "C") {
    if (/tantal/.test(fp + text)) return "capacitor_tantalum";
    if (/\b(elec|electrolytic|cp_)/.test(fp + text)) return "capacitor_electrolytic";
    return "capacitor_ceramic";
  }
  if (sym === "r" || sym.startsWith("r_") || prefix === "R" || prefix === "RN") return "resistor";
  if (sym === "l" || sym.startsWith("l_") || prefix === "L") return "inductor";
  if (libName === "connector" || libName.startsWith("connector_") || ["J", "P", "CN", "CON", "X"].includes(prefix)) return "connector";
  if (libName === "sensor" || libName.startsWith("sensor_") || /\bsensor\b/.test(text)) return "sensor";
  if (prefix === "D") return "diode";
  if (prefix === "Q") return "mosfet";
  if (prefix === "U" || prefix === "IC") {
    if (/^(74|cd4|sn74)/.test(value) || libName.startsWith("74xx") || libName.startsWith("4xxx") || libName.startsWith("logic") || libName.startsWith("interface")) return "ic_digital";
    return (p.pinCount ?? 0) > 40 ? "ic_digital" : "ic_analog";
  }
  return "other";
}

// ---------- The generator's rules (D0184) ----------

/**
 * Every rule the generator (fault-generate.ts) uses to work out what a fault
 * does, with a short tag for the FMEA table ("rule: rail short", a few words,
 * Ben 2026-11-22: "make sure it's not too long") and one plain line the chat
 * (or the no-model explanation) can quote. A row lists the ids it came from,
 * the main one first (`FaultRow.rules`).
 */
export interface FaultRule {
  id: string;
  /** A few words, shown in the row. */
  tag: string;
  /** One line: what the rule says. */
  text: string;
}

export const FAULT_RULES: readonly FaultRule[] = [
  { id: "dc_solve", tag: "DC solve", text: "The fault was put into the small resistive circuit around the part and solved for DC: node voltages with power on, ohms to ground with power off, supply current, and each resistor's power against its rating." },
  { id: "catalogue", tag: "catalogue", text: "The part class fails this way (the failure-mode catalogue), but no rule or solve predicts a visible effect: a coverage gap unless a test catches it." },
  { id: "rail_short", tag: "rule: rail short", text: "A rail shorted to ground: ohms to ground read near zero with power off, the supply hits its current limit with power on, and the rail collapses." },
  { id: "dead_rail", tag: "rule: dead rail", text: "A dead rail kills everything it feeds: every rail downstream in the power tree (regulators, ferrites, fuses) is dead too and the parts on them are unpowered." },
  { id: "rail_fight", tag: "rule: rails tied", text: "Two rails at different voltages shorted together: both move off nominal and the parts driving them current-limit." },
  { id: "regulator_no_output", tag: "rule: no output", text: "A regulator or series part (ferrite, fuse, 0 Ω link) that passes nothing: the rail it makes is dead, and everything that rail feeds." },
  { id: "regulator_off_nominal", tag: "rule: off nominal", text: "A regulator out of regulation or drifting: its output rail is off nominal and its loads may misbehave." },
  { id: "regulator_in_out_short", tag: "rule: in-out short", text: "A regulator shorted input to output: its output rail sits at the input voltage, an overvoltage for its loads when the input is higher." },
  { id: "ic_supply_short", tag: "rule: supply short", text: "An IC's supply pin shorted inside: its rail is shorted to ground (see rail short), and the IC runs hot." },
  { id: "ic_dead", tag: "rule: IC dead", text: "An IC that is dead, missing or not working: its outputs sit low and the clocks it drives stop." },
  { id: "wrong_orientation", tag: "rule: wrong pins", text: "A part rotated or with the wrong pinout is powered on the wrong pins: abnormal supply current, it runs hot and may be destroyed." },
  { id: "clock_stop", tag: "rule: no clock", text: "A crystal or oscillator that fails: no clock on its pin, and the parts it clocks don't start." },
  { id: "connector_feed", tag: "rule: only feed", text: "A connector pin that is a rail's only way in: open, missing or poorly mated, the rail is dead." },
  { id: "pin_bridge", tag: "rule: pins bridged", text: "Two neighbouring pins bridged by solder (or a connector short): their nets are tied together." },
  { id: "pads_adjacent", tag: "pads adjacent", text: "The two pins' pads are next to each other on the footprint (the board's or the library's pad positions): copper gap within 1.5× the part's smallest pad gap (FITTED), so a BGA's grid neighbours, a QFN's exposed pad, a header's pin across." },
  { id: "pins_consecutive", tag: "pins in sequence", text: "No pad positions known for the part, so the pins taken as neighbours are consecutive pin numbers (FITTED: wrong for BGAs, misses an exposed pad and the pin across a two-row part)." },
  { id: "net_tied", tag: "rule: net held", text: "A net shorted to ground or to a rail is held at that voltage." },
  { id: "unsoldered_supply", tag: "rule: unpowered", text: "A supply pin not soldered: the part has no power on that pin and, if it's the only one, doesn't work." },
  { id: "led_off", tag: "rule: LED off", text: "An LED that is open, shorted, reversed or missing doesn't light; a dim one lights weakly." },
  { id: "cap_reversed", tag: "rule: reversed cap", text: "A polarised capacitor fitted backwards leaks and heats; a tantalum may short and burn." },
  { id: "no_protection", tag: "rule: unprotected", text: "A protection part (fuse, TVS) that fails safe-looking: no symptom until the next overcurrent or surge, which then isn't stopped." },
];

export const faultRule = (id: string): FaultRule | undefined => FAULT_RULES.find((r) => r.id === id);
