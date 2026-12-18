/**
 * A board's holes in words (Niulang D0026): "33 holes: 4 mounting (3.2 mm, plated), 29 plated pad holes
 * (10 × 0.8 mm, …), no vias". The counts come from the board (kb-niulang `drillCounts`); this only words them,
 * so the agent and a person with no model read the same sentence.
 */
import type { DrillCounts, DrillKind, DrillSize } from "./api.ts";

const NAMES: Record<DrillKind, [string, string]> = {
  mounting: ["mounting hole", "mounting holes"],
  "plated-pad": ["plated pad hole", "plated pad holes"],
  "non-plated": ["non-plated hole", "non-plated holes"],
  via: ["via", "vias"],
  "via-blind-buried": ["blind/buried via", "blind/buried vias"],
};

const mm = (x: number) => `${Number(x.toFixed(3))} mm`;
const size = (s: DrillSize, kind: DrillKind) =>
  `${s.count} × ${s.slot ? `${mm(s.slot[0])} × ${mm(s.slot[1]).replace(/ mm$/, "")} mm slot` : mm(s.diameter)}${kind === "mounting" ? (s.plated ? " plated" : " non-plated") : ""}`;

export function formatDrills(d: DrillCounts): string {
  if (!d.total) return "No drilled holes on the board.";
  const parts = d.kinds.filter((k) => k.count).map((k) => `${k.count} ${NAMES[k.kind][k.count === 1 ? 0 : 1]} (${k.sizes.map((s) => size(s, k.kind)).join(", ")})`);
  const none = (["via"] as const).filter((k) => !d.kinds.some((x) => x.kind === k && x.count)).map((k) => `no ${NAMES[k][1]}`);
  return `${d.total} drilled holes: ${[...parts, ...none].join("; ")}.`;
}
