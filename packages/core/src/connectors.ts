/**
 * Connector housings in the standard hardware (batch 33 n3, Niulang D0230): the `qixi.connectors` generator and
 * its cells, beside the fasteners (fasteners.ts). Series: JST PH (2.0 mm), JST XH (2.5 mm), 2.54 mm "Dupont"
 * (crimp housing and the pin header it goes on), Molex KK 254 (2.54 mm), Molex Micro-Fit 3.0 (3.0 mm, one or two
 * rows). Each series has a **cable side** (the crimp housing on the wires) and a **board side** (the vertical
 * header soldered to the board), with pins per row (and rows, where the series has two) as inputs, and each
 * part says which part numbers it mates with and which crimp contact goes in it (Ben, 2026-12-11, b3: "never got
 * the detailed other end that plugs into it here on the solenoid's end").
 *
 * The output is the same **solid recipe** as the fasteners' (pads and pockets of profiles on planes normal to z,
 * named refs), with rectangles and profiles off the axis added (`rect`, `at`), so Niulang builds it with the same
 * code (kb-niulang library.ts) and the library previews it the same way.
 *
 * **The frame** is KiCad's 3D models': pin 1 at the origin, pins along +x at the pitch, a second row along −y at
 * the row pitch (KiCad's footprints put it at +y; its 3D models flip y), z up. A header sits on the board at z = 0;
 * a housing's **mating face** is z = 0 and its body goes up +z to the wire face, so a housing mated on a header
 * stands upright above it: `mating face` coincident with the header's `mating floor`, `pin 1 axis` concentric
 * with the header's, flipped (the housing's cavity axes run down from its wire face, the header's pins up), and `last pin axis` the same, so it can't turn.
 *
 * **Where the numbers come from** (D0023's rule for KiCad, applied to makers' drawings): no maker's drawing was
 * opened for this (batch 33 ran with no downloads). The board-side bodies are **measured from KiCad 9's own 3D
 * models and footprints** installed on this computer (/usr/share/kicad/3dmodels, /usr/share/kicad/footprints,
 * KiCad library 9.0; numbers only, nothing copied: CC-BY-SA), which KiCad's generator built from the makers'
 * drawings cited in each footprint's description (JST ePH.pdf, eXH.pdf; Molex 022272021_sd.pdf,
 * 430450212_sd.pdf, 436500215_sd.pdf). Every number not measured that way is **FITTED** and listed in the
 * series' `fitted` (the cable-side housings, which KiCad has no models of, are FITTED throughout: sized to go
 * into the header's measured cavity with 0.1–0.2 mm clearance). Square pins are drawn **round** (FITTED), the
 * same width, so each has an axis to mate on. Latches, polarising keys and friction ramps aren't drawn.
 *
 * Pure and versioned (D0369): raise CONNECTOR_GENERATOR_VERSION whenever a change here changes any recipe.
 * Portable (D0019).
 */
import { registerGenerator, type BuiltinGenerator } from "./generators.ts";
import type { KeyDim, Profile, RecipeRef, RecipeStep, SolidRecipe } from "./fasteners.ts";
import { LibraryCell, type LibraryCellInput } from "./library.ts";
import type { Provenance } from "./provenance.ts";

export const CONNECTOR_HOUSING_GENERATOR_ID = "qixi.connectors";
export const CONNECTOR_HOUSING_GENERATOR_VERSION = 1;

export const CONNECTOR_SERIES = ["jst-ph", "jst-xh", "dupont-2.54", "molex-kk254", "molex-microfit3"] as const;
export type ConnectorSeries = (typeof CONNECTOR_SERIES)[number];
export type ConnectorSide = "cable" | "board";

export interface ConnectorInputs {
  series: ConnectorSeries;
  side: ConnectorSide;
  /** Pins per row. */
  pins: number | string;
  /** Rows (1 unless the series has two). */
  rows?: number | string;
}

/** What the part is and what it goes with, for its card, its README and the agent. */
export interface ConnectorInfo {
  series: ConnectorSeries;
  seriesTitle: string;
  maker: string;
  side: ConnectorSide;
  pins: number;
  rows: number;
  pitch: number;
  rowPitch?: number;
  /** The maker's part number (Dupont: none, a generic description). */
  partNumber: string;
  /** Part numbers this mates with (the first is the one the library has; the others are said, not modelled). */
  matesWith: string[];
  /** The crimp contact that goes in a housing (cable side only). */
  contact?: string;
  /** The maker's drawing the series cites (not opened for this; see the header comment). */
  drawing: string;
  /** Where the measured numbers come from. */
  measured: string;
  /** The dimensions that are FITTED (not measured from KiCad's models or read from a drawing). */
  fitted: string[];
}

/** A body's extent around the pin grid: beyond the outer pins in x (each side), beyond row 1 in +y, beyond the last row in −y, and its height. */
interface Box { xm: number; yFront: number; yBack: number; h: number }
interface HeaderDef {
  pn(n: number, rows: number): string;
  alt?(n: number, rows: number): string[];
  title: string;
  body(rows: number): Box;
  /** The shroud's cavity (open at the top, floor at `floor`); none: the housing sits on the body's top. */
  cavity?(rows: number): Omit<Box, "h"> & { floor: number };
  pin: { d: number; top: number; tail: number };
  measured: string;
  fitted: string[];
}
interface HousingDef {
  pn(n: number, rows: number): string;
  title: string;
  body(rows: number): Box;
  /** The contact cavities' diameter (through, one per position). */
  cavity: number;
  contact: string;
  fitted: string[];
}
interface SeriesDef {
  title: string;
  /** The cells' names: <cell>-Housing, <cell>-Header. */
  cell: string;
  maker: string;
  pitch: number;
  rowPitch?: number;
  rows: number[];
  pins(rows: number): [number, number];
  drawing: string;
  /** The preview's tint for the plastic. */
  colour: string;
  header: HeaderDef;
  housing: HousingDef;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const KICAD_3D = "KiCad 9 library's 3D model";

/**
 * The series. Board side: measured from KiCad's 3D models (bounding box and the heights of their faces, read from
 * the STEP files' points) and footprints' fab layer. Cable side: FITTED (see the header comment).
 */
export const SERIES: Record<ConnectorSeries, SeriesDef> = {
  "jst-ph": {
    title: "JST PH", cell: "JST-PH", maker: "JST", pitch: 2.0, rows: [1], pins: () => [2, 16], colour: "#efe8d6",
    drawing: "JST PH connector catalogue, ePH.pdf (jst-mfg.com/product/pdf/eng/ePH.pdf)",
    header: {
      title: "JST PH header, top entry", pn: (n) => `B${n}B-PH-K-S`, alt: (n) => [`S${n}B-PH-K-S (side entry, not modelled)`],
      // JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical.step: x −1.95 … A + 1.95, y −2.8 … 1.75, z 0 … 6.0; the cavity's floor at 1.8 inside x −1.45 … A + 1.45, y −2.3 … 1.1; pins 0.5 square to z 5.0, tails to −3.43.
      body: () => ({ xm: 1.95, yFront: 1.75, yBack: 2.8, h: 6.0 }),
      cavity: () => ({ xm: 1.45, yFront: 1.1, yBack: 2.3, floor: 1.8 }),
      pin: { d: 0.5, top: 5.0, tail: -3.4 },
      measured: `${KICAD_3D} JST_PH_B<n>B-PH-K_1x<n>_P2.00mm_Vertical.step and footprint (from ePH.pdf)`,
      fitted: ["pins drawn round (0.5 mm square)", "tail length 3.4 mm (3.43 in KiCad's model)"],
    },
    housing: {
      title: "JST PH housing", pn: (n) => `PHR-${n}`, cavity: 1.0, contact: "SPH-002T-P0.5S (24–30 AWG; FITTED: from memory)",
      // Centred on the header's cavity (y −2.3 … 1.1) with 0.1 mm clearance front and back, 0.2 mm each end.
      body: () => ({ xm: 1.25, yFront: 1.0, yBack: 2.2, h: 6.0 }),
      fitted: ["housing width A + 2.5, depth 3.2, height 6.0 (FITTED to the header's cavity)", "contact cavities Ø1.0 round"],
    },
  },
  "jst-xh": {
    title: "JST XH", cell: "JST-XH", maker: "JST", pitch: 2.5, rows: [1], pins: () => [2, 16], colour: "#efe8d6",
    drawing: "JST XH connector catalogue, eXH.pdf (jst-mfg.com/product/pdf/eng/eXH.pdf)",
    header: {
      title: "JST XH header, top entry", pn: (n) => `B${n}B-XH-A`, alt: (n) => [`S${n}B-XH-A (side entry, not modelled)`],
      // JST_XH_B2B-XH-A_1x02_P2.50mm_Vertical.step: x −2.45 … A + 2.45, y −3.4 … 2.35, z 0 … 7.0; the cavity's floor at 1.85 inside x −1.6 … A + 1.6, y −2.65 … 1.5; pins 0.64 square to z 6.5, tails to −3.48.
      body: () => ({ xm: 2.45, yFront: 2.35, yBack: 3.4, h: 7.0 }),
      cavity: () => ({ xm: 1.6, yFront: 1.5, yBack: 2.65, floor: 1.85 }),
      pin: { d: 0.64, top: 6.5, tail: -3.4 },
      measured: `${KICAD_3D} JST_XH_B<n>B-XH-A_1x<n>_P2.50mm_Vertical.step and footprint (from eXH.pdf)`,
      fitted: ["pins drawn round (0.64 mm square)", "tail length 3.4 mm (3.48 in KiCad's model)", "the front wall's slots not drawn"],
    },
    housing: {
      title: "JST XH housing", pn: (n) => `XHP-${n}`, cavity: 1.3, contact: "SXH-001T-P0.6 (22–28 AWG; FITTED: from memory)",
      body: () => ({ xm: 1.4, yFront: 1.35, yBack: 2.5, h: 9.5 }),
      fitted: ["housing width A + 2.8, depth 3.85, height 9.5 (FITTED to the header's cavity)", "contact cavities Ø1.3 round"],
    },
  },
  "dupont-2.54": {
    title: "2.54 mm Dupont", cell: "Dupont-2.54", maker: "generic (no single maker)", pitch: 2.54, rowPitch: 2.54, rows: [1, 2], pins: () => [1, 20], colour: "#2b2b2e",
    drawing: "none: generic 0.1 in crimp housings (\"Dupont\") have no maker's drawing; the header is KiCad's generic pin header",
    header: {
      title: "Pin header 2.54 mm, vertical", pn: (n, r) => `Pin header ${r}×${n} 2.54 mm`,
      // PinHeader_1x02_P2.54mm_Vertical.step: plastic 2.54 per pin, x −1.27 … A + 1.27, y −1.27 … 1.27 (+ 2.54 per row), z 0 … 2.54; pins 0.64 square from −3.0 to 8.54.
      body: () => ({ xm: 1.27, yFront: 1.27, yBack: 1.27, h: 2.54 }),
      pin: { d: 0.64, top: 8.5, tail: -3.0 },
      measured: `${KICAD_3D} PinHeader_<r>x<n>_P2.54mm_Vertical.step`,
      fitted: ["pins drawn round (0.64 mm square)", "pin top 8.5 (8.54 in KiCad's model)"],
    },
    housing: {
      title: "Dupont housing 2.54 mm", pn: (n, r) => `Dupont ${r}×${n} housing 2.54 mm`, cavity: 1.0, contact: "2.54 mm female crimp contact (\"Dupont\", generic)",
      body: () => ({ xm: 1.25, yFront: 1.25, yBack: 1.25, h: 14.0 }),
      fitted: ["housing 2.5 mm per position, height 14.0 (FITTED: common catalogue size)", "contact cavities Ø1.0 round"],
    },
  },
  "molex-kk254": {
    title: "Molex KK 254", cell: "Molex-KK254", maker: "Molex", pitch: 2.54, rows: [1], pins: () => [2, 16], colour: "#f3f1ea",
    drawing: "Molex sales drawing SD-22-27-2021 (molex.com/pdm_docs/sd/022272021_sd.pdf); housings: the 2695 series' drawing",
    header: {
      title: "Molex KK 254 header, vertical, friction lock", pn: (n) => `22-27-2${pad2(n)}1`, alt: (n) => [`AE-6410-${pad2(n)}A (old number)`],
      // Molex_KK-254_AE-6410-02A_1x02_P2.54mm_Vertical.step: base x −1.27 … A + 1.27, y −2.9 … 2.9, z 0 … 3.17; pins 0.64 square to 10.66, tails to −3.57; friction ramps behind the pins (not drawn).
      body: () => ({ xm: 1.27, yFront: 2.9, yBack: 2.9, h: 3.17 }),
      pin: { d: 0.64, top: 10.66, tail: -3.5 },
      measured: `${KICAD_3D} Molex_KK-254_AE-6410-<n>A_1x<n>_P2.54mm_Vertical.step and footprint (from 022272021_sd.pdf)`,
      fitted: ["pins drawn round (0.64 mm square)", "friction-lock ramps not drawn", "part number 22-27-2<nn>1 by its pattern (KiCad cites 22-27-2021)"],
    },
    housing: {
      title: "Molex KK 254 housing", pn: (n) => `22-01-3${pad2(n)}7`, cavity: 1.2, contact: "08-50-0114 (2759 series, 22–30 AWG; FITTED: from memory)",
      body: () => ({ xm: 1.17, yFront: 2.4, yBack: 1.3, h: 12.0 }),
      fitted: ["housing n × 2.54 − 0.2 wide, depth 3.7 clear of the ramps, height 12.0 (FITTED)", "contact cavities Ø1.2 round", "part number 22-01-3<nn>7 by its pattern (2695 series, from memory)"],
    },
  },
  "molex-microfit3": {
    title: "Molex Micro-Fit 3.0", cell: "Molex-MicroFit3", maker: "Molex", pitch: 3.0, rowPitch: 3.0, rows: [1, 2], pins: (r) => (r === 2 ? [1, 12] : [2, 12]), colour: "#2b2b2e",
    drawing: "Molex sales drawings 430450212_sd.pdf (dual row), 436500215_sd.pdf (single row) at molex.com/pdm_docs/sd/; housings 43025, 43645",
    header: {
      title: "Molex Micro-Fit 3.0 header, vertical", pn: (n, r) => (r === 2 ? `43045-${pad2(2 * n)}12` : `43650-${pad2(n)}15`),
      alt: (n, r) => (r === 2 ? [`43045-${pad2(2 * n)}00 (right angle, not modelled)`] : [`43650-${pad2(n)}00 (right angle, not modelled)`]),
      // Footprints' fab layer: body x −3.575 … A + 3.575 (dual), −3.325 … A + 3.325 (single); y 1.9 beyond each row (the latch at row 1's side not drawn).
      body: (r) => ({ xm: r === 2 ? 3.575 : 3.325, yFront: 1.9, yBack: 1.9, h: 9.4 }),
      cavity: (r) => ({ xm: r === 2 ? 2.975 : 2.725, yFront: 1.3, yBack: 1.3, floor: 2.0 }),
      pin: { d: 1.0, top: 7.0, tail: -3.0 },
      measured: "KiCad 9 library's footprints Molex_Micro-Fit_3.0_43045-<nn>12 / 43650-<nn>15 (fab layer; from the drawings named); KiCad has no 3D models of them",
      fitted: ["header height 9.4, walls 0.6, floor 2.0 (FITTED)", "pins Ø1.0, top 7.0, tail 3.0 (FITTED)", "the latch not drawn", "part numbers by their pattern"],
    },
    housing: {
      title: "Molex Micro-Fit 3.0 housing", pn: (n, r) => (r === 2 ? `43025-${pad2(2 * n)}00` : `43645-${pad2(n)}00`), cavity: 2.0, contact: "43030-0001 (20–24 AWG; FITTED: from memory)",
      body: (r) => ({ xm: r === 2 ? 2.775 : 2.525, yFront: 1.1, yBack: 1.1, h: 9.6 }),
      fitted: ["housing sized to the header's cavity with 0.2 mm clearance, height 9.6 (FITTED)", "contact cavities Ø2.0 round", "part numbers by their pattern"],
    },
  },
};

const int = (v: number | string | undefined, dflt: number) => (v === undefined || v === "" ? dflt : typeof v === "number" ? v : Number(v));

/** A rectangle around the pin grid (n pins per row at the pitch, `rows` rows at the row pitch along −y). */
function boxRect(id: string, b: Omit<Box, "h">, n: number, rows: number, pitch: number, rowPitch: number): Profile {
  const A = (n - 1) * pitch, B = (rows - 1) * rowPitch;
  const x0 = -b.xm, x1 = A + b.xm, y1 = b.yFront, y0 = -B - b.yBack;
  return { id, rect: [+(x1 - x0).toFixed(4), +(y1 - y0).toFixed(4)], at: [+((x0 + x1) / 2).toFixed(4), +((y0 + y1) / 2).toFixed(4)] };
}
/** Pin positions, pin 1 first, row by row (KiCad's numbering for a 2-row header goes across the rows: 1, 2 on the first column). */
function pinCircles(prefix: string, d: number, n: number, rows: number, pitch: number, rowPitch: number): Profile[] {
  const out: Profile[] = [];
  for (let i = 0; i < n; i++) for (let r = 0; r < rows; r++) out.push({ id: `${prefix}${out.length + 1}`, circle: d, at: [+(i * pitch).toFixed(4), +(-r * rowPitch).toFixed(4)] });
  return out;
}

/** The recipe for one connector part (throws, in words, for pins or rows the series doesn't have). */
export function connectorRecipe(inputs: ConnectorInputs): SolidRecipe {
  // Own keys only (review H nit): "constructor" or "toString" isn't a series.
  const s = Object.hasOwn(SERIES, inputs.series) ? SERIES[inputs.series] : undefined;
  if (!s) throw new Error(`No connector series ${inputs.series}: the series are ${CONNECTOR_SERIES.join(", ")}`);
  if (inputs.side !== "board" && inputs.side !== "cable") throw new Error(`A connector's side is "board" or "cable", not ${String(inputs.side)}`);
  const rows = int(inputs.rows, 1), n = int(inputs.pins, NaN);
  if (!s.rows.includes(rows)) throw new Error(`${s.title} has ${s.rows.join(" or ")} row${s.rows.length > 1 || s.rows[0] !== 1 ? "s" : ""}, not ${rows}`);
  const [lo, hi] = s.pins(rows);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${s.title}${rows > 1 ? ` (${rows} rows)` : ""} has ${lo}–${hi} pins per row, not ${inputs.pins}`);
  const rp = s.rowPitch ?? 0;
  const A = (n - 1) * s.pitch, B = (rows - 1) * rp;
  const total = n * rows;
  const grid = rows > 1 ? `${rows}×${n}` : `${n}-pin`;
  const board = inputs.side === "board";
  const def = board ? s.header : s.housing;
  const other = board ? s.housing : s.header;
  const pn = def.pn(n, rows);
  const matesWith = [other.pn(n, rows), ...(board ? [] : (s.header.alt?.(n, rows) ?? []))];
  const steps: RecipeStep[] = [];
  const refs: RecipeRef[] = [];
  const lastPin = total > 1 ? total : 0;
  let dims: Record<string, number>;
  let zMin = 0, zMax: number;
  if (board) {
    const h = s.header, b = h.body(rows), cav = h.cavity?.(rows);
    steps.push({ op: "pad", title: "Body", at: 0, dir: 1, length: b.h, profiles: [boxRect("body", b, n, rows, s.pitch, rp)], tint: s.colour });
    refs.push({ name: "seating plane", step: 0, face: "start", role: "plane" });
    if (cav) {
      steps.push({ op: "pocket", title: "Cavity", at: b.h, dir: -1, length: +(b.h - cav.floor).toFixed(4), profiles: [boxRect("cavity", cav, n, rows, s.pitch, rp)] });
      refs.push({ name: "top face", step: 0, face: "end", role: "plane" }, { name: "mating floor", step: 1, face: "end", role: "plane" });
    } else refs.push({ name: "mating floor", step: 0, face: "end", role: "plane" });
    const pins = steps.length;
    steps.push({ op: "pad", title: "Pins", at: h.pin.tail, dir: 1, length: +(h.pin.top - h.pin.tail).toFixed(4), profiles: pinCircles("pin", h.pin.d, n, rows, s.pitch, rp), islands: true, tint: "#c9a33e" });
    refs.push({ name: "pin 1 axis", step: pins, face: { side: "pin1" }, role: "axis" });
    if (lastPin) refs.push({ name: "last pin axis", step: pins, face: { side: `pin${lastPin}` }, role: "axis" });
    zMin = h.pin.tail;
    zMax = Math.max(b.h, h.pin.top);
    dims = { pitch: s.pitch, ...(rows > 1 ? { rowPitch: rp } : {}), pins: n, rows, width: +(A + 2 * b.xm).toFixed(4), depth: +(B + b.yFront + b.yBack).toFixed(4), height: b.h, ...(cav ? { floor: cav.floor } : {}), pinDiameter: h.pin.d, pinTop: h.pin.top, tail: -h.pin.tail };
  } else {
    const hs = s.housing, b = hs.body(rows);
    steps.push({ op: "pad", title: "Body", at: 0, dir: 1, length: b.h, profiles: [boxRect("body", b, n, rows, s.pitch, rp)], tint: s.colour });
    steps.push({ op: "pocket", title: "Contact cavities", at: b.h, dir: -1, length: b.h, profiles: pinCircles("c", hs.cavity, n, rows, s.pitch, rp), islands: true });
    refs.push({ name: "mating face", step: 0, face: "start", role: "plane" }, { name: "wire face", step: 0, face: "end", role: "plane" }, { name: "pin 1 axis", step: 1, face: { side: "c1" }, role: "axis" });
    if (lastPin) refs.push({ name: "last pin axis", step: 1, face: { side: `c${lastPin}` }, role: "axis" });
    zMax = b.h;
    dims = { pitch: s.pitch, ...(rows > 1 ? { rowPitch: rp } : {}), pins: n, rows, width: +(A + 2 * b.xm).toFixed(4), depth: +(B + b.yFront + b.yBack).toFixed(4), height: b.h, cavity: hs.cavity };
  }
  const sideWords = board ? "board side" : "cable side";
  const idPn = pn.toLowerCase().replace(/×/g, "x").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const connector: ConnectorInfo = {
    series: inputs.series, seriesTitle: s.title, maker: s.maker, side: inputs.side, pins: n, rows, pitch: s.pitch, ...(rows > 1 ? { rowPitch: rp } : {}),
    partNumber: pn, matesWith, ...(board ? {} : { contact: s.housing.contact }), drawing: s.drawing,
    measured: board ? s.header.measured : "nothing: KiCad's library has no cable-side models; sized to the header's measured cavity",
    fitted: def.fitted,
  };
  return {
    id: `conn-${idPn}`, title: `${def.title} ${grid} ${s.maker === "JST" || s.maker === "Molex" ? pn : ""}`.replace(/\s+$/, "") + ` (${s.title}, ${sideWords})`,
    family: `connector-${inputs.series}-${inputs.side}`, steps, refs, threads: [], dims, zMin, zMax, connector,
  };
}

export const CONNECTOR_HOUSING_GENERATOR: BuiltinGenerator<ConnectorInputs, SolidRecipe> = registerGenerator({
  id: CONNECTOR_HOUSING_GENERATOR_ID, version: CONNECTOR_HOUSING_GENERATOR_VERSION, kind: "builtin", view: "model3d",
  title: "Connector housings", description: "JST PH / XH, 2.54 mm Dupont, Molex KK 254 and Micro-Fit 3.0: crimp housings (cable side) and vertical headers (board side) as a solid recipe with named references, each saying what it mates with",
  run: connectorRecipe,
});

/** A part's key dimensions on its model (Niulang D0141): the pitch, the body's width and height, the row pitch. */
export function connectorKeyDims(r: SolidRecipe): KeyDim[] {
  const D = r.dims, c = r.connector!;
  const body = r.steps[0]!.profiles[0]!;
  const [w, d] = "rect" in body ? body.rect : [0, 0];
  const [cx, cy] = body.at ?? [0, 0];
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - d / 2;
  const h = D["height"]!;
  const out: KeyDim[] = [
    { name: "width", value: w, from: [x0, y0, h], to: [x1, y0, h] },
    { name: "height", value: h, from: [x1, y0, 0], to: [x1, y0, h] },
  ];
  if (c.pins > 1) out.push({ name: "pitch", value: c.pitch, from: [0, 0, r.zMax], to: [c.pitch, 0, r.zMax] });
  if (c.rows > 1) out.push({ name: "row pitch", value: c.rowPitch!, from: [0, 0, r.zMax], to: [0, -c.rowPitch!, r.zMax] });
  return out;
}

// ---------- The cells ----------

/** Made by an agent from KiCad's models and memory of the drawings; nobody has checked a part against a real one (D0016). */
const PROV: Provenance = {
  origin: "joint",
  createdBy: { kind: "agent", id: "batch-33-n3", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" },
  createdAt: "2026-12-11T23:00:00.000Z",
  verification: { level: "unverified", stale: false, history: [] },
};

/** One cell per series and side: inputs pins (and rows), a table of the real combinations. */
function connectorCell(series: ConnectorSeries, side: ConnectorSide): LibraryCell {
  const s = SERIES[series];
  const board = side === "board";
  const def = board ? s.header : s.housing;
  const name = `${s.cell}-${board ? "Header" : "Housing"}`;
  const rows = s.rows.flatMap((r) => { const [lo, hi] = s.pins(r); return Array.from({ length: hi - lo + 1 }, (_, i) => ({ values: { pins: String(lo + i), rows: String(r) } })); });
  const other = board ? s.housing : s.header;
  const description = `${def.title}, ${s.pitch} mm pitch (${board ? "board side" : "cable side"}); mates with the ${board ? "housing" : "header"} of as many pins (${other.pn(2, 1)} for 2)${board ? "" : `; contacts ${s.housing.contact}`}. Dimensions: ${board ? s.header.measured : "FITTED to the header"}`;
  const cell: LibraryCellInput = {
    name, kind: "other", role: "family", source: { kind: s.maker === "JST" || s.maker === "Molex" ? "drawing" : "other", ref: s.drawing }, description,
    keywords: ["connector", "mechanical", board ? "header" : "housing", board ? "board side" : "cable side", series, s.title, `category:Connectors`],
    symbol: { libId: `Standard_Hardware:${name}`, fields: { Reference: board ? "J" : "P", Value: name }, power: "none", unitCount: 1, pins: [], graphics: [], pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true },
    parameters: {
      pins: { type: "table", default: String(Math.max(2, s.pins(1)[0])), description: "Pins per row" },
      rows: { type: "table", default: "1", description: "Rows" },
    },
    constraints: [],
    table: { columns: ["pins", "rows"], rows },
    views: { model3d: { generator: { id: CONNECTOR_HOUSING_GENERATOR_ID, version: CONNECTOR_HOUSING_GENERATOR_VERSION, settings: { series, side } } } },
    revision: 1,
    revisions: [{ revision: 1, at: "2026-12-11T23:00:00.000Z", by: "claude-opus-5-5", note: "connector housing generator (batch 33 n3, Niulang D0230)" }],
    provenance: PROV,
  };
  return LibraryCell.parse(cell);
}

/** The connector cells of the standard hardware library, cable side and board side per series. */
export function connectorCells(): LibraryCell[] {
  return CONNECTOR_SERIES.flatMap((s) => [connectorCell(s, "cable"), connectorCell(s, "board")]);
}

/** The generator's inputs for a connector cell and its input values (undefined: not a connector cell). */
export function connectorInputs(cell: Pick<LibraryCell, "views">, values: Record<string, string>): ConnectorInputs | undefined {
  const g = cell.views.model3d?.generator;
  if (!g || g.id !== CONNECTOR_HOUSING_GENERATOR_ID) return undefined;
  const st = g.settings as { series?: ConnectorSeries; side?: ConnectorSide } | undefined;
  if (!st?.series || !st.side || !values["pins"]) return undefined;
  return { series: st.series, side: st.side, pins: values["pins"], rows: values["rows"] ?? "1" };
}

/** What a connector part mates with, in a sentence (for the card, the README and the agent). */
export function matesText(c: ConnectorInfo): string {
  return `${c.partNumber} (${c.seriesTitle}, ${c.side === "board" ? "board side" : "cable side"}, ${c.rows > 1 ? `${c.rows}×${c.pins}` : `${c.pins} pins`}, ${c.pitch} mm) mates with ${c.matesWith.join(", ")}${c.contact ? `; contacts ${c.contact}` : ""}.`;
}
