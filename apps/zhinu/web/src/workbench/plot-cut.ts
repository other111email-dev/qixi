/**
 * A trace that was cut off (Qixi Q0116), as a scope's own screen shows it: the line runs along the edge of
 * the range where its points are missing, and that part is marked. The missing points stay missing in the data, so nothing
 * is measured, hovered or exported from the edge.
 */
import type { TraceCut } from "@zhinu/core";
import type uPlot from "uplot";

export function drawCut(u: uPlot, xs: readonly number[], ys: readonly (number | null)[], cut: TraceCut, o: { /** The trace's name, and its place among the strip's. */ name: string; place: number; scale: string; colour: string; width: number; mark: string }): void {
  const { ctx } = u, dpr = devicePixelRatio, { left, top, width, height } = u.bbox;
  const px = (i: number) => u.valToPos(xs[i]!, "x", true);
  const edge = (side: string) => u.valToPos(side === "^" ? cut.high : cut.low, o.scale, true);
  const y = (i: number) => {
    const v = ys[i];
    return cut.sides[i] !== "." ? edge(cut.sides[i]!) : typeof v === "number" && Number.isFinite(v) ? u.valToPos(v, o.scale, true) : undefined;
  };
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  ctx.lineJoin = "round";
  ctx.strokeStyle = o.colour;
  ctx.lineWidth = o.width * dpr;
  ctx.beginPath();
  // Blank without being cut off: another trace's row in an export.
  const own = xs.map((_, i) => i).filter((i) => y(i) !== undefined);
  own.forEach((i, k) => (k ? ctx.lineTo(px(i), y(i)!) : ctx.moveTo(px(i), y(i)!)));
  ctx.stroke();
  // What was cut off: thick along the edge, and in words, since a colour alone says little.
  ctx.strokeStyle = o.mark;
  ctx.lineWidth = 4 * dpr;
  ctx.beginPath();
  own.forEach((i, k) => {
    if (cut.sides[i] === ".") return;
    const x = px(i), at = edge(cut.sides[i]!), next = own[k + 1];
    ctx.moveTo(x - dpr, at);
    ctx.lineTo(next !== undefined && cut.sides[next] === cut.sides[i] ? px(next) : x + dpr, at);
  });
  ctx.stroke();
  // Beyond the edge, where the axis leaves room and no trace can be.
  ctx.font = `${11 * dpr}px system-ui, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = o.mark;
  for (const side of ["^", "_"]) if (cut.sides.includes(side)) ctx.fillText(`${o.name} cut off here`, left + (6 + 110 * o.place) * dpr, edge(side) + (side === "^" ? -10 : 10) * dpr);
  ctx.restore();
}
