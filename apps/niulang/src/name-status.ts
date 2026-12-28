/**
 * What the line over the feature tree says of names (batch 16 item 18, batch 49). Only of names something uses or a person
 * gave: a pad joined onto a face covers or cuts it as it should, and the name that face had from its feature, which nobody
 * uses, is nothing to look into (every fresh example began with such a line). The face's card still says it.
 */
import type { FaceFit, NamedRef } from "@niulang/core";

type V = readonly [number, number, number];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const from = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** How far apart pieces may be and still count as one surface, mm: the drawn triangles' own error, as `geometryOf` allows an axis. */
const NEAR = 0.05;

/**
 * Whether the pieces lie in one plane, at one height, or round one axis: then they do for a mate or a sketch what the
 * whole face did. (`geometryOf` takes parallel planes at any height as one, for faces a person names together.)
 */
export function oneSurface(pieces: readonly FaceFit[]): boolean {
  const a = pieces[0];
  if (!a) return true;
  return pieces.every((p) => {
    if (p.surface !== a.surface) return false;
    if (p.surface === "plane") return dot(p.normal!, a.normal!) > 0.999 && Math.abs(dot(from(p.centroid, a.centroid), a.normal!)) < NEAR;
    if (p.surface !== "cylinder" || !p.axisPoint || !a.axisPoint) return false;
    const w = from(p.axisPoint, a.axisPoint), along = dot(w, a.axis!);
    const off = Math.sqrt(Math.max(0, dot(w, w) - along * along));
    return Math.abs(dot(p.axis!, a.axis!)) > 0.999 && off < NEAR && Math.abs(p.radius! - a.radius!) < NEAR;
  });
}

export interface NameNow {
  ref: Pick<NamedRef, "name" | "lost">;
  /** Something uses it, or a person gave it. */
  matters: boolean;
  /** Its faces, when a feature made it one and it has several now; else empty. */
  pieces: readonly FaceFit[];
}

export function nameStatus(names: readonly NameNow[]): string[] {
  const m = names.filter((n) => n.matters), lost = m.filter((n) => n.ref.lost).length;
  return [
    ...m.filter((n) => n.pieces.length > 1 && !oneSurface(n.pieces)).map((n) => `${n.ref.name} split into ${n.pieces.length}`),
    ...(lost ? [`${lost} name${lost === 1 ? "" : "s"} lost`] : []),
  ];
}
