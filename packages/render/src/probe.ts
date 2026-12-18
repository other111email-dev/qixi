/**
 * Probe glyphs (D0067): a red or black meter probe whose tip touches the
 * point being measured. One definition for every view (next-batch item 10):
 * the schematic (apps/zhinu/web overlays.ts), the 2D board, the 3D board (drawn as
 * a screen-space sprite on its overlay canvas, so it looks the same) and the
 * chat cards (as SVG).
 *
 * Shape: Ben's option A (2026-11-21: "i like option A, simpler. can you make
 * a bit longer aspect ratio?", then on the longer mockup: "Nice! :)"): one
 * solid colour from a pointed tip to a round cap, no needle, guard or cable.
 * Width 12, tapered tip 16 long, straight body to 68, round cap of radius 6:
 * about 74 × 12 px at scale 1. A thin outline that contrasts with the
 * backdrop: dark on light backdrops, light on dark ones (dark schematic,
 * boards), so the black probe never disappears.
 *
 * Geometry is in screen pixels around the tip, so the glyph keeps one size
 * at any zoom. Portable (D0019): plain geometry and colours, plus a drawing
 * function over the few canvas calls it needs (`ProbeCanvas`), no DOM types.
 */
export interface Pt {
  x: number;
  y: number;
}

export type Polarity = "red" | "black";

/** The glyph's proportions at scale 1, in px (Ben's mockup). */
export const PROBE = { width: 12, tip: 16, body: 68, cap: 6, length: 74, outline: 1.2, font: 12 } as const;

/** On-screen scale used by every view, so probes are the same size everywhere (≈ 92 × 15 px; Ben asked for bigger probes earlier). */
export const PROBE_SCALE = 1.25;

export interface ProbeColors {
  /** The solid body, tip to cap. */
  body: string;
  /** Thin outline: contrasts with the backdrop. */
  outline: string;
  /** Label pill (the probe's colour) and its text. */
  labelBg: string;
  text: string;
}

const RED = "#dc2626", BLACK = "#1f2937";
/** A black probe's colour, for every view that draws or lists one (sheet, layout, the bar's pills, the Marks list). */
export const PROBE_BLACK = BLACK;
const OUTLINE_ON_LIGHT = "#111827", OUTLINE_ON_DARK = "#f3f4f6";

/** Colours of a probe on a light or dark backdrop (dark schematic theme, any board). */
export function probeColors(polarity: Polarity, darkBackdrop: boolean): ProbeColors {
  const body = polarity === "red" ? RED : BLACK;
  return { body, outline: darkBackdrop ? OUTLINE_ON_DARK : OUTLINE_ON_LIGHT, labelBg: body, text: "#ffffff" };
}

export interface ProbeGlyph {
  /** The point being touched. */
  tip: Pt;
  /** Where the body's centre line ends (the far side of the cap). */
  end: Pt;
  /** Outline of the whole probe, tip to round cap (closed polygon, cap sampled). */
  outline: Pt[];
  /** Where the label's near edge goes (middle height), and which way it extends. */
  label: { at: Pt; align: "left" | "right" };
}

/** Default lean: red up and to the right, black up and to the left (45°), so a pair doesn't overlap. Radians, screen y down. */
export const probeAngle = (p: Polarity) => (p === "red" ? -Math.PI / 4 : (-3 * Math.PI) / 4);

/**
 * The glyph for a probe touching `tip` (screen px), leaning along `angle` (default `probeAngle(polarity)`).
 * `align`: which way the label extends from the cap; by default away from the probe (right when it leans right).
 */
export function probeGlyph(tip: Pt, polarity: Polarity, angle = probeAngle(polarity), scale = PROBE_SCALE, align?: "left" | "right"): ProbeGlyph {
  const d = { x: Math.cos(angle), y: Math.sin(angle) };
  const n = { x: -d.y, y: d.x };
  const at = (along: number, across: number): Pt => ({ x: tip.x + (d.x * along + n.x * across) * scale, y: tip.y + (d.y * along + n.y * across) * scale });
  const w = PROBE.width / 2;
  const outline: Pt[] = [at(0, 0), at(PROBE.tip, -w), at(PROBE.body, -w)];
  const STEPS = 10;
  for (let i = 1; i < STEPS; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / STEPS;
    outline.push(at(PROBE.body + Math.cos(a) * PROBE.cap, Math.sin(a) * PROBE.cap));
  }
  outline.push(at(PROBE.body, w), at(PROBE.tip, w));
  return { tip: { ...tip }, end: at(PROBE.length, 0), outline, label: { at: at(PROBE.length + 4, 0), align: align ?? (d.x >= 0 ? "left" : "right") } };
}

/** The label pill beside the cap, for a label `textWidth` px wide (at the glyph's font). */
export function probeLabelBox(g: ProbeGlyph, textWidth: number, scale = PROBE_SCALE): { x: number; y: number; w: number; h: number; r: number } {
  const h = Math.round(PROBE.font * scale + 8), w = textWidth + h * 0.7;
  return { x: g.label.align === "left" ? g.label.at.x : g.label.at.x - w, y: g.label.at.y - h / 2, w, h, r: h / 2 };
}

/** The few canvas calls `drawProbe` needs (a CanvasRenderingContext2D fits), so this file needs no DOM types. */
export interface ProbeCanvas {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineJoin: string;
  font: string;
  textBaseline: string;
  save(): void;
  restore(): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  closePath(): void;
  fill(): void;
  stroke(): void;
  measureText(s: string): { width: number };
  fillText(s: string, x: number, y: number): void;
}

export interface DrawProbeOptions {
  /** Label beside the cap ("DC V 4.75–5.25 V", "COM"); none when empty. */
  label?: string;
  /** Backdrop the probe sits on: picks the outline (dark backdrop → light outline). */
  darkBackdrop: boolean;
  angle?: number;
  /** Which way the label extends from the cap (placeProbes, D0340); default away from the probe. */
  labelAlign?: "left" | "right";
  scale?: number;
  /** CSS font family for the label. */
  fontFamily?: string;
  /** The body's colour instead of red / black (a find pill's colour, Zhinü D0458). */
  color?: string;
}

/** Draws the probe (and its label) on a canvas, in screen px. */
export function drawProbe(ctx: ProbeCanvas, tip: Pt, polarity: Polarity, o: DrawProbeOptions) {
  const scale = o.scale ?? PROBE_SCALE;
  const g = probeGlyph(tip, polarity, o.angle, scale, o.labelAlign);
  const base = probeColors(polarity, o.darkBackdrop);
  const c = o.color ? { ...base, body: o.color, labelBg: o.color } : base;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.beginPath();
  g.outline.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = c.body;
  ctx.fill();
  ctx.strokeStyle = c.outline;
  ctx.lineWidth = PROBE.outline;
  ctx.stroke();
  if (o.label) {
    ctx.font = `bold ${Math.round(PROBE.font * scale)}px ${o.fontFamily ?? "system-ui, sans-serif"}`;
    const b = probeLabelBox(g, ctx.measureText(o.label).width, scale);
    ctx.beginPath();
    ctx.arc(b.x + b.r, b.y + b.r, b.r, Math.PI / 2, (3 * Math.PI) / 2);
    ctx.lineTo(b.x + b.w - b.r, b.y);
    ctx.arc(b.x + b.w - b.r, b.y + b.r, b.r, -Math.PI / 2, Math.PI / 2);
    ctx.closePath();
    ctx.fillStyle = c.labelBg;
    ctx.fill();
    ctx.strokeStyle = c.outline;
    ctx.lineWidth = PROBE.outline;
    ctx.stroke();
    ctx.fillStyle = c.text;
    ctx.textBaseline = "middle";
    ctx.fillText(o.label, b.x + b.h * 0.35, b.y + b.h / 2 + 0.5);
  }
  ctx.restore();
}

const f = (v: number) => String(Math.round(v * 100) / 100);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The glyph as SVG elements (chat cards, SVG views, tests). Text width is estimated (no canvas to measure with). */
export function probeSvg(tip: Pt, polarity: Polarity, label: string, darkBackdrop: boolean, angle?: number, scale = PROBE_SCALE): string {
  const g = probeGlyph(tip, polarity, angle, scale);
  const c = probeColors(polarity, darkBackdrop);
  const parts = [`<polygon points="${g.outline.map((p) => `${f(p.x)},${f(p.y)}`).join(" ")}" fill="${c.body}" stroke="${c.outline}" stroke-width="${PROBE.outline}" stroke-linejoin="round"/>`];
  if (label) {
    const fs = Math.round(PROBE.font * scale);
    const b = probeLabelBox(g, label.length * fs * 0.6, scale);
    parts.push(
      `<rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" rx="${f(b.r)}" fill="${c.labelBg}" stroke="${c.outline}" stroke-width="${PROBE.outline}"/>`,
      `<text x="${f(b.x + b.w / 2)}" y="${f(b.y + b.h / 2)}" fill="${c.text}" font-size="${fs}" font-weight="bold" text-anchor="middle" dominant-baseline="central">${esc(label)}</text>`,
    );
  }
  return `<g class="probe probe-${polarity}">${parts.join("")}</g>`;
}
