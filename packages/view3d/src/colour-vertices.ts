/**
 * One draw per mesh, whatever its colours (batch 41 r1, F22; Ben: "rotating or zooming is ok, but could be better").
 *
 * A STEP's mesh is coloured per B-rep face (Zhinü D0391, Niulang D0227). The view drew each run of one colour as its
 * own group with its own material, so a vendor model like TPS-24-360W's (hundreds of faces in alternating colours)
 * cost ~1,200 draw calls a frame for 12,755 triangles, and the frame's time went to three.js setting up each one.
 * Here each vertex carries its face's colour and look (metalness, roughness) instead, so the mesh is one draw.
 *
 * **The triangles keep their order** (the index is the same triangle for triangle), so a pick's triangle number is
 * still the B-rep face's (`faceOfTriangle`), and highlights still read the STEP's own arrays. A vertex shared by
 * faces of two different colours is copied, one copy per colour (occt-import-js gives each face its own vertices,
 * so this is rare; it keeps the hard edge between two colours a run boundary gave).
 *
 * Colours are the same numbers the materials had: a STEP colour as given (three's working space, as
 * `new Color(r, g, b)`), the fallback's hex through `THREE.Color` (sRGB to linear, as `new Color(hex)`).
 */
import type { ColourRun } from "@qixi/step";

export interface Look { color: [number, number, number]; metalness: number; roughness: number }

export interface ColouredVertices {
  /** Positions (and normals, when given) with any copies appended. */
  position: Float32Array;
  normal?: Float32Array;
  /** The index, the same triangles in the same order (a copied vertex's triangles point at its copy). */
  index: Uint32Array;
  /** Per vertex: r, g, b. */
  color: Float32Array;
  /** Per vertex: metalness, roughness. */
  look: Float32Array;
  /** Every vertex has the same metalness and roughness (then the plain material does; no shader change needed). */
  oneLook: { metalness: number; roughness: number } | undefined;
  /** How many vertices were copied (a vertex between two colours). */
  copied: number;
}

/**
 * Per-vertex colours from a mesh's colour runs. `lookOf(run)` gives each run's colour and look (the caller's rules:
 * the STEP's colour, the body's fallback, `materialOf`).
 */
export function colourVertices(position: Float32Array, normal: Float32Array | undefined, index: ArrayLike<number>, runs: readonly ColourRun[], lookOf: (r: ColourRun) => Look): ColouredVertices {
  const n0 = position.length / 3;
  const idx = Uint32Array.from(index);
  const looks = runs.map(lookOf);
  // One key per distinct look, so two runs of the same colour share vertices.
  const keyOf = new Map<string, number>();
  const runKey = looks.map((l) => {
    const k = `${l.color.join(",")}|${l.metalness}|${l.roughness}`;
    let id = keyOf.get(k);
    if (id === undefined) keyOf.set(k, (id = keyOf.size));
    return id;
  });
  const keyLook: Look[] = [];
  looks.forEach((l, i) => { keyLook[runKey[i]!] = l; });
  const owner = new Int32Array(n0).fill(-1);
  const copies = new Map<number, number>(); // vertex * keys + key → copy's vertex
  const extra: number[] = []; // the source vertex of each copy, in order
  const extraKey: number[] = [];
  const keys = keyOf.size;
  for (let r = 0; r < runs.length; r++) {
    const { start, count } = runs[r]!;
    const key = runKey[r]!;
    for (let t = start; t < start + count && t < idx.length; t++) {
      const v = idx[t]!;
      const own = v < n0 ? owner[v]! : -1;
      if (own === -1) { owner[v] = key; continue; }
      if (own === key) continue;
      const ck = v * keys + key;
      let c = copies.get(ck);
      if (c === undefined) {
        c = n0 + extra.length;
        copies.set(ck, c);
        extra.push(v);
        extraKey.push(key);
      }
      idx[t] = c;
    }
  }
  const n = n0 + extra.length;
  const pos = extra.length ? new Float32Array(n * 3) : position;
  const nor = normal && extra.length ? new Float32Array(n * 3) : normal;
  if (extra.length) {
    pos.set(position);
    if (nor && normal) nor.set(normal);
    extra.forEach((v, i) => {
      for (let k = 0; k < 3; k++) {
        pos[(n0 + i) * 3 + k] = position[v * 3 + k]!;
        if (nor && normal) nor[(n0 + i) * 3 + k] = normal[v * 3 + k]!;
      }
    });
  }
  const color = new Float32Array(n * 3);
  const look = new Float32Array(n * 2);
  const put = (v: number, key: number) => {
    const l = keyLook[key]!;
    color[v * 3] = l.color[0];
    color[v * 3 + 1] = l.color[1];
    color[v * 3 + 2] = l.color[2];
    look[v * 2] = l.metalness;
    look[v * 2 + 1] = l.roughness;
  };
  // A vertex no triangle uses keeps the first run's look (it's never drawn).
  for (let v = 0; v < n0; v++) put(v, owner[v]! === -1 ? (runKey[0] ?? 0) : owner[v]!);
  extra.forEach((_v, i) => put(n0 + i, extraKey[i]!));
  const distinct = new Set(keyLook.map((l) => `${l.metalness}|${l.roughness}`));
  const first = keyLook[0];
  return { position: pos, ...(nor ? { normal: nor } : {}), index: idx, color, look, oneLook: distinct.size === 1 && first ? { metalness: first.metalness, roughness: first.roughness } : undefined, copied: extra.length };
}
