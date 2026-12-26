/**
 * Faces of a STEP as the viewer needs them (Niulang D0016): each B-rep face's triangles, area, centroid and
 * normal, and which named reference (if any) it belongs to. A ref stores face fingerprints, never indices
 * (Niulang D0003); the viewer finds a ref's faces again by comparing fingerprints with the faces it just read
 * (surface type, centroid within 0.05 mm, area within 5 % (a tessellated circle has up to ~4 % less area than the exact one); FITTED tolerances, the same idea as the server's
 * re-matching but only for drawing).
 */
import type { FaceFingerprint, NamedRef, Vec3 } from "@niulang/core";
import type { OcctResult, StepFace } from "@qixi/step";
import { cross, dot, len, unit } from "./frames.ts";

export interface FaceInfo extends StepFace {
  area: number;
  centroid: Vec3;
  /** Mean normal (unit); `flat` if every triangle's normal is within ~1° of it. */
  normal: Vec3;
  flat: boolean;
}

export function faceInfo(r: OcctResult, f: StepFace): FaceInfo {
  const m = r.meshes[f.mesh]!;
  const pos = m.attributes.position.array, idx = m.index.array;
  let area = 0;
  const c: Vec3 = [0, 0, 0], n: Vec3 = [0, 0, 0];
  const normals: Vec3[] = [];
  for (let t = f.first; t <= f.last; t++) {
    const p = [0, 1, 2].map((k) => {
      const i = idx[t * 3 + k]! * 3;
      return [pos[i]!, pos[i + 1]!, pos[i + 2]!] as Vec3;
    }) as [Vec3, Vec3, Vec3];
    const e1: Vec3 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const e2: Vec3 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const x = cross(e1, e2), a = len(x) / 2;
    if (a === 0) continue;
    area += a;
    for (let k = 0; k < 3; k++) c[k] = c[k]! + (a * (p[0][k]! + p[1][k]! + p[2][k]!)) / 3;
    const u = unit(x);
    normals.push(u);
    for (let k = 0; k < 3; k++) n[k] = n[k]! + u[k]! * a;
  }
  const centroid: Vec3 = area ? [c[0] / area, c[1] / area, c[2] / area] : [0, 0, 0];
  const normal = unit(n);
  const flat = normals.every((u) => dot(u, normal) > 0.9998);
  return { ...f, area, centroid, normal, flat };
}

export const facesInfo = (r: OcctResult, faces: StepFace[]) => faces.map((f) => faceInfo(r, f));

/** Does a stored fingerprint describe this face? */
export function sameFace(fp: FaceFingerprint, f: FaceInfo): boolean {
  if (!fp.fit && (fp.surface === "plane") !== f.flat) return false; // a face fitted on a mesh (Niulang 0242): a scan's plane is not flat triangle by triangle
  const d = Math.hypot(fp.centroid[0] - f.centroid[0], fp.centroid[1] - f.centroid[1], fp.centroid[2] - f.centroid[2]);
  return d <= 0.05 && Math.abs(fp.area - f.area) <= 0.05 * Math.max(fp.area, f.area);
}

/** Which faces of this reading each ref covers (empty for a lost ref or one whose faces moved). */
export function refFaces(refs: NamedRef[], faces: FaceInfo[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const r of refs) {
    if (r.lost) { out.set(r.id, []); continue; }
    const on = new Set<number>();
    for (const fp of r.faces) {
      const hits = faces.filter((f) => sameFace(fp, f));
      // Two bars of a frame meet face to face (Niulang 0254): the same place and size, facing each other. The one that looks the ref's way is it.
      const n = fp.normal, way = n && hits.length > 1 ? hits.filter((f) => dot(n, f.normal) > 0) : [];
      for (const f of way.length ? way : hits) on.add(f.index);
    }
    out.set(r.id, faces.filter((f) => on.has(f.index)).map((f) => f.index));
  }
  return out;
}
