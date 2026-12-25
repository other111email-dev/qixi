/**
 * Standard hardware (Zhinü D0347 step 4, D0377): the `qixi.fasteners` generator and the built-in
 * **standard hardware** library of fastener families, one cell per standard (D0347 point 2):
 * socket head cap screw ISO 4762, button head ISO 7380-1, hex nut ISO 4032, plain washer ISO 7089, and a
 * male–female hex standoff (no ISO standard: FITTED to common catalogue sizes).
 *
 * The generator's output is a **solid recipe**: an ordered list of pads and pockets of circles and hexagons
 * on planes normal to z, with the named references mates pick (`head underside`, `shank axis`, `tip`, …).
 * Niulang builds it with its OCCT engine as an ordinary feature tree (kb-niulang library.ts), so the part is a
 * body like any other; the same recipe draws the library's 3D preview. Threads are **cosmetic**: a plain
 * cylinder at the nominal diameter, the thread length given in `threads` (no helix).
 *
 * Dimensions are from the ISO tables (facts, per family below), compared number for number with FreeCAD
 * Fasteners' published tables (shaise/FreeCAD_FastenersWB FsData/iso4762def.csv, iso7380def.csv,
 * iso4032def.csv, iso7089def.csv, read 2026-11-28; LGPL: only numbers compared, nothing copied): every value
 * used here matches theirs. Where a value is a simplification it says FITTED.
 *
 * Pure and versioned (D0369): raise FASTENER_GENERATOR_VERSION whenever a change here changes any recipe.
 * Portable (D0019).
 */
import { registerGenerator, type BuiltinGenerator } from "./generators.ts";
import { type Library, LibraryCell, type LibraryCellInput } from "./library.ts";
import type { Provenance } from "./provenance.ts";
import type { Path } from "./gear-teeth.ts";
import { frameCells, MACHINE_PART_GENERATOR, type MachineInputs, machineCells, machineInputs, machineKeyDims, type Wheel } from "./machine-parts.ts";
import { CONNECTOR_HOUSING_GENERATOR, type ConnectorInfo, type ConnectorInputs, connectorCells, connectorInputs, connectorKeyDims } from "./connectors.ts";

export const FASTENER_GENERATOR_ID = "qixi.fasteners";
/** v2 (batch 18 item 14, Niulang D0135): material, strength class and finish name the part (id and title). */
export const FASTENER_GENERATOR_VERSION = 2;
export const STANDARD_HARDWARE_LIBRARY = "standard-hardware";

export const SIZES = ["M2", "M2.5", "M3", "M4", "M5", "M6"] as const;
export type Size = (typeof SIZES)[number];
const nominal = (s: string) => Number(s.slice(1));

/** ISO 4762 (FreeCAD Fasteners iso4762def.csv agrees): head Ø dk max, head height k, hex key s, socket depth t, thread length b. */
export const ISO4762: Record<Size, { dk: number; k: number; s: number; t: number; b: number }> = {
  M2: { dk: 3.8, k: 2, s: 1.5, t: 1.0, b: 16 },
  "M2.5": { dk: 4.5, k: 2.5, s: 2, t: 1.1, b: 17 },
  M3: { dk: 5.5, k: 3, s: 2.5, t: 1.3, b: 18 },
  M4: { dk: 7, k: 4, s: 3, t: 2, b: 20 },
  M5: { dk: 8.5, k: 5, s: 4, t: 2.5, b: 22 },
  M6: { dk: 10, k: 6, s: 5, t: 3, b: 24 },
};
/** ISO 4762 length range per size (FreeCAD's ISO4762range: M2 3–20 … M6 8–60). */
const ISO4762_RANGE: Record<Size, [number, number]> = { M2: [3, 20], "M2.5": [4, 25], M3: [5, 30], M4: [6, 40], M5: [8, 50], M6: [8, 60] };
/** ISO 7380-1, M3–M6 only (the standard has no M2, M2.5): head Ø dk, height k, hex key s, socket depth t. The dome is drawn as a cylinder (FITTED). */
export const ISO7380: Partial<Record<Size, { dk: number; k: number; s: number; t: number; b: number }>> = {
  M3: { dk: 5.7, k: 1.65, s: 2, t: 1.04, b: 18 },
  M4: { dk: 7.6, k: 2.2, s: 2.5, t: 1.3, b: 20 },
  M5: { dk: 9.5, k: 2.75, s: 3, t: 1.56, b: 22 },
  M6: { dk: 10.5, k: 3.3, s: 4, t: 2.08, b: 24 },
};
const ISO7380_RANGE: Partial<Record<Size, [number, number]>> = { M3: [6, 30], M4: [6, 40], M5: [8, 50], M6: [10, 60] };
/** ISO 4032: across flats s, height m. */
export const ISO4032: Record<Size, { s: number; m: number }> = {
  M2: { s: 4, m: 1.6 }, "M2.5": { s: 5, m: 2 }, M3: { s: 5.5, m: 2.4 }, M4: { s: 7, m: 3.2 }, M5: { s: 8, m: 4.7 }, M6: { s: 10, m: 5.2 },
};
/** ISO 7089: inner Ø d1 min, outer Ø d2 max, thickness h. */
export const ISO7089: Record<Size, { d1: number; d2: number; h: number }> = {
  M2: { d1: 2.2, d2: 5, h: 0.3 }, "M2.5": { d1: 2.7, d2: 6, h: 0.5 }, M3: { d1: 3.2, d2: 7, h: 0.5 }, M4: { d1: 4.3, d2: 9, h: 0.8 }, M5: { d1: 5.3, d2: 10, h: 1 }, M6: { d1: 6.4, d2: 12, h: 1.6 },
};
/** Hex standoff M–F: across flats s and the male stud's length (FITTED: common catalogue sizes; there is no ISO table). */
export const STANDOFF: Record<Size, { s: number; stud: number }> = {
  M2: { s: 4, stud: 4 }, "M2.5": { s: 5, stud: 5 }, M3: { s: 5.5, stud: 6 }, M4: { s: 7, stud: 7 }, M5: { s: 8, stud: 8 }, M6: { s: 10, stud: 10 },
};
/** ISO 4762's nominal length series (FreeCAD's ISO4762length, 3–60). */
export const LENGTHS = [3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 25, 30, 35, 40, 45, 50, 55, 60];
const STANDOFF_LENGTHS = [5, 6, 8, 10, 12, 15, 20, 25, 30];

// ---------- The recipe ----------

/**
 * A profile on a sketch plane normal to z: a circle (Ø), a hexagon (across flats, flats parallel to x) or (batch 33
 * n3, Niulang D0230: connector housings) a rectangle [width along x, depth along y]; centred on the axis, or on
 * `at` [x, y] when given. The fasteners' profiles never set `at` and draw no rectangles, so their recipes are unchanged.
 * A `path` (batch 43 n2, Niulang 0244: teeth) is a closed outline of lines, arcs and splines where it says, without `at`.
 */
export type Profile = ({ id: string; circle: number } | { id: string; hex: number } | { id: string; rect: [number, number] } | { id: string; path: Path }) & { at?: [number, number] };

/**
 * A helix a profile is swept along (Niulang 0244: springs): about z, starting at the step's `at`, at `radius` from the
 * axis in the direction `start` (degrees from +x), climbing `pitch` a turn over the step's `length`.
 */
export interface RecipeHelix { pitch: number; radius: number; start: number; leftHanded: boolean }

/**
 * One step: a pad (adds) or pocket (cuts) of profiles drawn at height `at`, extruded `length` along `dir` (±z). The first
 * profile is the outline, the rest holes. A `sweep` (Niulang 0244) moves its one circle, centred on the helix and drawn in
 * the plane through z, along `helix`.
 */
export interface RecipeStep {
  op: "pad" | "pocket" | "sweep";
  title: string;
  at: number;
  dir: 1 | -1;
  length: number;
  profiles: Profile[];
  /** Every profile is an outline of its own (a header's pins, a housing's contact cavities), none a hole in the first (Niulang D0230). */
  islands?: boolean;
  /** A sweep's path. */
  helix?: RecipeHelix;
  /** The preview's colour for this step (Niulang D0230: plastic housings, brass pins); the material's tint otherwise. */
  tint?: string;
}

/**
 * Where a named reference is on the built part: a step's start or end face, or the side face swept from one of its
 * profiles; `z-axis`: the axis itself, for a part that may have no round face on it (a spring, a gear without a bore; Niulang 0244).
 */
export interface RecipeRef {
  name: string;
  step: number;
  face: "start" | "end" | "z-axis" | { side: string };
  role: "plane" | "axis";
}

/**
 * A solid recipe (the fasteners', and since batch 33 n3 the connector housings', Niulang D0230): what Niulang builds
 * as a feature tree and the library previews. `family` names the generator's family; `connector` is set on a
 * connector part (what it mates with, its contacts, where its numbers came from).
 */
export interface SolidRecipe {
  /** The part's id and title (one part per family and inputs; the same inputs give the same part). */
  id: string;
  title: string;
  family: string;
  steps: RecipeStep[];
  refs: RecipeRef[];
  /** Cosmetic threads: the diameter and the threaded length along the named axis. */
  threads: { axis: string; d: number; length: number }[];
  /** The dimensions used, for the card. */
  dims: Record<string, number>;
  /** Overall size along z, for the preview. */
  zMin: number;
  zMax: number;
  /** v2: the grade in words ("A2-70"), the material and finish, for names and the preview's tint. */
  grade?: string;
  material?: string;
  finish?: string;
  /** A connector part (Niulang D0230). */
  connector?: ConnectorInfo;
  /** A part with teeth (Niulang 0244): what a mate needs to mesh it. */
  wheel?: Wheel;
  /** What the part is and what to do with it, in words, for the card and the agent (Niulang 0244). */
  about?: string;
}

export interface FastenerRecipe extends SolidRecipe {
  family: FastenerFamily;
}

export type FastenerFamily = "iso4762" | "iso7380" | "iso4032" | "iso7089" | "standoff-mf";
export interface FastenerInputs {
  family: FastenerFamily;
  size: string;
  length?: string | number;
  /** v2 (Niulang D0135): what it's made of and its strength class / finish; unset = "material not set" (a v1 pin). */
  material?: string;
  class?: string;
  finish?: string;
}

// ---------- Material, strength class, finish (batch 18 item 14, Niulang D0135) ----------

export const MATERIALS = ["steel", "stainless A2", "stainless A4", "brass", "nylon (PA66)", "aluminium"] as const;
export const NO_CLASS = "none";
export const FINISHES = ["plain", "black oxide", "zinc plated", "nickel plated"] as const;
/** The part's grade in words, as it goes in its name: "A2-70", "steel 12.9, black oxide", "brass", "material not set". */
export function gradeText(i: Pick<FastenerInputs, "material" | "class" | "finish">): string {
  if (!i.material) return "material not set";
  const cls = i.class && i.class !== NO_CLASS ? i.class : undefined;
  const fin = i.finish && i.finish !== "plain" ? i.finish : undefined;
  // A stainless class names its material (A2-70 is stainless A2).
  const base = cls && /^A\d/.test(cls) ? cls : cls ? `${i.material} ${cls}` : i.material;
  return fin ? `${base}, ${fin}` : base;
}
/** The 3D preview's tint per material (steel grey, stainless lighter, brass yellow, nylon white, aluminium pale). */
export const MATERIAL_TINT: Record<string, string> = { steel: "#7c8189", "stainless A2": "#b9bec4", "stainless A4": "#c4c9ce", brass: "#c9a33e", "nylon (PA66)": "#f1eee6", aluminium: "#d5d8dc" };
export const BLACK_OXIDE_TINT = "#2e3034";

const num = (v: string | number | undefined) => (v === undefined ? NaN : typeof v === "number" ? v : Number(String(v).replace(/\s*mm$/, "")));
const idOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * The recipe for one fastener (throws, in words, for a size or length the family doesn't have). v2: the grade
 * (material, class, finish) goes into its id and title, so an A2-70 and a steel 8.8 M3 × 10 are two parts; the
 * geometry is the same.
 */
export function fastenerRecipe(inputs: FastenerInputs): FastenerRecipe {
  const r = fastenerShape(inputs);
  if (!inputs.material) return r;
  const g = gradeText(inputs);
  return { ...r, id: `${r.id}-${idOf(g)}`, title: / \([^)]*\)$/.test(r.title) ? r.title.replace(/ \(([^)]*)\)$/, ` ${g} ($1)`) : `${r.title} ${g}`, grade: g, material: inputs.material, ...(inputs.finish ? { finish: inputs.finish } : {}) };
}

function fastenerShape(inputs: FastenerInputs): FastenerRecipe {
  const size = inputs.size as Size;
  if (!SIZES.includes(size)) throw new Error(`No size ${inputs.size}: the sizes are ${SIZES.join(", ")}`);
  const d = nominal(size);
  const L = num(inputs.length);
  const needL = (range: [number, number] | undefined, series = LENGTHS) => {
    if (!range) throw new Error(`${familyTitle(inputs.family)} has no ${size}`);
    if (!Number.isFinite(L)) throw new Error("A length is needed");
    if (!series.includes(L) || L < range[0] || L > range[1]) throw new Error(`${size} × ${L} isn't a standard length (${size}: ${series.filter((x) => x >= range[0] && x <= range[1]).join(", ")} mm)`);
  };
  switch (inputs.family) {
    case "iso4762":
    case "iso7380": {
      const t = inputs.family === "iso4762" ? ISO4762[size] : ISO7380[size];
      needL(inputs.family === "iso4762" ? ISO4762_RANGE[size] : ISO7380_RANGE[size]);
      const h = t!;
      const name = inputs.family === "iso4762" ? "Socket head cap screw" : "Button head screw";
      return {
        id: `${inputs.family}-${idOf(size)}x${L}`, title: `${name} ${size} × ${L} (${inputs.family === "iso4762" ? "ISO 4762" : "ISO 7380-1"})`, family: inputs.family,
        steps: [
          { op: "pad", title: "Head", at: 0, dir: 1, length: h.k, profiles: [{ id: "head", circle: h.dk }] },
          { op: "pad", title: "Shank", at: 0, dir: -1, length: L, profiles: [{ id: "shank", circle: d }] },
          { op: "pocket", title: "Hex socket", at: h.k, dir: -1, length: h.t, profiles: [{ id: "socket", hex: h.s }] },
        ],
        refs: [
          { name: "head underside", step: 0, face: "start", role: "plane" },
          { name: "head top", step: 0, face: "end", role: "plane" },
          { name: "shank axis", step: 1, face: { side: "shank" }, role: "axis" },
          { name: "tip", step: 1, face: "end", role: "plane" },
        ],
        threads: [{ axis: "shank axis", d, length: Math.min(L, h.b) }],
        dims: { d, L, dk: h.dk, k: h.k, s: h.s, t: h.t, b: h.b },
        zMin: -L, zMax: h.k,
      };
    }
    case "iso4032": {
      const n = ISO4032[size];
      return {
        id: `iso4032-${idOf(size)}`, title: `Hex nut ${size} (ISO 4032)`, family: "iso4032",
        steps: [{ op: "pad", title: "Nut", at: 0, dir: 1, length: n.m, profiles: [{ id: "body", hex: n.s }, { id: "bore", circle: d }] }],
        refs: [
          { name: "bearing face", step: 0, face: "start", role: "plane" },
          { name: "top face", step: 0, face: "end", role: "plane" },
          { name: "thread axis", step: 0, face: { side: "bore" }, role: "axis" },
        ],
        threads: [{ axis: "thread axis", d, length: n.m }],
        dims: { d, s: n.s, m: n.m }, zMin: 0, zMax: n.m,
      };
    }
    case "iso7089": {
      const w = ISO7089[size];
      return {
        id: `iso7089-${idOf(size)}`, title: `Plain washer ${size} (ISO 7089)`, family: "iso7089",
        steps: [{ op: "pad", title: "Washer", at: 0, dir: 1, length: w.h, profiles: [{ id: "rim", circle: w.d2 }, { id: "bore", circle: w.d1 }] }],
        refs: [
          { name: "bottom face", step: 0, face: "start", role: "plane" },
          { name: "top face", step: 0, face: "end", role: "plane" },
          { name: "axis", step: 0, face: { side: "bore" }, role: "axis" },
        ],
        threads: [], dims: { d1: w.d1, d2: w.d2, h: w.h }, zMin: 0, zMax: w.h,
      };
    }
    case "standoff-mf": {
      const so = STANDOFF[size];
      needL([STANDOFF_LENGTHS[0]!, STANDOFF_LENGTHS.at(-1)!], STANDOFF_LENGTHS);
      const depth = Math.min(so.stud, L - 1);
      return {
        id: `standoff-mf-${idOf(size)}x${L}`, title: `Hex standoff M–F ${size} × ${L}`, family: "standoff-mf",
        steps: [
          { op: "pad", title: "Body", at: 0, dir: 1, length: L, profiles: [{ id: "body", hex: so.s }] },
          { op: "pad", title: "Stud", at: 0, dir: -1, length: so.stud, profiles: [{ id: "stud", circle: d }] },
          { op: "pocket", title: "Female thread", at: L, dir: -1, length: depth, profiles: [{ id: "bore", circle: d }] },
        ],
        refs: [
          { name: "male end face", step: 0, face: "start", role: "plane" },
          { name: "female end face", step: 0, face: "end", role: "plane" },
          { name: "stud axis", step: 1, face: { side: "stud" }, role: "axis" },
          { name: "stud tip", step: 1, face: "end", role: "plane" },
        ],
        threads: [{ axis: "stud axis", d, length: so.stud }, { axis: "stud axis", d, length: depth }],
        dims: { d, L, s: so.s, stud: so.stud, depth }, zMin: -so.stud, zMax: L,
      };
    }
  }
}

export const FASTENER_GENERATOR: BuiltinGenerator<FastenerInputs, FastenerRecipe> = registerGenerator({
  id: FASTENER_GENERATOR_ID, version: FASTENER_GENERATOR_VERSION, kind: "builtin", view: "model3d",
  title: "Standard fasteners", description: "ISO screws, nuts, washers and hex standoffs as a solid recipe (pads and pockets) with named references; threads cosmetic",
  run: fastenerRecipe,
});

// ---------- The library ----------

const familyTitle = (f: FastenerFamily) => ({ iso4762: "Socket head cap screw ISO 4762", iso7380: "Button head screw ISO 7380-1", iso4032: "Hex nut ISO 4032", iso7089: "Plain washer ISO 7089", "standoff-mf": "Hex standoff M–F" })[f];

/** Made by an agent from the ISO tables; nobody has checked a part against a real screw (D0016). */
const PROV: Provenance = {
  origin: "ai",
  createdBy: { kind: "agent", id: "batch-17-library", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" },
  createdAt: "2026-11-28T00:00:00.000Z",
  verification: { level: "unverified", stale: false, history: [] },
};

/** A mechanical cell: no schematic symbol (an empty one, never placed in Zhinü), a 3D view generated by qixi.fasteners. */
/** The library view's Category for each family (a `category:` keyword, core cellCategory; batch 18 item 2, Niulang D0134). */
const CATEGORY: Record<FastenerFamily, string> = { iso4762: "Screws", iso7380: "Screws", iso4032: "Nuts", iso7089: "Washers", "standoff-mf": "Standoffs" };

/**
 * What each family may be made of, its classes per material, and the default (the commonest stock combination).
 * Sources: ISO 898-1 (steel bolts and screws 8.8 / 10.9 / 12.9), ISO 898-2 (steel nuts 6 / 8 / 10), ISO 3506-1 / -2
 * (stainless A2-70, A4-70, A4-80), ISO 7089 (washers 200 HV / 300 HV; stainless 200 HV), as the agent remembers them:
 * FITTED, not read from the documents. Which materials each family is sold in (brass, nylon, aluminium) is FITTED
 * from catalogues; those carry no strength class here. Defaults (FITTED, stock in electronics work): stainless
 * A2-70 screws, nuts and washers; brass standoffs.
 */
interface Grades { label: string; materials: readonly string[]; classes: Partial<Record<string, readonly string[]>>; finishes: Partial<Record<string, readonly string[]>>; dflt: { material: string; class?: string; finish: string } }
const SCREW_CLASSES = { steel: ["8.8", "10.9", "12.9"], "stainless A2": ["A2-70"], "stainless A4": ["A4-70", "A4-80"] };
const STEEL_FINISH = { steel: ["plain", "black oxide", "zinc plated"] };
const GRADES: Record<FastenerFamily, Grades> = {
  iso4762: { label: "Strength class", materials: MATERIALS, classes: SCREW_CLASSES, finishes: STEEL_FINISH, dflt: { material: "stainless A2", class: "A2-70", finish: "plain" } },
  iso7380: { label: "Strength class", materials: ["steel", "stainless A2", "stainless A4"], classes: SCREW_CLASSES, finishes: STEEL_FINISH, dflt: { material: "stainless A2", class: "A2-70", finish: "plain" } },
  iso4032: { label: "Strength class", materials: ["steel", "stainless A2", "stainless A4", "brass", "nylon (PA66)"], classes: { steel: ["6", "8", "10"], "stainless A2": ["A2-70"], "stainless A4": ["A4-70", "A4-80"] }, finishes: { steel: ["plain", "zinc plated"] }, dflt: { material: "stainless A2", class: "A2-70", finish: "plain" } },
  iso7089: { label: "Hardness class", materials: ["steel", "stainless A2", "stainless A4", "brass", "nylon (PA66)"], classes: { steel: ["200 HV", "300 HV"], "stainless A2": ["200 HV"], "stainless A4": ["200 HV"] }, finishes: { steel: ["plain", "zinc plated"] }, dflt: { material: "stainless A2", class: "200 HV", finish: "plain" } },
  "standoff-mf": { label: "", materials: ["brass", "stainless A2", "steel", "aluminium", "nylon (PA66)"], classes: {}, finishes: { brass: ["plain", "nickel plated"], steel: ["plain", "zinc plated"] }, dflt: { material: "brass", finish: "nickel plated" } },
};
const q = (v: string) => `"${v}"`;
const list = (vs: readonly string[]) => `(${vs.map(q).join(", ")})`;
/** The grade inputs (choices) and the constraints that keep them to real combinations. */
type GradeParam = { type: "choice"; choices: string[]; default: string; description: string };
function gradeDomain(f: FastenerFamily): { parameters: Record<string, GradeParam>; constraints: { expr: string; message: string }[] } {
  const g = GRADES[f];
  const classes = [...new Set(Object.values(g.classes).flat() as string[])];
  const finishes = FINISHES.filter((x) => x === "plain" || Object.values(g.finishes).some((l) => l!.includes(x)));
  const parameters: Record<string, GradeParam> = {
    material: { type: "choice", choices: [...g.materials], default: g.dflt.material, description: "Material" },
    ...(classes.length ? { class: { type: "choice", choices: [...classes, NO_CLASS], default: g.dflt.class ?? NO_CLASS, description: g.label } } : {}),
    ...(finishes.length > 1 ? { finish: { type: "choice", choices: [...finishes], default: g.dflt.finish, description: "Finish" } } : {}),
  };
  const constraints: { expr: string; message: string }[] = [];
  if (classes.length) {
    for (const m of g.materials) {
      const cs = g.classes[m];
      constraints.push(cs ? { expr: `material != ${q(m)} or class in ${list(cs)}`, message: `${m} comes in ${cs.join(", ")}` } : { expr: `material != ${q(m)} or class == ${q(NO_CLASS)}`, message: `${m} has no strength class here` });
    }
  }
  if (finishes.length > 1) {
    for (const x of finishes.filter((y) => y !== "plain")) {
      const ms = g.materials.filter((m) => g.finishes[m]?.includes(x));
      constraints.push({ expr: `finish != ${q(x)} or material in ${list(ms)}`, message: `${x} is for ${ms.join(", ")}` });
    }
    if (classes.includes("12.9") && finishes.includes("zinc plated")) constraints.push({ expr: `not (class == "12.9" and finish == "zinc plated")`, message: "12.9 isn't zinc plated (hydrogen embrittlement, ISO 4042; FITTED)" });
  }
  return { parameters, constraints };
}

function family(name: string, f: FastenerFamily, standard: string, description: string, sizes: readonly Size[], lengths?: (s: Size) => number[], lengthName = "length"): LibraryCell {
  const rows = lengths ? sizes.flatMap((s) => lengths(s).map((l) => ({ values: { size: s, [lengthName]: String(l) } }))) : sizes.map((s) => ({ values: { size: s } }));
  const cell: LibraryCellInput = {
    name, kind: "other", role: "family", source: { kind: f === "standoff-mf" ? "other" : "standard", ref: standard }, description, keywords: ["fastener", "mechanical", f, `category:${CATEGORY[f]}`, ...(f.startsWith("iso") ? [standard] : [])],
    symbol: { libId: `Standard_Hardware:${name}`, fields: { Reference: "H", Value: name }, power: "none", unitCount: 1, pins: [], graphics: [], pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true },
    parameters: {
      size: { type: "table", default: sizes.includes("M3") ? "M3" : sizes[0]!, description: "Size" },
      ...(lengths ? { [lengthName]: { type: "table", default: String(lengths(sizes.includes("M3") ? "M3" : sizes[0]!).find((l) => l >= 10) ?? lengths(sizes[0]!)[0]), unit: "mm", description: "Length" } } : {}),
      ...gradeDomain(f).parameters,
    },
    constraints: gradeDomain(f).constraints,
    table: { columns: lengths ? ["size", lengthName] : ["size"], rows },
    views: { model3d: { generator: { id: FASTENER_GENERATOR_ID, version: FASTENER_GENERATOR_VERSION, settings: { family: f } } } },
    // r2 (batch 18 item 14, Niulang D0135): material, strength class and finish as inputs.
    revision: 2,
    revisions: [
      { revision: 1, at: "2026-11-28T00:00:00.000Z", by: "claude-opus-5-5", note: "size and length (batch 17)" },
      { revision: 2, at: "2026-11-28T20:00:00.000Z", by: "claude-opus-5-5", note: "material, strength class, finish" },
    ],
    provenance: PROV,
  };
  return LibraryCell.parse(cell);
}

const inRange = (r: [number, number] | undefined, series = LENGTHS) => (r ? series.filter((l) => l >= r[0] && l <= r[1]) : []);

let cached: Library | undefined;
/** The built-in standard hardware library (read-only, like the generic one). */
export function standardHardwareLibrary(): Library {
  if (cached) return cached;
  const cells = [
    family("ISO4762", "iso4762", "ISO 4762", "Socket head cap screw, hex socket (ISO 4762); thread cosmetic", SIZES, (s) => inRange(ISO4762_RANGE[s])),
    family("ISO7380", "iso7380", "ISO 7380-1", "Button head screw, hex socket (ISO 7380-1, M3–M6); dome drawn as a cylinder", SIZES.filter((s) => ISO7380[s]), (s) => inRange(ISO7380_RANGE[s])),
    family("ISO4032", "iso4032", "ISO 4032", "Hex nut, regular (ISO 4032); thread cosmetic", SIZES),
    family("ISO7089", "iso7089", "ISO 7089", "Plain washer, normal series (ISO 7089)", SIZES),
    family("Standoff-MF", "standoff-mf", "catalogue sizes (FITTED, no ISO standard)", "Hex standoff, male–female; thread cosmetic", SIZES, () => STANDOFF_LENGTHS),
    // Connector housings, cable and board side (batch 33 n3, Niulang D0230).
    ...connectorCells(),
    // Gears, racks, timing pulleys, compression springs (batch 43 n2, Niulang 0244).
    ...machineCells(),
    // Bars for frames: tubes, angles, T-slot aluminium (batch 44 n4, Niulang 0254).
    ...frameCells(),
  ];
  cached = { name: STANDARD_HARDWARE_LIBRARY, title: "Standard hardware (built in)", description: "ISO screws, nuts, washers and hex standoffs, and connector housings (JST PH / XH, Dupont, Molex KK / Micro-Fit; cable and board side), spur gears, racks, timing pulleys, compression springs and frame profiles (tube, angle, T-slot aluminium), generated for the inputs (Niulang); mechanical only", builtin: true, cells: Object.fromEntries(cells.map((c) => [c.name, c])) };
  return cached;
}

/** The fastener generator's inputs for a standard hardware cell and its input values (undefined: not a fastener cell). */
export function fastenerInputs(cell: Pick<LibraryCell, "views">, values: Record<string, string>): FastenerInputs | undefined {
  const g = cell.views.model3d?.generator;
  if (!g || g.id !== FASTENER_GENERATOR_ID) return undefined;
  const fam = (g.settings as { family?: FastenerFamily } | undefined)?.family;
  if (!fam || !values["size"]) return undefined;
  return { family: fam, size: values["size"], ...(values["length"] !== undefined ? { length: values["length"] } : {}), ...(values["material"] ? { material: values["material"] } : {}), ...(values["class"] ? { class: values["class"] } : {}), ...(values["finish"] ? { finish: values["finish"] } : {}) };
}

/** One key dimension drawn on the part, point to point like a measurement taken with M (batch 19 item 1, Niulang D0141). */
export interface KeyDim {
  name: string;
  /** mm */
  value: number;
  from: [number, number, number];
  to: [number, number, number];
}

/**
 * A part's key dimensions, from the recipe the generator made (Niulang D0141): what a person checks before placing
 * (stud length against board + nut, across flats against a wrench, length under the head). Points sit on the model's
 * faces, z along the axis as the recipe builds it; hexes have a flat facing −y (their corners on ±x, as shapeOf).
 */
export function keyDims(r: SolidRecipe): KeyDim[] {
  if (r.connector) return connectorKeyDims(r);
  if (r.family.startsWith("machine-")) return machineKeyDims(r);
  const D = r.dims;
  const d = D["d"] ?? 0;
  const v = (name: string, value: number, from: [number, number, number], to: [number, number, number]): KeyDim => ({ name, value, from, to });
  switch (r.family as FastenerFamily) {
    case "standoff-mf": {
      const s = D["s"]!, L = D["L"]!, stud = D["stud"]!;
      return [
        v("body length", L, [0, -s / 2, 0], [0, -s / 2, L]),
        v("stud length", stud, [0, -d / 2, 0], [0, -d / 2, -stud]),
        v("across flats", s, [0, -s / 2, L], [0, s / 2, L]),
        v(`thread M${d}`, d, [-d / 2, 0, -stud], [d / 2, 0, -stud]),
      ];
    }
    case "iso4762":
    case "iso7380": {
      const L = D["L"]!, dk = D["dk"]!, k = D["k"]!;
      return [
        v("length under head", L, [0, -d / 2, 0], [0, -d / 2, -L]),
        v("head height", k, [0, -dk / 2, 0], [0, -dk / 2, k]),
        v("head diameter", dk, [-dk / 2, 0, k], [dk / 2, 0, k]),
        v(`thread M${d}`, d, [-d / 2, 0, -L], [d / 2, 0, -L]),
      ];
    }
    case "iso4032": {
      const s = D["s"]!, m = D["m"]!;
      return [v("across flats", s, [0, -s / 2, m], [0, s / 2, m]), v("height", m, [0, -s / 2, 0], [0, -s / 2, m]), v(`thread M${d}`, d, [-d / 2, 0, m], [d / 2, 0, m])];
    }
    case "iso7089": {
      const d1 = D["d1"]!, d2 = D["d2"]!, h = D["h"]!;
      return [v("outer diameter", d2, [-d2 / 2, 0, h], [d2 / 2, 0, h]), v("hole", d1, [0, -d1 / 2, h], [0, d1 / 2, h]), v("thickness", h, [0, -d2 / 2, 0], [0, -d2 / 2, h])];
    }
  }
  return [];
}

/**
 * The standard hardware generator for a cell and its input values, whichever family it is (fasteners or, since
 * batch 33 n3, connector housings, Niulang D0230); undefined for a cell no built-in 3D generator makes.
 */
export function hardwareModel(cell: Pick<LibraryCell, "views">, values: Record<string, string>): { generator: BuiltinGenerator<FastenerInputs, FastenerRecipe>; inputs: FastenerInputs } | { generator: BuiltinGenerator<ConnectorInputs, SolidRecipe>; inputs: ConnectorInputs } | { generator: BuiltinGenerator<MachineInputs, SolidRecipe>; inputs: MachineInputs } | undefined {
  const f = fastenerInputs(cell, values);
  if (f) return { generator: FASTENER_GENERATOR, inputs: f };
  const c = connectorInputs(cell, values);
  if (c) return { generator: CONNECTOR_HOUSING_GENERATOR, inputs: c };
  const m = machineInputs(cell, values);
  if (m) return { generator: MACHINE_PART_GENERATOR, inputs: m };
  return undefined;
}
