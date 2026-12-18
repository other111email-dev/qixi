/**
 * Drawing ink strokes (D0073) on a 2D canvas: shared by the ink layer over
 * the schematic and board, and by the sketch panels. Strokes are kept in
 * their space's units (mm); `toScreen` maps them to canvas pixels.
 */
import { type InkPoint, roughOutline, type Stroke, strokeOutline } from "@zhinu/core";
import { agentInkView, inkPlayback } from "./playback.ts";

type Pt = { x: number; y: number };

/** A theme variable's value now (style.css), per light/dark, cached. */
const themed = new Map<string, string>();
function themeVar(name: string, dark: boolean, fallback: string): string {
  const k = `${name}|${dark}`;
  let v = themed.get(k);
  if (v === undefined) {
    v = (typeof document !== "undefined" ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : "") || fallback;
    themed.set(k, v);
  }
  return v;
}

/** Theme tokens for ink colours. "agent": agents' ink (D0128), the theme's --agent-ink. */
export function inkColor(color: string, dark: boolean): string {
  switch (color) {
    case "agent":
      return themeVar("--agent-ink", dark, dark ? "#4fd1c5" : "#0e8a80");
    case "ink":
      return dark ? "#e8e8e8" : "#1f2328";
    case "red":
      return dark ? "#f87171" : "#d61f1f";
    case "blue":
      return dark ? "#60a5fa" : "#1d4ed8";
    case "green":
      return dark ? "#4ade80" : "#15803d";
    default:
      return color;
  }
}

/**
 * Draw one stroke: a smoothed line through its points (quadratic curves via
 * midpoints), its width following pen pressure where there is any.
 */
type Drawable = Pick<Stroke, "points" | "width" | "color" | "tool"> & Partial<Pick<Stroke, "shape" | "text" | "size" | "id" | "by">>;

/** The first `f` (0…1) of a polyline by length: how much of a stroke is drawn so far in playback. */
function partOf<T extends Pt>(pts: T[], f: number): T[] {
  if (f >= 1 || pts.length < 2) return pts;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  let left = total * f;
  const out: T[] = [pts[0]!];
  for (let i = 1; i < pts.length && left > 0; i++) {
    const a = pts[i - 1]!, b = pts[i]!, d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d <= left) out.push(b);
    else out.push({ ...b, x: a.x + ((b.x - a.x) * left) / d, y: a.y + ((b.y - a.y) * left) / d });
    left -= d;
  }
  return out;
}

export function drawStroke(ctx: CanvasRenderingContext2D, s: Drawable, toScreen: (p: Pt) => Pt, pxPerUnit: number, dark: boolean): void {
  // Agents' ink (D0128): hidden, played back, roughened, as the person chose.
  const agent = s.by?.kind === "agent";
  if (agent && agentInkView.hidden) return;
  // The Draw surface keys strokes by view and place ("<view>\u0001<place>\u0001<id>"): the stroke's own id is the last part.
  const sid = s.id?.split("\u0001").pop()?.replace(/^sketch:/, "");
  const f = agent && sid ? inkPlayback.progress(sid) : 1;
  if (f <= 0) return;
  if (agent && s.shape && sid && (f < 1 || (agentInkView.rough && s.shape !== "text" && s.shape !== "step"))) {
    return drawAgentShape(ctx, { ...s, id: sid } as Drawable & { shape: NonNullable<Stroke["shape"]>; id: string }, toScreen, pxPerUnit, dark, f);
  }
  const pts = partOf(s.points.map((p) => ({ ...toScreen(p), p: p.p })), f);
  if (!pts.length) return;
  const base = Math.max(1, s.width * pxPerUnit);
  ctx.save();
  ctx.strokeStyle = inkColor(s.color ?? "ink", dark);
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (s.tool === "marker") ctx.globalAlpha = 0.35;
  if (s.shape) {
    drawShape(ctx, s as Drawable & { shape: NonNullable<Stroke["shape"]> }, toScreen, pxPerUnit, base, dark);
    ctx.restore();
    return;
  }
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0]!.x, pts[0]!.y, base / 2, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
    return;
  }
  const pressured = pts.some((p) => p.p !== undefined && p.p !== 0.5);
  if (!pressured) {
    ctx.lineWidth = base;
    ctx.beginPath();
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length - 1; i++) ctx.quadraticCurveTo(pts[i]!.x, pts[i]!.y, (pts[i]!.x + pts[i + 1]!.x) / 2, (pts[i]!.y + pts[i + 1]!.y) / 2);
    ctx.lineTo(pts.at(-1)!.x, pts.at(-1)!.y);
    ctx.stroke();
  } else {
    // Segment by segment, so the width can follow the pressure.
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      ctx.lineWidth = base * (0.35 + 1.3 * (((a.p ?? 0.5) + (b.p ?? 0.5)) / 2));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** A drawn shape (D0084): lines, arrows, rectangles and ellipses as their outline; steps as a numbered disc; text. */
function drawShape(ctx: CanvasRenderingContext2D, s: Drawable & { shape: NonNullable<Stroke["shape"]> }, toScreen: (p: Pt) => Pt, pxPerUnit: number, base: number, dark: boolean): void {
  const at = toScreen(s.points[0]!);
  if (s.shape === "text") {
    const px = Math.max(6, (s.size ?? 3) * pxPerUnit);
    ctx.font = `600 ${px}px system-ui, sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillText(s.text ?? "", at.x, at.y);
    return;
  }
  if (s.shape === "step") {
    const r = Math.max(6, ((s.size ?? 4) * pxPerUnit) / 2);
    ctx.beginPath();
    ctx.arc(at.x, at.y, r, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = dark ? "#111" : "#fff";
    ctx.font = `700 ${Math.round(r * 1.2)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(s.text ?? "", at.x, at.y + r * 0.05);
    return;
  }
  const line = strokeOutline(s as Stroke).map(toScreen);
  ctx.lineWidth = base;
  ctx.beginPath();
  if (s.shape === "arrow") {
    // The shaft, then a filled head.
    const [a, tip, l, , r] = line as [Pt, Pt, Pt, Pt, Pt];
    ctx.moveTo(a.x, a.y);
    ctx.lineTo((l.x + r.x) / 2, (l.y + r.y) / 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(l.x, l.y);
    ctx.lineTo(r.x, r.y);
    ctx.closePath();
    ctx.fill();
    return;
  }
  ctx.moveTo(line[0]!.x, line[0]!.y);
  for (const p of line.slice(1)) ctx.lineTo(p.x, p.y);
  if (s.shape === "rect" || s.shape === "ellipse") ctx.closePath();
  ctx.stroke();
}

/**
 * An agent's shape (D0128): its rough outline (or the exact one when the person turned roughening
 * off), drawn up to `f` of its length; text appears letter by letter, a step once half drawn.
 */
function drawAgentShape(ctx: CanvasRenderingContext2D, s: Drawable & { shape: NonNullable<Stroke["shape"]>; id: string }, toScreen: (p: Pt) => Pt, pxPerUnit: number, dark: boolean, f: number): void {
  if (s.shape === "text" || s.shape === "step") {
    if (s.shape === "step" && f < 0.5) return;
    const text = s.shape === "text" ? (s.text ?? "").slice(0, Math.max(1, Math.round((s.text ?? "").length * f))) : s.text;
    return drawStroke(ctx, { ...s, by: { kind: "human" }, text }, toScreen, pxPerUnit, dark);
  }
  ctx.save();
  ctx.strokeStyle = inkColor(s.color ?? "agent", dark);
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(1, s.width * pxPerUnit);
  if (s.shape === "arrow") {
    // Shaft first; the head once the shaft is drawn (exact head, rough shaft).
    const raw = strokeOutline(s as Stroke);
    const exact = raw.map(toScreen);
    // The shaft ends at the head's base, like a person's arrow (drawStroke).
    const base = { x: (raw[2]!.x + raw[4]!.x) / 2, y: (raw[2]!.y + raw[4]!.y) / 2 };
    const line = { ...(s as Stroke), shape: "line" as const, points: [s.points[0]!, base] };
    const shaft = (agentInkView.rough ? roughOutline(line) : strokeOutline(line)).map(toScreen);
    const part = partOf(shaft, Math.min(1, f / 0.8));
    ctx.beginPath();
    ctx.moveTo(part[0]!.x, part[0]!.y);
    for (const p of part.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.stroke();
    if (f >= 0.8) {
      const [, tip, l, , r] = exact as [Pt, Pt, Pt, Pt, Pt];
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(l.x, l.y);
      ctx.lineTo(r.x, r.y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    return;
  }
  const outline = (agentInkView.rough ? roughOutline(s as Stroke) : strokeOutline(s as Stroke)).map(toScreen);
  const part = partOf(outline, f);
  ctx.beginPath();
  ctx.moveTo(part[0]!.x, part[0]!.y);
  for (const p of part.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.stroke();
  ctx.restore();
}

/** Drop points closer than `min` units to the previous one (keeps saved strokes small). */
export function thin(points: InkPoint[], min: number): InkPoint[] {
  const out: InkPoint[] = [];
  for (const p of points) {
    const last = out.at(-1);
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= min) out.push(p);
  }
  if (points.length > 1 && out.at(-1) !== points.at(-1)) out.push(points.at(-1)!);
  return out;
}

/** Distance from a point to a stroke (for the eraser). */
export function distanceToStroke(p: Pt, s: Pick<Stroke, "points"> & Partial<Pick<Stroke, "shape" | "text" | "size" | "width">>): number {
  let best = Infinity;
  const pts = s.shape ? strokeOutline({ width: 0.3, ...s } as Stroke) : s.points;
  // Text and steps are hit anywhere inside them, not only on their edge.
  if (s.shape === "text" || s.shape === "step") {
    const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
    if (p.x >= Math.min(...xs) && p.x <= Math.max(...xs) && p.y >= Math.min(...ys) && p.y <= Math.max(...ys)) return 0;
  }
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1] ?? a;
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = dx || dy ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}
