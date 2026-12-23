/**
 * What a face or an edge is, in one line, for its card (batch 16 item 16, Niulang D0109): "Plane, facing +X ·
 * 30 × 30 mm · 900 mm²", "Cylinder Ø6 · 12 mm long", "Straight · 30 mm · 90° convex". From the face fits and
 * mesh edges the viewer already has (niulang-core faces.ts, measure.ts); sizes are from the triangles (FITTED).
 */
import { type FaceFit, fitWords, type MeshEdge, type Vec3 } from "@niulang/core";

/** A length for words: up to 2 decimals, no trailing zeros ("30", "6.35"). */
const mm = (x: number) => String(Math.abs(x) < 0.005 ? 0 : +x.toFixed(2));

const AXES: [string, Vec3][] = [["+X", [1, 0, 0]], ["−X", [-1, 0, 0]], ["+Y", [0, 1, 0]], ["−Y", [0, -1, 0]], ["+Z", [0, 0, 1]], ["−Z", [0, 0, -1]]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** "+X" when the normal is along an axis (within ~1°), else the rounded vector. */
export function facing(n: Vec3): string {
  for (const [w, a] of AXES) if (dot(n, a) > 0.9998) return w;
  return `(${n.map((x) => +x.toFixed(2)).join(", ")})`;
}

/** The face in one line. */
export function faceWords(f: Pick<FaceFit, "surface" | "normal" | "axis" | "radius" | "span" | "bbox" | "area" | "fit">): string {
  // A face found on a mesh says how well it fits (Niulang 0242).
  const fitted = fitWords(f);
  return fitted ? `${shapeWords(f)} · ${fitted}` : shapeWords(f);
}

function shapeWords(f: Pick<FaceFit, "surface" | "normal" | "axis" | "radius" | "span" | "bbox" | "area">): string {
  const area = `${f.area >= 100 ? Math.round(f.area) : +f.area.toFixed(1)} mm²`;
  if (f.surface === "cylinder" && f.radius !== undefined) {
    const long = f.span ? ` · ${mm(f.span[1] - f.span[0])} mm long` : "";
    return `Cylinder Ø${mm(2 * f.radius)}${long} · ${area}`;
  }
  if (f.surface === "plane" && f.normal) {
    const [lo, hi] = f.bbox;
    const ext = [0, 1, 2].map((k) => hi[k]! - lo[k]!);
    // The two sizes in the plane: drop the axis it faces along (or, tilted, the smallest extent).
    const along = AXES.findIndex(([, a]) => Math.abs(dot(f.normal!, a)) > 0.9998);
    const drop = along >= 0 ? Math.floor(along / 2) : ext.indexOf(Math.min(...ext));
    const two = ext.filter((_, k) => k !== drop).sort((a, b) => b - a);
    return `Plane, facing ${facing(f.normal)} · ${mm(two[0]!)} × ${mm(two[1]!)} mm · ${area}`;
  }
  return `Curved face · ${area}`;
}

/** The corner at an edge between two flat faces: the angle inside the solid, and whether it sticks out (convex). */
export function cornerOf(edge: Pick<MeshEdge, "mid">, a: Pick<FaceFit, "normal" | "axisPoint" | "bbox">, b: Pick<FaceFit, "normal" | "axisPoint" | "bbox">): { angle: number; convex: boolean } | undefined {
  if (!a.normal || !b.normal) return undefined;
  const between = (Math.acos(Math.max(-1, Math.min(1, dot(a.normal, b.normal)))) * 180) / Math.PI;
  // Face b's middle behind face a's plane (outward normals): the solid is on that side, the corner sticks out.
  const cb = b.axisPoint ?? b.bbox[0].map((x, k) => (x + b.bbox[1][k]!) / 2) as Vec3;
  const convex = dot(sub(cb, edge.mid), a.normal) < 1e-6;
  return { angle: Math.round((convex ? 180 - between : 180 + between) * 10) / 10, convex };
}

/** The edge in one line. */
export function edgeWords(edge: Pick<MeshEdge, "straight" | "length" | "circle" | "mid">, a?: Pick<FaceFit, "normal" | "axisPoint" | "bbox">, b?: Pick<FaceFit, "normal" | "axisPoint" | "bbox">): string {
  const shape = edge.circle ? (edge.circle.full ? `Circle Ø${mm(2 * edge.circle.radius)}` : `Arc R${mm(edge.circle.radius)}`) : edge.straight ? "Straight" : "Curved";
  const c = a && b ? cornerOf(edge, a, b) : undefined;
  return [shape, `${mm(edge.length)} mm`, c ? `${c.angle}° ${c.convex ? "convex" : "concave"}` : undefined].filter(Boolean).join(" · ");
}
