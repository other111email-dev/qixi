/**
 * Where two nets run side by side, marked over the layout (D0535): asked for from a net's card on the schematic. Drawn
 * over the board only, nothing is added to it, and the view stays where the person left it (Q0044).
 */
import type { Methods } from "@zhinu/core";
import { registerLayoutOverlay } from "./tools.ts";

export type Beside = Methods["parasitics.beside"]["result"];
const mm = (p: { x: number; y: number }) => ({ x: p.x / 1e6, y: p.y / 1e6 });

let off: (() => void) | undefined;
/** Mark these places in every layout window; undefined takes the mark away. */
export function markBeside(b: Beside | undefined): void {
  off?.();
  off = b && registerLayoutOverlay((g, v) => {
    // In short pieces: what is off screen has no place there, and the rest of a long run still shows.
    const pieces = b.runs.flatMap((r) => {
      const n = Math.max(1, Math.ceil(Math.hypot(r.to.x - r.from.x, r.to.y - r.from.y) / 500_000));
      const at = (k: number) => v.project(mm({ x: r.from.x + ((r.to.x - r.from.x) * k) / n, y: r.from.y + ((r.to.y - r.from.y) * k) / n }));
      return Array.from({ length: n }, (_, k) => [at(k), at(k + 1)] as const).flatMap(([p, q]) => (p && q ? [[p, q] as const] : []));
    });
    g.canvas.dataset["beside"] = String(pieces.length); // for the browser test
    g.save();
    g.lineCap = "round";
    for (const [width, colour] of [[9, "#000000"], [5, "#ffd84a"]] as const) {
      g.lineWidth = width;
      g.strokeStyle = colour;
      g.beginPath();
      for (const [p, q] of pieces) {
        g.moveTo(p.x, p.y);
        g.lineTo(q.x, q.y);
      }
      g.stroke();
    }
    g.font = "12px system-ui, sans-serif";
    const mid = pieces[pieces.length >> 1]?.[0], text = mid ? `${b.net} beside ${b.other}` : `${b.net} beside ${b.other}: outside this view`;
    const wide = g.measureText(text).width + 10;
    const at = mid ? { x: Math.max(4, Math.min(mid.x + 10, g.canvas.clientWidth - wide - 4)), y: Math.max(4, mid.y - 24) } : { x: 10, y: 34 };
    g.fillStyle = "#000000cc";
    g.fillRect(at.x, at.y, wide, 18);
    g.fillStyle = "#ffd84a";
    g.fillText(text, at.x + 5, at.y + 13);
    g.restore();
  });
}
