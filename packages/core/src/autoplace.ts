/**
 * Field auto-placement (D0048): where Reference, Value and other visible
 * fields go beside a part, re-run after rotating or mirroring it. Ported
 * from KiCad 9.0.8 eeschema/autoplace_fields.cpp (AUTOPLACER::DoAutoplace,
 * the AUTOPLACE_AUTO algorithm KiCad uses on rotate/mirror, with its default
 * settings: allow_rejustify and align_to_grid on). Reimplemented, not copied.
 *
 * FITTED: KiCad measures text with its stroke font; Zhinü estimates text
 * boxes (the same estimate the renderer uses), and a pin's box is its line
 * without the pin name/number text.
 *
 * Zhinü's own generic parts aren't KiCad's, so they don't follow its spacing: their texts are stacked and snapped on
 * half the grid (25 mil), which brings them close to the part and to each other (D0584).
 */
import { shownText } from "./shown-texts.ts";
import { applyTransform, symbolTransform, type Transform } from "./geometry.ts";
import { GENERIC_KICAD_LIB } from "./library.ts";
import type { LibSymbol, Point, SymbolInstance, TextStyle } from "./model.ts";

const MIL = 0.0254;
const HPADDING = 25 * MIL;
const VPADDING = 15 * MIL;
const KICAD_GRID = 50 * MIL;

/** Zhinü's text-size estimate (same as render's textWidth). FITTED. */
const textW = (text: string, size: number) => text.length * size * 0.72;
/** Text box height: the glyphs plus pen width; anything over one size rounds up a grid step. FITTED. */
const textH = (size: number) => size * 1.2;

/** KiCad's round_n on integer IU (C++ division truncates toward zero). */
function roundN(value: number, n: number, up: boolean): number {
  const q = value / n;
  if (Math.abs(q - Math.round(q)) < 1e-6) return value;
  return n * (Math.trunc(q) + (up ? 1 : 0));
}

export type FieldSide = { x: number; y: number };
const RIGHT: FieldSide = { x: 1, y: 0 }, TOP: FieldSide = { x: 0, y: -1 }, LEFT: FieldSide = { x: -1, y: 0 }, BOTTOM: FieldSide = { x: 0, y: 1 };
/** The sides a text can be put on, in the order they are tried when the usual one is taken (D0584). */
export const FIELD_SIDES: readonly FieldSide[] = [RIGHT, LEFT, TOP, BOTTOM];
const same = (a: FieldSide, b: FieldSide) => a.x === b.x && a.y === b.y;
interface SideAndPins {
  side: FieldSide;
  pins: number;
}
interface Box {
  min: Point;
  max: Point;
}
const grow = (b: Box | undefined, p: Point): Box => (b ? { min: { x: Math.min(b.min.x, p.x), y: Math.min(b.min.y, p.y) }, max: { x: Math.max(b.max.x, p.x), y: Math.max(b.max.y, p.y) } } : { min: { ...p }, max: { ...p } });

/** Sheet-space (y down) direction of a library vector. */
const dirOf = (t: Transform, v: Point): Point => {
  const p = applyTransform({ x: 0, y: 0 }, t, v);
  return { x: Math.round(p.x), y: Math.round(p.y) };
};

/** The side of the symbol a pin is on (AUTOPLACER::getPinSide + SCH_PIN::PinDrawOrient). */
function pinSide(t: Transform, angle: number): FieldSide {
  const a = (angle * Math.PI) / 180;
  // The pin runs from its connection point towards the body.
  const d = dirOf(t, { x: Math.round(Math.cos(a)), y: Math.round(Math.sin(a)) });
  if (d.x > 0) return LEFT;
  if (d.x < 0) return RIGHT;
  return d.y < 0 ? BOTTOM : TOP;
}

/**
 * The stored justification that shows as `want` on screen for this
 * orientation (KiCad's justifyField with IsHorizJustifyFlipped). Matches how
 * render's fieldPrim draws a field.
 */
function storedH(want: TextStyle["h"], angle: number, t: Transform, w: number): TextStyle["h"] {
  for (const h of ["left", "center", "right"] as const) {
    const x0 = h === "left" ? 0 : h === "right" ? -w : -w / 2;
    const vertical = Math.round(angle) % 180 !== 0;
    const xs = [x0, x0 + w].map((x) => (vertical ? { x: 0, y: -x } : { x, y: 0 })).map((c) => t.x1 * c.x - t.y1 * c.y);
    const lo = Math.min(...xs), hi = Math.max(...xs);
    const shown = Math.abs(lo) < 1e-9 && hi > 1e-9 ? "left" : Math.abs(hi) < 1e-9 && lo < -1e-9 ? "right" : "center";
    if (shown === want || (w === 0 && h === want)) return h;
  }
  return want;
}

/**
 * New positions and styles for a placed symbol's visible fields. Hidden and
 * empty fields are left alone. With `only`, that side and no other: undefined when a pin is there.
 */
export function autoplaceFields(lib: LibSymbol, s: SymbolInstance): SymbolInstance["fieldStyles"];
export function autoplaceFields(lib: LibSymbol, s: SymbolInstance, only: FieldSide | undefined): SymbolInstance["fieldStyles"] | undefined;
export function autoplaceFields(lib: LibSymbol, s: SymbolInstance, only?: FieldSide): SymbolInstance["fieldStyles"] | undefined {
  const GRID = lib.libId.startsWith(`${GENERIC_KICAD_LIB}:`) ? KICAD_GRID / 2 : KICAD_GRID;
  const t = symbolTransform(s.rotation, s.mirror);
  const order = ["Reference", "Value", ...Object.keys(s.fieldStyles).filter((n) => n !== "Reference" && n !== "Value")];
  const fields = order.filter((n) => s.fieldStyles[n] && !s.fieldStyles[n]!.style.hidden && s.fields[n]);
  const out: SymbolInstance["fieldStyles"] = JSON.parse(JSON.stringify(s.fieldStyles));
  if (!fields.length) return out;

  const inUnit = (u: number) => u === 0 || u === s.unit;
  const P = (p: Point) => applyTransform(s.at, t, p);
  // GetBodyBoundingBox: the drawing without pins.
  let body: Box | undefined;
  for (const g of lib.graphics) {
    if (!inUnit(g.unit) || (g.bodyStyle !== 0 && g.bodyStyle !== s.bodyStyle)) continue;
    const pts = g.kind === "circle" ? [{ x: g.center.x - g.radius, y: g.center.y - g.radius }, { x: g.center.x + g.radius, y: g.center.y + g.radius }] : g.kind === "rect" ? [g.a, g.b] : g.kind === "arc" ? [g.start, g.mid, g.end] : g.kind === "text" ? [g.at] : g.pts;
    // EDA_SHAPE::getBoundingBox inflates each shape by half its line width.
    const pen = Math.max(0, g.width) / 2;
    for (const p of pts) for (const [dx, dy] of [[-pen, -pen], [pen, pen]] as const) body = grow(body, P({ x: p.x + dx, y: p.y + dy }));
  }
  // LIB_SYMBOL::GetBodyBoundingBox also takes in each visible pin's root (its end at the body).
  for (const p of lib.pins) {
    if (!inUnit(p.unit) || (p.bodyStyle !== 0 && p.bodyStyle !== s.bodyStyle) || p.hidden) continue;
    const a = (p.angle * Math.PI) / 180;
    body = grow(body, P({ x: p.at.x + Math.round(Math.cos(a)) * p.length, y: p.at.y + Math.round(Math.sin(a)) * p.length }));
  }
  body ??= { min: { ...s.at }, max: { ...s.at } };

  const powerSymbol = lib.power !== "none";
  const pins = lib.pins.filter((p) => inUnit(p.unit) && (p.bodyStyle === 0 || p.bodyStyle === s.bodyStyle) && (!p.hidden || powerSymbol));
  const pinsOn = (side: FieldSide) => pins.filter((p) => same(pinSide(t, p.angle), side)).length;
  const pinsBox = (side: FieldSide) => {
    let b: Box | undefined;
    for (const p of pins) {
      if (!same(pinSide(t, p.angle), side)) continue;
      const a = (p.angle * Math.PI) / 180;
      b = grow(grow(b, P(p.at)), P({ x: p.at.x + Math.cos(a) * p.length, y: p.at.y + Math.sin(a) * p.length }));
    }
    return b!;
  };

  // computeFBoxSize (dynamic, aligned to grid): the stored angle makes each field read horizontally.
  const angle = t.y1 !== 0 ? 90 : 0;
  const size = (n: string) => s.fieldStyles[n]!.style.size;
  const fw = Math.max(...fields.map((n) => textW(shownText(n, s.fields[n]!), size(n))));
  const fh = fields.reduce((sum, n) => sum + roundN(textH(size(n)), GRID, true), 0);

  // getPreferredSides
  let sides: SideAndPins[] = [RIGHT, TOP, LEFT, BOTTOM].map((side) => ({ side, pins: pinsOn(side) }));
  const swap = (i: number, j: number) => ([sides[i], sides[j]] = [sides[j]!, sides[i]!]);
  const w = body.max.x - body.min.x, h = body.max.y - body.min.y;
  if (powerSymbol) {
    if (s.rotation === 0) swap(0, 1), swap(1, 3);
    else if (s.rotation === 90) swap(0, 2), swap(1, 2);
    else if (s.rotation === 180) swap(0, 3);
    else swap(1, 2);
  } else {
    if (s.mirror === "x" && (s.rotation === 0 || s.rotation === 180)) swap(0, 2);
    if (h > 0 && w / h > 3) swap(0, 1), swap(1, 3);
  }
  // chooseSideForFields (no collision avoidance in AUTOPLACE_AUTO)
  sides = sides.reverse();
  let chosen: SideAndPins | undefined = [...sides].reverse().find((x) => x.pins === 0);
  if (!chosen) {
    chosen = { side: RIGHT, pins: Infinity };
    for (const x of sides) if (x.pins <= chosen.pins) chosen = { ...x };
  }
  if (only) {
    if (pinsOn(only)) return undefined;
    chosen = { side: only, pins: 0 };
  }
  const side = chosen.side;

  // fieldBoxPlacement
  const cx = (body.min.x + body.max.x) / 2, cy = (body.min.y + body.max.y) / 2;
  let offX = (w + fw) / 2, offY = (h + fh) / 2;
  if (side.x !== 0) offX += HPADDING;
  else offY += VPADDING;
  let x = cx + side.x * offX - fw / 2;
  let y = cy + side.y * offY - fh / 2;
  if (chosen.pins > 0) {
    const pb = pinsBox(side);
    if (side.y !== 0) x = pb.max.x + HPADDING * 2;
    else y = pb.min.y - (fh + VPADDING * 2);
  }

  // DoAutoplace: justify each field, stack them top to bottom, snap to the 50 mil grid.
  const want: TextStyle["h"] = chosen.pins > 0 ? (side.y !== 0 ? "left" : "center") : side.x > 0 ? "left" : side.x < 0 ? "right" : "center";
  let lastY = y;
  for (const n of fields) {
    const st = out[n]!.style;
    const th = textH(st.size);
    const padding = roundN(th, GRID, true) - th;
    let px = want === "left" ? x : want === "right" ? x + fw : x + fw / 2;
    // KiCad halves padding and height separately in integer units (0.0001 mm),
    // so an odd text height ends up 1 unit short of the slot's middle. FITTED:
    // KiCad's text heights are odd (demo fields placed on top match only so).
    let py = lastY + padding / 2 + th / 2 - 0.0001;
    lastY += padding + th;
    if (side.x !== 0) px = roundN(px, GRID, side.x >= 0);
    if (side.y !== 0) py = roundN(py, GRID, side.y >= 0);
    const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
    out[n] = { at: { x: r4(px), y: r4(py) }, style: { ...st, angle, h: storedH(want, angle, t, textW(shownText(n, s.fields[n]!), st.size)), v: "center" } };
  }
  return out;
}
