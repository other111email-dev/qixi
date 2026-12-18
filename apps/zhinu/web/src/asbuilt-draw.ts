/**
 * Drawing a unit's as-built layer over the schematic (D0119): bodge wires as
 * dashed lines between their pins, cuts as a cut mark, value changes next to
 * the part (new value, old struck through), parts added / removed / replaced
 * as boxes. Each mark carries who logged it and when. Derived from the unit's
 * log; the design is not touched.
 */
import { type AsBuiltMark, markWho, type Place, type Project } from "@zhinu/core";
import type { Scene } from "@zhinu/render";
import type { objectBoxes, View } from "./draw.ts";
import { FONT } from "./draw.ts";
import { centreOf, type Located, locate, type OverlayColors } from "./overlays.ts";

type Boxes = ReturnType<typeof objectBoxes>;

export interface PlacedMark {
  mark: AsBuiltMark;
  a?: Located | undefined;
  b?: Located | undefined;
  p?: Located | undefined;
}

/** The marks that have something on this sheet. */
export function placeMarks(marks: AsBuiltMark[], scene: Scene, boxes: Boxes, itemNets: Map<string, string>, project: Project): PlacedMark[] {
  const at = (pl: Place | undefined) => (pl ? locate(pl.anchor, scene, boxes, itemNets, project) : undefined);
  return marks.flatMap((mark) => {
    const placed: PlacedMark = { mark, a: at(mark.from), b: at(mark.to), p: at(mark.place) };
    return placed.a || placed.b || placed.p ? [placed] : [];
  });
}

const SX = (v: View, p: { x: number; y: number }) => ({ x: p.x * v.scale + v.ox, y: p.y * v.scale + v.oy });
const colorOf = (m: AsBuiltMark, c: OverlayColors) => (m.action === "cut" || m.action === "remove" ? c.attention : m.action === "add" ? c.good : c.warn);

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, lines: { text: string; strike?: boolean; bold?: boolean; small?: boolean }[], color: string, c: OverlayColors, focus: boolean) {
  ctx.save();
  const h = (l: { small?: boolean }) => (l.small ? 11 : 14);
  const w = Math.max(...lines.map((l) => ((ctx.font = `${l.bold ? "600 " : ""}${l.small ? 10 : 12}px ${FONT}`), ctx.measureText(l.text).width))) + 12;
  const H = lines.reduce((n, l) => n + h(l) + 2, 6);
  ctx.fillStyle = c.card;
  ctx.strokeStyle = color;
  ctx.lineWidth = focus ? 3 : 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, H, 5);
  ctx.fill();
  ctx.stroke();
  let ty = y + 3;
  for (const l of lines) {
    ctx.font = `${l.bold ? "600 " : ""}${l.small ? 10 : 12}px ${FONT}`;
    ctx.fillStyle = l.small ? c.muted : c.text;
    ctx.textBaseline = "top";
    ctx.fillText(l.text, x + 6, ty);
    if (l.strike) {
      const tw = ctx.measureText(l.text).width;
      ctx.strokeStyle = c.attention;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x + 6, ty + h(l) / 2);
      ctx.lineTo(x + 6 + tw, ty + h(l) / 2);
      ctx.stroke();
    }
    ty += h(l) + 2;
  }
  ctx.restore();
}

/** Draw the placed marks. `focus`: the mark id to emphasise. */
export function drawAsBuilt(ctx: CanvasRenderingContext2D, v: View, items: PlacedMark[], c: OverlayColors, focus?: string): void {
  for (const { mark: m, a, b, p } of items) {
    const color = colorOf(m, c);
    const hot = m.id === focus;
    const who = markWho(m);
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = hot ? 4 : 2.5;
    if (m.action === "wire" && a && b) {
      const pa = SX(v, centreOf(a)), pb = SX(v, centreOf(b));
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      // A gentle arc so a bodge doesn't hide the wires under it.
      const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2, dx = pb.x - pa.x, dy = pb.y - pa.y, len = Math.hypot(dx, dy) || 1;
      ctx.moveTo(pa.x, pa.y);
      ctx.quadraticCurveTo(mx - (dy / len) * 18, my + (dx / len) * 18, pb.x, pb.y);
      ctx.stroke();
      ctx.setLineDash([]);
      for (const q of [pa, pb]) (ctx.beginPath(), ctx.arc(q.x, q.y, 4, 0, Math.PI * 2), ctx.fill());
      ctx.restore();
      pill(ctx, mx - (dy / len) * 18 + 6, my + (dx / len) * 18 - 8, [{ text: m.label, bold: true }, { text: who, small: true }], color, c, hot);
      continue;
    }
    if (m.action === "cut") {
      // The cut mark sits on the `to` end (the pin taken off), a little toward the other end when both are on this sheet.
      const end = b ?? a ?? p;
      if (!end) (ctx.restore(), 0);
      else {
        const q = SX(v, centreOf(end));
        const other = a && b ? SX(v, centreOf(a)) : undefined;
        const t = other ? 0.18 : 0;
        const cx = other ? q.x + (other.x - q.x) * t : q.x, cy = other ? q.y + (other.y - q.y) * t : q.y;
        ctx.lineWidth = hot ? 5 : 3.5;
        for (const s of [-1, 1]) (ctx.beginPath(), ctx.moveTo(cx - 7, cy - 7 * s), ctx.lineTo(cx + 7, cy + 7 * s), ctx.stroke());
        ctx.restore();
        pill(ctx, cx + 10, cy - 24, [{ text: m.label, bold: true }, { text: who, small: true }], color, c, hot);
      }
      continue;
    }
    const spot = p ?? a;
    if (!spot) {
      ctx.restore();
      continue;
    }
    if (spot.box && (m.action === "add" || m.action === "remove" || m.action === "replace")) {
      const lo = SX(v, spot.box.min), hi = SX(v, spot.box.max);
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(lo.x - 4, lo.y - 4, hi.x - lo.x + 8, hi.y - lo.y + 8);
      if (m.action === "remove") (ctx.beginPath(), ctx.moveTo(lo.x - 4, lo.y - 4), ctx.lineTo(hi.x + 4, hi.y + 4), ctx.stroke());
    }
    ctx.restore();
    const at = spot.box ? SX(v, { x: spot.box.max.x, y: spot.box.min.y }) : SX(v, centreOf(spot));
    const lines = m.action === "value" ? [{ text: m.now ?? "?", bold: true }, ...(m.was ? [{ text: m.was, strike: true }] : []), { text: who, small: true }] : [{ text: m.label, bold: true }, { text: who, small: true }];
    pill(ctx, at.x + 8, at.y - 8, lines, color, c, hot);
  }
}
