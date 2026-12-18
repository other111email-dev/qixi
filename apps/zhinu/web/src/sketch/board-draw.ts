/**
 * Drawing a board sketch's shapes (D0085) on a 2D canvas: over the board view (D0077),
 * outline, connectors (facing their edge), holes, keep-outs (hatched),
 * regions and notes, and dimensions in mm once the sketch has a scale.
 * Also the view transform and hit-testing for the select tool.
 */
import { bbox, type BoardEdge, outlineOf, outlineSides, pointInPolygon, type Pt, type Sketch, type SketchShape } from "@zhinu/core";
import { LOD, shapeDetail } from "@zhinu/render";

// The camera, shape geometry and colours are the shared whiteboard's (@qixi/workbench, D0227).
import { type Colors, colors, fit, shapeBox, shapePoints, toScreen, toSpace, type View } from "@qixi/workbench";
export { type Colors, colors, fit, shapeBox, shapePoints, toScreen, toSpace, type View };

/** Everything drawn on the sketch (shapes and ink), for fitting the view. */
export function contentBox(sketch: Sketch): { x: number; y: number; w: number; h: number } {
  const pts: Pt[] = sketch.strokes.flatMap((s) => s.points);
  for (const s of sketch.shapes) pts.push(...shapePoints(s));
  return pts.length ? bbox(pts) : { x: 0, y: 0, w: 200, h: 140 };
}

/** Connector body size on screen (px), drawn along its edge. */
const CONN = { w: 30, h: 14 };
const EDGE_OUT: Record<BoardEdge, Pt> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

const fmt = (mm: number) => (mm >= 100 ? mm.toFixed(0) : mm.toFixed(1)).replace(/\.0$/, "");

function poly(ctx: CanvasRenderingContext2D, pts: Pt[]) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
}

/** Draw the shapes (and dimensions when scaled). `selected` is a shape id. */
/**
 * Draws a sketch. With `viewport` (CSS px) the level-of-detail rule applies (D0149): shapes off
 * screen or a fraction of a pixel aren't drawn, and labels go once their shape is too small for them.
 */
export function drawSketch(ctx: CanvasRenderingContext2D, sketch: Sketch, v: View, c: Colors, selected?: string, viewport?: { w: number; h: number }): void {
  const S = (p: Pt) => toScreen(v, p);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const outline = outlineOf(sketch);
  const order: SketchShape["kind"][] = ["region", "keepout", "outline", "hole", "connector", "note"];
  const shapes = [...sketch.shapes].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  for (const s of shapes) {
    const sel = s.id === selected;
    labelAlpha = 1;
    if (viewport && s.kind !== "outline") {
      const b = shapeBox(sketch, s), a = S({ x: b.x, y: b.y }), w = b.w * v.k, h = b.h * v.k;
      if (a.x + w < -20 || a.y + h < -20 || a.x > viewport.w + 20 || a.y > viewport.h + 20) continue;
      const d = shapeDetail(Math.max(w, h, s.kind === "note" || s.kind === "connector" || s.kind === "hole" ? LOD.labelBoxPx * 2 : 0));
      if (d.shape <= 0 && !sel) continue;
      labelAlpha = sel ? 1 : d.label;
    }
    ctx.save();
    if (s.kind === "outline") {
      poly(ctx, s.points.map(S));
      ctx.fillStyle = c.accent + "10";
      ctx.fill();
      ctx.strokeStyle = sel ? c.select : c.fg;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    } else if (s.kind === "keepout") {
      const pts = s.points.map(S);
      poly(ctx, pts);
      ctx.strokeStyle = sel ? c.select : c.keepout;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      // Hatching, clipped to the area.
      ctx.clip();
      const b = bbox(pts);
      ctx.beginPath();
      for (let x = b.x - b.h; x < b.x + b.w; x += 10) (ctx.moveTo(x, b.y + b.h), ctx.lineTo(x + b.h, b.y));
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
      ctx.save();
      if (s.label) label(ctx, s.label, { x: b.x + b.w / 2, y: b.y + b.h / 2 }, c.keepout, c.bg);
    } else if (s.kind === "region") {
      const a = S(s.box), w = s.box.w * v.k, h = s.box.h * v.k;
      ctx.fillStyle = c.region + "14";
      ctx.fillRect(a.x, a.y, w, h);
      ctx.strokeStyle = sel ? c.select : c.region;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(a.x, a.y, w, h);
      ctx.setLineDash([]);
      label(ctx, s.ref || "region", { x: a.x + w / 2, y: a.y + h / 2 }, c.region, c.bg);
    } else if (s.kind === "hole") {
      const p = S(s.at);
      const r = sketch.mmPerUnit ? Math.max(3, (s.diameter / 2 / sketch.mmPerUnit) * v.k) : 6;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = sel ? c.select : c.hole;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p.x - r * 0.6, p.y), ctx.lineTo(p.x + r * 0.6, p.y), ctx.moveTo(p.x, p.y - r * 0.6), ctx.lineTo(p.x, p.y + r * 0.6);
      ctx.lineWidth = 1;
      ctx.stroke();
      if (sketch.mmPerUnit) label(ctx, `Ø${fmt(s.diameter)}`, { x: p.x, y: p.y + r + 9 }, c.muted, c.bg, 10);
    } else if (s.kind === "connector") {
      const p = S(s.at);
      const out = EDGE_OUT[s.edge ?? "top"];
      // The body sits inside the board, its mating side on the edge.
      const along = { x: -out.y, y: out.x };
      const corners = [
        { x: p.x + (along.x * CONN.w) / 2, y: p.y + (along.y * CONN.w) / 2 },
        { x: p.x - (along.x * CONN.w) / 2, y: p.y - (along.y * CONN.w) / 2 },
      ];
      const inner = corners.map((q) => ({ x: q.x - out.x * CONN.h, y: q.y - out.y * CONN.h }));
      poly(ctx, [corners[0]!, corners[1]!, inner[1]!, inner[0]!]);
      ctx.fillStyle = c.accent + (sel ? "55" : "30");
      ctx.fill();
      ctx.strokeStyle = sel ? c.select : c.accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      // An arrow out of the board: the side it faces.
      ctx.beginPath();
      ctx.moveTo(p.x, p.y), ctx.lineTo(p.x + out.x * 10, p.y + out.y * 10);
      ctx.stroke();
      const text = s.ref ? `${s.ref}${s.label && s.label !== s.ref ? ` · ${s.label}` : ""}` : s.label;
      label(ctx, text, { x: p.x - out.x * (CONN.h + 12), y: p.y - out.y * (CONN.h + 12) }, c.accent, c.bg);
    } else if (s.kind === "note") {
      const p = S(s.at);
      ctx.font = "13px system-ui, sans-serif";
      ctx.fillStyle = sel ? c.select : c.muted;
      ctx.textBaseline = "middle";
      ctx.fillText(s.text, p.x, p.y);
    }
    ctx.restore();
  }
  labelAlpha = 1;
  if (outline && sketch.mmPerUnit) drawDimensions(ctx, outline, sketch.mmPerUnit, v, c);
}

/** How visible labels of the shape being drawn are (D0149). */
let labelAlpha = 1;

function label(ctx: CanvasRenderingContext2D, text: string, at: Pt, color: string, bg: string, size = 12) {
  if (labelAlpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha *= labelAlpha;
  ctx.font = `${size}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const w = ctx.measureText(text).width;
  ctx.fillStyle = bg + "cc";
  ctx.fillRect(at.x - w / 2 - 3, at.y - size / 2 - 2, w + 6, size + 4);
  ctx.fillStyle = color;
  ctx.fillText(text, at.x, at.y);
  ctx.restore();
}

/** Overall width and height, plus each side's length when the outline isn't a rectangle. */
function drawDimensions(ctx: CanvasRenderingContext2D, outline: Pt[], mmPerUnit: number, v: View, c: Colors) {
  const b = bbox(outline);
  const tl = toScreen(v, { x: b.x, y: b.y }), br = toScreen(v, { x: b.x + b.w, y: b.y + b.h });
  ctx.save();
  ctx.strokeStyle = c.muted;
  ctx.fillStyle = c.muted;
  ctx.lineWidth = 1;
  const y = tl.y - 22, x = tl.x - 22;
  ctx.beginPath();
  ctx.moveTo(tl.x, y), ctx.lineTo(br.x, y), ctx.moveTo(tl.x, y - 5), ctx.lineTo(tl.x, y + 5), ctx.moveTo(br.x, y - 5), ctx.lineTo(br.x, y + 5);
  ctx.moveTo(x, tl.y), ctx.lineTo(x, br.y), ctx.moveTo(x - 5, tl.y), ctx.lineTo(x + 5, tl.y), ctx.moveTo(x - 5, br.y), ctx.lineTo(x + 5, br.y);
  ctx.stroke();
  label(ctx, `${fmt(b.w * mmPerUnit)} mm`, { x: (tl.x + br.x) / 2, y }, c.fg, c.bg);
  ctx.translate(x, (tl.y + br.y) / 2);
  ctx.rotate(-Math.PI / 2);
  label(ctx, `${fmt(b.h * mmPerUnit)} mm`, { x: 0, y: 0 }, c.fg, c.bg);
  ctx.restore();
  if (outline.length !== 4) {
    for (const s of outlineSides(outline)) {
      const m = toScreen(v, { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 });
      const out = EDGE_OUT[s.edge];
      label(ctx, fmt(s.length * mmPerUnit), { x: m.x + out.x * 12, y: m.y + out.y * 12 }, c.muted, c.bg, 10);
    }
  }
}

/** The shape under a screen point (within `reach` px), topmost kinds first. */
export function hitShape(sketch: Sketch, v: View, screen: Pt, reach = 12): SketchShape | undefined {
  const p = toSpace(v, screen);
  const r = reach / v.k;
  const near = (q: Pt) => Math.hypot(q.x - p.x, q.y - p.y) <= r * 1.6;
  const inBox = (b: { x: number; y: number; w: number; h: number }) => p.x >= b.x - r && p.x <= b.x + b.w + r && p.y >= b.y - r && p.y <= b.y + b.h + r;
  const segNear = (pts: Pt[]) =>
    pts.some((a, i) => {
      const b = pts[(i + 1) % pts.length]!;
      const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
      const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
      return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y) <= r;
    });
  const order: SketchShape["kind"][] = ["connector", "hole", "note", "region", "keepout", "outline"];
  for (const kind of order)
    for (const s of [...sketch.shapes].reverse()) {
      if (s.kind !== kind) continue;
      if ((s.kind === "connector" || s.kind === "hole" || s.kind === "note") && near(s.at)) return s;
      if (s.kind === "region" && inBox(s.box)) return s;
      if (s.kind === "keepout" && inBox(bbox(s.points))) return s;
      if (s.kind === "outline" && segNear(s.points)) return s;
    }
  return undefined;
}

/** A shape moved by (dx, dy) sketch units (in core, for `sketch.shapes.move`). */
export { moveShape } from "@zhinu/core";

/**
 * The shape the Select tool picks at p (sketch units, reach r): small marks
 * first, then areas, then the outline by its edge; with `inside`, anywhere
 * inside the outline, like ink's closed shapes (D0084), tried after ink.
 */
export function pickShape(sketch: Sketch, p: Pt, r: number, inside: boolean): SketchShape | undefined {
  const k = 1 / r;
  if (!inside) return hitShape(sketch, { ox: 0, oy: 0, k }, { x: p.x * k, y: p.y * k }, 1);
  return [...sketch.shapes].reverse().find((s) => s.kind === "outline" && pointInPolygon(p, s.points));
}
