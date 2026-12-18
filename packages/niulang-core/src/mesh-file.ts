/**
 * A body's mesh for the 3D view (Niulang D0113): what the engine tessellated when it built the body, next to
 * its STEP as `<body>.step.mesh`, so the view doesn't download the STEP and tessellate it again in the browser
 * (~1 s for the floss pick). Derived: rebuilt on every build, never edited; the STEP stays the body.
 *
 * Format `NLMESH1` (little-endian): the 8 bytes "NLMESH1\n", a uint32 header length, the header as UTF-8 JSON
 * (padded with spaces to a multiple of 4 bytes), then float32 positions (3 per node), float32 normals (3 per
 * node, or none), uint32 triangle indices (3 per triangle).
 *   header: { stepHash, nodes, triangles, normals: boolean, faces: [first, last][] (triangles, per B-rep face) }
 * `stepHash` is the STEP's hash when the mesh was made: a view only trusts a mesh whose hash is the body's.
 */
import type { Mesh } from "./engine.ts";

// The header is ASCII (hex hash, numbers), so bytes are characters: no TextEncoder in portable code (D0019).
const ascii = (t: string) => Uint8Array.from(t, (c) => { const n = c.charCodeAt(0); if (n > 127) throw new Error("mesh header must be ASCII"); return n; });
const text = (b: Uint8Array) => { let t = ""; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192)); return t; };

export const MESH_FILE_MAGIC = "NLMESH1\n";
export const MESH_FILE_SUFFIX = ".mesh";

export interface MeshFile {
  stepHash: string;
  position: Float32Array;
  normal?: Float32Array;
  index: Uint32Array;
  faces: { first: number; last: number }[];
}

export function encodeMesh(mesh: Mesh, stepHash: string): Uint8Array {
  const nodes = mesh.position.length / 3, triangles = mesh.index.length / 3;
  const normals = !!mesh.normal && mesh.normal.length === mesh.position.length;
  const json = JSON.stringify({ stepHash, nodes, triangles, normals, faces: mesh.faces.map((f) => [f.first, f.last]) });
  const head = ascii(json + " ".repeat((4 - (json.length % 4)) % 4));
  const size = 8 + 4 + head.length + 4 * (3 * nodes * (normals ? 2 : 1) + 3 * triangles);
  const out = new Uint8Array(size);
  out.set(ascii(MESH_FILE_MAGIC), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, head.length, true);
  out.set(head, 12);
  let at = 12 + head.length;
  const f32 = (xs: readonly number[]) => { for (const x of xs) { dv.setFloat32(at, x, true); at += 4; } };
  f32(mesh.position);
  if (normals) f32(mesh.normal!);
  for (const i of mesh.index) { dv.setUint32(at, i, true); at += 4; }
  return out;
}

export function decodeMesh(bytes: Uint8Array): MeshFile {
  const magic = text(bytes.subarray(0, 8));
  if (magic !== MESH_FILE_MAGIC) throw new Error("not a Niulang mesh file (NLMESH1)");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(8, true);
  const h = JSON.parse(text(bytes.subarray(12, 12 + n))) as { stepHash: string; nodes: number; triangles: number; normals: boolean; faces: [number, number][] };
  // Copied out into aligned arrays (the file's bytes may sit at any offset), little-endian as written.
  let at = 12 + n;
  const floats = (k: number) => { const a = new Float32Array(k); for (let i = 0; i < k; i++, at += 4) a[i] = dv.getFloat32(at, true); return a; };
  const position = floats(3 * h.nodes);
  const normal = h.normals ? floats(3 * h.nodes) : undefined;
  const index = new Uint32Array(3 * h.triangles);
  for (let i = 0; i < index.length; i++, at += 4) index[i] = dv.getUint32(at, true);
  return { stepHash: h.stepHash, position, ...(normal ? { normal } : {}), index, faces: h.faces.map(([first, last]) => ({ first, last })) };
}
