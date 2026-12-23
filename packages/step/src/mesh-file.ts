/**
 * A STEP's meshes as the views draw them, made once on the server (batch 41 m1, Niulang 0238 amending D0113): what
 * `readStep` (occt-import-js) gives for a STEP, kept in a file, so a page never downloads occt-import-js (7.6 MB of
 * WebAssembly) nor reads a STEP on its own thread. Derived, never edited, always safe to delete: the STEP stays the
 * truth and the server makes the mesh again.
 *
 * Two versions, both read here (`decodeStepMesh`):
 *  - `NLMESH1` (Niulang D0113): one mesh with its B-rep face ranges, what the engine tessellated when it built a body.
 *  - `NLMESH2` (this record): the whole reading, as occt-import-js gives it: every mesh with its name, colour and B-rep
 *    face ranges (with each face's colour), and the STEP's tree (node names, which meshes under which node), so the
 *    board view's matching by name and position (Zhinü D0066) and the face colours (Niulang D0227, Zhinü D0391) work
 *    as they did on a STEP.
 *
 * `NLMESH2` (little-endian): the 8 bytes "NLMESH2\n", a uint32 header length, the header as JSON in ASCII (anything
 * else written as \uXXXX, so no TextEncoder in portable code, D0019), padded with spaces to a multiple of 4 bytes,
 * then for each mesh in order its float32 positions (3 per node), float32 normals (3 per node, if it has them) and
 * uint32 triangle indices (3 per triangle).
 *   header: { stepHash, reader, root, meshes: [{ name, color?, nodes, triangles, normals, faces: [first, last, colour | null][] }] }
 *   A face of a mesh body (STL, OBJ, 3MF; Niulang 0242) has a fourth entry, { rim, fit }: its outline's triangle count and
 *   the plane or cylinder fitted to it. Only their `reader` writes it, so nothing older is read differently.
 * `stepHash` is the STEP's hash (sha256, first 16 hex) when the mesh was made: a view trusts a mesh only when it is the
 * hash it asked for. `reader` says how the STEP was read (occt-import-js's version and settings), so a change of either
 * makes every mesh again.
 */
import type { OcctMesh, OcctNode, OcctResult } from "./index.ts";
import type { MeshFit } from "./mesh-regions.ts";

export const MESH1_MAGIC = "NLMESH1\n";
export const MESH2_MAGIC = "NLMESH2\n";
/** The file beside a STEP in a knowledge base: `<step>.mesh`. */
export const STEP_MESH_SUFFIX = ".mesh";

/**
 * How the server reads a STEP for its mesh: the same settings as `readStep` (the page's reading until batch 41), with
 * occt-import-js's version. A mesh made with another reader is made again.
 */
export const MESH_READER = "occt-import-js 0.0.23; mm; bounding_box_ratio 0.001; angular 0.5";

const ascii = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0));
const text = (b: Uint8Array) => { let t = ""; for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192)); return t; };
/** JSON in ASCII: every character above 126 as \uXXXX (JSON.parse reads it back). */
const asciiJson = (v: unknown) => JSON.stringify(v).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

type Rgb = [number, number, number];
type Face2 = [number, number, Rgb | null] | [number, number, Rgb | null, { rim: number; fit: MeshFit }];
interface Mesh2Head {
  stepHash: string;
  reader: string;
  root: OcctNode;
  meshes: { name: string; color?: Rgb; nodes: number; triangles: number; normals: boolean; faces: Face2[] }[];
}

/** A decoded mesh file: the reading it holds, with typed arrays (no copy into plain arrays). */
export interface StepMeshFile {
  version: 1 | 2;
  stepHash: string;
  /** How the STEP was read (NLMESH2), or "engine" (NLMESH1: the engine's tessellation of a built body). */
  reader: string;
  result: OcctResult;
}

/** The whole reading of a STEP as an `NLMESH2` file. */
export function encodeStepMesh(r: OcctResult, stepHash: string, reader = MESH_READER): Uint8Array {
  const meshes = r.meshes.map((m) => {
    const nodes = m.attributes.position.array.length / 3, triangles = m.index.array.length / 3;
    const normals = !!m.attributes.normal && m.attributes.normal.array.length === m.attributes.position.array.length;
    const faces = (m.brep_faces ?? []).map((f): Face2 => { const c: Rgb | null = f.color ? [f.color[0], f.color[1], f.color[2]] : null; return f.fit ? [f.first, f.last, c, { rim: f.rim ?? f.last - f.first + 1, fit: f.fit }] : [f.first, f.last, c]; });
    return { name: m.name ?? "", ...(m.color ? { color: [m.color[0], m.color[1], m.color[2]] as Rgb } : {}), nodes, triangles, normals, faces };
  });
  const head: Mesh2Head = { stepHash, reader, root: r.root, meshes };
  const json = asciiJson(head);
  const headBytes = ascii(json + " ".repeat((4 - (json.length % 4)) % 4));
  let size = 12 + headBytes.length;
  for (const m of meshes) size += 4 * (3 * m.nodes * (m.normals ? 2 : 1) + 3 * m.triangles);
  const out = new Uint8Array(size);
  out.set(ascii(MESH2_MAGIC), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, headBytes.length, true);
  out.set(headBytes, 12);
  let at = 12 + headBytes.length;
  const put = (xs: ArrayLike<number>, float: boolean) => {
    if (littleEndian) {
      // Every block starts on a multiple of 4 (the header is padded): a typed view writes the block at once.
      const view = float ? new Float32Array(out.buffer, at, xs.length) : new Uint32Array(out.buffer, at, xs.length);
      view.set(xs);
    } else {
      for (let i = 0; i < xs.length; i++) float ? dv.setFloat32(at + 4 * i, xs[i]!, true) : dv.setUint32(at + 4 * i, xs[i]!, true);
    }
    at += 4 * xs.length;
  };
  r.meshes.forEach((m, i) => {
    put(m.attributes.position.array, true);
    if (meshes[i]!.normals) put(m.attributes.normal!.array, true);
    put(m.index.array, false);
  });
  return out;
}

/** The magic of a mesh file ("NLMESH1\n", "NLMESH2\n"), or undefined. */
export function meshMagic(bytes: Uint8Array): string | undefined {
  const m = text(bytes.subarray(0, 8));
  return m === MESH1_MAGIC || m === MESH2_MAGIC ? m : undefined;
}

/**
 * The header of a mesh file without its arrays (the server checks a mesh's hash and reader with the first bytes only).
 * `bytes` must hold at least the header (12 bytes + its length).
 */
export function meshHeader(bytes: Uint8Array): { version: 1 | 2; stepHash: string; reader: string; headerEnd: number } | undefined {
  const magic = meshMagic(bytes);
  if (!magic || bytes.length < 12) return undefined;
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true);
  if (bytes.length < 12 + n) return undefined;
  try {
    const h = JSON.parse(text(bytes.subarray(12, 12 + n))) as { stepHash?: unknown; reader?: unknown };
    if (typeof h.stepHash !== "string") return undefined;
    const version = magic === MESH2_MAGIC ? 2 : 1;
    return { version, stepHash: h.stepHash, reader: version === 2 && typeof h.reader === "string" ? h.reader : "engine", headerEnd: 12 + n };
  } catch {
    return undefined;
  }
}

/** A mesh file (`NLMESH1` or `NLMESH2`) as the reading `readStep` gives: the views draw it the same way. */
export function decodeStepMesh(bytes: Uint8Array): StepMeshFile {
  const magic = meshMagic(bytes);
  if (!magic) throw new Error("not a Qixi mesh file (NLMESH1 or NLMESH2)");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(8, true);
  const head = JSON.parse(text(bytes.subarray(12, 12 + n))) as Record<string, unknown>;
  let at = 12 + n;
  // Copied into fresh aligned arrays: the file's bytes may sit at any offset of their buffer.
  const floats = (k: number) => {
    let a: Float32Array;
    if (littleEndian && (bytes.byteOffset + at) % 4 === 0) a = new Float32Array(bytes.buffer.slice(bytes.byteOffset + at, bytes.byteOffset + at + 4 * k));
    else { a = new Float32Array(k); for (let i = 0; i < k; i++) a[i] = dv.getFloat32(at + 4 * i, true); }
    at += 4 * k;
    return a;
  };
  const ints = (k: number) => {
    let a: Uint32Array;
    if (littleEndian && (bytes.byteOffset + at) % 4 === 0) a = new Uint32Array(bytes.buffer.slice(bytes.byteOffset + at, bytes.byteOffset + at + 4 * k));
    else { a = new Uint32Array(k); for (let i = 0; i < k; i++) a[i] = dv.getUint32(at + 4 * i, true); }
    at += 4 * k;
    return a;
  };
  if (at > bytes.length) throw new Error("mesh file cut short");
  if (magic === MESH1_MAGIC) {
    const h = head as unknown as { stepHash: string; nodes: number; triangles: number; normals: boolean; faces: [number, number][] };
    const position = floats(3 * h.nodes);
    const normal = h.normals ? floats(3 * h.nodes) : undefined;
    const index = ints(3 * h.triangles);
    if (at > bytes.length) throw new Error("mesh file cut short");
    const mesh: OcctMesh = { name: "", attributes: { position: { array: position }, ...(normal ? { normal: { array: normal } } : {}) }, index: { array: index }, brep_faces: h.faces.map(([first, last]) => ({ first, last })) };
    return { version: 1, stepHash: h.stepHash, reader: "engine", result: { success: true, root: { name: "", meshes: [0], children: [] }, meshes: [mesh] } };
  }
  const h = head as unknown as Mesh2Head;
  const meshes = h.meshes.map((m): OcctMesh => {
    const position = floats(3 * m.nodes);
    const normal = m.normals ? floats(3 * m.nodes) : undefined;
    const index = ints(3 * m.triangles);
    return {
      name: m.name,
      ...(m.color ? { color: m.color } : {}),
      attributes: { position: { array: position }, ...(normal ? { normal: { array: normal } } : {}) },
      index: { array: index },
      brep_faces: m.faces.map(([first, last, color, more]) => ({ first, last, color, ...(more ?? {}) })),
    };
  });
  if (at > bytes.length) throw new Error("mesh file cut short");
  return { version: 2, stepHash: h.stepHash, reader: h.reader, result: { success: true, root: h.root, meshes } };
}
