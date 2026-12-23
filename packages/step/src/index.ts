/// <reference path="./occt-import-js.d.ts" />
/**
 * Reading STEP files for the Qixi tools (Zhinü D0066, D0222): occt-import-js (OpenCascade compiled to
 * WebAssembly, LGPL-2.1, used as a separate file, loaded only when a STEP is opened) turns a STEP into
 * triangle meshes. Each mesh keeps its B-rep face ranges (`brep_faces`: which triangles belong to which
 * face of the solid), so a viewer can highlight and pick faces (Niulang D0016) and a server can fit planes
 * and cylinders to them (Niulang D0003, D0008).
 *
 * Zhinü's board view matches the parts to footprints (apps/zhinu/web/src/board/step.ts `matchStep`); Niulang
 * draws bodies and picks faces. Both read through here.
 */

import type { MeshFit } from "./mesh-regions.ts";

/** One B-rep face of a mesh: triangles `first`..`last` (inclusive, triangle indices, not vertex indices). */
export interface OcctBrepFace {
  first: number;
  last: number;
  color?: [number, number, number] | null;
  /** A mesh body's face (Niulang 0242): how many of its triangles, the first ones, are on its outline; its fit. */
  rim?: number;
  fit?: MeshFit;
}

/** What occt-import-js returns (the parts we use). */
export interface OcctMesh {
  name: string;
  color?: [number, number, number];
  attributes: { position: { array: ArrayLike<number> }; normal?: { array: ArrayLike<number> } };
  index: { array: ArrayLike<number> };
  brep_faces?: OcctBrepFace[];
}
export interface OcctNode {
  name: string;
  meshes: number[];
  children: OcctNode[];
}
export interface OcctResult {
  success: boolean;
  root: OcctNode;
  meshes: OcctMesh[];
}

export type Occt = { ReadStepFile(data: Uint8Array, params: unknown): OcctResult };
type Init = (o?: { locateFile?(f: string): string }) => Promise<Occt>;
let occt: Promise<Occt> | undefined;

/**
 * Load the STEP reader (≈ 7.6 MB of WebAssembly) on first use; bundled, never from a CDN. In the browser the
 * wasm comes in as a Vite asset URL; in Node (`?url` doesn't exist there) occt-import-js finds its own file.
 */
export function loadOcct(): Promise<Occt> {
  occt ??= (async () => {
    const { default: init } = (await import("occt-import-js")) as { default: Init };
    if (!("document" in globalThis)) return init(); // Node: no bundler, the wasm sits next to the module
    const { default: wasmUrl } = (await import("occt-import-js/dist/occt-import-js.wasm?url")) as { default: string };
    return init({ locateFile: () => wasmUrl });
  })();
  return occt;
}

/** Read a STEP in millimetres, finely enough to see small holes (the deflection is relative to the model's size). */
export async function readStep(data: Uint8Array): Promise<OcctResult> {
  const lib = await loadOcct();
  const r = lib.ReadStepFile(data, { linearUnit: "millimeter", linearDeflectionType: "bounding_box_ratio", linearDeflection: 0.001, angularDeflection: 0.5 });
  if (!r.success) throw new Error("Couldn't read this STEP file.");
  return r;
}

export interface Box3 {
  min: [number, number, number];
  max: [number, number, number];
}

/** A node of the STEP tree with the meshes under it (recursively) and their box. */
export interface StepPart {
  name: string;
  meshes: number[];
  box: Box3;
  /** Matched footprint and how (set by Zhinü's matchStep). */
  refdes?: string;
  match?: "name" | "position";
}

export function boxOf(meshes: OcctMesh[], ids: number[]): Box3 | undefined {
  let min: [number, number, number] | undefined, max: [number, number, number] | undefined;
  for (const i of ids) {
    const a = meshes[i]?.attributes.position.array;
    if (!a) continue;
    for (let k = 0; k + 2 < a.length; k += 3) {
      const x = a[k]!, y = a[k + 1]!, z = a[k + 2]!;
      if (!min || !max) { min = [x, y, z]; max = [x, y, z]; continue; }
      if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z;
    }
  }
  return min && max ? { min, max } : undefined;
}

const allMeshes = (n: OcctNode): number[] => [...n.meshes, ...n.children.flatMap(allMeshes)];

/** Parts: the top-level children of the assembly (descending through single-child wrappers). */
export function stepParts(r: OcctResult): StepPart[] {
  let top = r.root;
  while (top.children.length === 1 && !top.meshes.length) top = top.children[0]!;
  const nodes = top.children.length ? top.children : [top];
  const out: StepPart[] = [];
  for (const n of nodes) {
    const meshes = allMeshes(n);
    const box = boxOf(r.meshes, meshes);
    if (box) out.push({ name: n.name, meshes, box });
  }
  // Loose meshes at the top level count as one part.
  if (top.meshes.length && top.children.length) {
    const box = boxOf(r.meshes, top.meshes);
    if (box) out.push({ name: top.name, meshes: top.meshes, box });
  }
  return out;
}

/**
 * The B-rep faces of a whole STEP as one numbering: face `i` of the file is mesh `mesh`'s face `local`,
 * triangles `first`..`last` of that mesh. This is the face index `ref.name` takes (Niulang D0008): stable
 * for one reading of one file, never stored.
 */
export interface StepFace {
  index: number;
  mesh: number;
  local: number;
  first: number;
  last: number;
  /** A mesh body's face (Niulang 0242): see `OcctBrepFace`. */
  rim?: number;
  fit?: MeshFit;
}

export function stepFaces(r: OcctResult): StepFace[] {
  const out: StepFace[] = [];
  r.meshes.forEach((m, mesh) => {
    const faces: OcctBrepFace[] = m.brep_faces?.length ? m.brep_faces : [{ first: 0, last: m.index.array.length / 3 - 1 }];
    faces.forEach((f, local) => out.push({ index: out.length, mesh, local, first: f.first, last: f.last, ...(f.fit ? { rim: f.rim, fit: f.fit } : {}) }));
  });
  return out;
}

/** Which file-wide face a triangle of a mesh belongs to (binary search over that mesh's ranges). */
export function faceOfTriangle(faces: StepFace[], mesh: number, triangle: number): StepFace | undefined {
  const own = faces.filter((f) => f.mesh === mesh);
  let lo = 0, hi = own.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, f = own[mid]!;
    if (triangle < f.first) hi = mid - 1;
    else if (triangle > f.last) lo = mid + 1;
    else return f;
  }
  return undefined;
}

/** A run of a mesh's triangles that share one colour: `start` and `count` in index-array entries (3 per triangle). */
export interface ColourRun {
  start: number;
  count: number;
  color: [number, number, number] | null;
}

/**
 * A mesh's triangles split by colour (batch 19 item 7, Zhinü D0391): the B-rep faces' own colours (occt-import-js
 * `brep_faces[].color`, read from the STEP's STYLED_ITEM / COLOUR_RGB), else the mesh's colour, else null (the view
 * picks its own grey). Neighbouring faces of one colour are joined, so a body with its pins is a few runs.
 */
export function colourRuns(m: OcctMesh): ColourRun[] {
  const all = m.index.array.length;
  const own = m.color ?? null;
  const faces = m.brep_faces?.length ? m.brep_faces : [];
  if (!faces.some((f) => f.color)) return [{ start: 0, count: all, color: own }];
  const runs: ColourRun[] = [];
  for (const f of faces) {
    const color = f.color ?? own;
    const start = f.first * 3, count = (f.last - f.first + 1) * 3;
    const last = runs[runs.length - 1];
    const same = (a: ColourRun["color"], b: ColourRun["color"]) => (a === null ? b === null : b !== null && a[0] === b[0] && a[1] === b[1] && a[2] === b[2]);
    if (last && last.start + last.count === start && same(last.color, color)) last.count += count;
    else runs.push({ start, count, color });
  }
  return runs;
}

/**
 * How a colour from a model should shine (FITTED, no colours invented): greys light enough to be tin or nickel,
 * and gold / copper tones, read as metal (pins, terminals, leads); everything else as a matte body.
 */
export function materialOf(c: [number, number, number] | null): { metalness: number; roughness: number } {
  if (!c) return { metalness: 0.05, roughness: 0.7 };
  const max = Math.max(...c), min = Math.min(...c), sat = max ? (max - min) / max : 0;
  const grey = sat < 0.12 && max > 0.55;
  const gold = c[0] > 0.6 && c[1] > 0.4 && c[2] < c[1] * 0.75 && c[0] >= c[1];
  return grey || gold ? { metalness: 0.75, roughness: 0.35 } : { metalness: 0.05, roughness: 0.7 };
}
export * from "./mesh-file.ts";
