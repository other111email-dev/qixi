/**
 * Agents sketch too (D0128): the plain code behind an agent's ink.
 *
 * - **Shapes in, strokes out.** An agent gives a short list of shapes (box, ellipse, line, arrow,
 *   text, step, freehand) in the place's own units; `agentStrokes` turns them into ordinary
 *   `Stroke`s (the D0084 shapes), so agent ink is the same ink as people's.
 * - **Following.** A stroke anchored to a part or pin is drawn shifted by however far that part
 *   has moved since the stroke was drawn (`followStrokes`); the stored points never change.
 * - **Roughening.** `roughOutline` wobbles a shape's outline a little, by a seed taken from the
 *   stroke id, so the same stroke always looks the same and a redraw doesn't shimmer. It is a view
 *   setting (the person can turn it off); stored ink stays exact.
 * - **Playback.** `strokeDrawTime` says how fast strokes appear when an agent's sketch arrives,
 *   at about the speed of hand drawing, one after another in the order the agent gave them.
 *
 * Portable (D0019): no DOM, no Node.
 */
import type { Project } from "./model.ts";
import { type InkSpace, type Stroke, type StrokeAnchor, type StrokeAuthor, strokeOutline, textWidth } from "./sketch.ts";

type Pt = { x: number; y: number };

// ---------- Following anchored parts ----------

/** Where a part is now (its sheet position), by uuid. */
function partAt(project: Pick<Project, "sheets">, id: string): Pt | undefined {
  for (const doc of Object.values(project.sheets)) {
    const s = doc.symbols.find((x) => x.uuid === id);
    if (s) return s.at;
  }
  return undefined;
}

/** How far an anchored stroke has to move to stay with its part (0,0 when it isn't anchored or the part is gone). */
export function anchorShift(project: Pick<Project, "sheets">, anchor: StrokeAnchor | undefined): Pt {
  const to = anchor?.to;
  if (!to || to.type === "net" || !anchor.at) return { x: 0, y: 0 };
  const now = partAt(project, to.id);
  return now ? { x: now.x - anchor.at.x, y: now.y - anchor.at.y } : { x: 0, y: 0 };
}

/** Strokes where they are drawn now: anchored ones moved with their part (D0128). Unanchored strokes are returned as they are. */
export function followStrokes(project: Pick<Project, "sheets">, strokes: Stroke[]): Stroke[] {
  return strokes.map((s) => {
    const d = anchorShift(project, s.anchor);
    if (!d.x && !d.y) return s;
    return { ...s, points: s.points.map((p) => ({ ...p, x: p.x + d.x, y: p.y + d.y })) };
  });
}

// ---------- Who drew it ----------

/** How to say who drew a stroke: the person's handle, or "agent <model>". */
export function authorName(by: StrokeAuthor | undefined): string {
  if (!by || by.kind === "human") return by?.id ?? "the person";
  return `agent ${by.model ?? by.id ?? ""}`.trim();
}

/** A key per author, for grouping. */
export const authorKey = (by: StrokeAuthor | undefined) => (by?.kind === "agent" ? `agent:${by.id ?? by.model ?? ""}` : `human:${by?.id ?? ""}`);

// ---------- Shapes from an agent ----------

/**
 * One shape an agent draws, in the place's units (sheet mm, board mm, page px, scratch mm).
 * Kept small on purpose: a model gets a few labelled boxes and arrows right far more often than
 * coordinates of a freehand line (D0128 §2).
 */
export type AgentShape =
  | { kind: "box" | "ellipse"; at: Pt; w: number; h: number; label?: string }
  | { kind: "line" | "arrow"; from: Pt; to: Pt; label?: string }
  | { kind: "text"; at: Pt; text: string; size?: number }
  | { kind: "step"; at: Pt; n: number }
  | { kind: "freehand"; points: Pt[] };

export interface AgentShapeOptions {
  /** Line width in the place's units. */
  width: number;
  /** Text height in the place's units. */
  textSize: number;
  /** Stroke ids: a prefix, numbered. */
  idPrefix: string;
  /** Applied to every stroke a shape makes (D0128 anchors). */
  anchor?: (i: number) => StrokeAnchor | undefined;
}

/** Default line width and text size per kind of place: sheet and board mm, page and window px, scratch mm. */
export function agentInkScale(space: InkSpace): { width: number; textSize: number } {
  switch (space.type) {
    case "sheet":
    case "scratch":
      return { width: 0.35, textSize: 2.5 };
    case "board":
      return { width: 0.25, textSize: 1.5 };
    default:
      return { width: 2, textSize: 14 };
  }
}

/**
 * Turn an agent's shapes into strokes. A box or ellipse with a label gets its text centred inside
 * (which is also what `inkDiagram` reads as a block, so an agent's block diagram can become a
 * schematic sketch like a person's); a line or arrow with a label gets it beside its middle.
 */
export function agentStrokes(shapes: AgentShape[], o: AgentShapeOptions): Stroke[] {
  const out: Stroke[] = [];
  let n = 0;
  const base = (i: number): Pick<Stroke, "id" | "width" | "color" | "tool"> & { anchor?: StrokeAnchor } => {
    const a = o.anchor?.(i);
    return { id: `${o.idPrefix}-${++n}`, width: o.width, color: "agent", tool: "pen", ...(a ? { anchor: a } : {}) };
  };
  const text = (i: number, t: string, at: Pt, size = o.textSize): Stroke => ({ ...base(i), points: [{ x: at.x, y: at.y }], shape: "text", text: t, size });
  shapes.forEach((s, i) => {
    switch (s.kind) {
      case "box":
      case "ellipse": {
        const a = { x: s.at.x, y: s.at.y }, b = { x: s.at.x + s.w, y: s.at.y + s.h };
        out.push({ ...base(i), points: [a, b], shape: s.kind === "box" ? "rect" : "ellipse" });
        if (s.label) {
          const size = Math.min(o.textSize, s.h * 0.5, (s.w * 0.9) / (0.6 * Math.max(1, s.label.length)));
          const w = textWidth(s.label, size);
          out.push(text(i, s.label, { x: a.x + (s.w - w) / 2, y: a.y + (s.h - size) / 2 }, Math.max(size, o.textSize * 0.4)));
        }
        break;
      }
      case "line":
      case "arrow": {
        out.push({ ...base(i), points: [{ ...s.from }, { ...s.to }], shape: s.kind });
        if (s.label) {
          const mid = { x: (s.from.x + s.to.x) / 2, y: (s.from.y + s.to.y) / 2 };
          const horizontal = Math.abs(s.to.x - s.from.x) >= Math.abs(s.to.y - s.from.y);
          const size = o.textSize * 0.8;
          out.push(text(i, s.label, horizontal ? { x: mid.x - textWidth(s.label, size) / 2, y: mid.y - size - o.width * 2 } : { x: mid.x + o.width * 3, y: mid.y - size / 2 }, size));
        }
        break;
      }
      case "text":
        out.push(text(i, s.text, s.at, s.size));
        break;
      case "step":
        out.push({ ...base(i), points: [{ ...s.at }], shape: "step", text: String(s.n), size: o.textSize * 1.6 });
        break;
      case "freehand":
        if (s.points.length) out.push({ ...base(i), points: s.points.map((p) => ({ x: p.x, y: p.y })) });
        break;
    }
  });
  return out;
}

// ---------- Roughening ----------

/** A small, fast seeded random (mulberry32), so a stroke always wobbles the same way. */
function rng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) (h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)), (h = (h << 13) | (h >>> 19));
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A shape's outline as if drawn by hand (D0128 §2): each side becomes a gently bowed line with
 * slightly overshooting ends, by an amount that grows with the side's length but stays small
 * (about 1 % of the side, at most 2 line widths). Text and steps aren't roughened; freehand lines
 * are already hand-drawn. Deterministic: seeded by the stroke id. FITTED by eye, not from any reference.
 */
export function roughOutline(s: Pick<Stroke, "id" | "points" | "shape" | "text" | "size" | "width">): Pt[] {
  if (!s.shape || s.shape === "text" || s.shape === "step") return strokeOutline(s);
  const r = rng(s.id);
  const pts = strokeOutline(s);
  const out: Pt[] = [];
  const wob = (len: number) => Math.min(len * 0.012, s.width * 2) * (r() * 2 - 1);
  const segs = s.shape === "ellipse" ? 1 : pts.length - 1;
  if (s.shape === "ellipse") {
    // Wobble the radius a little along the curve, and don't quite close it.
    const cx = (s.points[0]!.x + (s.points[1] ?? s.points[0]!).x) / 2, cy = (s.points[0]!.y + (s.points[1] ?? s.points[0]!).y) / 2;
    const k1 = r() * 0.03, k2 = r() * Math.PI * 2, gap = 0.04 + r() * 0.06;
    for (let i = 0; i < pts.length; i++) {
      const t = i / (pts.length - 1);
      const f = 1 + k1 * Math.sin(t * Math.PI * 2 + k2);
      const p = pts[i]!;
      out.push({ x: cx + (p.x - cx) * f, y: cy + (p.y - cy) * f });
    }
    out.push({ x: cx + (pts[1]!.x - cx) * (1 + gap * 0.3), y: cy + (pts[1]!.y - cy) * (1 + gap * 0.3) });
    return out;
  }
  for (let i = 0; i < segs; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!len) continue;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const over = Math.min(len * 0.02, s.width * 1.5);
    const bow = wob(len);
    const start = i === 0 ? { x: a.x - ux * over * r(), y: a.y - uy * over * r() } : { x: a.x + wob(len) * 0.3, y: a.y + wob(len) * 0.3 };
    const end = { x: b.x + ux * over * r(), y: b.y + uy * over * r() };
    const steps = Math.max(2, Math.min(12, Math.round(len / (s.width * 6))));
    for (let k = 0; k <= steps; k++) {
      if (k === 0 && out.length) continue;
      const t = k / steps;
      const bulge = Math.sin(t * Math.PI) * bow;
      out.push({ x: start.x + (end.x - start.x) * t - uy * bulge, y: start.y + (end.y - start.y) * t + ux * bulge });
    }
  }
  return out.length ? out : pts;
}

// ---------- Playback ----------

/** How long a stroke takes to draw at about hand speed (D0128 §3), in ms: 60 mm/s for sheet mm, 400 px/s on pages and windows, 150–1200 ms each. FITTED by eye. */
export function strokeDrawTime(s: Pick<Stroke, "points" | "shape" | "text" | "size" | "width">, space: InkSpace): number {
  const pts = strokeOutline(s);
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  if (s.shape === "text") len = textWidth(s.text ?? "", s.size ?? 3) * 2;
  const speed = space.type === "sheet" || space.type === "board" || space.type === "scratch" ? 60 : 400;
  return Math.round(Math.max(150, Math.min(1200, (len / speed) * 1000)));
}

/** Total playback time of a set of strokes, with a short pause between them, in ms. */
export const playbackTime = (strokes: Stroke[], space: InkSpace, pause = 120) => strokes.reduce((t, s) => t + strokeDrawTime(s, space) + pause, 0);
