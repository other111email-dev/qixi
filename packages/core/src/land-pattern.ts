/**
 * Land patterns from a datasheet's package drawing (D0238, D0242): the
 * package dimensions (each with its page and box, as D0135 reads pins) →
 * pads by the IPC-7351B formulas, a courtyard, fab and silkscreen lines, and
 * a record of which dimension made which number.
 *
 * The formulas and fillet goals are IPC-7351B as KiCad's own footprint
 * generator applies them (gitlab.com/kicad/libraries/kicad-footprint-generator,
 * read 2026-11-26, reimplemented, not copied, D0023):
 * - src/generators/tools/footprint/ipc_pad_size_calculators.py:
 *     Zmax = Lmin + 2·Jt + √(CL² + F² + P²)
 *     Gmin = Smax − 2·Jh − √(CS² + F² + P²)
 *     Xmax = Wmin + 2·Js + √(CW² + F² + P²)
 *   rounded to the class's round base (Python round, half to even); pad
 *   length (Z − G)/2, width X, centre ±(Z + G)/4. With an exposed pad, G is
 *   at least EP + 2 × 0.2 mm (ipc_generic_rules.min_ep_to_pad_clearance).
 * - src/kilibs/util/toleranced_size.py: a derived size's tolerance is the
 *   root sum of squares of its parts' tolerances (S = Lout − 2·L), and its
 *   max is pulled in by half the difference (maximum_RMS).
 * - F (fabrication) 0.1 mm, P (placement) 0.05 mm: the generator's defaults.
 * - src/kilibs/config/ipc_configs/ipc_7351b.yaml, ipc7351B_2terminal.yaml:
 *   the fillet goals and courtyard excess below. Gull wing: pitch < 0.625 mm
 *   takes the small-pitch table (the code's test; the YAML comment says ≤).
 * Courtyard: pads and nominal body plus the class's excess, rounded out to
 * 0.01 mm (FITTED to KiCad's SOT-23-5 and QFN-24 library footprints).
 * Silkscreen 0.11 mm outside the body, kept 0.2 mm off pads (KLC, FITTED);
 * roundrect ratio 0.25 with at most 0.25 mm radius (KLC, FITTED).
 *
 * Portable (D0019): numbers in, numbers out.
 */
import { type BuiltinGenerator, registerGenerator } from "./generators.ts";

export type LandFamily = "chip" | "gullwing" | "flat-lead" | "no-lead";
export type LandDensity = "least" | "nominal" | "most";

/** Fillet goals (toe, heel, side) and courtyard excess, mm, per density; round base for Z/G/X. */
interface IpcClass {
  name: string;
  least: [number, number, number, number];
  nominal: [number, number, number, number];
  most: [number, number, number, number];
  round: number;
}
export const IPC_CLASSES: Record<string, IpcClass> = {
  gw_large_pitch: { name: "IPC-7351B gull wing, pitch ≥ 0.625 mm", least: [0.15, 0.25, 0.01, 0.1], nominal: [0.35, 0.35, 0.03, 0.25], most: [0.55, 0.45, 0.05, 0.5], round: 0.05 },
  gw_small_pitch: { name: "IPC-7351B gull wing, pitch < 0.625 mm", least: [0.15, 0.25, -0.04, 0.1], nominal: [0.35, 0.35, -0.02, 0.25], most: [0.55, 0.45, 0.01, 0.5], round: 0.05 },
  flat_lead: { name: "IPC-7351B flat lead", least: [0.1, 0, 0, 0.1], nominal: [0.2, 0, 0, 0.15], most: [0.3, 0, 0.05, 0.2], round: 0.05 },
  flat_no_lead: { name: "IPC-7351B flat no-lead (QFN/DFN)", least: [0.2, 0, -0.04, 0.1], nominal: [0.3, 0, -0.04, 0.25], most: [0.4, 0, -0.04, 0.5], round: 0.05 },
  chip_small: { name: "IPC-7351B chip, smaller than 0603", least: [0.1, 0, -0.05, 0.1], nominal: [0.2, 0, 0, 0.15], most: [0.3, 0, 0.05, 0.2], round: 0.02 },
  chip_large: { name: "IPC-7351B chip, 0603 and larger", least: [0.15, 0, -0.05, 0.1], nominal: [0.35, 0, 0, 0.25], most: [0.55, 0, 0.05, 0.5], round: 0.05 },
};
export const IPC_F = 0.1;
export const IPC_P = 0.05;
export const EP_CLEARANCE = 0.2;

/** A box on a datasheet page (D0135's DsRef). */
export interface LandRef { page: number; x: number; y: number; w: number; h: number }

/** One dimension of the package drawing as printed ("b", 0.30, 0.40, 0.50 mm). */
export interface PackageDim {
  id?: string;
  symbol: string;
  min?: number;
  nom?: number;
  max?: number;
  ref?: LandRef;
}

/** One number of the datasheet's recommended land pattern (C pad centre span, X pad width, Y pad length, G gap, Z overall; X2/Y2 the exposed pad). */
export interface LandDim {
  id?: string;
  symbol: string;
  value: number;
  ref?: LandRef;
}

/** How the leads sit: positions counted anticlockwise from pin 1 at the top of the left side (KiCad's numbering). */
export interface PackageLayout {
  family: LandFamily;
  /** Positions on the left and right sides. */
  rows: number;
  /** Positions on the bottom and top sides (0: two-sided). */
  cols: number;
  /** Positions with no lead (1-based, anticlockwise), skipped in the numbering (SOT-23-5: 5, the right side's middle). */
  omit: number[];
  /** An exposed pad, numbered after the leads. */
  ep: boolean;
  /** A tab opposite the leads (SOT-223, DPAK): numbered after the leads. */
  tab: boolean;
}

export interface LandInput {
  /** Package name as the datasheet prints it ("SOT-23-5", "QFN-24"). */
  package: string;
  mpn?: string;
  layout?: Partial<PackageLayout>;
  dims: PackageDim[];
  /** The datasheet's own recommended land pattern; used instead of the IPC calculation where given. */
  land?: LandDim[];
  density?: LandDensity;
  name?: string;
  datasheet?: string;
}

export interface LandPad {
  number: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** "oval": rounded ends, the ring around a plated hole or slot. */
  shape: "roundrect" | "rect" | "oval";
  rratio?: number;
  layers: string[];
  heatsink?: boolean;
  /** A plated hole through the pad's middle, with rounded ends when it is longer one way (a slot). */
  drill?: { w: number; h: number } | undefined;
}

/** A hole without copper (a locating peg's): its middle and diameter. */
export interface LandHole { x: number; y: number; d: number }

export interface LandLine { a: { x: number; y: number }; b: { x: number; y: number }; layer: string; width: number }
export interface LandPoly { pts: { x: number; y: number }[]; layer: string; width: number; fill: boolean }

/** Where a number of the footprint came from. */
export interface LandTrace {
  /** "pads left/right: length", "pitch", "exposed pad: width"… */
  what: string;
  value: number;
  /** "ipc" (formula), "datasheet land pattern", "dimension". */
  how: string;
  /** Dimension symbols and ids it used, with their places in the PDF. */
  from: { symbol: string; id?: string; ref?: LandRef }[];
  formula?: string;
}

export interface LandCheck { id: string; level: "error" | "warning" | "info"; ok: boolean; message: string }

export interface GeneratedFootprint {
  name: string;
  description: string;
  tags: string;
  family: LandFamily;
  density: LandDensity;
  ipcClass: string;
  layout: PackageLayout;
  pads: LandPad[];
  /** Paste openings of an exposed pad (unnumbered, paste only). */
  paste: LandPad[];
  lines: LandLine[];
  polys: LandPoly[];
  courtyard: { x0: number; y0: number; x1: number; y1: number };
  body: { w: number; h: number };
  text: { refY: number; valueY: number; fabSize: number };
  trace: LandTrace[];
  checks: LandCheck[];
  datasheet?: string;
}

// ---------- Small helpers ----------

export const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
/** Python's round(x / base) · base: half to even (as the generator rounds). */
export function roundBase(v: number, base: number): number {
  const q = r4(v / base);
  const f = Math.floor(q), d = q - f;
  const n = Math.abs(d - 0.5) < 1e-9 ? (f % 2 === 0 ? f : f + 1) : Math.round(q);
  return r4(n * base);
}
export const outward = (v: number, grid = 0.01) => r4((v < 0 ? Math.floor(r4(v / grid)) : Math.ceil(r4(v / grid))) * grid);

interface Tol { min: number; nom: number; max: number; tol: number; from: { symbol: string; id?: string; ref?: LandRef }[] }
const tolOf = (d: PackageDim): Tol => {
  const vals = [d.min, d.nom, d.max].filter((v): v is number => typeof v === "number");
  if (!vals.length) throw new Error(`Dimension ${d.symbol} has no value`);
  const min = d.min ?? (d.max !== undefined && d.nom !== undefined ? d.nom - (d.max - d.nom) : d.nom ?? d.max!);
  const max = d.max ?? (d.min !== undefined && d.nom !== undefined ? d.nom + (d.nom - d.min) : d.nom ?? d.min!);
  const nom = d.nom ?? (min + max) / 2;
  return { min, nom, max, tol: max - min, from: [{ symbol: d.symbol, ...(d.id ? { id: d.id } : {}), ...(d.ref ? { ref: d.ref } : {}) }] };
};

// ---------- Layout from the package name ----------

/** The lead layout a package name implies (FITTED to KiCad's library footprints of these names). */
export function layoutFor(pkg: string): PackageLayout | undefined {
  const p = pkg.toUpperCase().replace(/\s+/g, "");
  const n = (re: RegExp) => Number(p.match(re)?.[1] ?? NaN);
  if (/^(SOT-?23|TSOT-?23|SC-?59)(-3)?$/.test(p)) return { family: "gullwing", rows: 3, cols: 0, omit: [2, 4, 6], ep: false, tab: false };
  if (/^(SOT-?23|TSOT-?23|SC-?74A?)-5$/.test(p) || /^SC-?70-5$/.test(p)) return { family: "gullwing", rows: 3, cols: 0, omit: [5], ep: false, tab: false };
  if (/^(SOT-?23|TSOT-?23|SC-?70|SC-?74)-6$/.test(p) || /^SOT-?363$/.test(p)) return { family: "gullwing", rows: 3, cols: 0, omit: [], ep: false, tab: false };
  if (/^(SOT-?23|TSOT-?23)-8$/.test(p)) return { family: "gullwing", rows: 4, cols: 0, omit: [], ep: false, tab: false };
  if (/^SOT-?223(-3)?$/.test(p)) return { family: "gullwing", rows: 3, cols: 0, omit: [4, 5, 6], ep: false, tab: true };
  if (/^(SOIC|SO|SOP|MSOP|VSSOP|TSSOP|SSOP|HTSSOP)-?\d+/.test(p)) {
    const pins = n(/-?(\d+)/);
    return { family: "gullwing", rows: pins / 2, cols: 0, omit: [], ep: /^HTSSOP|-EP|-1EP/.test(p), tab: false };
  }
  if (/^(L|T|V)?QFP-?\d+/.test(p)) {
    const pins = n(/QFP-?(\d+)/);
    return { family: "gullwing", rows: pins / 4, cols: pins / 4, omit: [], ep: /-EP|-1EP/.test(p), tab: false };
  }
  if (/^[UVWX]?QFN-?\d+/.test(p)) {
    const pins = n(/QFN-?(\d+)/);
    return { family: "no-lead", rows: pins / 4, cols: pins / 4, omit: [], ep: !/-0EP|NOEP/.test(p), tab: false };
  }
  if (/^([UVWXT]?DFN|[WUVX]?SON)-?\d+/.test(p)) {
    const pins = n(/(?:DFN|SON)-?(\d+)/);
    return { family: "no-lead", rows: pins / 2, cols: 0, omit: [], ep: !/-0EP|NOEP/.test(p), tab: false };
  }
  // EIA inch codes. 008004, 01005 and 1218 since D0386 (lesson 6 of the RC_L experiment). A maker's own short
  // names (Yageo's "0100" for 01005, "0075" for 008004) aren't guessed: "0100" isn't an EIA size, so the cell's
  // generator settings say `layout: { family: "chip" }` for them.
  if (/^[RCL]?(008004|01005|0201|0402|0603|0805|1206|1210|1218|1812|2010|2512)(_\d+METRIC)?$/.test(p)) return { family: "chip", rows: 1, cols: 0, omit: [], ep: false, tab: false };
  return undefined;
}

// ---------- Dimensions → roles ----------

interface Roles {
  pitch?: Tol;
  width: Tol;
  lead?: Tol;
  /** Lead outside, x (left↔right) and y (top↔bottom). */
  outX: Tol;
  outY?: Tol;
  bodyX: Tol;
  bodyY: Tol;
  epX?: Tol;
  epY?: Tol;
  tabWidth?: Tol;
  terminal?: Tol;
  notes: string[];
}

function rolesOf(family: LandFamily, layout: PackageLayout, dims: PackageDim[]): Roles {
  // JEDEC symbols are case-sensitive (E is a span, e the pitch); a case-insensitive match only when it's the only one.
  const exact = new Map<string, PackageDim>(), folded = new Map<string, PackageDim[]>();
  for (const d of dims) {
    exact.set(d.symbol.trim(), d);
    folded.set(d.symbol.trim().toUpperCase(), [...(folded.get(d.symbol.trim().toUpperCase()) ?? []), d]);
  }
  const look = (n: string) => exact.get(n) ?? (folded.get(n.toUpperCase())?.length === 1 && !exact.has(n.toUpperCase()) && !exact.has(n.toLowerCase()) ? folded.get(n.toUpperCase())![0] : undefined);
  const by = { keys: () => [...exact.keys()], get: (k: string) => exact.get(k)! };
  const get = (...names: string[]) => {
    for (const n of names) {
      const d = look(n);
      if (d && [d.min, d.nom, d.max].some((v) => typeof v === "number")) return tolOf(d);
    }
    return undefined;
  };
  const need = (what: string, ...names: string[]) => {
    const t = get(...names);
    if (!t) throw new Error(`The package drawing needs ${what} (${names.join(" or ")})`);
    return t;
  };
  const notes: string[] = [];
  if (family === "chip") {
    const L = need("the body length", "L");
    const W = need("the body width", "W");
    const T = need("the terminal length", "T", "A", "L1", "a");
    return { width: W, outX: L, bodyX: L, bodyY: W, terminal: T, notes };
  }
  const pitch = layout.rows > 1 || layout.cols > 1 ? need("the pitch", "e") : get("e");
  // The narrowest b is the lead width; a wider b1/b2/b3 is a tab (SOT-223).
  const bs = by.keys().filter((k) => /^b\d?$/.test(k)).map((k) => tolOf(by.get(k))).sort((a, b) => a.nom - b.nom);
  if (!bs.length) throw new Error("The package drawing needs the lead width (b)");
  const width = bs[0]!;
  const tabWidth = layout.tab ? bs.at(-1) : undefined;
  if (family === "no-lead") {
    const outX = need("the body width", "E");
    const outY = need("the body length", "D");
    const lead = need("the terminal length", "L");
    const epX = layout.ep ? get("E2", "EP", "E3") : undefined;
    const epY = layout.ep ? get("D2", "EP", "D3") ?? epX : undefined;
    if (layout.ep && !epX) notes.push("The drawing names no exposed pad size (E2, D2): no exposed pad drawn.");
    return { pitch, width, lead, outX, outY, bodyX: outX, bodyY: outY, ...(epX ? { epX } : {}), ...(epY ? { epY } : {}), notes };
  }
  // Gull wing / flat lead: the largest of E, E1, H, HE is the lead span, the next the body (makers name them both ways).
  const lead = need("the foot length", "L", "Lp");
  const cands = ["E", "E1", "H", "HE"].flatMap((k) => (get(k) ? [get(k)!] : [])).sort((a, b) => b.nom - a.nom);
  if (!cands.length) throw new Error("The package drawing needs the lead span (E or H) and the body width (E1 or E)");
  const outX = cands[0]!;
  const bodyX = cands[1] ?? { ...outX, nom: outX.nom - 2 * lead.nom, min: outX.min - 2 * lead.max, max: outX.max - 2 * lead.min };
  if (cands.length < 2) notes.push(`No body width: taken as the span less two feet (${r4(bodyX.nom)} mm).`);
  else if (cands[0]!.from[0]!.symbol.toUpperCase() !== "E") notes.push(`Lead span read as ${cands[0]!.from[0]!.symbol}, body width as ${cands[1]!.from[0]!.symbol} (the larger is the span).`);
  if (layout.cols > 0) {
    const dc = ["D", "D1", "HD"].flatMap((k) => (get(k) ? [get(k)!] : [])).sort((a, b) => b.nom - a.nom);
    if (dc.length < 2) throw new Error("A four-sided package needs D and D1 (span and body length)");
    return { pitch, width, lead, outX, outY: dc[0]!, bodyX, bodyY: dc[1]!, notes };
  }
  const bodyY = need("the body length", "D");
  const epX = layout.ep ? get("E2", "EP") : undefined, epY = layout.ep ? get("D2", "EP") ?? epX : undefined;
  return { pitch, width, lead, outX, bodyX, bodyY, ...(epX ? { epX, epY: epY! } : {}), ...(tabWidth && tabWidth !== width ? { tabWidth } : {}), notes };
}

// ---------- IPC-7351B per row of pads ----------

interface RowPads { Z: number; G: number; X: number; length: number; centre: number; formula: string }

function ipcRow(cls: IpcClass, density: LandDensity, out: Tol, lead: Tol | undefined, width: Tol, ep?: number): RowPads {
  const [jt, jh, js] = cls[density];
  const CL = out.tol;
  // S = Lout − 2·L: its tolerance is the root sum of squares of Lout's and both feet's.
  const sMin = lead ? out.min - 2 * lead.max : out.min, sMax = lead ? out.max - 2 * lead.min : out.max;
  const sTol = sMax - sMin, sRms = lead ? Math.sqrt(out.tol ** 2 + 2 * lead.tol ** 2) : out.tol;
  const sMaxRms = sMax - (sTol - sRms) / 2;
  const fp = IPC_F ** 2 + IPC_P ** 2;
  const zRaw = out.min + 2 * jt + Math.sqrt(CL ** 2 + fp);
  let gRaw = sMaxRms - 2 * jh - Math.sqrt(sRms ** 2 + fp);
  const xRaw = width.min + 2 * js + Math.sqrt(width.tol ** 2 + fp);
  const Z = roundBase(zRaw, cls.round);
  let G = roundBase(gRaw, cls.round);
  if (ep !== undefined && G < ep + 2 * EP_CLEARANCE) G = r4(ep + 2 * EP_CLEARANCE);
  const X = roundBase(xRaw, cls.round);
  gRaw = r4(gRaw);
  return {
    Z, G, X, length: r4((Z - G) / 2), centre: r4((Z + G) / 4),
    formula: `Z = ${r4(out.min)} + 2·${jt} + √(${r4(CL)}² + F² + P²) = ${r4(zRaw)} → ${Z}; G = ${r4(sMaxRms)} − 2·${jh} − √(${r4(sRms)}² + F² + P²) = ${gRaw} → ${G}${ep !== undefined && G === r4(ep + 2 * EP_CLEARANCE) ? ` (at least EP ${r4(ep)} + 2·${EP_CLEARANCE})` : ""}; X = ${r4(width.min)} + 2·${js} + √(${r4(width.tol)}² + F² + P²) = ${r4(xRaw)} → ${X}`,
  };
}

/** The datasheet's land pattern for a row of pads, from any two of C, G, Z and Y (with X). */
function landRow(land: LandDim[], ep: boolean): { row?: { Z: number; G: number; X?: number; length: number; centre: number; from: LandTrace["from"] }; epX?: number; epY?: number; from: LandTrace["from"]; epFrom?: LandTrace["from"] } {
  const m = new Map(land.map((l) => [l.symbol.trim().toUpperCase(), l]));
  const v = (k: string) => m.get(k)?.value;
  const from = (...ks: string[]) => ks.flatMap((k) => (m.get(k) ? [{ symbol: m.get(k)!.symbol, ...(m.get(k)!.id ? { id: m.get(k)!.id! } : {}), ...(m.get(k)!.ref ? { ref: m.get(k)!.ref! } : {}) }] : []));
  const C = v("C") ?? v("C1"), G = v("G"), Z = v("Z"), Y = v("Y") ?? v("Y1"), X = v("X") ?? v("X1");
  let z: number | undefined, g: number | undefined;
  if (Z !== undefined && G !== undefined) [z, g] = [Z, G];
  else if (C !== undefined && Y !== undefined) [z, g] = [C + Y, C - Y];
  else if (Z !== undefined && Y !== undefined) [z, g] = [Z, Z - 2 * Y];
  else if (G !== undefined && Y !== undefined) [z, g] = [G + 2 * Y, G];
  else if (C !== undefined && G !== undefined) [z, g] = [2 * C - G, G];
  const used = from("C", "C1", "G", "Z", "Y", "Y1", "X", "X1");
  const out: ReturnType<typeof landRow> = { from: used };
  if (z !== undefined && g !== undefined) out.row = { Z: r4(z), G: r4(g), ...(X !== undefined ? { X } : {}), length: r4((z - g) / 2), centre: r4((z + g) / 4), from: used };
  if (ep) {
    const ex = v("X2") ?? v("EX"), ey = v("Y2") ?? v("EY") ?? ex;
    if (ex !== undefined) Object.assign(out, { epX: ex, epY: ey, epFrom: from("X2", "EX", "Y2", "EY") });
  }
  return out;
}

// ---------- Geometry ----------

interface Box { x0: number; y0: number; x1: number; y1: number }
export const padBox = (p: Pick<LandPad, "x" | "y" | "w" | "h">, grow = 0): Box => ({ x0: p.x - p.w / 2 - grow, y0: p.y - p.h / 2 - grow, x1: p.x + p.w / 2 + grow, y1: p.y + p.h / 2 + grow });

/** The parts of an axis-aligned segment that stay clear of every box. */
export function clip(a: { x: number; y: number }, b: { x: number; y: number }, boxes: Box[], minLen = 0.1): [{ x: number; y: number }, { x: number; y: number }][] {
  const horiz = a.y === b.y;
  const lo = horiz ? Math.min(a.x, b.x) : Math.min(a.y, b.y), hi = horiz ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
  const blocked: [number, number][] = [];
  for (const bx of boxes) {
    const across = horiz ? a.y > bx.y0 && a.y < bx.y1 : a.x > bx.x0 && a.x < bx.x1;
    if (!across) continue;
    blocked.push(horiz ? [bx.x0, bx.x1] : [bx.y0, bx.y1]);
  }
  blocked.sort((p, q) => p[0] - q[0]);
  const free: [number, number][] = [];
  let at = lo;
  for (const [s, e] of blocked) {
    if (e <= at) continue;
    if (s > at) free.push([at, Math.min(s, hi)]);
    at = Math.max(at, e);
    if (at >= hi) break;
  }
  if (at < hi) free.push([at, hi]);
  return free.filter(([s, e]) => e - s >= minLen).map(([s, e]) => (horiz ? [{ x: r4(s), y: a.y }, { x: r4(e), y: a.y }] : [{ x: a.x, y: r4(s) }, { x: a.x, y: r4(e) }]));
}

export const rratio = (w: number, h: number) => r4(Math.min(0.25, 0.25 / Math.min(w, h)));

/** Paste of an exposed pad: a 2 × 2 grid at about 65 % of the pad (FITTED to KiCad's QFN-24 EP2.6: four openings). */
export function exposedPaste(epX: number, epY: number): LandPad[] {
  const gap = 0.2, pw = r4(Math.sqrt(0.65) * (epX - gap) / 2), ph = r4(Math.sqrt(0.65) * (epY - gap) / 2);
  return [-1, 1].flatMap((sx) => [-1, 1].map((sy): LandPad => ({ number: "", x: r4(sx * epX / 4 + sx * gap / 4), y: r4(sy * epY / 4 + sy * gap / 4), w: pw, h: ph, shape: "roundrect", rratio: rratio(pw, ph), layers: ["F.Paste"] })));
}

// ---------- The generator ----------

export const SILK_W = 0.12, FAB_W = 0.1, CRT_W = 0.05, SILK_OFF = 0.11, SILK_PAD = 0.2;

/** Footprint name: the part number and package, KiCad-style ("ZL3301_SOT-23-5"). */
export const landName = (input: Pick<LandInput, "mpn" | "package" | "name">) => (input.name ?? [input.mpn, input.package].filter(Boolean).join("_")).replace(/[^\w.+-]+/g, "_");

/** A footprint from the package drawing, by IPC-7351B (or the datasheet's own land pattern where it gives one). */
export function generateLandPattern(input: LandInput): GeneratedFootprint {
  const guessed = layoutFor(input.package);
  // A given `{ family: "chip" }` alone is enough: a chip is one row of two terminals (D0386).
  const chip = input.layout?.family === "chip" && !guessed ? { rows: 1, cols: 0 } : {};
  const layout: PackageLayout = { family: "gullwing", rows: 0, cols: 0, omit: [], ep: false, tab: false, ...guessed, ...chip, ...input.layout } as PackageLayout;
  if (!layout.rows) throw new Error(`Can't tell how the leads of "${input.package}" sit: give the layout (family, rows, cols)`);
  const density = input.density ?? "nominal";
  const family = layout.family;
  const roles = rolesOf(family, layout, input.dims);
  const pitchNom = roles.pitch?.nom ?? 0;
  const cls = family === "chip" ? (roles.outX.nom < 1.6 - 1e-6 ? IPC_CLASSES["chip_small"]! : IPC_CLASSES["chip_large"]!)
    : family === "no-lead" ? IPC_CLASSES["flat_no_lead"]!
    : family === "flat-lead" ? IPC_CLASSES["flat_lead"]!
    : pitchNom < 0.625 ? IPC_CLASSES["gw_small_pitch"]! : IPC_CLASSES["gw_large_pitch"]!;
  const trace: LandTrace[] = [];
  const checks: LandCheck[] = [];
  const land = input.land?.length ? landRow(input.land, layout.ep) : undefined;
  const epX = land?.epX ?? roles.epX?.nom, epY = land?.epY ?? roles.epY?.nom ?? epX;
  const epAcross = (dir: "x" | "y") => (layout.ep && epX !== undefined ? (dir === "x" ? epX : epY!) : undefined);

  const rowFor = (dir: "x" | "y") => {
    const out = dir === "x" ? roles.outX : roles.outY ?? roles.outX;
    const lead = family === "chip" ? roles.terminal : roles.lead;
    const ipc = ipcRow(cls, density, out, lead, roles.width, epAcross(dir));
    const label = dir === "x" ? (family === "chip" ? "pads" : "pads left/right") : "pads top/bottom";
    const dimsUsed = [...out.from, ...(lead?.from ?? []), ...roles.width.from];
    if (land?.row && (dir === "x" || layout.cols > 0)) {
      const lr = land.row;
      const X = lr.X ?? ipc.X;
      trace.push({ what: `${label}: centre span`, value: r4(2 * lr.centre), how: "datasheet land pattern", from: lr.from });
      trace.push({ what: `${label}: length`, value: lr.length, how: "datasheet land pattern", from: lr.from });
      trace.push({ what: `${label}: width`, value: X, how: lr.X !== undefined ? "datasheet land pattern" : "ipc", from: lr.X !== undefined ? lr.from : roles.width.from });
      const dz = Math.abs(lr.Z - ipc.Z), dg = Math.abs(lr.G - ipc.G), dx = Math.abs(X - ipc.X);
      const off = Math.max(dz, dg, dx);
      checks.push({ id: `land-vs-ipc-${dir}`, level: off > 0.15 ? "warning" : "info", ok: off <= 0.15, message: `${label}: the datasheet's land pattern (Z ${lr.Z}, G ${lr.G}, X ${X}) vs IPC-7351B ${density} (Z ${ipc.Z}, G ${ipc.G}, X ${ipc.X}): ${off <= 0.15 ? "within 0.15 mm" : `differs by up to ${r4(off)} mm; the datasheet's is used`}` });
      return { length: lr.length, centre: lr.centre, X, Z: lr.Z, G: lr.G };
    }
    trace.push({ what: `${label}: centre span`, value: r4(2 * ipc.centre), how: "ipc", from: dimsUsed, formula: ipc.formula });
    trace.push({ what: `${label}: length`, value: ipc.length, how: "ipc", from: dimsUsed, formula: "(Z − G) / 2" });
    trace.push({ what: `${label}: width`, value: ipc.X, how: "ipc", from: roles.width.from, formula: "X" });
    return { length: ipc.length, centre: ipc.centre, X: ipc.X, Z: ipc.Z, G: ipc.G };
  };

  const pads: LandPad[] = [];
  const smd = ["F.Cu", "F.Mask", "F.Paste"];
  const rx = rowFor("x");
  const ry = layout.cols > 0 ? rowFor("y") : undefined;
  if (pitchNom) trace.push({ what: "pitch", value: r4(pitchNom), how: "dimension", from: roles.pitch!.from });
  // Positions anticlockwise from the top of the left side.
  type Pos = { x: number; y: number; w: number; h: number };
  const positions: Pos[] = [];
  const off = (k: number, n: number) => r4((k - (n - 1) / 2) * pitchNom);
  if (family === "chip") {
    positions.push({ x: -rx.centre, y: 0, w: rx.length, h: rx.X }, { x: rx.centre, y: 0, w: rx.length, h: rx.X });
  } else {
    for (let k = 0; k < layout.rows; k++) positions.push({ x: -rx.centre, y: off(k, layout.rows), w: rx.length, h: rx.X });
    if (ry) for (let k = 0; k < layout.cols; k++) positions.push({ x: off(k, layout.cols), y: ry.centre, w: ry.X, h: ry.length });
    for (let k = layout.rows - 1; k >= 0; k--) positions.push({ x: rx.centre, y: off(k, layout.rows), w: rx.length, h: rx.X });
    if (ry) for (let k = layout.cols - 1; k >= 0; k--) positions.push({ x: off(k, layout.cols), y: -ry.centre, w: ry.X, h: ry.length });
  }
  let num = 0;
  positions.forEach((p, i) => {
    if (layout.omit.includes(i + 1)) return;
    num++;
    pads.push({ number: String(num), x: r4(p.x), y: r4(p.y), w: r4(p.w), h: r4(p.h), shape: "roundrect", rratio: rratio(p.w, p.h), layers: smd });
  });
  const paste: LandPad[] = [];
  if (layout.tab) {
    // SOT-223's tab: the right side, a pad as wide as the tab, as long as the leads' pads (FITTED to KiCad's SOT-223-3_TabPin2).
    const tw = roles.tabWidth ? roundBase(roles.tabWidth.min + 2 * cls[density][2] + Math.sqrt(roles.tabWidth.tol ** 2 + IPC_F ** 2 + IPC_P ** 2), cls.round) : rx.X;
    pads.push({ number: String(++num), x: r4(rx.centre), y: 0, w: rx.length, h: tw, shape: "roundrect", rratio: rratio(rx.length, tw), layers: smd });
    trace.push({ what: "tab: width", value: tw, how: "ipc", from: roles.tabWidth?.from ?? roles.width.from });
  }
  if (layout.ep && epX !== undefined) {
    const n = String(++num);
    pads.push({ number: n, x: 0, y: 0, w: r4(epX), h: r4(epY!), shape: "rect", layers: ["F.Cu", "F.Mask"], heatsink: true });
    paste.push(...exposedPaste(epX, epY!));
    trace.push({ what: "exposed pad: width", value: r4(epX), how: land?.epX !== undefined ? "datasheet land pattern" : "dimension", from: land?.epX !== undefined ? land.epFrom ?? [] : roles.epX?.from ?? [] });
    trace.push({ what: "exposed pad: height", value: r4(epY!), how: land?.epY !== undefined ? "datasheet land pattern" : "dimension", from: land?.epY !== undefined ? land.epFrom ?? [] : roles.epY?.from ?? [] });
  }

  // Body (nominal), fab outline with pin 1's corner cut.
  const bw = r4(roles.bodyX.nom), bh = r4(roles.bodyY.nom);
  trace.push({ what: "body", value: bw, how: "dimension", from: [...roles.bodyX.from, ...roles.bodyY.from] });
  const lines: LandLine[] = [], polys: LandPoly[] = [];
  const hx = bw / 2, hy = bh / 2;
  const ch = family === "chip" ? 0 : r4(Math.min(1, 0.25 * Math.min(bw, bh)));
  polys.push({ pts: [{ x: -hx + ch, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }, { x: -hx, y: -hy + ch }].map((p) => ({ x: r4(p.x), y: r4(p.y) })), layer: "F.Fab", width: FAB_W, fill: false });
  // Silkscreen: the body 0.11 mm out, cut 0.2 mm (plus half the line) off every pad.
  const keep = [...pads].map((p) => padBox(p, SILK_PAD + SILK_W / 2));
  const sx = r4(hx + SILK_OFF), sy = r4(hy + SILK_OFF);
  const corners = [{ x: -sx, y: -sy }, { x: sx, y: -sy }, { x: sx, y: sy }, { x: -sx, y: sy }];
  for (let i = 0; i < 4; i++) for (const [a, b] of clip(corners[i]!, corners[(i + 1) % 4]!, keep)) lines.push({ a, b, layer: "F.SilkS", width: SILK_W });
  // Pin 1: a small triangle off the outer end of its pad, pointing at it.
  const p1 = pads.find((p) => p.number === "1");
  if (p1 && family !== "chip") {
    const tip = r4(p1.x - p1.w / 2 - SILK_PAD), s = 0.3;
    polys.push({ pts: [{ x: tip, y: p1.y }, { x: r4(tip - s), y: r4(p1.y - s / 2) }, { x: r4(tip - s), y: r4(p1.y + s / 2) }], layer: "F.SilkS", width: SILK_W, fill: true });
  }
  // Courtyard: pads and body plus the class's excess, out to 0.01 mm.
  const exc = cls[density][3];
  const all = [...pads.map((p) => padBox(p)), { x0: -hx, y0: -hy, x1: hx, y1: hy }];
  const courtyard = { x0: outward(Math.min(...all.map((b) => b.x0)) - exc), y0: outward(Math.min(...all.map((b) => b.y0)) - exc), x1: outward(Math.max(...all.map((b) => b.x1)) + exc), y1: outward(Math.max(...all.map((b) => b.y1)) + exc) };
  const fabSize = r4(Math.max(0.25, Math.min(1, roundBase(Math.min(bw, bh) / 3, 0.01))));

  // Checks.
  const pinCount = /^(SOT-?23|TSOT-?23|SC-?59)$/i.test(input.package.trim()) ? 3 : Number(input.package.replace(/-\d*EP.*$/i, "").match(/-(\d+)$/)?.[1] ?? NaN);
  const numbered = pads.filter((p) => p.number && !p.heatsink).length;
  if (!Number.isNaN(pinCount) && family !== "chip") checks.push({ id: "pin-count", level: "error", ok: numbered === pinCount, message: numbered === pinCount ? `${numbered} lead pads, as ${input.package} says` : `${numbered} lead pads, but ${input.package} says ${pinCount}` });
  const minGap = (() => {
    let g = Infinity;
    for (let i = 0; i < pads.length; i++) for (let j = i + 1; j < pads.length; j++) {
      const a = padBox(pads[i]!), b = padBox(pads[j]!);
      const dx = Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1)), dy = Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));
      g = Math.min(g, Math.hypot(dx, dy));
    }
    return r4(g);
  })();
  if (pads.length > 1) checks.push({ id: "pad-gap", level: minGap < 0.1 ? "error" : minGap < 0.15 ? "warning" : "info", ok: minGap >= 0.15, message: `Smallest copper gap between pads: ${minGap} mm${minGap < 0.15 ? " (under JLC's 0.15 mm for a solder-mask web)" : ""}` });
  for (const n of roles.notes) checks.push({ id: "dims", level: "info", ok: true, message: n });

  const mpnPart = input.mpn ? `${input.mpn} ` : "";
  return {
    name: landName(input),
    description: `${mpnPart}${input.package}${pitchNom ? `, pitch ${r4(pitchNom)} mm` : ""}, ${land?.row ? "datasheet land pattern" : `IPC-7351B ${density}`}, generated by Zhinü from the datasheet's package drawing${input.datasheet ? ` (${input.datasheet})` : ""}`,
    tags: [input.package, family, "zhinu", "datasheet"].join(" "),
    family, density, ipcClass: cls.name, layout, pads, paste, lines, polys, courtyard, body: { w: bw, h: bh },
    text: { refY: r4(courtyard.y0 - 0.7), valueY: r4(courtyard.y1 + 0.7), fabSize },
    trace, checks, ...(input.datasheet ? { datasheet: input.datasheet } : {}),
  };
}

// ---------- As a generator (D0369) ----------

/**
 * The IPC-7351B footprint generator (D0242) on the generator interface (D0347 point 4, D0369): a package
 * drawing's inputs → the footprint. Pure, versioned, cached per input set; raise the version whenever a
 * change here changes any footprint it makes.
 */
export const IPC_FOOTPRINT_GENERATOR: BuiltinGenerator<LandInput, GeneratedFootprint> = registerGenerator({
  id: "zhinu.ipc7351b", version: 1, kind: "builtin", view: "footprint",
  title: "IPC-7351B footprint", description: "Land pattern from a package drawing's dimensions by IPC-7351B (or the datasheet's own land pattern), with silkscreen, fab and courtyard",
  run: generateLandPattern,
});
