/**
 * Scene builder: turns one sheet instance of a design into drawing primitives
 * in sheet coordinates (mm, y down). Renderers (canvas, SVG, tests) only draw
 * primitives; every primitive says which design object it belongs to, so
 * overlays, hit-testing and highlighting can find it (D0005).
 *
 * Layout rules follow KiCad 9.0.8 (D0023):
 * - symbol graphics/pins: eeschema/sch_io/kicad_sexpr/sch_io_kicad_sexpr_parser.cpp
 *   (library coordinates are y-up; pin angle 0 = pin runs +x from its connection point)
 * - pin name/number placement: eeschema/pin_layout_cache.cpp
 *   (GetPinNameInfo, GetPinNumberInfo, transformTextForPin)
 * - field placement: eeschema/sch_field.cpp (GetBoundingBox, GetDrawRotation, SetPosition/GetPosition:
 *   files store the displayed position) and
 *   eeschema/sch_painter.cpp draw(SCH_FIELD): text drawn centred on its bounding box
 * Label and sheet-pin outlines are simplified (not KiCad's exact shapes).
 */
import {
  applyTransform,
  noteStyle,
  type ShownNote,
  shownNotes,
  type LibGraphic,
  type LibSymbol,
  type Point,
  type Project,
  type Rotation,
  type SheetDoc,
  sheetInstances,
  isPowerFlag,
  childSheets,
  symbolViews,
  viewAsSheetRef,
  sheetPinSide,
  type SymbolInstance,
  symbolTransform,
  type TextStyle,
  type Transform,
  bundleLines,
  bundleMarks,
  shownText,
} from "@zhinu/core";

export type Role =
  | "paper" | "body" | "bodyFill" | "pin" | "pinName" | "pinNumber"
  | "reference" | "value" | "field"
  | "wire" | "bus" | "junction" | "noConnect"
  | "label" | "globalLabel" | "hierLabel"
  | "sheet" | "sheetName" | "sheetFile" | "sheetPin" | "note";

/** What a primitive belongs to. `id` is the object's uuid; pins add the pin number. */
export interface SceneRef {
  kind: "symbol" | "pin" | "wire" | "bus" | "busEntry" | "label" | "junction" | "noConnect" | "sheet" | "sheetPin" | "note";
  id: string;
  pin?: string;
  /** A power symbol (GND, +5V, …): zoomed out it keeps its own shape and is never drawn as a box (lod.ts, batch 14 item 21). */
  power?: true;
  /** One of the part's texts (Reference, Value, …): it can be picked up on its own (D0584). */
  field?: string;
}

interface Base {
  role: Role;
  ref?: SceneRef;
  /**
   * Drawn inside an exploded sub-sheet (D0081): the sheet instance it really belongs to and its
   * own ref there. Its `ref` is the exploded box on the shown sheet, so picking selects that box.
   * Junctions, which have no ref of their own, get `{ kind: "junction", id: "x,y" }` here (their spot
   * on their own sheet), so net highlighting can find them.
   */
  inner?: { path: string; ref?: SceneRef };
  /** A shape's own fill colour ("#rrggbb[aa]", D0508: the symbol's Fill), drawn instead of the theme's `fill` role. */
  fillColor?: string;
}
export type Prim =
  | (Base & { t: "line"; pts: Point[]; width: number; closed?: boolean; fill?: Role })
  | (Base & { t: "circle"; c: Point; r: number; width: number; fill?: Role })
  /** Arc from angle a0 to a1 (radians, sheet coordinates), drawn counter-clockwise on screen if `ccw`. */
  | (Base & { t: "arc"; c: Point; r: number; a0: number; a1: number; ccw: boolean; width: number })
  | (Base & { t: "bezier"; pts: Point[]; width: number; fill?: Role })
  | (Base & {
      t: "text"; at: Point; text: string; size: number;
      /** 0 = horizontal, 90 = vertical reading upward. */
      angle: 0 | 90;
      h: TextStyle["h"]; v: TextStyle["v"]; bold: boolean; italic: boolean;
    });

export interface Scene {
  path: string;
  file: string;
  paper: Point;
  prims: Prim[];
  bounds: { min: Point; max: Point };
  /** Sub-sheets drawn exploded into their boxes (D0081), at every level, in this scene's coordinates. */
  exploded?: ExplodedBox[];
  /**
   * Every sub-sheet box on the shown sheet, and inside exploded ones, open or not, in this scene's
   * coordinates (D0091): what a right-click on a box needs (its name, how deep it goes, how far it is open).
   */
  sheetBoxes?: SheetBoxInfo[];
}

/** A sub-sheet box as drawn in a scene (D0091). */
export interface SheetBoxInfo {
  path: string;
  /** The box on the shown sheet it is drawn in (its uuid; the box itself when `level` is 1). */
  top: string;
  name: string;
  /** The sheet file drawn in it. */
  file: string;
  box: { min: Point; max: Point };
  /** 1 for a box on the shown sheet, 2 for one inside an exploded box, … */
  level: number;
  /** Levels that show everything inside it (1 = its sheet has no sub-sheets of its own). */
  maxLevels: number;
  /** Levels it is open now (0 = collapsed). */
  levels: number;
}

/**
 * Which sub-sheets to explode (D0081): draw their contents scaled into their boxes, on the shown
 * sheet. A view setting only; the design doesn't change.
 */
export interface ExplodeSpec {
  /** Sub-sheet instance path → levels to open from it (0 = closed, 1 = its own contents, …). Wins over `all`. */
  open?: Record<string, number>;
  /** Open every sub-sheet this many levels below the shown sheet (Infinity = all the way down). */
  all?: number;
}

/** An exploded sub-sheet: its instance path, the box on the shown sheet it is drawn in, and where. */
export interface ExplodedBox {
  path: string;
  /** The box on the shown sheet that contains it (its uuid). */
  top: string;
  box: { min: Point; max: Point };
  level: number;
  /** Its own sheet's coordinates on the shown sheet: a point (x, y) is drawn at (x·k + dx, y·k + dy) (D0586). */
  place: { k: number; dx: number; dy: number };
}

const DEFAULT_WIDTH = 0.1524; // 6 mil, KiCad's default line width
const TEXT_OFFSET = 0.1016; // 24 mil × default text offset ratio 0.15, rounded to 4 mil (pin_layout_cache.cpp)
const JUNCTION_D = 0.9144; // 36 mil
const NC_HALF = 0.635;

/** Rough width of stroke-font text (KiCad's font averages ~0.7 em per character incl. spacing). */
export const textWidth = (text: string, size: number) => text.length * size * 0.72;

function unitLetter(unit: number): string {
  let s = "";
  for (let u = unit; u > 0; u = Math.floor((u - 1) / 26)) s = String.fromCharCode(65 + ((u - 1) % 26)) + s;
  return s;
}

/** The orientation transform in sheet (y-down) space, for things already in sheet coordinates like fields. */
function sheetT(t: Transform) {
  return (p: Point): Point => ({ x: t.x1 * p.x - t.y1 * p.y, y: t.x2 * p.x - t.y2 * p.y });
}

/** Circle through three points (for KiCad's start/mid/end arcs). */
function circleFrom3(a: Point, b: Point, c: Point): { c: Point; r: number } | undefined {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return undefined;
  const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y;
  const x = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const y = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { c: { x, y }, r: Math.hypot(a.x - x, a.y - y) };
}

function graphicPrims(g: LibGraphic, sym: SymbolInstance, t: Transform, ref: SceneRef): Prim[] {
  const P = (p: Point) => applyTransform(sym.at, t, p);
  const width = g.width > 0 ? g.width : DEFAULT_WIDTH;
  const fill: Role | undefined = g.fill === "background" || g.fill === "color" ? "bodyFill" : g.fill === "outline" ? "body" : undefined;
  const f = fill ? { fill, ...(g.fill === "color" && g.fillColor ? { fillColor: g.fillColor } : {}) } : {};
  switch (g.kind) {
    case "polyline":
      return [{ t: "line", pts: g.pts.map(P), width, role: "body", ref, ...f }];
    case "bezier":
      return [{ t: "bezier", pts: g.pts.map(P), width, role: "body", ref, ...f }];
    case "rect": {
      const a = P(g.a), b = P(g.b);
      return [{ t: "line", pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], closed: true, width, role: "body", ref, ...f }];
    }
    case "circle":
      return [{ t: "circle", c: P(g.center), r: g.radius, width, role: "body", ref, ...f }];
    case "arc": {
      const s = P(g.start), m = P(g.mid), e = P(g.end);
      const circ = circleFrom3(s, m, e);
      if (!circ) return [{ t: "line", pts: [s, e], width, role: "body", ref }];
      const ang = (p: Point) => Math.atan2(p.y - circ.c.y, p.x - circ.c.x);
      // Direction: the arc passes through `mid`. In y-down coordinates a positive
      // cross product means s→m→e runs with increasing angle (clockwise on screen).
      const cross = (m.x - s.x) * (e.y - s.y) - (m.y - s.y) * (e.x - s.x);
      return [{ t: "arc", c: circ.c, r: circ.r, a0: ang(s), a1: ang(e), ccw: cross < 0, width, role: "body", ref }];
    }
    case "text": {
      const swap = t.y1 !== 0;
      const angle: 0 | 90 = (Math.round(g.style.angle) % 180 === 0) !== swap ? 0 : 90;
      return [{ t: "text", at: P(g.at), text: g.text, size: g.style.size, angle, h: "center", v: "center", bold: g.style.bold, italic: g.style.italic, role: "body", ref }];
    }
  }
}

/** Pin line + name + number (KiCad pin_layout_cache.cpp). */
function pinPrims(lib: LibSymbol, pin: LibSymbol["pins"][number], sym: SymbolInstance, t: Transform): Prim[] {
  if (pin.hidden) return [];
  const ref: SceneRef = { kind: "pin", id: sym.uuid, pin: pin.number };
  const rad = (pin.angle * Math.PI) / 180;
  const conn = applyTransform(sym.at, t, pin.at);
  const root = applyTransform(sym.at, t, { x: pin.at.x + pin.length * Math.cos(rad), y: pin.at.y + pin.length * Math.sin(rad) });
  const out: Prim[] = [];
  if (pin.length > 0) out.push({ t: "line", pts: [conn, root], width: DEFAULT_WIDTH, role: "pin", ref });

  // On-screen direction from the connection point toward the body.
  const dx = Math.round(Math.cos(rad) * t.x1 + Math.sin(rad) * t.y1);
  const dy = Math.round(Math.cos(rad) * t.x2 + Math.sin(rad) * t.y2);
  const orient = dx > 0 ? "right" : dx < 0 ? "left" : dy < 0 ? "up" : "down";
  const place = (x: number, y: number, h: TextStyle["h"], v: TextStyle["v"], text: string, size: number, role: Role): Prim => {
    let pos = { x, y }, angle: 0 | 90 = 0, hh = h;
    const flip = (a: TextStyle["h"]) => (a === "left" ? "right" : a === "right" ? "left" : a);
    if (orient === "left") { hh = flip(h); pos = { x: -x, y }; }
    else if (orient === "up") { angle = 90; pos = { x: y, y: -x }; }
    else if (orient === "down") { angle = 90; pos = { x: y, y: x }; hh = flip(h); }
    return { t: "text", at: { x: conn.x + pos.x, y: conn.y + pos.y }, text, size, angle, h: hh, v, bold: false, italic: false, role, ref };
  };
  const showName = !!pin.name && !lib.pinNames.hidden;
  if (showName) {
    if (lib.pinNames.offset > 0) out.push(place(pin.length + lib.pinNames.offset, 0, "left", "center", pin.name, pin.nameSize, "pinName"));
    else out.push(place(pin.length / 2, -TEXT_OFFSET, "center", "bottom", pin.name, pin.nameSize, "pinName"));
  }
  if (pin.number && !lib.pinNumbersHidden) {
    const above = lib.pinNames.offset > 0 || !showName;
    out.push(place(pin.length / 2, above ? -TEXT_OFFSET : TEXT_OFFSET, "center", above ? "bottom" : "top", pin.number, pin.numberSize, "pinNumber"));
  }
  return out;
}

/** Field text drawn centred on its bounding box (sch_field.cpp GetBoundingBox; sch_painter.cpp). */
function fieldPrim(name: string, text: string, fs: SymbolInstance["fieldStyles"][string], sym: SymbolInstance, t: Transform): Prim {
  const st = fs.style;
  const w = textWidth(text, st.size), h = st.size;
  const x0 = st.h === "left" ? 0 : st.h === "right" ? -w : -w / 2;
  const y0 = st.v === "top" ? 0 : st.v === "bottom" ? -h : -h / 2;
  const vertical = Math.round(st.angle) % 180 !== 0;
  // Box corners relative to the text position, rotated by the text angle (y down: +90° turns +x into -y).
  const corners = [{ x: x0, y: y0 }, { x: x0 + w, y: y0 + h }].map((c) => (vertical ? { x: c.y, y: -c.x } : c));
  // The file stores the field's *displayed* position (SCH_FIELD::GetPosition);
  // the symbol's orientation only turns the text box around that point.
  const T = sheetT(t);
  const [a, b] = corners.map((c) => T(c)) as [Point, Point];
  const centre = { x: fs.at.x + (a.x + b.x) / 2, y: fs.at.y + (a.y + b.y) / 2 };
  const angle: 0 | 90 = vertical !== (t.y1 !== 0) ? 90 : 0;
  const role: Role = name === "Reference" ? "reference" : name === "Value" ? "value" : "field";
  return { t: "text", at: centre, text, size: st.size, angle, h: "center", v: "center", bold: st.bold, italic: st.italic, role, ref: { kind: "symbol", id: sym.uuid, field: name } };
}

function symbolPrims(doc: SheetDoc, sym: SymbolInstance, path: string): Prim[] {
  const lib = doc.libSymbols[sym.libId];
  if (!lib) return [];
  const ann = sym.annotations.find((a) => a.path === path);
  const unit = ann?.unit ?? sym.unit;
  const t = symbolTransform(sym.rotation, sym.mirror);
  // KiCad's PWR_FLAG isn't drawn: "powered" is a net property shown in the net's card (D0332).
  if (isPowerFlag(lib)) return [];
  const ref: SceneRef = { kind: "symbol", id: sym.uuid, ...(lib.power !== "none" ? { power: true as const } : {}) };
  const out: Prim[] = [];
  const inUnit = (u: number, b: number) => (u === 0 || u === unit) && (b === 0 || b === sym.bodyStyle);
  // Filled shapes first so outlines and pins draw on top.
  const gs = lib.graphics.filter((g) => inUnit(g.unit, g.bodyStyle));
  for (const g of [...gs.filter((g) => g.fill !== "none"), ...gs.filter((g) => g.fill === "none")]) out.push(...graphicPrims(g, sym, t, ref));
  for (const p of lib.pins) if (inUnit(p.unit, p.bodyStyle)) out.push(...pinPrims(lib, p, sym, t));
  for (const [name, fs] of Object.entries(sym.fieldStyles)) {
    if (fs.style.hidden) continue;
    let text = sym.fields[name] ?? "";
    if (name === "Reference") text = (ann?.reference ?? text) + (lib.unitCount > 1 ? unitLetter(unit) : "");
    if (text) out.push(fieldPrim(name, shownText(name, text), fs, sym, t));
  }
  return out;
}

/** Simplified label outline: text plus a flag/arrow box for global and hierarchical labels. */
function labelPrims(l: SheetDoc["labels"][number]): Prim[] {
  const ref: SceneRef = { kind: "label", id: l.uuid ?? `${l.at.x},${l.at.y}` };
  const role: Role = l.kind === "global" ? "globalLabel" : l.kind === "hierarchical" ? "hierLabel" : "label";
  const a = ((Math.round(l.angle) % 360) + 360) % 360;
  const vertical = a === 90 || a === 270;
  const dir = a === 0 ? { x: 1, y: 0 } : a === 180 ? { x: -1, y: 0 } : a === 90 ? { x: 0, y: -1 } : { x: 0, y: 1 };
  const s = l.size;
  if (l.kind === "local") {
    // Text sits just above (or left of, when vertical) the wire, running away from the anchor.
    const off = vertical ? { x: -TEXT_OFFSET * 2, y: 0 } : { x: 0, y: -TEXT_OFFSET * 2 };
    return [{
      t: "text", at: { x: l.at.x + off.x, y: l.at.y + off.y }, text: l.text, size: s, angle: vertical ? 90 : 0,
      h: a === 0 || a === 90 ? "left" : "right", v: "bottom", bold: false, italic: false, role, ref,
    }];
  }
  const w = textWidth(l.text, s) + s * 1.2, hh = s * 0.75;
  const point = l.kind === "global" ? s * 0.6 : s * 0.5;
  // Outline in a local frame running along +x from the anchor, then rotated to `dir`.
  const local: Point[] = [{ x: 0, y: 0 }, { x: point, y: -hh }, { x: w, y: -hh }, { x: w, y: hh }, { x: point, y: hh }];
  const R = (p: Point) => ({ x: l.at.x + p.x * dir.x - p.y * dir.y, y: l.at.y + p.x * dir.y + p.y * dir.x });
  const mid = R({ x: (point + w) / 2, y: 0 });
  return [
    { t: "line", pts: local.map(R), closed: true, width: DEFAULT_WIDTH, role, ref },
    { t: "text", at: mid, text: l.text, size: s, angle: vertical ? 90 : 0, h: "center", v: "center", bold: false, italic: false, role, ref },
  ];
}

function sheetPrims(s: SheetDoc["sheets"][number]): Prim[] {
  const ref: SceneRef = { kind: "sheet", id: s.uuid };
  const { at, size } = s;
  const out: Prim[] = [
    { t: "line", pts: [at, { x: at.x + size.x, y: at.y }, { x: at.x + size.x, y: at.y + size.y }, { x: at.x, y: at.y + size.y }], closed: true, width: DEFAULT_WIDTH * 2, role: "sheet", ref },
    { t: "text", at: { x: at.x, y: at.y - TEXT_OFFSET * 2 }, text: s.name, size: 1.27, angle: 0, h: "left", v: "bottom", bold: false, italic: false, role: "sheetName", ref },
    { t: "text", at: { x: at.x, y: at.y + size.y + TEXT_OFFSET * 2 }, text: `File: ${s.file.split("/").pop()}`, size: 1.27, angle: 0, h: "left", v: "top", bold: false, italic: false, role: "sheetFile", ref },
  ];
  for (const p of s.pins) {
    // Any of the four edges (KiCad: SCH_SHEET_PIN::SetSide); the name inside the box, away from the edge.
    const side = sheetPinSide(p.angle);
    const pref: SceneRef = { kind: "sheetPin", id: s.uuid, pin: p.name };
    const d = side === "left" ? { x: 1, y: 0 } : side === "right" ? { x: -1, y: 0 } : side === "top" ? { x: 0, y: 1 } : { x: 0, y: -1 };
    const n = { x: d.y, y: d.x };
    const vertical = side === "top" || side === "bottom";
    out.push({
      t: "text", at: { x: p.at.x + d.x * 1.5, y: p.at.y + d.y * 1.5 }, text: p.name, size: 1.27, angle: vertical ? 90 : 0,
      h: side === "left" || side === "bottom" ? "left" : "right", v: "center", bold: false, italic: false, role: "sheetPin", ref: pref,
    });
    const q = (a: number, b: number) => ({ x: p.at.x + d.x * a + n.x * b, y: p.at.y + d.y * a + n.y * b });
    out.push({ t: "line", pts: [p.at, q(0.6, -0.5), q(1.2, 0), q(0.6, 0.5)], closed: true, width: DEFAULT_WIDTH, role: "sheetPin", ref: pref });
  }
  return out;
}

/**
 * How many part instances exploding a box that holds `file` by `levels` would draw (D0159): its own
 * symbols plus those of the sub-sheets opened inside it. The explode form shows it, so a huge explode
 * is a choice (the exploded scene is built in full, ~1.5 s and ~90 MB per 10,000 parts measured).
 */
export function explodeCount(project: Project, file: string, levels: number, seen: Set<string> = new Set()): number {
  const doc = project.sheets[file];
  if (!doc || levels < 1 || seen.has(file)) return 0;
  seen.add(file);
  let n = doc.symbols.length;
  for (const s of doc.sheets) n += explodeCount(project, s.file, levels - 1, seen);
  seen.delete(file);
  return n;
}

/** A library symbol on its own (no fields), e.g. the preview while placing a part. */
export function libSymbolPrims(lib: LibSymbol, at: Point, rotation: Rotation, mirror: "x" | "y" | null, unit = 1): Prim[] {
  const doc = { libSymbols: { [lib.libId]: lib } } as unknown as SheetDoc;
  const sym = { uuid: "ghost", libId: lib.libId, at, rotation, mirror, unit, bodyStyle: 1, fields: {}, fieldStyles: {}, annotations: [] } as unknown as SymbolInstance;
  return symbolPrims(doc, sym, "");
}

/**
 * Which notes a scene draws (Qixi Q0026): the Notes layer on (every shown note, the default), off, or only the ids
 * given (an export's pick). Set for the length of one buildScene call.
 */
export type NotesShown = boolean | ReadonlySet<string>;
let notesShown: NotesShown = true;
let notesByPage: Map<string, ShownNote[]> | undefined;

/** Build the scene for one sheet instance (default: the root sheet). `opts.notes`: the Notes layer (Q0026). */
export function buildScene(project: Project, path?: string, explode?: ExplodeSpec, opts: { notes?: NotesShown } = {}): Scene {
  const was = [notesShown, notesByPage] as const;
  notesShown = opts.notes ?? true;
  notesByPage = undefined;
  if (notesShown !== false) {
    notesByPage = new Map();
    for (const n of shownNotes(project)) {
      if (notesShown !== true && !notesShown.has(n.id)) continue;
      (notesByPage.get(n.place.page) ?? notesByPage.set(n.place.page, []).get(n.place.page)!).push(n);
    }
  }
  try {
    return buildSceneInner(project, path, explode);
  } finally {
    [notesShown, notesByPage] = was;
  }
}

function buildSceneInner(project: Project, path?: string, explode?: ExplodeSpec): Scene {
  const instances = sheetInstances(project);
  const inst = instances.find((i) => i.path === path) ?? instances[0]!;
  const doc = project.sheets[inst.file]!;
  const { x: pw, y: ph } = doc.paper;
  const prims: Prim[] = [{ t: "line", pts: [{ x: 0, y: 0 }, { x: pw, y: 0 }, { x: pw, y: ph }, { x: 0, y: ph }], closed: true, width: DEFAULT_WIDTH, role: "paper" }];
  const exploded: ExplodedBox[] = [];
  const sheetBoxes: SheetBoxInfo[] = [];
  // Appended one by one: a fully exploded deep design has far more prims than `push(...)` can take as arguments.
  for (const p of sheetContent(project, doc, inst.path, explode, 0, 0, exploded, undefined, sheetBoxes)) prims.push(p);
  return { path: inst.path, file: inst.file, paper: doc.paper, prims, bounds: { min: { x: 0, y: 0 }, max: { x: pw, y: ph } }, ...(exploded.length ? { exploded } : {}), ...(sheetBoxes.length ? { sheetBoxes } : {}) };
}

/** Bounding box of what a sheet draws (not its paper). */
function primsBox(prims: Prim[]): { min: Point; max: Point } | undefined {
  let min = { x: Infinity, y: Infinity }, max = { x: -Infinity, y: -Infinity };
  const grow = (x: number, y: number) => ((min = { x: Math.min(min.x, x), y: Math.min(min.y, y) }), (max = { x: Math.max(max.x, x), y: Math.max(max.y, y) }));
  for (const p of prims) {
    if (p.t === "line" || p.t === "bezier") for (const q of p.pts) grow(q.x, q.y);
    else if (p.t === "circle" || p.t === "arc") (grow(p.c.x - p.r, p.c.y - p.r), grow(p.c.x + p.r, p.c.y + p.r));
    else {
      const w = textWidth(p.text, p.size) / 2, h = p.size / 2;
      if (p.angle === 90) (grow(p.at.x - h, p.at.y - w), grow(p.at.x + h, p.at.y + w));
      else (grow(p.at.x - w, p.at.y - h), grow(p.at.x + w, p.at.y + h));
    }
  }
  return Number.isFinite(min.x) ? { min, max } : undefined;
}

/** A primitive moved and scaled by `k` about the origin, then by `f`. */
function placePrim(p: Prim, f: (q: Point) => Point, k: number): Prim {
  switch (p.t) {
    case "line":
    case "bezier":
      return { ...p, pts: p.pts.map(f), width: p.width * k };
    case "circle":
    case "arc":
      return { ...p, c: f(p.c), r: p.r * k, width: p.width * k };
    case "text":
      return { ...p, at: f(p.at), size: p.size * k };
  }
}

/** How many sub-sheet levels a sheet file holds below itself (0 = none); `seen` stops loops. */
function sheetDepth(project: Project, file: string, seen: Set<string>): number {
  const doc = project.sheets[file];
  if (!doc || seen.has(file)) return 0;
  seen.add(file);
  let d = 0;
  for (const s of childSheets(doc, project)) if (project.sheets[s.file]) d = Math.max(d, 1 + sheetDepth(project, s.file, new Set(seen)));
  return d;
}

/** Space kept inside a sheet box around exploded contents, as a fraction of the box. */
const EXPLODE_MARGIN = 0.06;

/** Where an exploded sub-sheet's own coordinates land on the shown sheet: `f` moves a point, `k` scales sizes. */
interface Placement {
  f: (q: Point) => Point;
  k: number;
}

/**
 * Everything one sheet instance draws, with its sub-sheets exploded as `explode` says (D0081):
 * each opened sub-sheet's contents are scaled to fit inside its box (keeping their proportions),
 * centred, under the box's name and pins. `inherited` levels come from an exploded parent; `level`
 * is how far below the shown sheet this one is.
 *
 * Each prim is made once and placed once, straight into the shown sheet's coordinates (`at`, the
 * composed placement of every box it is inside), so a deep, fully exploded design costs what it
 * draws, not that times its depth (D0149). A sheet's contents fit its box by the bounding box of
 * its own drawing: what is exploded inside it lies within its own boxes, so it never adds to it.
 */
function sheetContent(project: Project, doc: SheetDoc, path: string, explode: ExplodeSpec | undefined, inherited: number, level: number, exploded: ExplodedBox[], top?: string, boxes: SheetBoxInfo[] = []): Prim[] {
  const out: Prim[] = [];
  emitSheet(project, doc, path, explode, inherited, level, exploded, boxes, out, undefined, undefined, ownPrims(doc, path));
  return out;
}

/** What a sheet draws itself, in its own coordinates, in drawing order; `sheets[i]` is where box i's contents go. */
interface OwnPrims {
  /** Notes, then each box's own prims (index by box), then the rest. */
  before: Prim[];
  boxes: Prim[][];
  after: Prim[];
}

function ownPrims(doc: SheetDoc, _path: string): OwnPrims {
  const before: Prim[] = [], after: Prim[] = [];
  for (const n of doc.notes) {
    if (n.kind === "polyline") before.push({ t: "line", pts: n.pts, width: n.width || DEFAULT_WIDTH, role: "note" });
    else if (!n.style.hidden) before.push({ t: "text", at: n.at, text: n.text, size: n.style.size, angle: Math.round(n.style.angle) % 180 ? 90 : 0, h: n.style.h, v: n.style.v === "center" ? "bottom" : n.style.v, bold: n.style.bold, italic: n.style.italic, role: "note" });
  }
  // Notes: knowledge nodes with a place on this page (Qixi Q0026), on the Notes layer.
  for (const n of notesByPage?.get(doc.file) ?? []) {
    const st = noteStyle(n.place);
    if (st.hidden) continue;
    const ref = { kind: "note" as const, id: n.id };
    const at = n.place.at;
    if (n.place.box) {
      const b = n.place.box;
      before.push({ t: "line", pts: [at, { x: at.x + b.x, y: at.y }, { x: at.x + b.x, y: at.y + b.y }, { x: at.x, y: at.y + b.y }], closed: true, width: DEFAULT_WIDTH * 0.6, role: "note", ref });
      const m = st.size * 0.75;
      before.push({ t: "text", at: { x: at.x + m, y: at.y + m }, text: n.text, size: st.size, angle: 0, h: "left", v: "top", bold: st.bold, italic: st.italic, role: "note", ref });
    } else {
      before.push({ t: "text", at, text: n.text, size: st.size, angle: Math.round(st.angle) % 180 ? 90 : 0, h: st.h, v: st.v === "center" ? "bottom" : st.v, bold: st.bold, italic: st.italic, role: "note", ref });
    }
  }
  const boxes = doc.sheets.map((s) => sheetPrims(s));
  for (const sym of doc.symbols) for (const p of symbolPrims(doc, sym, _path)) after.push(p);
  // Bundle lines (D0508): a wire between connector pins is drawn thick in the bus colour, with a slash and its width.
  const thick = new Set<number>();
  for (const m of bundleMarks(doc, doc.busAliases)) {
    for (const i of m.wires) thick.add(i);
    const s = 1.27, at = m.at;
    after.push({ t: "line", pts: [{ x: at.x - s * 0.6, y: at.y + s }, { x: at.x + s * 0.6, y: at.y - s }].map((q) => (m.horizontal ? q : { x: at.x + (q.y - at.y), y: at.y - (q.x - at.x) })), width: DEFAULT_WIDTH * 1.5, role: m.problem ? "globalLabel" : "bus" });
    after.push({ t: "text", at: m.horizontal ? { x: at.x, y: at.y - 1.6 } : { x: at.x + 1.6, y: at.y }, text: m.problem ? `${m.width} ≠` : String(m.width), size: 1.27, angle: 0, h: m.horizontal ? "center" : "left", v: m.horizontal ? "bottom" : "center", bold: false, italic: false, role: m.problem ? "globalLabel" : "bus" });
  }
  doc.wires.forEach((w, i) => after.push({ t: "line", pts: [w.a, w.b], width: thick.has(i) ? DEFAULT_WIDTH * 3 : DEFAULT_WIDTH, role: thick.has(i) ? "bus" : "wire", ...(w.uuid ? { ref: { kind: "wire" as const, id: w.uuid } } : {}) }));
  for (const b of doc.buses ?? []) after.push({ t: "line", pts: [b.a, b.b], width: DEFAULT_WIDTH * 2.5, role: "bus", ...(b.uuid ? { ref: { kind: "bus" as const, id: b.uuid } } : {}) });
  // Wire-to-bus entries, on the wire layer as KiCad draws them (SCH_BUS_WIRE_ENTRY: LAYER_WIRE).
  for (const e of doc.busEntries ?? []) after.push({ t: "line", pts: [e.at, { x: e.at.x + e.size.x, y: e.at.y + e.size.y }], width: DEFAULT_WIDTH, role: "wire", ...(e.uuid ? { ref: { kind: "busEntry" as const, id: e.uuid } } : {}) });
  // A bundle line's own bus label names its contacts' nets; collapsed, the line's width says enough (D0508), so it isn't drawn.
  const lineLabels = new Set(bundleLines(doc).flatMap((ln) => (ln.label ? [ln.label] : [])));
  for (const l of doc.labels) if (!lineLabels.has(l)) for (const p of labelPrims(l)) after.push(p);
  for (const j of doc.junctions) after.push({ t: "circle", c: j, r: JUNCTION_D / 2, width: 0, fill: "junction", role: "junction" });
  for (const n of doc.noConnects) {
    after.push({ t: "line", pts: [{ x: n.x - NC_HALF, y: n.y - NC_HALF }, { x: n.x + NC_HALF, y: n.y + NC_HALF }], width: DEFAULT_WIDTH, role: "noConnect" });
    after.push({ t: "line", pts: [{ x: n.x - NC_HALF, y: n.y + NC_HALF }, { x: n.x + NC_HALF, y: n.y - NC_HALF }], width: DEFAULT_WIDTH, role: "noConnect" });
  }
  return { before, boxes, after };
}

function ownBox(o: OwnPrims): { min: Point; max: Point } | undefined {
  let min = { x: Infinity, y: Infinity }, max = { x: -Infinity, y: -Infinity };
  for (const part of [o.before, ...o.boxes, o.after]) {
    const b = primsBox(part);
    if (b) (min = { x: Math.min(min.x, b.min.x), y: Math.min(min.y, b.min.y) }), (max = { x: Math.max(max.x, b.max.x), y: Math.max(max.y, b.max.y) });
  }
  return Number.isFinite(min.x) ? { min, max } : undefined;
}

/**
 * Appends one sheet instance's prims to `out`. `at` is undefined for the shown sheet; inside an
 * exploded box it places this sheet's coordinates on the shown sheet, and `top` is that box.
 */
function emitSheet(project: Project, doc: SheetDoc, path: string, explode: ExplodeSpec | undefined, inherited: number, level: number, exploded: ExplodedBox[], boxes: SheetBoxInfo[], out: Prim[], top: string | undefined, at: Placement | undefined, own: OwnPrims): void {
  const boxRef: SceneRef | undefined = top ? { kind: "sheet", id: top } : undefined;
  const put = (p: Prim) => {
    if (!at) return void out.push(p);
    out.push({ ...placePrim(p, at.f, at.k), ref: boxRef!, inner: { path, ...(p.ref ? { ref: p.ref } : p.t === "circle" && p.role === "junction" ? { ref: { kind: "junction" as const, id: `${p.c.x},${p.c.y}` } } : {}) } });
  };
  const here = (b: { min: Point; max: Point }) => (at ? { min: at.f(b.min), max: at.f(b.max) } : b);
  for (const p of own.before) put(p);
  // Sheet boxes, then symbols with a schematic behind them (D0166): their body is the box, drawn with the symbol.
  const views = level < 64 ? symbolViews(doc, project, path).map(viewAsSheetRef) : [];
  const kids = [...doc.sheets, ...views];
  let afterDone = false;
  kids.forEach((s, i) => {
    if (i < doc.sheets.length) for (const p of own.boxes[i]!) put(p);
    else if (!afterDone) {
      // A symbol's own drawing goes under what is exploded into it.
      for (const p of own.after) put(p);
      afterDone = true;
    }
    const childPath = `${path}/${s.uuid}`;
    const allLeft = explode?.all !== undefined ? explode.all - level : 0;
    const levels = explode?.open?.[childPath] ?? Math.max(inherited, allLeft);
    const child = project.sheets[s.file];
    const box = { min: { ...s.at }, max: { x: s.at.x + s.size.x, y: s.at.y + s.size.y } };
    boxes.push({ path: childPath, top: top ?? s.uuid, name: s.name, file: s.file, box: here(box), level: level + 1, maxLevels: child ? 1 + sheetDepth(project, s.file, new Set()) : 1, levels: Math.max(levels, 0) });
    if (levels < 1 || !child || s.size.x <= 0 || s.size.y <= 0) return;
    const childOwn = ownPrims(child, childPath);
    const bb = ownBox(childOwn);
    if (!bb) return;
    // Fit the contents into the box, keeping their proportions, centred; only ever shrunk, so text
    // inside is never bigger than on the sheet around it.
    const iw = s.size.x * (1 - 2 * EXPLODE_MARGIN), ih = s.size.y * (1 - 2 * EXPLODE_MARGIN);
    const bw = Math.max(bb.max.x - bb.min.x, 1e-6), bh = Math.max(bb.max.y - bb.min.y, 1e-6);
    const k = Math.min(iw / bw, ih / bh, 1);
    const ox = s.at.x + (s.size.x - bw * k) / 2 - bb.min.x * k, oy = s.at.y + (s.size.y - bh * k) / 2 - bb.min.y * k;
    const f = (q: Point): Point => ({ x: q.x * k + ox, y: q.y * k + oy });
    const placed: Placement = at ? { f: (q) => at.f(f(q)), k: k * at.k } : { f, k };
    emitSheet(project, child, childPath, explode, levels - 1, level + 1, exploded, boxes, out, top ?? s.uuid, placed, childOwn);
    const zero = placed.f({ x: 0, y: 0 });
    exploded.push({ path: childPath, top: top ?? s.uuid, box: here(box), level: level + 1, place: { k: placed.k, dx: zero.x, dy: zero.y } });
  });
  if (!afterDone) for (const p of own.after) put(p);
}
