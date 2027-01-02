/**
 * Categories of library cells (Qixi Q0580, point 4): tags to browse by, and a cell can have several. Ben, 2027-01-01:
 * "under both ic or opamp categories they can find same opamp cell". One shared list, kept short: the kinds of part
 * (`partKind`, still the one kind a part lookup compares) and some finer names. A finer one may lie in a wider one, so a
 * cell names only the finest that fit: an op amp is under Op amps and under ICs.
 *
 * In a cell's README: `categories: [linear-regulator]`. A cell without it is under its kind and what its keywords say, as before. A name this list
 * doesn't have (a newer Qixi's) is kept and not shown.
 *
 * Portable (D0019).
 */
import type { PartKind } from "./library.ts";

const KINDS: Record<PartKind, string> = {
  resistor: "Resistors", potentiometer: "Potentiometers", capacitor: "Capacitors", inductor: "Inductors", diode: "Diodes", led: "LEDs", zener: "Zener diodes",
  "bjt-npn": "NPN transistors", "bjt-pnp": "PNP transistors", "mosfet-n": "N-MOSFETs", "mosfet-p": "P-MOSFETs",
  opamp: "Op amps", comparator: "Comparators", crystal: "Crystals", switch: "Switches", fuse: "Fuses", connector: "Connectors", source: "Sources", battery: "Batteries",
  power: "Power symbols", nport: "N-port blocks", ic: "ICs", module: "Modules", other: "Other",
};
/** Finer than the kinds: name, and the wider category it lies in. */
const FINER: Record<string, { name: string; in?: string }> = {
  "resistor-array": { name: "Resistor arrays", in: "resistor" },
  "ceramic-capacitor": { name: "Ceramic capacitors", in: "capacitor" },
  "tantalum-capacitor": { name: "Tantalum capacitors", in: "capacitor" },
  "ferrite-bead": { name: "Ferrite beads" },
  rectifier: { name: "Rectifiers", in: "diode" },
  "bridge-rectifier": { name: "Bridge rectifiers", in: "rectifier" },
  schottky: { name: "Schottky diodes", in: "diode" },
  "switching-diode": { name: "Switching diodes", in: "diode" },
  tvs: { name: "TVS diodes", in: "diode" },
  "linear-regulator": { name: "Linear regulators", in: "ic" },
  "switching-regulator": { name: "Switching regulators", in: "ic" },
  reference: { name: "References", in: "ic" },
  logic: { name: "Logic", in: "ic" },
  memory: { name: "Memory", in: "ic" },
  transceiver: { name: "Transceivers", in: "ic" },
  timer: { name: "Timers", in: "ic" },
  driver: { name: "Drivers", in: "ic" },
  optocoupler: { name: "Optocouplers", in: "ic" },
  sensor: { name: "Sensors" },
  actuator: { name: "Actuators" },
  "solar-panel": { name: "Solar panels", in: "source" },
};
/** The kinds that lie in a wider category, for a cell that lists its categories. */
const KIND_IN: Partial<Record<PartKind, string>> = { opamp: "ic", comparator: "ic", zener: "diode", led: "diode" };

export interface Category { name: string; in?: string }
export const CATEGORIES: Readonly<Record<string, Category>> = {
  ...Object.fromEntries(Object.entries(KINDS).map(([k, name]) => [k, { name, ...(KIND_IN[k as PartKind] ? { in: KIND_IN[k as PartKind]! } : {}) }])),
  ...FINER,
};
/** A category's name for people; its id when the list doesn't have it. */
export const categoryName = (id: string): string => (Object.hasOwn(CATEGORIES, id) ? CATEGORIES[id]!.name : id);

const plain = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "").replace(/(?<=batter)ies$/, "y").replace(/(?<=switch|fuse)e?s$/, "").replace(/s$/, "");
const ID_OF = new Map(Object.entries(CATEGORIES).flatMap(([id, c]) => [[plain(id), id], [plain(c.name), id]]));
const KIND_OF = new Map(Object.entries(KINDS).map(([id, name]) => [plain(name), id]));
/**
 * The categories a cell's keywords say, for one that lists none: `category:<name>` (the standard hardware's "Screws" too,
 * shown as it is), or a keyword that is a kind's own name ("op amp" on an LM358 whose kind is ic).
 */
const fromKeywords = (keywords: readonly string[]): string[] => keywords.flatMap((k) => {
  const said = k.startsWith("category:") ? k.slice(9).trim() : undefined;
  return said !== undefined ? (said ? [ID_OF.get(plain(said)) ?? said] : []) : KIND_OF.has(plain(k)) ? [KIND_OF.get(plain(k))!] : [];
});

/** Where a cell stands in the library: its kind, the categories it lists (else those its keywords say), and the wider ones those lie in, each once. */
export function cellCategories(c: { kind: PartKind; categories?: readonly string[] | undefined; keywords?: readonly string[] | undefined }): string[] {
  const own = (c.categories ?? []).filter((x) => Object.hasOwn(CATEGORIES, x)), listed = own.length ? own : fromKeywords(c.keywords ?? []).filter((x) => x !== c.kind);
  if (!listed.length) return [c.kind];
  const out = new Set<string>(c.kind === "other" ? [] : [c.kind]);
  for (const x of [...out, ...listed]) for (let id: string | undefined = x; id; id = Object.hasOwn(CATEGORIES, id) ? CATEGORIES[id]!.in : undefined) out.add(id);
  return [...out];
}
/** The words a search finds a cell by, from its categories: "opamp Op amps ic ICs". */
export const categoryWords = (c: Parameters<typeof cellCategories>[0]): string => cellCategories(c).map((x) => `${x} ${categoryName(x)}`).join(" ");
