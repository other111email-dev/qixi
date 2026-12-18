/**
 * Loose word matching for part searches (batch 7 item E; D0209, D0219).
 * "10k resistor" used to find no library symbol, because every word had to
 * appear in a symbol's name or description and KiCad's `Device:R` says
 * nothing about 10k. A query is now read as:
 *
 * - **kind words** ("resistor", "res", "R", "cap", "capacitor", "C", "LED",
 *   "mosfet" …): they select the kind. A result of another known kind is left
 *   out (as D0209 leaves out results that don't fit a part); one of unknown
 *   kind stays only if some other word matches it.
 * - **package words** ("0603", "SOT-23", "SOIC-8" …): matched against the
 *   result's package / footprint / text; they rank, they don't filter.
 * - **value words** ("10k", "100n", "4k7", "330", "3.3V"): compared as values
 *   with a result's Value (numerically: 100n = 100nF = 0.1u). A result whose
 *   value is known and different is left out; one with no value (a library
 *   symbol: its value is set when it's placed) is kept, and the word also
 *   ranks on text (an MPN containing it).
 * - **other words** rank: the more match (in the name better than in the
 *   description), the higher. None of them is required, but a query with
 *   other words and no kind needs at least one of them to match.
 *
 * FITTED: the word lists follow the KiCad 9 Device library's names and
 * distributors' usual words. This isn't KiCad behaviour (KiCad's symbol chooser
 * has no kinds or values; its source wasn't read for this), so it's our own rule.
 *
 * Portable (D0019).
 */
import { parseValue } from "./debug-sim.ts";
import type { SearchKind } from "./part-kind.ts";

/** Words that name a kind of part (lower case). Single letters are KiCad's reference prefixes. */
const KIND_WORDS: [RegExp, SearchKind][] = [
  [/^(r|res|resistors?|ohms?)$/, "resistor"],
  [/^(rn|resistor-?arrays?|resistor-?networks?|res-?arrays?)$/, "resistor-array"],
  [/^(c|cap|caps|capacitors?|mlcc|electrolytic|tantalum)$/, "capacitor"],
  [/^(l|ind|inductors?|chokes?)$/, "inductor"],
  [/^(fb|ferrites?|beads?)$/, "ferrite"],
  [/^(d|diodes?|rectifiers?|zeners?|schottky|tvs)$/, "diode"],
  [/^(leds?)$/, "led"],
  [/^(q|transistors?|bjts?|npn|pnp|mosfets?|fets?|nmos|pmos|jfets?|igbts?)$/, "transistor"],
  [/^(u|ic|ics|op-?amps?|opamps?|comparators?|regulators?|ldo|mcu|microcontrollers?)$/, "ic"],
  [/^(j|connectors?|headers?|receptacles?)$/, "connector"],
  [/^(sw|switch|switches|buttons?|pushbuttons?)$/, "switch"],
  [/^(fuses?|polyfuses?)$/, "fuse"],
  [/^(y|xtal|crystals?|resonators?|oscillators?)$/, "crystal"],
  [/^(k|relays?)$/, "relay"],
  [/^(tp|test-?points?)$/, "test-point"],
];

/** Package words: imperial chip sizes and the usual package names with their pin counts. */
const PACKAGE = /^(0201|0402|0603|0805|1206|1210|1812|2010|2512|(sot|sod|soic|ssop|tssop|msop|qfn|dfn|qfp|lqfp|tqfp|bga|dip|pdip|sip|to|so)-?\d+[a-z]?(-\d+)?|dpak|d2pak|sma|smb|smc|melf|minimelf)$/i;

export interface PartQueryWords {
  /** Kinds named ("resistor"); more than one means any of them. */
  kinds: SearchKind[];
  /** The kind words as typed, lower case: they also rank by name ("npn" finds Q_NPN_BCE first). */
  kindWords: string[];
  /** Value words, as typed ("10k"). */
  values: string[];
  /** Package words, as typed ("0603"). */
  packages: string[];
  /** The rest, lower case. */
  words: string[];
}

export const kindOfWord = (w: string): SearchKind | undefined => KIND_WORDS.find(([re]) => re.test(w.toLowerCase()))?.[1];
const isValueWord = (w: string) => /\d/.test(w) && parseValue(w) !== undefined;

/** A query's words by what they mean (see the file comment). */
export function partQueryWords(query: string): PartQueryWords {
  const out: PartQueryWords = { kinds: [], kindWords: [], values: [], packages: [], words: [] };
  for (const raw of query.split(/[\s,;]+/).filter(Boolean)) {
    const w = raw.toLowerCase();
    const k = kindOfWord(w);
    if (k) {
      if (!out.kinds.includes(k)) out.kinds.push(k);
      out.kindWords.push(w);
    } else if (PACKAGE.test(w)) out.packages.push(w);
    else if (isValueWord(raw)) out.values.push(raw);
    else out.words.push(w);
  }
  return out;
}

/** What a candidate offers to match against. */
export interface PartCandidate {
  /** Its kind, if known. */
  kind?: SearchKind | undefined;
  /** Its name (a library symbol's name, an MPN), lower case or not. */
  name: string;
  /** Description, keywords, manufacturer… */
  text: string;
  /** Its value, if it has one (a design part's Value, a distributor's Resistance / Capacitance). */
  values?: readonly string[];
  /** Its package or footprint, if known. */
  package?: string | undefined;
}

const sameNumber = (a: string, b: string) => {
  const x = parseValue(a), y = parseValue(b);
  return x !== undefined && y !== undefined && Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y));
};

/**
 * How well a candidate matches a query's words: 0 = left out, higher = better.
 * Kind: +60 for the named kind. Value: +40 equal. Package: +25. Other words: +100 the
 * whole name, +40 the name starts with it, +20 in the name, +5 in the text.
 */
export function partQueryScore(q: PartQueryWords, c: PartCandidate): number {
  const name = c.name.toLowerCase();
  const short = name.split(":").pop() ?? name;
  const text = c.text.toLowerCase();
  const compact = `${name} ${text}`.replace(/[\s-]/g, "");
  // `hits`: what makes it a match at all (kind, value, a word); packages only rank ("0603" alone isn't a part).
  let score = 0, hits = 0;
  if (q.kinds.length) {
    if (c.kind && !q.kinds.includes(c.kind)) return 0;
    if (c.kind) (score += 60, hits++);
  }
  const wordScore = (w: string): number =>
    short === w ? 100 : short.startsWith(w) ? 40 : name.includes(w) ? 20 : text.includes(w) || compact.includes(w.replace(/-/g, "")) ? 5 : 0;
  // Kind words longer than a reference letter rank by name and text too, without making a match on their own.
  for (const w of q.kindWords) if (w.length > 2) score += wordScore(w) / 4;
  const values = (c.values ?? []).map((x) => x.replace(/\s+/g, "").replace(/ohms?$/i, "")).filter((x) => parseValue(x) !== undefined);
  for (const v of q.values) {
    if (values.length) {
      if (!values.some((x) => sameNumber(x, v))) return 0;
      score += 40;
      hits++;
    } else {
      // No value of its own (a library symbol): neutral, but text with the number ranks it (an MPN, "330 ohm").
      const n = wordScore(v.toLowerCase());
      if (n) (score += n, hits++);
    }
  }
  for (const p of q.packages) {
    const pk = (c.package ?? "").toLowerCase();
    if (pk.includes(p) || text.includes(p) || name.includes(p) || compact.includes(p.replace(/-/g, ""))) score += 25;
  }
  for (const w of q.words) {
    const n = wordScore(w);
    if (n) (score += n, hits++);
  }
  return hits ? score : 0;
}

/** A library cell's kind (D0207) as a search kind (D0209). */
export function searchKindOfCell(kind: string): SearchKind | undefined {
  switch (kind) {
    case "resistor": case "capacitor": case "inductor": case "diode": case "led": case "crystal": case "switch": case "fuse": case "connector": case "power": case "ic":
      return kind;
    case "zener": return "diode";
    case "bjt-npn": case "bjt-pnp": case "mosfet-n": case "mosfet-p": return "transistor";
    case "opamp": case "comparator": return "ic";
    default: return undefined;
  }
}

/** Whether the query has anything to search for. */
export const hasPartQuery = (q: PartQueryWords) => !!(q.kinds.length || q.values.length || q.packages.length || q.words.length);
