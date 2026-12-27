/** Where a breadboard stands in its cell's assembly (Qixi Q0072, Niulang 0263): said in place.json, else beside the other parts. */
import type { Transform } from "@niulang/core";
import { besideIt, type BreadboardPlace, placePoint, type WiringView } from "@zhinu/core";
import type { Viewer } from "../viewer.ts";
import type { Stand, WiredScene } from "./scene.ts";

/** To the left of the parts as designed, 15 mm clear, its middle at theirs. Worked out, never written. */
export function besideParts(v: Pick<Viewer, "designedRange">, view: WiringView): BreadboardPlace {
  const x = v.designedRange([1, 0, 0]) ?? [0, 0], y = v.designedRange([0, 1, 0]) ?? [0, 0];
  const at = view.wiring.parts.flatMap((w) => { const p = view.parts.find((q) => q.ref === w.ref); return p && !besideIt(p) ? Object.values(p.connect.points).map((q) => placePoint(w.at, w.turn, q.at)) : []; });
  const right = Math.max(0, ...at.map((p) => p[0])), mid = at.length ? (Math.min(...at.map((p) => p[1])) + Math.max(...at.map((p) => p[1]))) / 2 : 0;
  return { schemaVersion: 1, at: [Math.round(x[0] - 15 - right), Math.round((y[0] + y[1]) / 2 - mid), 0], turn: 0, parts: {} };
}

/** The same place as text, so that one read again with nothing moved doesn't draw anything anew. */
export function standKey(view: WiringView, place: BreadboardPlace, start: Record<string, Transform>): string {
  const { at, turn, parts } = place;
  return JSON.stringify({ at, turn, held: Object.entries(parts).flatMap(([ref, p]) => (start[p.instance] && !view.unplaced?.includes(ref) ? [[ref, start[p.instance]]] : [])) });
}
export function standOf(key: string): Stand {
  const x = JSON.parse(key) as Omit<Stand, "held"> & { held: [string, Transform][] };
  return { ...x, held: new Map(x.held) };
}

/** The assembly's bodies the breadboard's scene draws instead (a servo's horn), for the viewer's `setDrawnElsewhere`. */
export const drawnByScene = (w: WiredScene, view: WiringView): string[] =>
  w.drawsOf().flatMap(({ ref, body }) => (view.place?.parts[ref] ? [`${view.place.parts[ref]!.instance}/${body}`] : []));
