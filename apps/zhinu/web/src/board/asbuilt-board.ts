/**
 * A unit's as-built layer on the board view (D0119): the same marks as the
 * schematic, anchored on pads. A wire or cut is a ring on each end pad and
 * (wire) a dashed line between them; a part is a ring on its first pad. Each
 * label says who logged it and when.
 */
import { type AsBuiltMark, markWho, type Net, type Place } from "@zhinu/core";
import type { BoardAnchor, BoardMarker, BoardViewer } from "./api.ts";

const COLORS = { warn: "#dd6b20", attention: "#e53e3e", good: "#2f855a" };
const colorOf = (m: AsBuiltMark) => (m.action === "cut" || m.action === "remove" ? COLORS.attention : m.action === "add" ? COLORS.good : COLORS.warn);

/** The pad a place is on the board: a pin is its pad; a part, its first pin's pad; a net, none (it has no spot). */
function padOf(pl: Place | undefined, nets: Net[]): string | undefined {
  if (!pl) return undefined;
  if (pl.kind === "pin") return `${pl.ref}.${pl.pin}`;
  if (pl.kind === "part") {
    for (const n of nets) {
      const node = n.nodes.find((x) => x.ref === pl.ref);
      if (node) return `${node.ref}.${node.pin}`;
    }
  }
  return undefined;
}

/** Show `marks` on `viewer`; returns what removes them. */
export function asBuiltBoard(viewer: BoardViewer, marks: AsBuiltMark[], nets: Net[], focus?: string): () => void {
  const markers: BoardMarker[] = [];
  const lines: { a: BoardAnchor; b: BoardAnchor; color: string; label: string; hot: boolean }[] = [];
  for (const m of marks) {
    const a = padOf(m.from, nets), b = padOf(m.to, nets), p = padOf(m.place, nets);
    const color = colorOf(m);
    const tag = `${m.label} · ${markWho(m)}`;
    const hot = m.id === focus;
    for (const [pad, i] of [[a, 0], [b, 1], [p, 2]] as const) {
      if (pad) markers.push({ id: `asbuilt:${m.id}:${i}`, at: { pad }, color, style: "ring", size: hot ? 34 : 26, ...(i === (b ? 1 : 0) || i === 2 ? { label: m.label } : {}) });
    }
    if (m.action === "wire" && a && b) lines.push({ a: { pad: a }, b: { pad: b }, color, label: tag, hot });
  }
  viewer.setMarkers("asbuilt", markers);
  const off = viewer.addOverlay((ctx, view) => {
    for (const l of lines) {
      const pa = view.anchor(l.a), pb = view.anchor(l.b);
      if (!pa || !pb) continue;
      ctx.save();
      ctx.strokeStyle = ctx.fillStyle = l.color;
      ctx.lineWidth = l.hot ? 4 : 2.5;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = "11px sans-serif";
      ctx.fillText(l.label, (pa.x + pb.x) / 2 + 6, (pa.y + pb.y) / 2 - 6);
      ctx.restore();
    }
  });
  return () => {
    viewer.setMarkers("asbuilt", []);
    off();
  };
}
