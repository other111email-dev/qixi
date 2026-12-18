/**
 * Footprint geometry in words, for the agent (D0306, D0307): the pads, courtyard and outlines of a
 * library footprint or a placed one in mm, a check that a placed footprint is the same as its library
 * source, where a pad sits relative to its part's outline, and a short shape summary ("2 pads,
 * staggered left/right, 2.54 mm pitch, SMD") with a note when the footprint is an unusual variant.
 *
 * Batch 13 items 4–5, from the test LED (2026-11-27): the agent answered "nothing went wrong" about
 * footprints it couldn't read, and picked a staggered SMD header without saying so.
 *
 * Frames: KiCad's, mm, y down, angles counter-clockwise as drawn (pcbnew/footprint.cpp: a pad's
 * position is relative to its footprint's anchor and orientation, FOOTPRINT::SetOrientation rotates
 * pads with RotatePoint, libs/kimath/src/trigo.cpp). A placed part on the bottom is its library
 * footprint mirrored about the footprint's x axis (y → −y, layers swapped), KiCad's default flip
 * (pcbnew/footprint.cpp FOOTPRINT::Flip with FLIP_DIRECTION::TOP_BOTTOM, which is what pcbnew uses
 * unless "flip left/right" is set); the compare also tries the left/right mirror so a board flipped
 * that way still matches. Pad arrangement words and the "unusual" notes are ours (FITTED to KiCad 9's
 * library names: Pin1Left/Pin1Right, Horizontal, staggered SMD headers).
 *
 * Portable (D0019).
 */
import type { Footprint as BoardFootprint, Shape as BoardShape } from "@zhinu/board";
import type { Footprint, FootprintGraphic, FootprintPad } from "./footprints.ts";

export interface XY {
  x: number;
  y: number;
}
export interface MmBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** One pad: footprint frame always, board position when placed. */
export interface PadGeometry {
  number: string;
  net?: string | null;
  /** smd, tht, npth, connector. */
  kind: string;
  shape: string;
  /** Footprint frame (as in the library), mm. */
  fp: XY;
  /** Board coordinates, mm (placed parts). */
  board?: XY;
  w: number;
  h: number;
  /** Degrees: footprint frame; `boardRotation` on the board. */
  rotation: number;
  boardRotation?: number;
  /** Copper layers (library: as written, e.g. "*.Cu"). */
  layers: string[];
  /** Drill diameter (slot: its width), mm. */
  drill?: number;
}

/** The drawings on one layer: how many, and the box they span (footprint frame, and board when placed). */
export interface OutlineGeometry {
  layer: string;
  count: number;
  box: MmBox;
  boardBox?: MmBox;
  /** Each drawing, short (mm, footprint frame), e.g. "line (-1.3,-2.5)→(1.3,-2.5)". */
  items: string[];
}

export interface FootprintGeometry {
  /** "Library:Name" when known. */
  libId?: string;
  name: string;
  /** Placed: designator, side, position, rotation. */
  ref?: string;
  side?: "top" | "bottom";
  at?: XY;
  rotation?: number;
  pads: PadGeometry[];
  /** Courtyard box (footprint frame), and on the board. */
  courtyard?: MmBox;
  boardCourtyard?: MmBox;
  outlines: OutlineGeometry[];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const fmt = (v: number) => String(r3(v));
const pt = (p: XY) => `(${fmt(p.x)}, ${fmt(p.y)})`;
const boxText = (b: MmBox) => `x ${fmt(b.x0)} to ${fmt(b.x1)}, y ${fmt(b.y0)} to ${fmt(b.y1)} (${fmt(b.x1 - b.x0)} × ${fmt(b.y1 - b.y0)} mm)`;
const norm360 = (a: number) => r3(((a % 360) + 360) % 360);

/** RotatePoint (trigo.cpp): counter-clockwise as drawn with y down, multiples of 90° exact. */
function rotate(p: XY, deg: number): XY {
  const a = ((deg % 360) + 360) % 360;
  if (a === 0) return { x: p.x, y: p.y };
  if (a === 90) return { x: p.y, y: -p.x };
  if (a === 180) return { x: -p.x, y: -p.y };
  if (a === 270) return { x: -p.y, y: p.x };
  const s = Math.sin((a * Math.PI) / 180), c = Math.cos((a * Math.PI) / 180);
  return { x: p.y * s + p.x * c, y: p.y * c - p.x * s };
}

function boxOf(pts: XY[]): MmBox | undefined {
  if (!pts.length) return undefined;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
  return { x0: r3(x0), y0: r3(y0), x1: r3(x1), y1: r3(y1) };
}

const isCopper = (l: string) => /\.Cu$/.test(l);
const PAD_KIND: Record<string, string> = { smd: "smd", thru_hole: "tht", np_thru_hole: "npth", connect: "connector" };

/** A library drawing's points (circle: its four extremes) and a short description. */
function libPoints(g: FootprintGraphic): XY[] {
  switch (g.kind) {
    case "line":
      return [g.a, g.b];
    case "rect":
      return [g.a, { x: g.b.x, y: g.a.y }, g.b, { x: g.a.x, y: g.b.y }];
    case "circle":
      return [{ x: g.c.x - g.r, y: g.c.y - g.r }, { x: g.c.x + g.r, y: g.c.y + g.r }];
    case "arc":
      return arcPoints(g.start, g.mid, g.end);
    case "poly":
      return g.pts;
  }
}
function libItem(g: FootprintGraphic): string {
  switch (g.kind) {
    case "line":
      return `line ${pt(g.a)}→${pt(g.b)}`;
    case "rect":
      return `rect ${pt(g.a)}–${pt(g.b)}`;
    case "circle":
      return `circle at ${pt(g.c)} r ${fmt(g.r)}`;
    case "arc":
      return `arc ${pt(g.start)} via ${pt(g.mid)} to ${pt(g.end)}`;
    case "poly":
      return `polygon of ${g.pts.length} points`;
  }
}

/** An arc's ends, middle and the extremes of its circle it passes through, so its box is right. */
function arcPoints(a: XY, m: XY, b: XY): XY[] {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
  if (!d) return [a, m, b];
  const ux = ((a.x ** 2 + a.y ** 2) * (m.y - b.y) + (m.x ** 2 + m.y ** 2) * (b.y - a.y) + (b.x ** 2 + b.y ** 2) * (a.y - m.y)) / d;
  const uy = ((a.x ** 2 + a.y ** 2) * (b.x - m.x) + (m.x ** 2 + m.y ** 2) * (a.x - b.x) + (b.x ** 2 + b.y ** 2) * (m.x - a.x)) / d;
  const r = Math.hypot(a.x - ux, a.y - uy);
  const ang = (p: XY) => Math.atan2(p.y - uy, p.x - ux);
  const turn = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const sweep = turn(ang(m) - ang(a)) < turn(ang(b) - ang(a)) ? 1 : -1;
  const span = sweep > 0 ? turn(ang(b) - ang(a)) : turn(ang(a) - ang(b));
  const out = [a, m, b];
  for (let k = 0; k < 4; k++) {
    const t = (k * Math.PI) / 2;
    const along = sweep > 0 ? turn(t - ang(a)) : turn(ang(a) - t);
    if (along > 0 && along < span) out.push({ x: ux + r * Math.cos(t), y: uy + r * Math.sin(t) });
  }
  return out;
}

function boardPoints(s: BoardShape): XY[] {
  switch (s.type) {
    case "segment":
      return [s.a, s.b];
    case "arc":
      return arcPoints(s.start, s.mid, s.end);
    case "circle":
      return [{ x: s.center.x - s.radius, y: s.center.y - s.radius }, { x: s.center.x + s.radius, y: s.center.y + s.radius }];
    case "polygon":
      return s.points;
    default:
      return [];
  }
}

/** A library footprint's geometry (its own frame). */
export function libraryGeometry(fp: Footprint, libId?: string): FootprintGeometry {
  const pads = fp.pads.map((p): PadGeometry => ({
    number: p.number,
    kind: PAD_KIND[p.type] ?? p.type,
    shape: p.shape,
    fp: { x: r3(p.x), y: r3(p.y) },
    w: r3(p.w),
    h: r3(p.h),
    rotation: norm360(p.angle),
    layers: p.layers.filter((l) => isCopper(l)),
    ...(p.drill > 0 ? { drill: r3(p.drill) } : {}),
  }));
  const byLayer = new Map<string, FootprintGraphic[]>();
  for (const g of fp.graphics) byLayer.set(g.layer, [...(byLayer.get(g.layer) ?? []), g]);
  const outlines: OutlineGeometry[] = [...byLayer].map(([layer, gs]) => ({ layer, count: gs.length, box: boxOf(gs.flatMap(libPoints))!, items: gs.map(libItem) }));
  const crt = outlines.find((o) => o.layer === "F.CrtYd") ?? outlines.find((o) => o.layer === "B.CrtYd");
  return { ...(libId ? { libId } : {}), name: fp.name, pads, ...(crt ? { courtyard: crt.box } : {}), outlines: sortLayers(outlines) };
}

const LAYER_ORDER = ["F.CrtYd", "F.Fab", "F.SilkS", "F.Cu", "F.Mask", "F.Paste", "B.CrtYd", "B.Fab", "B.SilkS"];
const sortLayers = (o: OutlineGeometry[]) => [...o].sort((a, b) => (LAYER_ORDER.indexOf(a.layer) + 99) % 99 - ((LAYER_ORDER.indexOf(b.layer) + 99) % 99) || a.layer.localeCompare(b.layer));

/** The other side's layer name (F.x ↔ B.x). */
const otherSide = (l: string) => l.replace(/^([FB])\./, (_m, s: string) => (s === "F" ? "B." : "F."));

/** Board → footprint frame of a placed part: undo the position and rotation, and on the bottom the flip (mirror: y → −y, or x → −x). */
function toFootprintFrame(f: Pick<BoardFootprint, "at" | "rotation" | "side">, mirror: "y" | "x" = "y"): (p: XY) => XY {
  return (p) => {
    const q = rotate({ x: p.x - f.at.x, y: p.y - f.at.y }, -(f.rotation ?? 0));
    if (f.side !== "bottom") return { x: r3(q.x), y: r3(q.y) };
    return mirror === "y" ? { x: r3(q.x), y: r3(-q.y) } : { x: r3(-q.x), y: r3(q.y) };
  };
}

/**
 * A placed footprint's geometry: board coordinates and, for each pad and drawing, the same in the
 * footprint's own frame (top side, as the library has it), so it can be read against the library.
 * Texts (reference, value) aren't outlines and are left out.
 */
export function placedGeometry(f: BoardFootprint, mirror: "y" | "x" = "y"): FootprintGeometry {
  const back = toFootprintFrame(f, mirror);
  const flipAngle = (a: number) => (f.side === "bottom" ? (mirror === "y" ? -a : 180 - a) : a);
  const layer = (l: string) => (f.side === "bottom" ? otherSide(l) : l);
  const pads = f.pads.map((p): PadGeometry => ({
    number: p.number,
    net: p.net,
    kind: p.kind,
    shape: p.shape,
    fp: back(p.at),
    board: { x: r3(p.at.x), y: r3(p.at.y) },
    w: r3(p.size.w),
    h: r3(p.size.h),
    rotation: norm360(flipAngle((p.rotation ?? 0) - (f.rotation ?? 0))),
    boardRotation: norm360(p.rotation ?? 0),
    layers: p.layers.map(layer),
    ...(p.drill ? { drill: r3(Math.min(p.drill.w, p.drill.h)) } : {}),
  }));
  const byLayer = new Map<string, BoardShape[]>();
  for (const g of f.graphics) if (g.shape.type !== "text") byLayer.set(g.layer, [...(byLayer.get(g.layer) ?? []), g.shape]);
  const outlines: OutlineGeometry[] = [...byLayer].map(([l, gs]) => {
    const board = gs.flatMap(boardPoints);
    return {
      layer: layer(l),
      count: gs.length,
      box: boxOf(board.map(back))!,
      boardBox: boxOf(board)!,
      items: gs.map((s) => {
        const p = boardPoints(s).map(back);
        return s.type === "segment" ? `line ${pt(p[0]!)}→${pt(p[1]!)}` : s.type === "circle" ? `circle at ${pt({ x: (p[0]!.x + p[1]!.x) / 2, y: (p[0]!.y + p[1]!.y) / 2 })} r ${fmt(s.radius)}` : s.type === "arc" ? `arc ${pt(p[0]!)} via ${pt(p[1]!)} to ${pt(p[2]!)}` : `polygon of ${p.length} points`;
      }),
    };
  });
  const crt = outlines.find((o) => o.layer === "F.CrtYd");
  return {
    ...(f.libId ? { libId: f.libId } : {}),
    name: f.libId?.split(":").pop() ?? f.refdes,
    ref: f.refdes,
    side: f.side,
    at: { x: r3(f.at.x), y: r3(f.at.y) },
    rotation: norm360(f.rotation ?? 0),
    pads,
    ...(crt ? { courtyard: crt.box, ...(crt.boardBox ? { boardCourtyard: crt.boardBox } : {}) } : {}),
    outlines: sortLayers(outlines),
  };
}

/** Geometry as text for the model (mm). `itemsPerLayer` caps each layer's drawing list. */
export function geometryText(g: FootprintGeometry, opts: { itemsPerLayer?: number } = {}): string {
  const max = opts.itemsPerLayer ?? 8;
  const head = g.ref
    ? `${g.ref}: ${g.libId ?? g.name}, at ${pt(g.at!)} mm on the board, rotated ${g.rotation}°, ${g.side} side.`
    : `${g.libId ?? g.name} (library footprint).`;
  const pads = g.pads.map((p) => {
    const where = p.board ? `board ${pt(p.board)}, footprint ${pt(p.fp)}` : `at ${pt(p.fp)}`;
    return `- pad ${p.number || "(unnumbered)"}${p.net !== undefined ? ` net ${p.net ?? "(none)"}` : ""}: ${p.kind} ${p.shape} ${fmt(p.w)} × ${fmt(p.h)}${p.rotation ? ` rotated ${p.rotation}°` : ""}${p.drill ? `, drill ${fmt(p.drill)}` : ""}, ${where}, layers ${p.layers.join(" ") || "(no copper)"}`;
  });
  const outl = g.outlines.map((o) => `- ${o.layer}: ${o.count} drawing${o.count === 1 ? "" : "s"}, ${boxText(o.box)}${o.boardBox ? `; on the board ${boxText(o.boardBox)}` : ""}${o.items.length ? `\n  ${o.items.slice(0, max).join("; ")}${o.items.length > max ? `; … ${o.items.length - max} more` : ""}` : ""}`);
  return [
    head,
    `Pads (${g.pads.length}), mm${g.ref ? "; footprint coordinates are the library's frame (top side)" : ""}:`,
    ...pads,
    g.courtyard ? `Courtyard: ${boxText(g.courtyard)}${g.boardCourtyard ? `; on the board ${boxText(g.boardCourtyard)}` : ""}.` : "No courtyard.",
    `Outlines by layer (footprint frame):`,
    ...(outl.length ? outl : ["- none"]),
  ].join("\n");
}

// ---------- Placed vs library ----------

export interface FootprintComparison {
  identical: boolean;
  /** What was compared (always said, so "identical" says what it covers). */
  checked: string[];
  differences: string[];
  /** On the bottom: which mirror matched. */
  mirror?: "y" | "x";
}

const near = (a: number, b: number, tol = 0.0015) => Math.abs(a - b) <= tol;
/** A pad's size and angle up to the pad's own symmetry: a 90° turn swaps w and h, 180° is the same pad. */
function padForm(w: number, h: number, rot: number): { w: number; h: number; rot: number } {
  let a = ((r3(rot) % 180) + 180) % 180;
  let W = w, H = h;
  if (near(a, 90, 0.01)) (a = 0), ([W, H] = [h, w]);
  if (near(W, H)) a = 0;
  return { w: W, h: H, rot: r3(a) };
}

/** Does the placed copper cover the library's: "*.Cu" is front and back. */
function sameCopper(lib: string[], placed: string[]): boolean {
  const want = new Set(lib.flatMap((l) => (l === "*.Cu" ? ["F.Cu", "B.Cu"] : l === "F&B.Cu" ? ["F.Cu", "B.Cu"] : [l])));
  const have = new Set(placed);
  return [...want].every((l) => have.has(l)) && [...have].filter((l) => l === "F.Cu" || l === "B.Cu").every((l) => want.has(l));
}

function compareOnce(lib: FootprintGeometry, placed: FootprintGeometry): string[] {
  const diffs: string[] = [];
  const key = (p: PadGeometry, i: number, all: PadGeometry[]) => `${p.number}#${all.slice(0, i).filter((q) => q.number === p.number).length}`;
  const libPads = new Map(lib.pads.map((p, i, a) => [key(p, i, a), p]));
  const placedPads = new Map(placed.pads.map((p, i, a) => [key(p, i, a), p]));
  for (const [k, lp] of libPads) {
    const pp = placedPads.get(k);
    const name = `pad ${lp.number || "(unnumbered)"}`;
    if (!pp) {
      diffs.push(`${name} is in the library but not on the board`);
      continue;
    }
    if (!near(lp.fp.x, pp.fp.x) || !near(lp.fp.y, pp.fp.y)) diffs.push(`${name} is at ${pt(pp.fp)} in the footprint, the library has ${pt(lp.fp)} (${fmt(Math.hypot(pp.fp.x - lp.fp.x, pp.fp.y - lp.fp.y))} mm off)`);
    const a = padForm(lp.w, lp.h, lp.rotation), b = padForm(pp.w, pp.h, pp.rotation);
    if (!near(a.w, b.w) || !near(a.h, b.h)) diffs.push(`${name} is ${fmt(pp.w)} × ${fmt(pp.h)} mm, the library's ${fmt(lp.w)} × ${fmt(lp.h)}`);
    else if (!near(a.rot, b.rot, 0.05)) diffs.push(`${name} is turned ${pp.rotation}° in the footprint, the library's ${lp.rotation}°`);
    if (lp.shape !== pp.shape) diffs.push(`${name} is ${pp.shape}, the library's ${lp.shape}`);
    if (lp.kind !== pp.kind) diffs.push(`${name} is ${pp.kind}, the library's ${lp.kind}`);
    if ((lp.drill ?? 0) !== (pp.drill ?? 0) && !near(lp.drill ?? 0, pp.drill ?? 0)) diffs.push(`${name} has drill ${fmt(pp.drill ?? 0)} mm, the library's ${fmt(lp.drill ?? 0)}`);
    if (lp.kind !== "npth" && !sameCopper(lp.layers, pp.layers)) diffs.push(`${name} is on ${pp.layers.join(" ")}, the library's ${lp.layers.join(" ")}`);
  }
  for (const [k, pp] of placedPads) if (!libPads.has(k)) diffs.push(`pad ${pp.number || "(unnumbered)"} at ${pt(pp.fp)} is on the board but not in the library`);
  const libOut = new Map(lib.outlines.map((o) => [o.layer, o]));
  const placedOut = new Map(placed.outlines.map((o) => [o.layer, o]));
  for (const [layer, lo] of libOut) {
    const po = placedOut.get(layer);
    if (!po) diffs.push(`${layer}: the library has ${lo.count} drawing${lo.count === 1 ? "" : "s"}, the board none`);
    else if (!near(lo.box.x0, po.box.x0, 0.01) || !near(lo.box.y0, po.box.y0, 0.01) || !near(lo.box.x1, po.box.x1, 0.01) || !near(lo.box.y1, po.box.y1, 0.01)) diffs.push(`${layer} spans ${boxText(po.box)}, the library's ${boxText(lo.box)}`);
  }
  for (const [layer, po] of placedOut) if (!libOut.has(layer)) diffs.push(`${layer}: ${po.count} drawing${po.count === 1 ? "" : "s"} on the board that the library doesn't have`);
  return diffs;
}

/**
 * Is a placed footprint its library's? Pads exactly (number, position in the footprint, size, angle,
 * shape, kind, drill, copper layers; 0.0015 mm) and each layer's drawings by the box they span (0.01 mm).
 */
export function comparePlacedFootprint(lib: Footprint, placed: BoardFootprint): FootprintComparison {
  const L = libraryGeometry(lib);
  const checked = [
    `${L.pads.length} pads: number, position in the footprint, size, angle, shape, SMD/THT, drill, copper layers`,
    `drawings on ${L.outlines.map((o) => o.layer).join(", ") || "no layers"}: the box each layer spans (not each line)`,
  ];
  const y = compareOnce(L, placedGeometry(placed, "y"));
  if (!y.length || placed.side !== "bottom") return { identical: !y.length, checked, differences: y, ...(placed.side === "bottom" ? { mirror: "y" as const } : {}) };
  const x = compareOnce(L, placedGeometry(placed, "x"));
  return x.length < y.length ? { identical: !x.length, checked, differences: x, mirror: "x" } : { identical: false, checked, differences: y, mirror: "y" };
}

/** The comparison in words. */
export function comparisonText(ref: string, libId: string, c: FootprintComparison, library = "the installed KiCad footprint library"): string {
  const flip = c.mirror ? ` (on the bottom side: compared as the library footprint flipped ${c.mirror === "y" ? "top/bottom" : "left/right"})` : "";
  const what = `Checked: ${c.checked.join("; ")}.`;
  if (c.identical) return `${ref}'s footprint is identical to ${libId} in ${library}${flip}.\n${what}`;
  return `${ref}'s footprint differs from ${libId} in ${library}${flip}: ${c.differences.length} difference${c.differences.length === 1 ? "" : "s"}.\n${c.differences.slice(0, 30).map((d) => `- ${d}`).join("\n")}${c.differences.length > 30 ? `\n- … ${c.differences.length - 30} more` : ""}\n${what}`;
}

// ---------- A pad relative to its part ----------

/** The part's body outline on the board: its fab drawing, else the courtyard, else the silkscreen (the box they span). */
export function bodyBox(f: BoardFootprint): { box: MmBox; layer: string } | undefined {
  const side = f.side === "bottom" ? "B" : "F";
  for (const l of [`${side}.Fab`, `${side}.CrtYd`, `${side}.SilkS`]) {
    const box = boxOf(f.graphics.filter((g) => g.layer === l && g.shape.type !== "text").flatMap((g) => boardPoints(g.shape)));
    if (box) return { box, layer: l };
  }
  return undefined;
}

/**
 * Where a pad is against its part's body ("J1.1 is at … it extends past the body outline
 * (F.Fab, 2.54 × 5.08 mm) by 1.64 mm on the left"), board directions as seen from the top, y down.
 */
export function padRelativeText(f: BoardFootprint, number: string): string | undefined {
  const pad = f.pads.find((p) => p.number === number);
  if (!pad) return undefined;
  const turned = Math.abs((((pad.rotation ?? 0) % 180) + 180) % 180 - 90) < 1;
  const w = turned ? pad.size.h : pad.size.w, h = turned ? pad.size.w : pad.size.h;
  const p = { x0: pad.at.x - w / 2, x1: pad.at.x + w / 2, y0: pad.at.y - h / 2, y1: pad.at.y + h / 2 };
  const body = bodyBox(f);
  const name = `${f.refdes}.${number}`;
  const at = `at ${pt(pad.at)} mm, ${fmt(pad.size.w)} × ${fmt(pad.size.h)} ${pad.kind} ${pad.shape}${pad.net ? `, net ${pad.net}` : ""}`;
  if (!body) return `${name} is ${at}; ${f.refdes} has no body outline to compare with.`;
  const b = body.box;
  const out: string[] = [];
  if (p.x0 < b.x0 - 0.005) out.push(`${fmt(b.x0 - p.x0)} mm on the left`);
  if (p.x1 > b.x1 + 0.005) out.push(`${fmt(p.x1 - b.x1)} mm on the right`);
  if (p.y0 < b.y0 - 0.005) out.push(`${fmt(b.y0 - p.y0)} mm at the top`);
  if (p.y1 > b.y1 + 0.005) out.push(`${fmt(p.y1 - b.y1)} mm at the bottom`);
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const sideWord = [pad.at.y < cy - 0.05 ? "upper" : pad.at.y > cy + 0.05 ? "lower" : "", pad.at.x < cx - 0.05 ? "left" : pad.at.x > cx + 0.05 ? "right" : ""].filter(Boolean).join(" ") || "middle";
  const outline = `the body outline (${body.layer}, ${fmt(b.x1 - b.x0)} × ${fmt(b.y1 - b.y0)} mm)`;
  return `${name} is ${at}, on the ${sideWord} of ${f.refdes}; ${out.length ? `it extends past ${outline} by ${out.join(" and ")}` : `it is inside ${outline}`}.`;
}

// ---------- Shape summary ----------

export interface FootprintShape {
  /** Signal pads (numbered copper, mounting pads apart). */
  pads: number;
  mounting: number;
  mount: "SMD" | "THT" | "SMD + THT" | "other";
  /** "in line", "staggered left/right", "two rows (left/right)", "four sides", "grid 4 × 4", "single pad", "irregular". */
  arrangement: string;
  /** Centre-to-centre along the row, mm. */
  pitch?: number;
  /** Size of the fab drawing (the body, and pins where the library draws them), else the courtyard, mm. */
  body?: { w: number; h: number; from: string };
  /** Things a person might not expect. */
  notes: string[];
}

const MOUNTING = /^(MP|SH|SHIELD|MH|NC)?$/i;

function clusters(vs: number[], tol = 0.05): number[] {
  const s = [...vs].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of s) if (!out.length || v - out.at(-1)! > tol) out.push(v);
  return out;
}
const median = (vs: number[]) => {
  const s = [...vs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)]! : 0;
};
const gaps = (vs: number[]) => vs.slice(1).map((v, i) => v - vs[i]!);
const byNumber = (a: FootprintPad, b: FootprintPad) => a.number.localeCompare(b.number, undefined, { numeric: true });

export function footprintShape(fp: Footprint, libId?: string): FootprintShape {
  const copper = fp.pads.filter((p) => p.copper && p.type !== "np_thru_hole");
  const signal = copper.filter((p) => !MOUNTING.test(p.number));
  // One signal per number (a pad number used twice is one pin with two copper pieces): its first pad.
  const seen = new Set<string>();
  const pins = signal.filter((p) => !seen.has(p.number) && !!seen.add(p.number)).sort(byNumber);
  const mounting = copper.length - signal.length + fp.pads.filter((p) => p.type === "np_thru_hole").length;
  const smd = fp.attr.includes("smd") || (copper.length > 0 && copper.every((p) => p.type === "smd"));
  const tht = fp.attr.includes("through_hole") || copper.some((p) => p.type === "thru_hole");
  const mount = smd && tht ? (fp.attr.includes("smd") ? "SMD" : "SMD + THT") : smd ? "SMD" : tht ? "THT" : "other";
  const notes: string[] = [];
  const name = libId?.split(":").pop() ?? fp.name;

  let arrangement = "irregular";
  let pitch: number | undefined;
  const xs = clusters(pins.map((p) => p.x)), ys = clusters(pins.map((p) => p.y));
  const n = pins.length;
  if (n === 0) arrangement = "no signal pads";
  else if (n === 1) arrangement = "single pad";
  else if (ys.length === 1 || xs.length === 1) {
    const horiz = ys.length === 1;
    arrangement = `in line (${horiz ? "left to right" : "top to bottom"})`;
    pitch = median(gaps(horiz ? xs : ys));
  } else if (xs.length === 2 && ys.length === n || ys.length === 2 && xs.length === n) {
    // Two columns, one pad per row, alternating: staggered (KiCad's SMD 1xN headers).
    const lr = xs.length === 2;
    const col = (p: FootprintPad) => (lr ? (Math.abs(p.x - xs[0]!) < 0.05 ? 0 : 1) : Math.abs(p.y - ys[0]!) < 0.05 ? 0 : 1);
    const along = pins.map((p) => (lr ? p.y : p.x));
    const alternating = pins.every((p, i) => i === 0 || col(p) !== col(pins[i - 1]!));
    const monotone = gaps(along).every((g) => g > 0) || gaps(along).every((g) => g < 0);
    if (alternating && monotone) {
      arrangement = `staggered ${lr ? "left/right" : "top/bottom"} (pads alternate sides, pin 1 on the ${lr ? (col(pins[0]!) === 0 ? "left" : "right") : col(pins[0]!) === 0 ? "top" : "bottom"})`;
      pitch = median(gaps(clusters(along)));
      notes.push(`staggered pads: they alternate ${lr ? "left and right" : "top and bottom"} instead of sitting in one line`);
    } else {
      arrangement = n === 2 ? "2 pads, diagonal" : "irregular";
    }
  } else if (xs.length === 2 || ys.length === 2) {
    const lr = xs.length === 2;
    const rows = lr ? ys : xs;
    arrangement = `two rows (${lr ? "left/right" : "top/bottom"}) of ${Math.ceil(n / 2)}`;
    pitch = median(gaps(rows));
  } else {
    const minX = xs[0]!, maxX = xs.at(-1)!, minY = ys[0]!, maxY = ys.at(-1)!;
    const edge = (p: FootprintPad) => Math.abs(p.x - minX) < 0.05 || Math.abs(p.x - maxX) < 0.05 || Math.abs(p.y - minY) < 0.05 || Math.abs(p.y - maxY) < 0.05;
    const inside = pins.filter((p) => !edge(p));
    const sides = [pins.some((p) => Math.abs(p.x - minX) < 0.05), pins.some((p) => Math.abs(p.x - maxX) < 0.05), pins.some((p) => Math.abs(p.y - minY) < 0.05), pins.some((p) => Math.abs(p.y - maxY) < 0.05)];
    if (sides.every(Boolean) && inside.length <= 1 && xs.length * ys.length > n) {
      arrangement = `four sides${inside.length ? ", with a centre pad" : ""}`;
      pitch = median(gaps(clusters(pins.filter((p) => Math.abs(p.y - minY) < 0.05).map((p) => p.x))));
      if (inside.length) notes.push(`centre (exposed) pad ${inside[0]!.number}, ${fmt(inside[0]!.w)} × ${fmt(inside[0]!.h)} mm`);
    } else if (xs.length * ys.length === n) {
      arrangement = `grid ${ys.length} × ${xs.length}`;
      pitch = median(gaps(xs));
    }
  }
  if (pitch !== undefined) pitch = r3(pitch);

  // Body: the fab drawing's box, else the courtyard.
  const fab = fp.graphics.filter((g) => g.layer === "F.Fab");
  const fabBox = boxOf(fab.flatMap(libPoints));
  const body = fabBox ? { w: r3(fabBox.x1 - fabBox.x0), h: r3(fabBox.y1 - fabBox.y0), from: "F.Fab" } : { w: r3(fp.bounds.x1 - fp.bounds.x0), h: r3(fp.bounds.y1 - fp.bounds.y0), from: "courtyard" };

  const pin1 = /_Pin1(Left|Right)\b/i.exec(name);
  if (pin1) notes.unshift(`unusual variant (Pin1${pin1[1]}): pin 1 is on the ${pin1[1]!.toLowerCase()} side of a staggered SMD header`);
  if (/Horizontal/.test(name) && /^Connector/i.test(libId ?? "")) notes.push("horizontal (right-angle): it plugs in parallel to the board");
  const odd = pins.filter((p) => Math.abs(((p.angle % 90) + 90) % 90) > 0.01 && Math.abs(((p.angle % 90) + 90) % 90 - 90) > 0.01);
  if (odd.length) notes.push(`${odd.length} pad${odd.length === 1 ? " is" : "s are"} at an angle (${odd[0]!.angle}°)`);
  if (mounting) notes.push(`${mounting} mounting pad${mounting === 1 ? "" : "s"}/hole${mounting === 1 ? "" : "s"} besides the pins`);
  return { pads: pins.length, mounting, mount, arrangement, ...(pitch !== undefined && pitch > 0 ? { pitch } : {}), body, notes };
}

/** "2 pads, staggered left/right (…), 2.54 mm pitch, fab outline 5.08 × 5.08 mm, SMD. Note: …" */
export function shapeSummary(s: FootprintShape): string {
  const main = [
    `${s.pads} pad${s.pads === 1 ? "" : "s"}${s.arrangement.startsWith("single") || s.arrangement.startsWith("no ") ? "" : `, ${s.arrangement}`}`,
    s.pitch !== undefined ? `${fmt(s.pitch)} mm ${s.pads === 2 && s.arrangement.startsWith("in line") ? "apart" : "pitch"}` : "",
    s.body ? `${s.body.from === "courtyard" ? "courtyard" : "fab outline"} ${fmt(s.body.w)} × ${fmt(s.body.h)} mm` : "",
    s.mount,
  ].filter(Boolean).join(", ");
  return `${main}.${s.notes.length ? ` Note: ${s.notes.join("; ")}.` : ""}`;
}

/**
 * The common choice next to an unusual variant (FITTED to KiCad 9's library names): a Pin1Left/Right
 * SMD header → the plain through-hole header of the same size; staggered SMD headers have no in-line
 * SMD 1×N twin in KiCad's library, so a JST-PH SMD is the other usual pick for a small connector.
 */
export function commonAlternatives(libId: string): string[] {
  const m = /^([^:]+):(PinHeader|PinSocket)_1x(\d+)_P([\d.]+)mm_Vertical_SMD_Pin1(Left|Right)$/.exec(libId);
  if (m) {
    const n = Number(m[3]);
    const alt = [`${m[1]}:${m[2]}_1x${m[3]}_P${m[4]}mm_Vertical`];
    if (n >= 2 && n <= 16) alt.push(`Connector_JST:JST_PH_S${n}B-PH-SM4-TB_1x${m[3]}-1MP_P2.00mm_Horizontal`);
    return alt;
  }
  return [];
}

/**
 * A placed footprint back in its own frame as a library footprint (top side, as the library view
 * draws one), for the picture: pads, drawings (texts left out) and the courtyard box.
 */
export function placedAsFootprint(f: BoardFootprint): Footprint {
  const back = toFootprintFrame(f, "y");
  const layer = (l: string) => (f.side === "bottom" ? otherSide(l) : l);
  const angle = (a: number) => norm360(f.side === "bottom" ? -(a - (f.rotation ?? 0)) : a - (f.rotation ?? 0));
  const pads: FootprintPad[] = f.pads.map((p) => {
    const at = back(p.at);
    const layers = p.layers.map(layer);
    return {
      number: p.number,
      type: p.kind === "tht" ? "thru_hole" : p.kind === "npth" ? "np_thru_hole" : p.kind === "connector" ? "connect" : "smd",
      shape: p.shape,
      x: at.x,
      y: at.y,
      w: p.size.w,
      h: p.size.h,
      angle: angle(p.rotation ?? 0),
      layers,
      drill: p.drill ? Math.min(p.drill.w, p.drill.h) : 0,
      copper: layers.some(isCopper) && p.kind !== "npth",
    };
  });
  const graphics: FootprintGraphic[] = [];
  for (const g of f.graphics) {
    const l = layer(g.layer), s = g.shape;
    if (s.type === "segment") graphics.push({ kind: "line", layer: l, width: s.width, a: back(s.a), b: back(s.b) });
    else if (s.type === "arc") graphics.push({ kind: "arc", layer: l, width: s.width, start: back(s.start), mid: back(s.mid), end: back(s.end) });
    else if (s.type === "circle") graphics.push({ kind: "circle", layer: l, width: s.width, c: back(s.center), r: s.radius, fill: !!s.filled });
    else if (s.type === "polygon") graphics.push({ kind: "poly", layer: l, width: s.width ?? 0, pts: s.points.map(back), fill: !!s.filled });
  }
  const crt = boxOf(graphics.filter((g) => g.layer === "F.CrtYd").flatMap(libPoints)) ?? boxOf([...graphics.flatMap(libPoints), ...pads.map((p) => ({ x: p.x, y: p.y }))]) ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
  return { name: f.libId?.split(":").pop() ?? f.refdes, description: "", tags: "", attr: f.mount === "smd" ? ["smd"] : f.mount === "tht" ? ["through_hole"] : [], pads, graphics, bounds: crt };
}
