/**
 * Drawing a whiteboard (Zhinü D0142) on a 2D canvas: everything that can be on one, mixed. Board shapes
 * (D0085) are the app's (Zhinü draws them as on its board view, `drawBoard`); on top come sketched blocks
 * and their links (D0133), sticky notes, pictures and links to parts, nets and files. Also hit-testing
 * and box selection for several shapes at once (Expand and Place read the selection). Shared in batch 9 (D0227).
 */
import { bbox, isBoardShape, type Pt, type Sketch, type SketchShape } from "@zhinu/core";
import { inkColor } from "../ink/draw.ts";
import { type Colors, shapeBox, shapePoints, toScreen, toSpace, type View } from "./view.ts";

/** How the app draws board shapes (outline, regions, connectors…); without it they aren't drawn. */
export type DrawBoardShapes = (ctx: CanvasRenderingContext2D, k: Sketch, v: View, c: Colors) => void;

type Box = { x: number; y: number; w: number; h: number };

/** Pictures by source, loaded once; `onLoad` asks for a redraw. */
const images = new Map<string, HTMLImageElement>();
export function imageFor(src: string, onLoad: () => void): HTMLImageElement | undefined {
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.onload = onLoad;
    img.src = src;
    images.set(src, img);
  }
  return img.complete && img.naturalWidth ? img : undefined;
}

/** What a ref shape says: "U3", "net VBUS", "sims/x.cir:2". */
export const refText = (s: Extract<SketchShape, { kind: "ref" }>) =>
  s.label || (s.to.type === "part" ? s.to.ref : s.to.type === "net" ? `net ${s.to.name}` : `${s.to.path}${s.to.line ? `:${s.to.line}` : ""}`);

/** The box of any shape (whiteboard mm), for hit tests and selection. */
export function boxOf(k: Sketch, s: SketchShape, ctx?: CanvasRenderingContext2D, v?: View): Box {
  if (s.kind === "ref" && ctx && v) {
    ctx.font = "13px system-ui, sans-serif";
    return { x: s.at.x, y: s.at.y - 9 / v.k, w: (ctx.measureText(`↗ ${refText(s)}`).width + 12) / v.k, h: 18 / v.k };
  }
  if (s.kind === "link") {
    const a = k.shapes.find((x) => x.id === s.from), b = k.shapes.find((x) => x.id === s.to);
    const pts = [a, b].flatMap((x) => (x ? [centre(boxOf(k, x))] : []));
    return pts.length ? bbox(pts) : { x: 0, y: 0, w: 0, h: 0 };
  }
  return shapeBox(k, s);
}

const centre = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Where a link between two boxes leaves the first box and enters the second (their edges, not centres). */
function edgePoint(b: Box, toward: Pt): Pt {
  const c = centre(b), dx = toward.x - c.x, dy = toward.y - c.y;
  if (!dx && !dy) return c;
  const t = Math.min(b.w / 2 / Math.abs(dx || 1e-9), b.h / 2 / Math.abs(dy || 1e-9));
  return { x: c.x + dx * t, y: c.y + dy * t };
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > width && line) (out.push(line), (line = word));
      else line = next;
    }
    out.push(line);
  }
  return out;
}

/** Draw a whiteboard's shapes. `selected`: shape ids. */
export function drawWhiteboard(ctx: CanvasRenderingContext2D, k: Sketch, v: View, c: Colors, dark: boolean, selected: ReadonlySet<string>, redraw: () => void, drawBoard?: DrawBoardShapes): void {
  const S = (p: Pt) => toScreen(v, p);
  // Board shapes first, as the board view draws them.
  const board = k.shapes.filter(isBoardShape);
  if (board.length) drawBoard?.(ctx, { ...k, shapes: board }, v, c);
  // Pictures under everything else written on the board.
  for (const s of k.shapes) {
    if (s.kind !== "image") continue;
    const a = S(s.box), w = s.box.w * v.k, h = s.box.h * v.k;
    const img = imageFor(s.src, redraw);
    if (img) ctx.drawImage(img, a.x, a.y, w, h);
    else (ctx.save(), (ctx.strokeStyle = c.muted), ctx.setLineDash([4, 4]), ctx.strokeRect(a.x, a.y, w, h), ctx.restore());
  }
  // Links between blocks: arrows from edge to edge.
  for (const s of k.shapes) {
    if (s.kind !== "link") continue;
    const from = k.shapes.find((x) => x.id === s.from), to = k.shapes.find((x) => x.id === s.to);
    if (!from || !to) continue;
    const fb = boxOf(k, from), tb = boxOf(k, to);
    const a = S(edgePoint(fb, centre(tb))), b = S(edgePoint(tb, centre(fb)));
    ctx.save();
    ctx.strokeStyle = selected.has(s.id) ? c.select : c.fg;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y), ctx.lineTo(b.x, b.y);
    ctx.stroke();
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    ctx.beginPath();
    ctx.moveTo(b.x, b.y), ctx.lineTo(b.x - 10 * Math.cos(ang - 0.4), b.y - 10 * Math.sin(ang - 0.4)), ctx.lineTo(b.x - 10 * Math.cos(ang + 0.4), b.y - 10 * Math.sin(ang + 0.4));
    ctx.fill();
    if (s.label) {
      ctx.font = "12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(s.label, (a.x + b.x) / 2, (a.y + b.y) / 2 - 6);
    }
    ctx.restore();
  }
  for (const s of k.shapes) {
    ctx.save();
    if (s.kind === "block") {
      const a = S(s.box), w = s.box.w * v.k, h = s.box.h * v.k;
      ctx.fillStyle = c.accent + "18";
      ctx.fillRect(a.x, a.y, w, h);
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 2;
      ctx.strokeRect(a.x, a.y, w, h);
      ctx.fillStyle = c.fg;
      ctx.font = "600 13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${s.label || "(block)"}${s.by?.kind === "agent" ? " ✦" : ""}`, a.x + w / 2, a.y + h / 2, w - 8);
      if (s.role) (ctx.font = "11px system-ui, sans-serif"), (ctx.fillStyle = c.muted), ctx.fillText(s.role, a.x + w / 2, a.y + h / 2 + 15, w - 8);
    } else if (s.kind === "sticky") {
      const a = S(s.at), w = s.w * v.k, h = s.h * v.k;
      ctx.shadowColor = "#0003";
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = s.color === "yellow" ? (dark ? "#8a7a1f" : "#fff3a3") : inkColor(s.color, dark) + "55";
      ctx.fillRect(a.x, a.y, w, h);
      ctx.shadowColor = "transparent";
      ctx.fillStyle = dark ? "#fdfbea" : "#2d2a12";
      const size = Math.max(9, Math.min(16, 3.2 * v.k));
      ctx.font = `${size}px system-ui, sans-serif`;
      ctx.textBaseline = "top";
      wrap(ctx, s.text, w - 12).forEach((line, i) => (i + 1) * size * 1.25 < h && ctx.fillText(line, a.x + 6, a.y + 6 + i * size * 1.25));
    } else if (s.kind === "ref") {
      const a = S(s.at);
      const text = `↗ ${refText(s)}`;
      ctx.font = "13px system-ui, sans-serif";
      const w = ctx.measureText(text).width + 12;
      ctx.fillStyle = c.bg;
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(a.x, a.y - 9, w, 18, 9);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = c.accent;
      ctx.textBaseline = "middle";
      ctx.fillText(text, a.x + 6, a.y);
    }
    ctx.restore();
  }
  // The selection: a dashed box round each selected shape.
  ctx.save();
  ctx.strokeStyle = c.select;
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1.5;
  for (const s of k.shapes) {
    if (!selected.has(s.id)) continue;
    const b = boxOf(k, s, ctx, v), a = S(b);
    ctx.strokeRect(a.x - 4, a.y - 4, b.w * v.k + 8, b.h * v.k + 8);
  }
  ctx.restore();
}

/** The shape under a screen point: small things first (refs, stickies, blocks), then pictures, then board shapes. */
export function hitWhiteboard(k: Sketch, v: View, screen: Pt, ctx: CanvasRenderingContext2D): SketchShape | undefined {
  const p = toSpace(v, screen), r = 6 / v.k;
  const inBox = (b: Box) => p.x >= b.x - r && p.x <= b.x + b.w + r && p.y >= b.y - r && p.y <= b.y + b.h + r;
  const order: SketchShape["kind"][] = ["ref", "connector", "hole", "note", "sticky", "block", "image", "region", "keepout", "outline"];
  for (const kind of order)
    for (const s of [...k.shapes].reverse()) {
      if (s.kind !== kind) continue;
      if (s.kind === "outline") {
        const pts = s.points;
        if (pts.some((a, i) => segDist(p, a, pts[(i + 1) % pts.length]!) <= r)) return s;
      } else if (inBox(boxOf(k, s, ctx, v))) return s;
    }
  return undefined;
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}

/** Shapes whose box lies inside a box (whiteboard mm): the box-select. */
export function shapesIn(k: Sketch, b: Box, ctx: CanvasRenderingContext2D, v: View): string[] {
  return k.shapes
    .filter((s) => {
      const q = boxOf(k, s, ctx, v);
      return s.kind !== "link" && q.x >= b.x && q.y >= b.y && q.x + q.w <= b.x + b.w && q.y + q.h <= b.y + b.h;
    })
    .map((s) => s.id);
}

/** Everything on the board (shapes, its own strokes and the ink drawn on it), for fitting the view. */
export function whiteboardBox(k: Sketch, ink: Pt[]): Box | undefined {
  const pts = [...k.strokes.flatMap((s) => s.points), ...k.shapes.flatMap((s) => (s.kind === "sticky" ? [s.at, { x: s.at.x + s.w, y: s.at.y + s.h }] : shapePoints(s))), ...ink];
  return pts.length ? bbox(pts) : undefined;
}
