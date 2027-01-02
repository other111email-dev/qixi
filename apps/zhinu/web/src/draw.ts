/** Draws a scene onto a 2D canvas. Pure drawing: no state, no design logic. */
import type { PlanStats, Prim, Scene, Theme } from "@zhinu/render";
import { allInside, clipPolygon, clipPolyline, clipRect, flattenBezier, linePx, lodPlan, type Rect, textWidth, visibleArc, ZOOM } from "@zhinu/render";

export interface View {
  /** Pixels per millimetre (CSS pixels). */
  scale: number;
  /** Screen position (CSS px) of sheet origin. */
  ox: number;
  oy: number;
}

export const FONT = '"DejaVu Sans", "Noto Sans", Arial, sans-serif';

export interface Highlight {
  /** Object ids to emphasise (selection / hover). */
  ids: Set<string>;
  color: string;
}

/**
 * Colours for highlighted things (overlays, walkthrough steps): the object's own
 * lines and text are drawn in this colour instead of adding boxes on top.
 * Keys: object id (part, wire, label), "id|pin" (one pin), "pt:x,y" (junction). Inside an exploded
 * sub-sheet (D0081) the same keys are prefixed with that instance's path: "<path>|id", "<path>|id|pin",
 * "<path>|pt:x,y" (x,y in the sub-sheet's own coordinates), so a net lights up only where it really is.
 */
export type Tint = Map<string, string>;

/**
 * A tint drawn thick (the person's marks, D0518: "thick highlights" so they stand out on a busy sheet): the colour with
 * this prefix; `tintOf` gives the colour back without it.
 */
const THICK = "thick:";
export const thickTint = (color: string): string => THICK + color;

function tintOf(p: Prim, tint?: Tint): string | undefined {
  const raw = tintRaw(p, tint);
  return raw?.startsWith(THICK) ? raw.slice(THICK.length) : raw;
}

function tintRaw(p: Prim, tint?: Tint): string | undefined {
  if (!tint) return undefined;
  if (p.inner) {
    const r = p.inner.ref, at = `${p.inner.path}|`;
    const own = !r ? undefined : r.kind === "junction" ? tint.get(`${at}pt:${r.id}`) : (r.pin !== undefined ? tint.get(`${at}${r.id}|${r.pin}`) : undefined) ?? tint.get(`${at}${r.id}`);
    // A tinted box (e.g. a pending change to it) still tints everything drawn in it.
    return own ?? (p.ref ? tint.get(p.ref.id) : undefined);
  }
  if (p.ref) return (p.ref.pin !== undefined ? tint.get(`${p.ref.id}|${p.ref.pin}`) : undefined) ?? tint.get(p.ref.id);
  if (p.t === "circle" && p.role === "junction") return tint.get(`pt:${p.c.x},${p.c.y}`);
  return undefined;
}

function strokeFor(p: Prim, th: Theme, hl?: Highlight, tint?: Tint): string {
  if (hl && p.ref && hl.ids.has(p.ref.id)) return hl.color;
  return tintOf(p, tint) ?? th[p.role];
}

/**
 * How much to draw (D0149). With a viewport, only what is visible and big enough to see is drawn,
 * fading details in and out (`lodPlan` in @zhinu/render). Without one (ghosts, small previews,
 * exports and printing) everything is drawn.
 */
export interface DrawDetail {
  w: number;
  h: number;
  dpr?: number;
  /** Fills in what was drawn (frame-time readout, tests). */
  stats?: PlanStats;
}

export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene, view: View, th: Theme, hl?: Highlight, tint?: Tint, detail?: DrawDetail): void {
  const { scale, ox, oy } = view;
  const X = (x: number) => x * scale + ox;
  const Y = (y: number) => y * scale + oy;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (!detail) {
    for (const p of scene.prims) drawPrim(ctx, p, view, th, hl, tint, 1);
    return;
  }
  // Highlights, selection and tints always show, as a marker when too small to see.
  const marked = [...(tint?.keys() ?? []), ...(hl?.ids ?? [])];
  const plan = lodPlan(scene, { ...view, w: detail.w, h: detail.h, dpr: detail.dpr ?? 1 }, { marked, ...(detail.stats ? { stats: detail.stats } : {}) });
  // Zoomed far in, lines can end ~1e12 px off screen, where the canvas misdraws: clip them (D0159).
  const clip = clipRect(detail.w, detail.h);
  for (const it of plan) {
    if (it.t === "prim") {
      drawPrim(ctx, it.p, view, th, hl, tint, it.a, clip);
      continue;
    }
    const p0 = it.g.prims[0]!;
    const color = it.t === "marker" ? (tintOf(p0, tint) ?? hl?.color ?? th.body) : strokeFor({ ...p0, role: it.role }, th, hl, tint);
    ctx.globalAlpha = it.t === "marker" ? 1 : it.a;
    if (it.t === "box") {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      const a = { x: X(it.box.min.x), y: Y(it.box.min.y) }, b = { x: X(it.box.max.x), y: Y(it.box.max.y) };
      path(ctx, [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], true, clip);
      ctx.stroke();
    } else if (it.t === "dot") {
      ctx.fillStyle = color;
      ctx.fillRect(X(it.c.x) - it.px, Y(it.c.y) - it.px, it.px * 2, it.px * 2);
    } else {
      // A ring in the highlight colour: what is pointed at, though too small to draw.
      ctx.beginPath();
      ctx.arc(X(it.c.x), Y(it.c.y), it.px, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(X(it.c.x), Y(it.c.y), 1.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

/**
 * A polyline (screen px) as the current path: as is when it lies within `clip`, else clipped to it
 * (D0159) — open runs for strokes, or the clipped polygon when it will be filled.
 */
function path(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], closed: boolean, clip: Rect | undefined, fill = false) {
  ctx.beginPath();
  if (!clip || allInside(pts, clip)) {
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (closed) ctx.closePath();
    return;
  }
  if (fill) {
    const poly = clipPolygon(pts, clip);
    poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (poly.length) ctx.closePath();
    return;
  }
  for (const run of clipPolyline(pts, clip, closed)) run.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
}

/** Fill (when asked) then stroke a polyline, clipped as `path` says. */
function strokeFill(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], closed: boolean, clip: Rect | undefined, fill: string | undefined, stroke: string, width: number) {
  if (fill) {
    path(ctx, pts, closed, clip, true);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  path(ctx, pts, closed, clip);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** One primitive at opacity `a`; `clip` (screen px) when drawing a view, none for exports and ghosts. */
function drawPrim(ctx: CanvasRenderingContext2D, p: Prim, view: View, th: Theme, hl: Highlight | undefined, tint: Tint | undefined, a: number, clip?: Rect): void {
  const { scale, ox, oy } = view;
  const X = (x: number) => x * scale + ox;
  const Y = (y: number) => y * scale + oy;
  const S = (q: { x: number; y: number }) => ({ x: X(q.x), y: Y(q.y) });
  // Between 1 px and a few px, at any zoom (D0159).
  const W0 = (w: number) => linePx(w, scale);
  const color = strokeFor(p, th, hl, tint);
  // Highlighted lines are a little bolder, so the colour reads at any zoom.
  // The person's marks (D0518) are thicker still: three times, at least 4 px.
  const raw = tintRaw(p, tint);
  const W = raw?.startsWith(THICK) ? (w: number) => Math.max(W0(w) * 3, 4) : raw ? (w: number) => Math.max(W0(w) * 1.8, 2) : W0;
  ctx.globalAlpha = a;
  switch (p.t) {
    case "line": {
      if (p.pts.length < 2) break;
      strokeFill(ctx, p.pts.map(S), !!p.closed, clip, p.fillColor ?? (p.fill ? th[p.fill] : undefined), color, W(p.width));
      break;
    }
    case "circle": {
      const r = Math.max(p.r * scale, 0.5);
      const fill = p.fillColor ?? (p.fill ? (p.fill === "junction" ? (tintOf(p, tint) ?? th.junctionFill) : th[p.fill]) : undefined);
      if (clip && r > ZOOM.bigArcPx) {
        // Far bigger than the screen: only the part near it, as a polygon (D0159).
        const c = S(p.c);
        const pts = visibleArc(c, r, 0, Math.PI * 2, false, clip);
        const inside = Math.hypot((clip.x0 + clip.x1) / 2 - c.x, (clip.y0 + clip.y1) / 2 - c.y) < r;
        if (fill && (pts.length || inside)) {
          // The centre's side of the visible arc is inside the circle; with no arc near, the whole view is.
          path(ctx, pts.length ? [...pts, c] : [{ x: clip.x0, y: clip.y0 }, { x: clip.x1, y: clip.y0 }, { x: clip.x1, y: clip.y1 }, { x: clip.x0, y: clip.y1 }], true, clip, true);
          ctx.fillStyle = fill;
          ctx.fill();
        }
        if (p.width > 0 && pts.length) strokeFill(ctx, pts, false, clip, undefined, color, W(p.width));
        break;
      }
      ctx.beginPath();
      ctx.arc(X(p.c.x), Y(p.c.y), r, 0, Math.PI * 2);
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (p.width > 0) {
        ctx.strokeStyle = color;
        ctx.lineWidth = W(p.width);
        ctx.stroke();
      }
      break;
    }
    case "arc": {
      if (clip && p.r * scale > ZOOM.bigArcPx) {
        const pts = visibleArc(S(p.c), p.r * scale, p.a0, p.a1, !!p.ccw, clip);
        if (pts.length) strokeFill(ctx, pts, false, clip, undefined, color, W(p.width));
        break;
      }
      ctx.beginPath();
      ctx.arc(X(p.c.x), Y(p.c.y), p.r * scale, p.a0, p.a1, p.ccw);
      ctx.strokeStyle = color;
      ctx.lineWidth = W(p.width);
      ctx.stroke();
      break;
    }
    case "bezier": {
      const [a0, b, c, d] = p.pts;
      if (!a0 || !b || !c || !d) break;
      const q = [S(a0), S(b), S(c), S(d)] as const;
      if (clip && !allInside(q, clip)) {
        strokeFill(ctx, flattenBezier(...q), false, clip, p.fillColor ?? (p.fill ? th[p.fill] : undefined), color, W(p.width));
        break;
      }
      ctx.beginPath();
      ctx.moveTo(q[0].x, q[0].y);
      ctx.bezierCurveTo(q[1].x, q[1].y, q[2].x, q[2].y, q[3].x, q[3].y);
      if (p.fill) {
        ctx.fillStyle = p.fillColor ?? th[p.fill];
        ctx.fill();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = W(p.width);
      ctx.stroke();
      break;
    }
    case "text": {
      const px = p.size * scale;
      if (px < 3) break; // too small to read (the plan drops unreadable text earlier; this guards ghosts)
      // Letters taller than the whole view can't be read either, and huge font sizes misdraw (D0159).
      if (clip && px > 2 * Math.max(clip.x1 - clip.x0, clip.y1 - clip.y0)) break;
      ctx.save();
      ctx.translate(X(p.at.x), Y(p.at.y));
      if (p.angle === 90) ctx.rotate(-Math.PI / 2);
      ctx.font = `${p.italic ? "italic " : ""}${p.bold ? "bold " : ""}${px}px ${FONT}`;
      ctx.fillStyle = color;
      ctx.textAlign = p.h === "left" ? "left" : p.h === "right" ? "right" : "center";
      ctx.textBaseline = p.v === "top" ? "top" : p.v === "bottom" ? "alphabetic" : "middle";
      // Squeeze to the width KiCad's stroke font would use, so long values don't overrun.
      const natural = ctx.measureText(p.text).width;
      const target = textWidth(p.text, p.size) * scale;
      if (natural > target * 1.05) ctx.scale(target / natural, 1);
      ctx.fillText(p.text, 0, 0);
      ctx.restore();
      break;
    }
  }
  ctx.globalAlpha = 1;
}

/** Bounding box (sheet mm) of everything belonging to each object id. */
export function objectBoxes(scene: Scene): Map<string, { min: { x: number; y: number }; max: { x: number; y: number }; kind: string; pin?: string }> {
  const boxes = new Map<string, { min: { x: number; y: number }; max: { x: number; y: number }; kind: string }>();
  const grow = (id: string, kind: string, x: number, y: number) => {
    const b = boxes.get(id);
    if (!b) boxes.set(id, { min: { x, y }, max: { x, y }, kind });
    else {
      b.min.x = Math.min(b.min.x, x); b.min.y = Math.min(b.min.y, y);
      b.max.x = Math.max(b.max.x, x); b.max.y = Math.max(b.max.y, y);
    }
  };
  for (const p of scene.prims) {
    if (!p.ref || p.role === "reference" || p.role === "value" || p.role === "field") continue; // fields stretch far; use body
    const id = p.ref.id, kind = p.ref.kind === "pin" ? "symbol" : p.ref.kind;
    if (p.t === "line" || p.t === "bezier") for (const q of p.pts) grow(id, kind, q.x, q.y);
    else if (p.t === "circle" || p.t === "arc") { grow(id, kind, p.c.x - p.r, p.c.y - p.r); grow(id, kind, p.c.x + p.r, p.c.y + p.r); }
    else if (p.t === "text") grow(id, kind, p.at.x, p.at.y);
  }
  return boxes;
}

type Box = { min: { x: number; y: number }; max: { x: number; y: number } };

/** What the live layer hides when one text of a part is dragged (D0584): that text alone, not its part. */
export const fieldKey = (id: string, field: string) => `${id}#${field}`;

/** The texts of the sheet's own parts (`field`) and its net labels, each with its box (sheet mm), for picking one up (D0584). */
export function textBoxes(scene: Scene): { id: string; kind: "symbol" | "label"; field?: string; size: number; box: Box }[] {
  const out: ReturnType<typeof textBoxes> = [];
  for (const p of scene.prims) {
    if (p.t !== "text" || !p.ref || p.inner || !(p.ref.field || p.ref.kind === "label")) continue;
    // Along the text and up from it (a part's text is drawn centred on its point; a label's runs from its own).
    const w = textWidth(p.text, p.size), h = p.size * 1.2;
    const a = p.h === "left" ? 0 : p.h === "right" ? -w : -w / 2, u = p.v === "bottom" ? 0 : p.v === "top" ? -h : -h / 2;
    const box = p.angle === 90
      ? { min: { x: p.at.x - u - h, y: p.at.y - a - w }, max: { x: p.at.x - u, y: p.at.y - a } }
      : { min: { x: p.at.x + a, y: p.at.y - u - h }, max: { x: p.at.x + a + w, y: p.at.y - u } };
    out.push({ id: p.ref.id, kind: p.ref.field ? "symbol" : "label", ...(p.ref.field ? { field: p.ref.field } : {}), size: p.size, box });
  }
  return out;
}

/**
 * What a sheet draws, as boxes (sheet mm), so the companion stands beside the
 * drawing rather than on it (D0147): one box per part (its body and pins), one per text,
 * one per segment of wires, buses and the frame. Fields that stretch far get
 * their own text boxes, so a part's box stays tight.
 */
export function clearingBoxes(scene: Scene): Box[] {
  const parts = new Map<string, Box>();
  const out: Box[] = [];
  const grow = (b: Box | undefined, x: number, y: number): Box => {
    if (!b) return { min: { x, y }, max: { x, y } };
    b.min.x = Math.min(b.min.x, x); b.min.y = Math.min(b.min.y, y);
    b.max.x = Math.max(b.max.x, x); b.max.y = Math.max(b.max.y, y);
    return b;
  };
  for (const p of scene.prims) {
    if (p.t === "text") {
      const w = textWidth(p.text, p.size), h = p.size * 1.2;
      const x0 = p.h === "left" ? 0 : p.h === "right" ? -w : -w / 2;
      const y0 = p.v === "top" ? 0 : p.v === "bottom" ? -h : -h / 2;
      const b = p.angle === 90
        ? { min: { x: p.at.x + y0, y: p.at.y - x0 - w }, max: { x: p.at.x + y0 + h, y: p.at.y - x0 } }
        : { min: { x: p.at.x + x0, y: p.at.y + y0 }, max: { x: p.at.x + x0 + w, y: p.at.y + y0 + h } };
      out.push(b);
      continue;
    }
    const pts = p.t === "line" || p.t === "bezier" ? p.pts : [{ x: p.c.x - p.r, y: p.c.y - p.r }, { x: p.c.x + p.r, y: p.c.y + p.r }];
    const own = p.ref && (p.ref.kind === "symbol" || p.ref.kind === "pin" || p.ref.kind === "sheet") && p.role !== "paper";
    if (own) {
      const id = p.inner ? `${p.inner.path}|${p.ref!.id}` : p.ref!.id;
      let b = parts.get(id);
      for (const q of pts) b = grow(b, q.x, q.y);
      if (b) parts.set(id, b);
    } else if (p.t === "line") {
      for (let i = 1; i < p.pts.length; i++) out.push(grow(grow(undefined, p.pts[i - 1]!.x, p.pts[i - 1]!.y), p.pts[i]!.x, p.pts[i]!.y));
      if (p.closed && p.pts.length > 2) out.push(grow(grow(undefined, p.pts.at(-1)!.x, p.pts.at(-1)!.y), p.pts[0]!.x, p.pts[0]!.y));
    } else {
      let b: Box | undefined;
      for (const q of pts) b = grow(b, q.x, q.y);
      if (b) out.push(b);
    }
  }
  return [...parts.values(), ...out];
}
