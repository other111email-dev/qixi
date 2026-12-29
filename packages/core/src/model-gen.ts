/**
 * Zhinü's 3D model generators (batch 22 H2, D0430–D0432): plain code, no AI, for standard families with no model:
 * chip passives (R, C, L, LED, diode, fuse), gull-wing SOIC / SOP / SSOP / TSSOP / MSOP and QFP, no-lead QFN / DFN,
 * vertical pin headers and aluminium electrolytic capacitors (SMD and radial). Each model has body and terminal
 * materials (as colours a STEP carries), a pin-1 dot, a polarity stripe and the printed value where the real part has
 * them.
 *
 * Same footprint, same model (D0430): the inputs are the footprint's name and its pads (from the footprint, read from
 * KiCad's library) plus the marking options, and the output is a pure function of them; the STEP has no clock, so the
 * bytes and their hash repeat. The record keeps the generator id, version, the inputs and their hash (D0425).
 *
 * Dimensions: the body from the footprint's name (KiCad's naming carries the package size: R_0603_1608Metric,
 * SOIC-8_3.9x4.9mm_P1.27mm, QFN-16-1EP_3x3mm_P0.5mm…, CP_Elec_6.3x5.4) and the leads / terminals from its pads, with
 * nominal heights, lead tips and lead widths from JEDEC outlines for the families that have one (MS-012 SOIC, MO-153
 * TSSOP, MS-026 LQFP / TQFP, MO-220 QFN) and typical maker values for the rest. Those tables are written from the
 * commonly published nominal values, not quoted from the standards in this session: each is marked FITTED where it
 * is a choice, and a datasheet's own dimensions (models3d.check `dimensions`) beat them. KiCad's generator scripts
 * (kicad-packages3D-generator) were not used.
 *
 * Model frame: KiCad's (x right, y up = the footprint's -y, z up from the board's top), centred where the footprint's
 * origin is, so the record's placement is the identity.
 *
 * Portable (D0019).
 */
import type { Footprint, FootprintPad } from "./footprints.ts";
import { markingSolids, markingText } from "./model-gen-font.ts";
import { box, type GenSolid, type Rgb, type V3, writeColouredStep } from "./model-gen-step.ts";
import type { Model3dDimension } from "./model-records.ts";

export const MODEL_GENERATOR_VERSION = 1;

/** Materials as a STEP carries them (a colour). Metals are light greys and golds, so the views shine them (@qixi/step materialOf). */
export const MODEL_MATERIALS = {
  tin: [0.82, 0.82, 0.8],
  gold: [0.86, 0.7, 0.3],
  "black epoxy": [0.11, 0.11, 0.12],
  "resistor overcoat": [0.07, 0.07, 0.08],
  "alumina substrate": [0.94, 0.92, 0.8],
  "MLCC ceramic": [0.62, 0.5, 0.36],
  ferrite: [0.24, 0.24, 0.26],
  "LED substrate": [0.95, 0.93, 0.8],
  "header plastic": [0.1, 0.1, 0.1],
  aluminium: [0.78, 0.79, 0.8],
  "capacitor sleeve": [0.12, 0.14, 0.3],
  "base plate": [0.13, 0.13, 0.13],
  "marking white": [0.96, 0.94, 0.8],
  "marking black": [0.04, 0.04, 0.06],
  "pin-1 dimple": [0.28, 0.28, 0.3],
  "cathode band": [0.85, 0.83, 0.7],
  "cathode mark green": [0.1, 0.55, 0.2],
  "polarity stripe": [0.7, 0.75, 0.88],
} as const satisfies Record<string, Rgb>;
export type Material = keyof typeof MODEL_MATERIALS;

/** LED lens colours (the epoxy's tint when lit; diffused look). */
export const LED_COLOURS = {
  red: [0.9, 0.12, 0.1],
  green: [0.15, 0.8, 0.25],
  blue: [0.15, 0.3, 0.95],
  yellow: [0.98, 0.85, 0.1],
  orange: [0.98, 0.5, 0.08],
  amber: [0.98, 0.62, 0.05],
  white: [0.97, 0.96, 0.82],
  clear: [0.9, 0.92, 0.8],
} as const satisfies Record<string, Rgb>;
export type LedColour = keyof typeof LED_COLOURS;

export type GeneratorFamily = "chip" | "gull-wing" | "no-lead" | "pin-header" | "electrolytic-smd" | "electrolytic-radial";

export const MODEL_GENERATORS: { id: string; family: GeneratorFamily; names: string; example: string }[] = [
  { id: "zhinu-chip", family: "chip", names: "R_, C_, L_, LED_, D_, Fuse_ <size>_<metric>Metric", example: "Resistor_SMD:R_0603_1608Metric" },
  { id: "zhinu-gull-wing", family: "gull-wing", names: "SOIC / SOP / SSOP / TSSOP / MSOP / LQFP / TQFP / QFP -<n>_<w>x<l>mm_P<pitch>mm", example: "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm" },
  { id: "zhinu-no-lead", family: "no-lead", names: "QFN / VQFN / WQFN / UQFN / DFN / … -<n>[-1EP]_<w>x<l>mm_P<pitch>mm", example: "Package_DFN_QFN:QFN-16-1EP_3x3mm_P0.5mm_EP1.75x1.75mm" },
  { id: "zhinu-pin-header", family: "pin-header", names: "PinHeader_<rows>x<cols>_P<pitch>mm_Vertical", example: "Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical" },
  { id: "zhinu-electrolytic-smd", family: "electrolytic-smd", names: "CP_Elec_<D>x<H>", example: "Capacitor_SMD:CP_Elec_6.3x5.4" },
  { id: "zhinu-electrolytic-radial", family: "electrolytic-radial", names: "CP_Radial_D<D>mm_P<pitch>mm", example: "Capacitor_THT:CP_Radial_D5.0mm_P2.00mm" },
];

export interface ModelGenOptions {
  /** The printed value (a resistor's 1k → its code "102"; an IC's part number; a capacitor's 10µ 16V). Omitted: unmarked. */
  value?: string;
  /** LED lens colour (default: from the value's words, else clear). */
  colour?: LedColour;
  /** Seated height in mm, where the family's table has none or the datasheet differs. */
  height?: number;
}

export interface GeneratedModel {
  generator: { id: string; version: number };
  family: GeneratorFamily;
  /** File name without extension, e.g. R_0603_1608Metric_102 (the marking in the name when there is one). */
  name: string;
  step: string;
  /** Everything the model was made from (D0425: kept in the record, hashed by the host). */
  inputs: Record<string, unknown>;
  /** The standard's or table's dimensions, for models3d.check (FITTED where marked). */
  dimensions: Model3dDimension[];
  /** What the model has: materials, marks, and what it lacks (in words). */
  notes: string[];
}

// ---------- helpers ----------

const r3 = (n: number) => Math.round(n * 1000) / 1000 + 0;
type P2 = readonly [number, number];
/** A pad in the model frame (y up). */
interface MPad { number: string; x: number; y: number; w: number; h: number; angle: number; thru: boolean }
const modelPads = (fp: Footprint): MPad[] =>
  fp.pads.filter((p) => p.copper).map((p: FootprintPad) => {
    // A pad turned by 90° / 270° swaps its size in the footprint's axes.
    const q = Math.abs(Math.round(p.angle / 90)) % 2 === 1;
    return { number: p.number, x: p.x, y: -p.y, w: q ? p.h : p.w, h: q ? p.w : p.h, angle: p.angle, thru: p.type === "thru_hole" };
  });

/** A solid moved: turned by `angle` (radians) about z, then shifted by (dx, dy). */
function place(s: GenSolid, angle: number, dx: number, dy: number): GenSolid {
  const c = Math.cos(angle), sn = Math.sin(angle);
  const t = (p: V3): V3 => [r3(p[0] * c - p[1] * sn + dx), r3(p[0] * sn + p[1] * c + dy), p[2]];
  if (s.type === "cylinder") return { ...s, base: t(s.base) };
  const e = s.extrude;
  return { ...s, points: s.points.map(t), extrude: [r3(e[0] * c - e[1] * sn), r3(e[0] * sn + e[1] * c), e[2]] };
}
const rect = (name: string, m: Material | Rgb, u0: number, v0: number, u1: number, v1: number, z0: number, z1: number): GenSolid =>
  box(name, typeof m === "string" ? MODEL_MATERIALS[m] : m, [r3(Math.min(u0, u1)), r3(Math.min(v0, v1)), r3(z0)], [r3(Math.max(u0, u1)), r3(Math.max(v0, v1)), r3(z1)]);
const disc = (name: string, m: Material, x: number, y: number, z: number, radius: number, height: number): GenSolid => ({ type: "cylinder", name, colour: MODEL_MATERIALS[m], base: [r3(x), r3(y), r3(z)], radius: r3(radius), height: r3(height) });
/** A polygon in the xy plane at z, raised by `h`. */
const slab = (name: string, m: Material | Rgb, pts: P2[], z: number, h: number): GenSolid => ({ type: "prism", name, colour: typeof m === "string" ? MODEL_MATERIALS[m] : m, points: pts.map(([x, y]) => [r3(x), r3(y), r3(z)] as V3), extrude: [0, 0, r3(h)] });

/** Ohms from a resistor value: 1k, 4k7, 4.7k, 10R, 0R, 2M2, "1 kΩ", 100. */
export function parseOhms(v: string): number | undefined {
  const s = v.trim().replace(/\s+/g, "").replace(/(ohms?|Ω)$/i, "").replace(/Ω/g, "");
  const m = s.match(/^(\d*)(?:([.,])(\d+))?([RrKkMmGg]?)(\d*)$/);
  if (!m) return undefined;
  const [, a = "", , frac = "", unit = "", tail = ""] = m;
  // "R10" (0.1 Ω) has only the digits after the R.
  if (!a && !frac && !(tail && /^[Rr]$/.test(unit))) return undefined;
  if (frac && tail) return undefined;
  // m is milli, M mega (KiCad's and SPICE's prefixes; a 100m shunt is 0.1 Ω): review b22-review-zhinu.
  const mult = unit === "m" ? 1e-3 : ({ "": 1, r: 1, k: 1e3, m: 1e6, g: 1e9 }[unit.toLowerCase()] ?? 1);
  const n = Number(`${a || "0"}.${frac || tail || "0"}`);
  return Number.isFinite(n) ? n * mult : undefined;
}

/**
 * A chip resistor's printed code (the usual 3- / 4-digit EIA marking): two significant digits and a power of ten
 * (1 kΩ → 102), three when two aren't enough (1.02 kΩ → 1021), R for the decimal point under 10 Ω (4.7 Ω → 4R7).
 */
export function resistorCode(ohms: number): string {
  if (ohms === 0) return "000";
  if (ohms < 10) return (Math.round(ohms * 100) / 100).toString().replace(".", "R").replace(/^(\d)$/, "$1R0");
  for (const sig of [2, 3]) {
    const exp = Math.floor(Math.log10(ohms) + 1e-9) - (sig - 1);
    const mant = Math.round(ohms / 10 ** exp);
    if (Math.abs(mant * 10 ** exp - ohms) <= ohms * 1e-6 && exp >= 0 && exp <= 9) return `${mant}${exp}`;
  }
  return markingText(`${ohms}`);
}

// ---------- chip passives ----------

/** EIA size code → nominal L × W, mm. Else the metric code (1608 → 1.6 × 0.8). */
const CHIP_SIZE: Record<string, [number, number]> = {
  "01005": [0.4, 0.2], "0201": [0.6, 0.3], "0402": [1.0, 0.5], "0603": [1.6, 0.8], "0805": [2.0, 1.25], "1206": [3.2, 1.6], "1210": [3.2, 2.5],
  "1806": [4.5, 1.6], "1812": [4.5, 3.2], "2010": [5.0, 2.5], "2220": [5.7, 5.0], "2512": [6.3, 3.2],
};
/** Typical seated heights (FITTED: thick-film resistors, MLCCs of mid values, chip LEDs), mm, by size code. */
const CHIP_HEIGHT: Record<string, Partial<Record<string, number>>> = {
  R: { "01005": 0.13, "0201": 0.23, "0402": 0.35, "0603": 0.45, "0805": 0.5, "1206": 0.55 },
  C: { "01005": 0.2, "0201": 0.3, "0402": 0.5, "0603": 0.8, "0805": 1.0, "1206": 1.15, "1210": 1.6, "1812": 1.6 },
  L: { "0402": 0.5, "0603": 0.8, "0805": 0.9, "1206": 1.1 },
  LED: { "0402": 0.4, "0603": 0.6, "0805": 0.8, "1206": 1.1 },
  D: { "0402": 0.4, "0603": 0.6, "0805": 0.8, "1206": 1.1 },
  Fuse: { "0402": 0.35, "0603": 0.45, "0805": 0.6, "1206": 0.7 },
};
const CHIP_TERMINAL: Record<string, number> = { "01005": 0.1, "0201": 0.15, "0402": 0.25, "0603": 0.3, "0805": 0.4, "1206": 0.5, "1210": 0.5 };

function chip(fp: Footprint, m: RegExpMatchArray, o: ModelGenOptions, notes: string[]) {
  const kind = m[1]!, size = m[2]!, metric = m[3]!;
  const [L, W] = CHIP_SIZE[size] ?? [Number(metric.slice(0, 2)) / 10, Number(metric.slice(2)) / 10];
  const H = o.height ?? CHIP_HEIGHT[kind]?.[size] ?? r3(Math.min(1.6, 0.3 * W + 0.25));
  if (!o.height && CHIP_HEIGHT[kind]?.[size] === undefined) notes.push(`Height ${H} mm is a guess for this size (FITTED); give height from the datasheet`);
  const t = CHIP_TERMINAL[size] ?? r3(Math.min(0.6, 0.18 * L));
  const pads = modelPads(fp);
  const p1 = pads.find((p) => p.number === "1"), p2 = pads.find((p) => p.number === "2");
  if (!p1 || !p2) throw new Error(`${fp.name} has no pads 1 and 2: not a two-terminal chip footprint`);
  const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x), cx = (p1.x + p2.x) / 2, cy = (p1.y + p2.y) / 2;
  const s: GenSolid[] = [];
  const hl = L / 2, hw = W / 2;
  let marking: string | undefined;
  if (kind === "R") {
    s.push(rect("substrate", "alumina substrate", -hl + t, -hw, hl - t, hw, 0, H * 0.8));
    s.push(rect("overcoat", "resistor overcoat", -hl + t, -hw, hl - t, hw, H * 0.8 - 0.001, H));
    s.push(rect("terminal 1", "tin", -hl, -hw, -hl + t, hw, 0, H), rect("terminal 2", "tin", hl - t, -hw, hl, hw, 0, H));
    const ohms = o.value !== undefined ? parseOhms(o.value) : undefined;
    if (o.value !== undefined && ohms === undefined) notes.push(`"${o.value}" isn't a resistance: unmarked`);
    if (ohms !== undefined) {
      if (L < 1.5) notes.push(`${size} resistors are usually unmarked: no code printed`);
      else marking = resistorCode(ohms);
    }
    if (marking) {
      const mk = markingSolids(marking, { centre: [0, 0], z: H, dir: [1, 0], width: L - 2 * t - 0.12, height: W * 0.7, colour: MODEL_MATERIALS["marking white"] });
      if (mk) s.push(...mk.solids);
      else { notes.push(`The code ${marking} doesn't fit legibly: unmarked`); marking = undefined; }
    }
    notes.push("Materials: alumina substrate, black overcoat, tin terminals");
  } else if (kind === "LED") {
    const named = (Object.keys(LED_COLOURS) as LedColour[]).find((c) => new RegExp(`\\b${c}\\b`, "i").test(o.value ?? ""));
    const colour = o.colour ?? named ?? "clear";
    const sub = Math.min(0.2, H * 0.35), mg = r3(0.14 * L);
    s.push(rect("substrate", "LED substrate", -hl, -hw, hl, hw, 0, sub));
    s.push(rect(`lens (${colour})`, LED_COLOURS[colour], -hl + mg, -hw + 0.04, hl - 0.04, hw - 0.04, sub - 0.001, H));
    s.push(rect("cathode mark", "cathode mark green", -hl + 0.02, -hw + 0.04, -hl + mg - 0.02, hw - 0.04, sub - 0.001, sub + 0.01));
    s.push(rect("terminal 1 (cathode)", "tin", -hl - 0.005, -hw - 0.005, -hl + t, hw + 0.005, 0, sub * 0.6), rect("terminal 2 (anode)", "tin", hl - t, -hw - 0.005, hl + 0.005, hw + 0.005, 0, sub * 0.6));
    notes.push(`Materials: white substrate, ${colour} lens, tin terminals; green cathode mark at pad 1 (KiCad's LED footprints: pad 1 = cathode)`);
    if (o.value) notes.push("Chip LEDs carry no printed value");
    return { solids: s.map((x) => place(x, angle, cx, cy)), dims: chipDims(angle, L, W, undefined), inputs: { kind, size, L, W, H, terminal: t, colour }, marking: undefined };
  } else {
    const bodyMat: Material = kind === "C" ? "MLCC ceramic" : kind === "L" ? "ferrite" : kind === "Fuse" ? "alumina substrate" : "black epoxy";
    s.push(rect("body", bodyMat, -hl + t - 0.001, -hw + 0.01, hl - t + 0.001, hw - 0.01, 0.01, H - 0.01));
    s.push(rect("terminal 1", "tin", -hl, -hw, -hl + t, hw, 0, H), rect("terminal 2", "tin", hl - t, -hw, hl, hw, 0, H));
    if (kind === "D") {
      s.push(rect("cathode band", "cathode band", -hl + t + 0.04, -hw + 0.02, -hl + t + 0.04 + Math.max(0.1, 0.12 * L), hw - 0.02, H - 0.011, H + 0.002));
      notes.push("Cathode band at pad 1 (KiCad's diode footprints: pad 1 = cathode)");
    }
    notes.push(`Materials: ${bodyMat} body, tin terminals`);
    if (o.value && kind !== "D") notes.push(`${kind === "C" ? "Ceramic capacitors" : "Chip inductors and fuses"} carry no printed value`);
  }
  const tol = L <= 1.0 ? 0.05 : 0.1;
  const dims = chipDims(angle, L, W, kind === "R" ? { H, tol } : undefined, tol);
  return { solids: s.map((x) => place(x, angle, cx, cy)), dims, inputs: { kind, size, L, W, H, terminal: t }, marking };
}

/** The z dimension for a height the caller gave (the datasheet's): ±0.05 mm, +0.02 for the marking. */
const givenHeight = (what: string, h: number): Model3dDimension => ({ along: "z", what, min: r3(h - 0.05), max: r3(h + 0.07), figure: "height as given (datasheet)" });

function chipDims(angle: number, L: number, W: number, h?: { H: number; tol: number }, tol = 0.1): Model3dDimension[] {
  const alongX = Math.abs(Math.cos(angle)) > 0.5;
  const fig = "nominal EIA chip size (FITTED tolerance)";
  return [
    { along: alongX ? "x" : "y", what: "L, length", min: r3(L - tol), max: r3(L + tol), figure: fig },
    { along: alongX ? "y" : "x", what: "W, width", min: r3(W - tol), max: r3(W + tol), figure: fig },
    ...(h ? [{ along: "z" as const, what: "H, height (with marking)", min: r3(h.H - h.tol), max: r3(h.H + h.tol + 0.02), figure: "typical thick-film chip resistor (FITTED)" }] : []),
  ];
}

// ---------- shared: which side of the body a pad is on ----------

type Side = "left" | "right" | "bottom" | "top";
const OUT: Record<Side, P2> = { left: [-1, 0], right: [1, 0], bottom: [0, -1], top: [0, 1] };
function sideOf(p: MPad, hx: number, hy: number): Side {
  return Math.abs(p.x) / hx >= Math.abs(p.y) / hy ? (p.x < 0 ? "left" : "right") : p.y < 0 ? "bottom" : "top";
}
const outward = (p: MPad, side: Side) => (side === "left" || side === "right" ? Math.abs(p.x) : Math.abs(p.y));
const alongSide = (p: MPad, side: Side) => (side === "left" || side === "right" ? p.y : p.x);
/** The pad's size along the outward direction and across it. */
const padLen = (p: MPad, side: Side) => (side === "left" || side === "right" ? p.w : p.h);
const padWid = (p: MPad, side: Side) => (side === "left" || side === "right" ? p.h : p.w);

function pinOne(pads: MPad[]): MPad | undefined {
  return pads.find((p) => p.number === "1") ?? pads.find((p) => p.number === "A1");
}

/** The pin-1 dot and the printed value on a rectangular top. */
function topMarks(s: GenSolid[], notes: string[], o: ModelGenOptions, bx: number, by: number, top: number, p1: MPad | undefined, light: boolean) {
  if (p1) {
    const r = r3(Math.max(0.08, Math.min(0.35, 0.09 * Math.min(bx, by))));
    const cx = Math.sign(p1.x || -1) * (bx / 2 - 2.2 * r), cy = Math.sign(p1.y || 1) * (by / 2 - 2.2 * r);
    s.push(disc("pin-1 dot", "pin-1 dimple", cx, cy, top - 0.002, r, 0.008));
    notes.push("Pin-1 dot at the corner nearest pad 1");
  }
  if (!o.value) return undefined;
  const long = by > bx;
  // Reads from the pin-1 end along the long side (square: along x).
  const dir: P2 = long ? [0, p1 && p1.y < 0 ? 1 : -1] : [1, 0];
  const mk = markingSolids(o.value, { centre: [0, 0], z: top, dir, width: (long ? by : bx) * 0.7, height: (long ? bx : by) * 0.4, colour: MODEL_MATERIALS[light ? "marking black" : "marking white"], minDot: 0.04 });
  if (!mk) {
    notes.push(`"${o.value}" doesn't fit legibly on the top: unmarked`);
    return undefined;
  }
  s.push(...mk.solids);
  return markingText(o.value);
}

// ---------- gull-wing: SOIC family and QFP ----------

/** Nominal tip-to-tip span (E) by family and body width (JEDEC MS-012 / MO-153 / MS-026 and makers' SOP / SSOP tables). */
function gullSpan(fam: string, w: number): number | undefined {
  const near = (a: number) => Math.abs(w - a) < 0.06;
  if (/^(L|T)QFP$/.test(fam)) return w + 2; // MS-026: D = D1 + 2.0 for the 1.0 mm footprint (7 → 9, 10 → 12, 14 → 16, 20 → 22)
  if (fam === "SOIC" || fam === "SO") return near(3.9) ? 6.0 : near(7.5) ? 10.3 : near(5.3) ? 7.9 : undefined;
  if (fam === "TSSOP" || fam === "HTSSOP") return near(4.4) ? 6.4 : near(6.1) ? 8.1 : undefined;
  if (fam === "MSOP") return near(3) ? 4.9 : undefined;
  if (fam === "SSOP") return near(5.3) ? 7.8 : near(3.9) ? 6.0 : near(4.4) ? 6.4 : near(7.5) ? 10.3 : undefined;
  if (fam === "SOP") return near(5.3) ? 7.9 : near(7.5) ? 10.3 : near(4.4) ? 6.4 : undefined;
  return undefined;
}
/** Standoff and body top (A1, A) by family, mm (nominal; FITTED within the standards' ranges). */
function gullHeights(fam: string, w: number): { a1: number; top: number; aMin: number; aMax: number } {
  if (fam === "SOIC" || fam === "SO") return w > 5 ? { a1: 0.2, top: 2.45, aMin: 2.35, aMax: 2.65 } : { a1: 0.17, top: 1.55, aMin: 1.35, aMax: 1.75 };
  if (fam === "TSSOP" || fam === "HTSSOP" || fam === "MSOP") return { a1: 0.1, top: 1.05, aMin: 0.9, aMax: 1.2 };
  if (fam === "SSOP" || fam === "SOP") return w > 4.5 ? { a1: 0.1, top: 1.85, aMin: 1.6, aMax: 2.0 } : { a1: 0.1, top: 1.6, aMin: 1.35, aMax: 1.75 };
  if (fam === "LQFP") return { a1: 0.1, top: 1.5, aMin: 1.4, aMax: 1.6 };
  if (fam === "TQFP") return { a1: 0.1, top: 1.1, aMin: 1.0, aMax: 1.2 };
  return { a1: 0.25, top: 2.6, aMin: 2.0, aMax: 3.4 };
}
const leadWidth = (pitch: number) => (pitch >= 1.2 ? 0.42 : pitch >= 0.95 ? 0.4 : pitch >= 0.75 ? 0.37 : pitch >= 0.6 ? 0.3 : pitch >= 0.45 ? 0.22 : 0.18);

function gullWing(fp: Footprint, m: RegExpMatchArray, o: ModelGenOptions, notes: string[]) {
  const fam = m[1]!.toUpperCase(), n = Number(m[2]), bx = Number(m[3]), by = Number(m[4]), pitch = Number(m[5]);
  const hx = bx / 2, hy = by / 2;
  const pads = modelPads(fp).filter((p) => p.number !== "" && !(Math.abs(p.x) < hx - 0.3 && Math.abs(p.y) < hy - 0.3));
  if (!pads.length) throw new Error(`${fp.name} has no pads outside the body`);
  const hts = gullHeights(fam, Math.min(bx, by));
  const top = o.height ?? hts.top;
  const t = pitch <= 0.65 ? 0.15 : 0.2, b = leadWidth(pitch);
  const zs = (hts.a1 + top) / 2;
  const s: GenSolid[] = [rect("body", "black epoxy", -hx, -hy, hx, hy, hts.a1, top)];
  const tips = new Map<Side, number>();
  let fromTable = true;
  for (const p of pads) {
    const side = sideOf(p, hx, hy);
    const edge = side === "left" || side === "right" ? hx : hy;
    const out = outward(p, side), pl = padLen(p, side);
    const inner = out - pl / 2, outer = out + pl / 2;
    const span = gullSpan(fam, side === "left" || side === "right" ? bx : by);
    let tip = span !== undefined ? span / 2 : NaN;
    if (!(tip > inner + 0.1 && tip <= outer)) {
      fromTable = false;
      tip = r3(outer - Math.min(0.5, Math.max(0.2, 0.25 * pl)));
    }
    tips.set(side, tip);
    const foot = Math.min(0.6, 0.6 * (tip - edge)), ub = tip - foot;
    const u0 = edge - 0.1;
    const prof: P2[] = [[u0, zs + t / 2], [ub + t / 2, zs + t / 2], [ub + t / 2, t], [tip, t], [tip, 0], [ub - t / 2, 0], [ub - t / 2, zs - t / 2], [u0, zs - t / 2]];
    const [ox, oy] = OUT[side];
    const al = alongSide(p, side) - b / 2;
    // The profile in the plane of the outward direction and z, swept across the lead's width along the side.
    const lr = side === "left" || side === "right";
    const at = (u: number, z: number): V3 => (lr ? [r3(ox * u), r3(al), r3(z)] : [r3(al), r3(oy * u), r3(z)]);
    s.push({ type: "prism", name: `lead ${p.number}`, colour: MODEL_MATERIALS.tin, points: prof.map(([u, z]) => at(u, z)), extrude: lr ? [0, b, 0] : [b, 0, 0] });
  }
  if (!fromTable) notes.push("Lead tips from the footprint's pads (no JEDEC table entry for this body): FITTED");
  const p1 = pinOne(pads);
  const marking = topMarks(s, notes, o, bx, by, top, p1, false);
  notes.push("Materials: black epoxy body, tin leads");
  // A height given (from the datasheet) is what the body is drawn to, so it is what the check holds it to (review b22-review-zhinu:
  // the family range made a model drawn to a datasheet's 1.25 mm fail its own check).
  const dims: Model3dDimension[] = [o.height !== undefined ? givenHeight("A, seated height", o.height) : { along: "z", what: "A, seated height", min: hts.aMin, max: r3(hts.aMax + 0.02), figure: `${fam} nominal range (FITTED)` }];
  const lr = tips.get("left") ?? tips.get("right"), tb = tips.get("top") ?? tips.get("bottom");
  if (fromTable) {
    const std = /QFP/.test(fam) ? "JEDEC MS-026" : fam === "SOIC" ? "JEDEC MS-012 / MS-013" : fam === "TSSOP" ? "JEDEC MO-153" : `${fam} makers' tables`;
    dims.push({ along: "x", what: lr ? "E, tip to tip" : "D, body length", min: r3((lr ? 2 * lr : bx) - 0.2), max: r3((lr ? 2 * lr : bx) + 0.2), figure: `${std} nominal ±0.2 (FITTED)` });
    dims.push({ along: "y", what: tb ? "E, tip to tip" : "D, body length", min: r3((tb ? 2 * tb : by) - 0.2), max: r3((tb ? 2 * tb : by) + 0.2), figure: `${std} nominal ±0.2 (FITTED)` });
  }
  return { solids: s, dims, inputs: { family: fam, pins: n, body: [bx, by], pitch, standoff: hts.a1, top, leadWidth: b, leadThickness: t, tips: Object.fromEntries(tips) }, marking };
}

// ---------- no-lead: QFN / DFN ----------

function noLeadHeight(fam: string): { top: number; min: number; max: number } {
  if (/^W/.test(fam)) return { top: 0.75, min: 0.7, max: 0.8 };
  if (/^U/.test(fam)) return { top: 0.55, min: 0.5, max: 0.6 };
  if (/^X/.test(fam)) return { top: 0.4, min: 0.35, max: 0.45 };
  return { top: 0.9, min: 0.8, max: 1.0 };
}

function noLead(fp: Footprint, m: RegExpMatchArray, o: ModelGenOptions, notes: string[]) {
  const fam = m[1]!.toUpperCase(), n = Number(m[2]), bx = Number(m[4]), by = Number(m[5]), pitch = Number(m[6]);
  const hx = bx / 2, hy = by / 2;
  const h = noLeadHeight(fam), top = o.height ?? h.top;
  const all = modelPads(fp).filter((p) => p.number !== "");
  // Perimeter pads reach the body's edge (within 0.1 mm); the rest are the exposed pad (one or several pieces).
  const perimeter = all.filter((p) => Math.abs(p.x) + p.w / 2 >= hx - 0.1 || Math.abs(p.y) + p.h / 2 >= hy - 0.1);
  const ep = all.filter((p) => !perimeter.includes(p));
  const s: GenSolid[] = [rect("body", "black epoxy", -hx, -hy, hx, hy, 0, top)];
  const b = pitch >= 0.6 ? 0.3 : pitch >= 0.45 ? 0.25 : 0.2;
  for (const p of perimeter) {
    const side = sideOf(p, hx, hy);
    const edge = side === "left" || side === "right" ? hx : hy;
    const inner = outward(p, side) - padLen(p, side) / 2;
    const L = Math.min(0.5, Math.max(0.2, edge - inner - 0.05));
    const w = Math.min(b, padWid(p, side) * 0.9);
    const [ox, oy] = OUT[side];
    const a = alongSide(p, side);
    const u0 = edge - L, u1 = edge + 0.01;
    if (ox) s.push(rect(`terminal ${p.number}`, "tin", ox * u0, a - w / 2, ox * u1, a + w / 2, -0.001, 0.2));
    else s.push(rect(`terminal ${p.number}`, "tin", a - w / 2, oy * u0, a + w / 2, oy * u1, -0.001, 0.2));
  }
  for (const p of ep) {
    const x0 = Math.max(-hx + 0.05, p.x - p.w / 2), x1 = Math.min(hx - 0.05, p.x + p.w / 2), y0 = Math.max(-hy + 0.05, p.y - p.h / 2), y1 = Math.min(hy - 0.05, p.y + p.h / 2);
    if (x1 > x0 && y1 > y0) s.push(rect(`exposed pad ${p.number}`, "tin", x0, y0, x1, y1, -0.001, 0.02));
  }
  const p1 = pinOne(perimeter);
  const marking = topMarks(s, notes, o, bx, by, top, p1, false);
  notes.push(`Materials: black epoxy body, tin terminals${ep.length ? " and exposed pad" : ""}`);
  const std = /QFN/.test(fam) ? "JEDEC MO-220" : "JEDEC MO-229";
  const dims: Model3dDimension[] = [
    { along: "x", what: "D, body", min: r3(bx - 0.1), max: r3(bx + 0.1), figure: `${std} body ±0.1 (FITTED)` },
    { along: "y", what: "E, body", min: r3(by - 0.1), max: r3(by + 0.1), figure: `${std} body ±0.1 (FITTED)` },
    o.height !== undefined ? givenHeight("A, height", o.height) : { along: "z", what: "A, height", min: h.min, max: r3(h.max + 0.02), figure: `${std} ${fam} range (FITTED)` },
  ];
  return { solids: s, dims, inputs: { family: fam, pins: n, body: [bx, by], pitch, top, terminalWidth: b, exposedPads: ep.length }, marking };
}

// ---------- pin headers ----------

/** Vertical pin headers by pitch: body height, pin square, pin above the body, tail below the board (FITTED, typical). */
const HEADER: Record<string, { body: number; pin: number; above: number; tail: number }> = {
  "2.54": { body: 2.5, pin: 0.64, above: 6.0, tail: 3.0 },
  "2.00": { body: 2.0, pin: 0.5, above: 4.0, tail: 2.8 },
  "1.27": { body: 1.0, pin: 0.4, above: 2.3, tail: 2.3 },
  "1.00": { body: 1.0, pin: 0.3, above: 2.0, tail: 1.5 },
};

function pinHeader(fp: Footprint, m: RegExpMatchArray, notes: string[]) {
  const rows = Number(m[1]), cols = Number(m[2]), pitchS = m[3]!, pitch = Number(pitchS);
  const d = HEADER[Number(pitchS).toFixed(2)];
  if (!d) throw new Error(`No pin header table for pitch ${pitchS} mm (have ${Object.keys(HEADER).join(", ")})`);
  const pads = modelPads(fp).filter((p) => p.thru);
  if (!pads.length) throw new Error(`${fp.name} has no through-hole pads`);
  const xs = pads.map((p) => p.x), ys = pads.map((p) => p.y);
  const x0 = Math.min(...xs) - pitch / 2, x1 = Math.max(...xs) + pitch / 2, y0 = Math.min(...ys) - pitch / 2, y1 = Math.max(...ys) + pitch / 2;
  const s: GenSolid[] = [rect("body", "header plastic", x0 + 0.01, y0 + 0.01, x1 - 0.01, y1 - 0.01, 0, d.body)];
  const h = d.pin / 2;
  for (const p of pads) {
    s.push(rect(`pin ${p.number} tail`, "gold", p.x - h, p.y - h, p.x + h, p.y + h, -d.tail, 0));
    s.push(rect(`pin ${p.number}`, "gold", p.x - h, p.y - h, p.x + h, p.y + h, 0, d.body + d.above));
  }
  notes.push("Materials: black plastic body, gold pins; no pin-1 mark (headers have none: pad 1 is the square pad)");
  const dims: Model3dDimension[] = [{ along: "z", what: "pin top above the board", min: r3(d.body + d.above - 0.3), max: r3(d.body + d.above + 0.3), figure: `typical ${pitchS} mm header (FITTED)` }];
  return { solids: s, dims, inputs: { rows, cols, pitch, ...d }, marking: undefined };
}

// ---------- aluminium electrolytic capacitors ----------

/** A circle's arc as points, from angle a0 to a1 (radians). */
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n: number): P2[] => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos(a0 + ((a1 - a0) * i) / n), cy + r * Math.sin(a0 + ((a1 - a0) * i) / n)] as P2);

function capValueText(v: string | undefined): string | undefined {
  if (!v) return undefined;
  return v.replace(/(\d)\s*[uµμ]F/gi, "$1µ").replace(/F\b/g, "").replace(/\s+/g, " ").trim();
}

function elecSmd(fp: Footprint, m: RegExpMatchArray, o: ModelGenOptions, notes: string[]) {
  const D = Number(m[1]), H = o.height ?? Number(m[2]);
  const pads = modelPads(fp);
  const p1 = pads.find((p) => p.number === "1"), p2 = pads.find((p) => p.number === "2");
  if (!p1 || !p2) throw new Error(`${fp.name} has no pads 1 and 2`);
  const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x), cx = (p1.x + p2.x) / 2, cy = (p1.y + p2.y) / 2;
  const half = Math.hypot(p2.x - p1.x, p2.y - p1.y) / 2;
  const r = D / 2, A = D + 0.3, ha = A / 2, c = r3(Math.min(1.2, 0.18 * A)), plate = r3(Math.min(1.0, 0.1 * H + 0.2));
  const s: GenSolid[] = [];
  // Base plate: chamfered on the + side (pad 1, at -u), as makers draw it.
  s.push(slab("base plate", "base plate", [[-ha + c, -ha], [ha, -ha], [ha, ha], [-ha + c, ha], [-ha, ha - c], [-ha, -ha + c]], 0, plate));
  s.push({ type: "cylinder", name: "can", colour: MODEL_MATERIALS.aluminium, base: [0, 0, r3(plate - 0.01)], radius: r3(r), height: r3(H - plate + 0.01) });
  // Terminals: flat strips from under the can out over each pad.
  const tl = Math.min(p1.w, p1.h) <= 0 ? 0.6 : Math.min(1.2, Math.max(0.5, 0.45 * Math.min(p1.w, p1.h)));
  const padU = (p: MPad) => (Math.abs(Math.cos(angle)) > 0.5 ? p.w : p.h);
  s.push(rect("terminal +", "tin", -half - padU(p1) / 4, -tl / 2, -r * 0.35, tl / 2, 0, 0.1));
  s.push(rect("terminal -", "tin", r * 0.35, -tl / 2, half + padU(p2) / 4, tl / 2, 0, 0.1));
  // Minus marking: the segment of the top on the - side (pad 2).
  const phi = Math.acos(0.45), rr = r * 0.96;
  s.push(slab("minus marking", "marking black", arc(0, 0, rr, -phi, phi, 16), H - 0.001, 0.011));
  const text = capValueText(o.value);
  let marking: string | undefined;
  if (text) {
    const mk = markingSolids(text, { centre: [-r * 0.22, 0], z: H, dir: [0, -1], width: r * 1.3, height: r * 0.7, colour: MODEL_MATERIALS["marking black"] });
    if (mk) { s.push(...mk.solids); marking = markingText(text); }
    else notes.push(`"${text}" doesn't fit legibly on the top: unmarked`);
  }
  notes.push("Materials: black base plate (chamfered on the + side), aluminium can, tin terminals; black minus segment on the top over pad 2 (KiCad's CP_Elec: pad 1 = +)");
  const alongX = Math.abs(Math.cos(angle)) > 0.5;
  const dims: Model3dDimension[] = [
    { along: "z", what: "L, height", min: r3(H - 0.3), max: r3(H + 0.3), figure: "nominal from the footprint's name ±0.3 (FITTED)" },
    { along: alongX ? "y" : "x", what: "A, base plate", min: r3(A - 0.2), max: r3(A + 0.2), figure: "D + 0.3 (FITTED)" },
  ];
  return { solids: s.map((x) => place(x, angle, cx, cy)), dims, inputs: { D, H, plate: A, plateHeight: plate, chamfer: c, terminal: tl }, marking };
}

/** Typical can heights for radial electrolytics by diameter, mm (FITTED; give height from the datasheet). */
const RADIAL_H: Record<string, number> = { "4.0": 7, "5.0": 11, "6.3": 11, "8.0": 11.5, "10.0": 16, "12.5": 20, "16.0": 25, "18.0": 35.5 };

function elecRadial(fp: Footprint, m: RegExpMatchArray, o: ModelGenOptions, notes: string[]) {
  const D = Number(m[1]), P = Number(m[2]);
  const H = o.height ?? RADIAL_H[D.toFixed(1)] ?? r3(2 * D);
  if (!o.height) notes.push(`Height ${H} mm: the usual can for ${D} mm (FITTED); give height from the datasheet`);
  const pads = modelPads(fp).filter((p) => p.thru);
  const p1 = pads.find((p) => p.number === "1"), p2 = pads.find((p) => p.number === "2");
  if (!p1 || !p2) throw new Error(`${fp.name} has no pads 1 and 2`);
  const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x), cx = (p1.x + p2.x) / 2, cy = (p1.y + p2.y) / 2;
  const half = Math.hypot(p2.x - p1.x, p2.y - p1.y) / 2;
  const r = D / 2, base = 0.5, lr = D >= 8 ? 0.3 : 0.25;
  const s: GenSolid[] = [];
  s.push({ type: "cylinder", name: "can (sleeve)", colour: MODEL_MATERIALS["capacitor sleeve"], base: [0, 0, base], radius: r3(r), height: r3(H - base - 0.02) });
  s.push({ type: "cylinder", name: "top", colour: MODEL_MATERIALS.aluminium, base: [0, 0, r3(H - 0.03)], radius: r3(r * 0.88), height: 0.03 });
  const a = (20 * Math.PI) / 180;
  s.push(slab("minus stripe", "polarity stripe", [...arc(0, 0, r + 0.03, -a, a, 8), ...arc(0, 0, r - 0.1, a, -a, 8)], base + 0.3, r3(H - base - 0.6)));
  for (const [u, nm] of [[-half, "+"], [half, "-"]] as const) {
    s.push({ type: "cylinder", name: `lead ${nm} tail`, colour: MODEL_MATERIALS.tin, base: [u, 0, -3.5], radius: lr, height: 3.5 });
    s.push({ type: "cylinder", name: `lead ${nm}`, colour: MODEL_MATERIALS.tin, base: [u, 0, 0], radius: lr, height: base + 0.1 });
  }
  notes.push("Materials: dark sleeve, aluminium top, tin leads; light minus stripe on the sleeve over pad 2 (pad 1 = +). The value printed on the sleeve isn't drawn (text on a curved side)");
  const alongX = Math.abs(Math.cos(angle)) > 0.5;
  const dims: Model3dDimension[] = [
    { along: "z", what: "L, can height", min: r3(H - 0.5), max: r3(H + 0.5), figure: "typical can (FITTED)" },
    { along: alongX ? "y" : "x", what: "D, can", min: r3(D - 0.1), max: r3(D + 0.5), figure: "from the footprint's name (FITTED)" },
  ];
  void P;
  return { solids: s.map((x) => place(x, angle, cx, cy)), dims, inputs: { D, pitch: P, H, base, leadRadius: lr }, marking: undefined };
}

// ---------- the entry point ----------

const PATTERNS: { family: GeneratorFamily; re: RegExp }[] = [
  { family: "chip", re: /^(R|C|L|LED|D|Fuse)_(\d{4,5})_(\d{4})Metric(?:_|$)/ },
  { family: "gull-wing", re: /^(SOIC|SO|SOP|SSOP|TSSOP|HTSSOP|MSOP|LQFP|TQFP|QFP)-(\d+)_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)mm_P(\d+(?:\.\d+)?)mm(?:_|$)/i },
  { family: "no-lead", re: /^(QFN|VQFN|WQFN|UQFN|XQFN|TQFN|DFN|VDFN|WDFN|UDFN)-(\d+)(-\d+EP)?_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)mm_P(\d+(?:\.\d+)?)mm(?:_|$)/i },
  { family: "pin-header", re: /^PinHeader_(\d+)x(\d+)_P(\d+(?:\.\d+)?)mm_Vertical$/ },
  { family: "electrolytic-smd", re: /^CP_Elec_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(?:_|$)/ },
  { family: "electrolytic-radial", re: /^CP_Radial_D(\d+(?:\.\d+)?)mm_P(\d+(?:\.\d+)?)mm(?:_|$)/ },
];

/** Which generator family a footprint name belongs to (undefined: none). */
export function generatorFamily(footprintName: string): GeneratorFamily | undefined {
  const name = footprintName.slice(footprintName.indexOf(":") + 1);
  return PATTERNS.find((p) => p.re.test(name))?.family;
}

/**
 * Generate a footprint's 3D model. `footprintId` is Library:Name; `fp` the footprint as read from the library (its pads
 * place the terminals and leads). Throws when no generator covers the footprint, saying which families exist.
 */
export function generateModel(footprintId: string, fp: Footprint, o: ModelGenOptions = {}): GeneratedModel {
  const name = footprintId.slice(footprintId.indexOf(":") + 1);
  const hit = PATTERNS.map((p) => ({ ...p, m: name.match(p.re) })).find((p) => p.m);
  if (!hit?.m) throw new Error(`No Zhinü generator covers ${footprintId}. Generators: ${MODEL_GENERATORS.map((g) => `${g.family} (${g.names})`).join("; ")}. For other parts bring the maker's STEP (add_model_file) or fetch KiCad's (fetch_kicad_model).`);
  if (o.height !== undefined && !(o.height > 0 && o.height < 50)) throw new Error("height must be between 0 and 50 mm");
  if (o.colour !== undefined && !Object.hasOwn(LED_COLOURS, o.colour)) throw new Error(`colour is one of ${Object.keys(LED_COLOURS).join(", ")} (got ${JSON.stringify(o.colour)})`);
  const notes: string[] = [];
  const r =
    hit.family === "chip" ? chip(fp, hit.m, o, notes)
    : hit.family === "gull-wing" ? gullWing(fp, hit.m, o, notes)
    : hit.family === "no-lead" ? noLead(fp, hit.m, o, notes)
    : hit.family === "pin-header" ? pinHeader(fp, hit.m, notes)
    : hit.family === "electrolytic-smd" ? elecSmd(fp, hit.m, o, notes)
    : elecRadial(fp, hit.m, o, notes);
  const gen = MODEL_GENERATORS.find((g) => g.family === hit.family)!;
  const marking = r.marking;
  const fileName = marking ? `${name}_${marking.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "")}` : name;
  // Inputs: what the model is a function of (footprint name and pads, options) and the numbers the family chose.
  const inputs: Record<string, unknown> = {
    footprint: footprintId,
    pads: modelPads(fp).map((p) => [p.number, r3(p.x), r3(p.y), r3(p.w), r3(p.h)]),
    ...(o.value !== undefined ? { value: o.value } : {}),
    ...(o.colour ? { colour: o.colour } : {}),
    ...(o.height !== undefined ? { height: o.height } : {}),
    ...(marking ? { marking } : {}),
    derived: r.inputs,
  };
  const step = writeColouredStep(fileName, r.solids, { description: `${gen.id} v${MODEL_GENERATOR_VERSION} for ${footprintId}${marking ? `, marked ${marking}` : ""}` });
  return { generator: { id: gen.id, version: MODEL_GENERATOR_VERSION }, family: hit.family, name: fileName, step, inputs, dimensions: r.dims, notes };
}

/** Inputs as canonical JSON (sorted keys), for the record's hash. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
