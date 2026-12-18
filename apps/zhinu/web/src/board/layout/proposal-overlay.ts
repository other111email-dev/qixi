/**
 * The "proposed" marking over a board drawn with its pending proposals applied (D0309). The copper and the
 * moved parts themselves are drawn by the board view in their real colours (proposal-board.ts afterLayout);
 * this adds only:
 * - a thin dashed outline just outside each proposed track, via and pour, in a neutral ink (white on a dark board
 *   background, near-black on a light one): it reads on red and blue copper alike and, being an outline
 *   in no layer's colour, doesn't look like another layer (Ben, 2026-11-27: "the green is confusing … thought
 *   it was another layer");
 * - moved parts: a dashed box at the new spot, the old spot faint with a line to the new one, the name;
 * - what a proposal removes (an unroute's tracks): faint and dashed in its layer's colour.
 * Before held: nothing (the board is shown without the proposals). After held: no old spots, no removals.
 * The hovered line on the card is drawn in the accent colour.
 */
import { instanceBox, type Layout, type NmPoint, topCell } from "@zhinu/board";
import type { OverlayView } from "../api.ts";
import type { Compare } from "../../proposal-view.ts";
import type { LayoutChange } from "./proposal-board.ts";

type Pt = { x: number; y: number };
const HOT = "#b393ff";
const toMm = (p: NmPoint) => ({ x: p.x / 1e6, y: p.y / 1e6 });

let scratch: HTMLCanvasElement | undefined;
/** A canvas the size of `g`'s, cleared, with the same transform (the overlay draws in screen px). */
function scratchFor(g: CanvasRenderingContext2D): CanvasRenderingContext2D | undefined {
  const c = g.canvas as HTMLCanvasElement;
  if (typeof document === "undefined" || !c.width || !c.height) return undefined;
  scratch ??= document.createElement("canvas");
  if (scratch.width !== c.width || scratch.height !== c.height) (scratch.width = c.width), (scratch.height = c.height);
  const s = scratch.getContext("2d");
  if (!s) return undefined;
  s.setTransform(1, 0, 0, 1, 0, 0);
  s.clearRect(0, 0, c.width, c.height);
  s.setTransform(g.getTransform());
  return s;
}

const proj = (v: OverlayView, pts: NmPoint[]) => pts.map((p) => v.project(toMm(p))).filter((q): q is Pt => !!q);
function line(g: CanvasRenderingContext2D, pts: Pt[], close = false) {
  g.beginPath();
  pts.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
  if (close) g.closePath();
}

export interface ProposalOverlayOpts {
  before: Layout;
  after: Layout;
  changes: LayoutChange[];
  compare: Compare;
  /** Keys of the hovered line (or a group's lines). */
  hot: Set<string>;
  focus?: string;
  /** The board's background is dark (not the app's theme: the board is drawn dark on both). */
  dark: boolean;
  /** A layer's colour as the board draws it. */
  color(layer: string): string;
}

export function drawProposals(g: CanvasRenderingContext2D, v: OverlayView, o: ProposalOverlayOpts): void {
  if (o.compare === "before" || !o.changes.length) return;
  const ink = o.dark ? "#ffffff" : "#1b1b1f";
  const gap = 2.5;
  const added = o.changes.filter((c) => c.mark !== "−");
  // Tracks: a dashed band a little wider than the track, with the track itself cut out of it, so only a
  // dashed outline remains on each side and the copper underneath shows as it is.
  const tracks = added.filter((c) => c.shape?.geom.type === "path");
  const s = tracks.length ? scratchFor(g) : undefined;
  if (s) {
    s.lineCap = "round";
    s.lineJoin = "round";
    for (const c of tracks) {
      const geom = c.shape!.geom as { points: NmPoint[]; width: number };
      const pts = proj(v, geom.points);
      const w = Math.max(1, (geom.width / 1e6) * v.scale);
      s.strokeStyle = o.hot.has(c.key) ? HOT : ink;
      s.setLineDash(o.hot.has(c.key) ? [] : [5, 4]);
      s.lineWidth = w + 2 * (gap + 1.2);
      line(s, pts);
      s.stroke();
    }
    s.globalCompositeOperation = "destination-out";
    s.setLineDash([]);
    for (const c of tracks) {
      const geom = c.shape!.geom as { points: NmPoint[]; width: number };
      s.lineWidth = Math.max(1, (geom.width / 1e6) * v.scale) + 2 * gap;
      line(s, proj(v, geom.points));
      s.stroke();
    }
    s.globalCompositeOperation = "source-over";
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 0.85;
    g.drawImage(s.canvas, 0, 0);
    g.restore();
  }
  g.save();
  g.lineWidth = 1.2;
  for (const c of added) {
    const hot = o.hot.has(c.key);
    g.strokeStyle = hot ? HOT : ink;
    g.globalAlpha = 0.85;
    g.setLineDash(hot ? [] : [5, 4]);
    g.lineWidth = hot ? 2 : 1.2;
    if (c.via) {
      const q = v.project(toMm(c.via.at));
      if (!q) continue;
      g.beginPath();
      g.arc(q.x, q.y, Math.max(2, (c.via.diameter / 2e6) * v.scale) + gap, 0, 2 * Math.PI);
      g.stroke();
    } else if (c.zone || (c.shape && c.shape.geom.type !== "path")) {
      const pts = proj(v, c.points);
      if (pts.length >= 2) (line(g, pts, true), g.stroke());
    }
  }
  // Moved parts: dashed box at the new spot; the old one faint, a line between, the name.
  const topA = topCell(o.after), topB = topCell(o.before);
  g.font = "11px system-ui";
  for (const c of o.changes) {
    if (!c.part) continue;
    const hot = o.hot.has(c.key) || o.focus === c.part;
    const ia = topA.instances.find((i) => i.name === c.part), ib = topB.instances.find((i) => i.name === c.part);
    const na = ia && instanceBox(o.after, ia, { courtyard: false });
    const nb = ib && instanceBox(o.before, ib, { courtyard: false });
    const rect = (b: { x0: number; y0: number; x1: number; y1: number }) => {
      const p = v.project({ x: b.x0 / 1e6, y: b.y0 / 1e6 }), q = v.project({ x: b.x1 / 1e6, y: b.y1 / 1e6 });
      return p && q ? { x: Math.min(p.x, q.x) - gap, y: Math.min(p.y, q.y) - gap, w: Math.abs(q.x - p.x) + 2 * gap, h: Math.abs(q.y - p.y) + 2 * gap } : undefined;
    };
    const ra = na && rect(na), rb = nb && rect(nb);
    if (rb && o.compare !== "after") {
      g.globalAlpha = 0.35;
      g.strokeStyle = ink;
      g.setLineDash([2, 3]);
      g.lineWidth = 1;
      g.strokeRect(rb.x, rb.y, rb.w, rb.h);
      if (ra) {
        g.beginPath();
        g.moveTo(rb.x + rb.w / 2, rb.y + rb.h / 2);
        g.lineTo(ra.x + ra.w / 2, ra.y + ra.h / 2);
        g.stroke();
      }
    }
    if (ra) {
      g.globalAlpha = 0.85;
      g.strokeStyle = hot ? HOT : ink;
      g.setLineDash(hot ? [] : [5, 4]);
      g.lineWidth = hot ? 2 : 1.2;
      g.strokeRect(ra.x, ra.y, ra.w, ra.h);
      g.fillStyle = hot ? HOT : ink;
      g.fillText(c.part, ra.x + ra.w + 3, ra.y + 10);
    }
  }
  // What goes away: faint and dashed in its own layer's colour (not while After is held).
  if (o.compare !== "after") {
    g.lineCap = "round";
    for (const c of o.changes) {
      if (c.mark !== "−") continue;
      const hot = o.hot.has(c.key);
      g.globalAlpha = hot ? 0.9 : 0.35;
      if (c.shape) {
        g.strokeStyle = hot ? HOT : o.color(c.shape.layer);
        g.setLineDash([3, 4]);
        g.lineWidth = c.shape.geom.type === "path" ? Math.max(1, (c.shape.geom.width / 1e6) * v.scale) : 1;
        const pts = proj(v, c.points);
        if (pts.length >= 2) (line(g, pts, c.shape.geom.type !== "path"), g.stroke());
      } else if (c.via) {
        const q = v.project(toMm(c.via.at));
        g.strokeStyle = hot ? HOT : ink;
        g.setLineDash([2, 3]);
        g.lineWidth = 1;
        if (q) (g.beginPath(), g.arc(q.x, q.y, Math.max(2, (c.via.diameter / 2e6) * v.scale), 0, 2 * Math.PI), g.stroke());
      } else if (c.zone) {
        g.strokeStyle = hot ? HOT : o.color(c.zone.layers[0]!);
        g.setLineDash([3, 4]);
        g.lineWidth = 1;
        const pts = proj(v, c.points);
        if (pts.length >= 2) (line(g, pts, true), g.stroke());
      }
    }
  }
  g.restore();
}
