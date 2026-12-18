/**
 * What kind of part something is, and whether a search result fits a part in
 * the design (D0206 rule 9, D0209). Find part on R1 `330` once offered
 * `MUN5330DW1`, a transistor array whose name contains "330" (Ben, 2026-11-24:
 * "this is not good if it takes a transistor array called "330" and drops it on
 * looking exactly like a resistor"). A part's kind comes from its library id
 * (`Device:R`, `Transistor_BJT:…`), else its reference prefix (R, Q, U…), else,
 * for a distributor's result, the words of its description. A result of
 * another kind, or with another number of pins, doesn't fit: search leaves it
 * out, and using it anyway says so first.
 *
 * FITTED: the library-name and reference-prefix tables follow the KiCad 9
 * symbol libraries' conventions as installed (/usr/share/kicad/symbols), not
 * KiCad code; KiCad itself has no notion of a part's kind.
 *
 * Portable (D0019).
 */
import type { Project } from "./model.ts";
import { sheetInstances } from "./connectivity.ts";

export type SearchKind =
  | "resistor" | "resistor-array" | "capacitor" | "inductor" | "ferrite" | "diode" | "led" | "transistor" | "ic"
  | "connector" | "switch" | "fuse" | "crystal" | "relay" | "test-point" | "power";

export const KIND_LABEL: Record<SearchKind, string> = {
  resistor: "resistor", "resistor-array": "resistor array", capacitor: "capacitor", inductor: "inductor", ferrite: "ferrite bead",
  diode: "diode", led: "LED", transistor: "transistor", ic: "IC", connector: "connector", switch: "switch", fuse: "fuse",
  crystal: "crystal", relay: "relay", "test-point": "test point", power: "power symbol",
};

/** KiCad's Device library, by symbol name (first match wins: Crystal before C, LED before L). */
const DEVICE: [RegExp, SearchKind][] = [
  [/^R_(Pack|Network|Array)/, "resistor-array"],
  [/^R(_|$)/, "resistor"],
  [/^(Crystal|Resonator)/, "crystal"],
  [/^(Fuse|Polyfuse)/, "fuse"],
  [/^FerriteBead/, "ferrite"],
  [/^LED/, "led"],
  [/^(C|CP)(_|$)/, "capacitor"],
  [/^L(_|$)/, "inductor"],
  [/^D(_|$)/, "diode"],
  [/^Q_/, "transistor"],
];

/** Other KiCad libraries, by library name. */
const LIBRARY: [RegExp, SearchKind][] = [
  [/^Transistor_/, "transistor"],
  [/^Diode/, "diode"],
  [/^LED$/, "led"],
  [/^Connector/, "connector"],
  [/^Switch$/, "switch"],
  [/^Relay/, "relay"],
  [/^power$/, "power"],
  [/^(Amplifier_|Regulator_|MCU_|Interface|Logic_|Comparator|Memory_|Timer|Driver_|Power_Management|Sensor|Analog|Converter_|74x|4xxx|CPU_|FPGA_|Audio|Battery_Management|Reference_Voltage|Display_Character)/, "ic"],
];

/** KiCad's reference prefixes. */
const PREFIX: Record<string, SearchKind> = {
  R: "resistor", RN: "resistor-array", C: "capacitor", L: "inductor", FB: "ferrite", D: "diode", LED: "led", Q: "transistor",
  U: "ic", IC: "ic", J: "connector", P: "connector", CN: "connector", SW: "switch", S: "switch", F: "fuse", Y: "crystal",
  X: "crystal", K: "relay", TP: "test-point", "#PWR": "power",
};

/** A distributor's description, in order: the first match wins ("Bias Resistor Transistors" is a transistor). */
const TEXT: [RegExp, SearchKind][] = [
  [/\b(op[- ]?amps?|operational amplifiers?|regulators?|ldo|microcontrollers?|mcu|gate drivers?|led drivers?|controllers?|converters?|transceivers?|comparators?|eeprom|flash memory|logic gates?|buffers?|multiplexers?)\b/i, "ic"],
  [/\b(transistors?|mosfets?|bjts?|jfets?|igbts?)\b/i, "transistor"],
  [/\b(resistor (arrays?|networks?)|res(istor)? arrays?|resistor packs?)\b/i, "resistor-array"],
  [/\b(capacitors?|mlcc|cap cer)\b/i, "capacitor"],
  [/\bferrite beads?\b/i, "ferrite"],
  [/\binductors?\b/i, "inductor"],
  [/\b(leds?|light emitting)\b/i, "led"],
  [/\b(diodes?|rectifiers?|zeners?|schottky|tvs)\b/i, "diode"],
  [/\b(crystals?|resonators?)\b/i, "crystal"],
  [/\bfuses?\b/i, "fuse"],
  [/\b(connectors?|headers?|receptacles?)\b/i, "connector"],
  [/\bswitch(es)?\b/i, "switch"],
  [/\brelays?\b/i, "relay"],
  [/\bresistors?\b/i, "resistor"],
];

/** The kind of a part from what's known about it: library id, reference prefix, description. */
export function kindOf(p: { libId?: string; reference?: string; text?: string }): SearchKind | undefined {
  const [lib = "", name = ""] = (p.libId ?? "").split(":");
  if (lib === "Device" && name) for (const [re, k] of DEVICE) if (re.test(name)) return k;
  if (lib && name) for (const [re, k] of LIBRARY) if (re.test(lib)) return k;
  const ref = (p.reference ?? "").replace(/[0-9?]+$/, "");
  if (ref && PREFIX[ref]) return PREFIX[ref];
  if (p.text) for (const [re, k] of TEXT) if (re.test(p.text)) return k;
  return undefined;
}

/** A part in the design that a search is for: its kind and pin count (both may be unknown). */
export interface PartTarget {
  /** Its designator (R1), or its uuid if it has none. */
  ref: string;
  uuid: string;
  libId: string;
  kind?: SearchKind;
  pins?: number;
}

/** "a resistor", "an IC", "an LED". */
export const aKind = (k: SearchKind): string => `${/^([aeiou]|IC|LED)/i.test(KIND_LABEL[k]) ? "an" : "a"} ${KIND_LABEL[k]}`;

/** Number of distinct pins of a library symbol (De Morgan bodies and units don't double them). */
export const pinCount = (pins: readonly { number: string }[]): number => new Set(pins.map((p) => p.number)).size;

/** The part a search is for, by designator (R1) or uuid. */
export function partTarget(project: Project, refOrUuid: string): PartTarget | undefined {
  for (const inst of sheetInstances(project)) {
    const sheet = project.sheets[inst.file]!;
    for (const s of sheet.symbols) {
      const ref = s.annotations.find((a) => a.path === inst.path)?.reference ?? s.fields["Reference"] ?? "";
      if (s.uuid !== refOrUuid && ref !== refOrUuid) continue;
      const lib = sheet.libSymbols[s.libId];
      const kind = kindOf({ libId: s.libId, reference: lib?.fields["Reference"] ?? ref });
      const pins = lib ? pinCount(lib.pins) : undefined;
      return { ref: ref || s.uuid, uuid: s.uuid, libId: s.libId, ...(kind ? { kind } : {}), ...(pins ? { pins } : {}) };
    }
  }
  return undefined;
}

/** What a search result is known to be: what the search source said, else its library id or description. */
export interface ResultShape {
  libId?: string;
  kind?: SearchKind;
  pins?: number;
  description?: string;
  parameters?: readonly { name: string; value: string }[];
}

const PIN_PARAMS = /^(number of (pins|terminations|positions)|pin count|pins)$/i;

export function resultKind(r: ResultShape): SearchKind | undefined {
  return r.kind ?? kindOf({ ...(r.libId ? { libId: r.libId } : {}), text: [r.description ?? "", ...(r.parameters ?? []).map((p) => `${p.name} ${p.value}`)].join(" ") });
}

export function resultPins(r: ResultShape): number | undefined {
  if (r.pins) return r.pins;
  const p = r.parameters?.find((x) => PIN_PARAMS.test(x.name.trim()));
  const n = p ? parseInt(p.value, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Whether a result fits the part: the same kind and the same number of pins,
 * where both are known. Unknown is not a misfit (a distributor's description
 * may not say). `problems` are plain sentences for the person.
 */
export function partFit(target: PartTarget, r: ResultShape & { mpn: string }): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const kind = resultKind(r), pins = resultPins(r);
  if (target.kind && kind && kind !== target.kind) problems.push(`${r.mpn} is ${aKind(kind)}, ${target.ref} is ${aKind(target.kind)}`);
  if (target.pins && pins && pins !== target.pins) problems.push(`${r.mpn} has ${pins} pins, ${target.ref} has ${target.pins}`);
  return { ok: !problems.length, problems };
}

/** Results that fit the part, and the ones left out with why. */
export function filterForPart<R extends ResultShape & { mpn: string }>(results: readonly R[], target: PartTarget): { results: R[]; hidden: { result: R; why: string }[] } {
  const keep: R[] = [], hidden: { result: R; why: string }[] = [];
  for (const r of results) {
    const f = partFit(target, r);
    if (f.ok) keep.push(r);
    else hidden.push({ result: r, why: f.problems.join("; ") });
  }
  return { results: keep, hidden };
}

/** "resistor, 2 pins": what a search is narrowed to. */
export const targetLabel = (t: PartTarget): string => [t.kind ? KIND_LABEL[t.kind] : "", t.pins ? `${t.pins} pins` : ""].filter(Boolean).join(", ");
