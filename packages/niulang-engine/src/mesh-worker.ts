/**
 * Cutting and joining meshes (Niulang 0247): one thread per request, started by mesh-edit.ts and gone when it has
 * answered, so Manifold's memory goes with it and a request that takes too long is stopped without touching another's.
 * Manifold (manifold-3d, Apache-2.0) does the work; it takes only closed meshes and gives only closed ones.
 */
import { parentPort, workerData } from "node:worker_threads";
import ManifoldModule from "manifold-3d/manifold.js";
import type { MeshAct, MeshEditAnswer, MeshEditRequest, MeshEditStep, MeshFound, Triangles } from "./mesh-edit.ts";
import { joinNear } from "./mesh-join.ts";

// Only when one of these is asked for: it brings Niulang's core with it, about a second to load.
const asked = workerData as MeshEditRequest;
const { apart, mendMesh, sizeUp } = asked.look || asked.ops.some((o) => o.act?.do === "mend" || o.act?.do === "thin") ? await import("./mesh-mend.ts") : ({} as typeof import("./mesh-mend.ts"));
const wasm = await ManifoldModule();
wasm.setup();
const { Manifold, Mesh } = wasm;
type Solid = InstanceType<typeof Manifold>;

/** A mesh as a solid: doubled points joined first (an STL's triangles share none). Throws when it doesn't close. */
function solid(t: Triangles, what: string): Solid {
  const mesh = new Mesh({ numProp: 3, vertProperties: Float32Array.from(t.position), triVerts: Uint32Array.from(t.index) });
  mesh.merge();
  let m: Solid;
  try {
    m = Manifold.ofMesh(mesh);
  } catch (e) {
    const code = (e as { code?: string }).code;
    throw new Error(code === "NotManifold" ? `${what} isn't closed (it has gaps, or triangles that don't fit together), so there is no inside to cut or add to` : `${what} can't be used: ${(e as Error).message}`);
  }
  if (m.isEmpty()) throw new Error(`${what} has no volume`);
  // A file that is inside out as a whole (some programs write them so): its triangles turned, or a cut would count as added and a join be refused.
  if (m.volume() < 0) { m.delete(); return solid({ position: t.position, index: Uint32Array.from({ length: t.index.length }, (_, i) => t.index[i % 3 === 1 ? i + 1 : i % 3 === 2 ? i - 1 : i]!) }, what); }
  return m;
}

/**
 * FITTED: the most volume that can come from rounding alone: a layer 0.0002 mm thick (what named planes are kept to), and a
 * millionth of the largest coordinate (single precision, with room), over the face the two shapes may share. Not a share of the
 * body's volume: a 3 mm hole, 3 mm deep, is under a millionth of a 400 mm block.
 */
const nothing = (body: Solid, toolArea: number): number => {
  const b = body.boundingBox();
  return Math.min(body.surfaceArea(), toolArea) * (2e-4 + 1e-6 * Math.max(...[...b.min, ...b.max].map(Math.abs)));
};

/** The volumes and areas of its separate pieces. A hollow inside counts as none: its skin faces inwards, so its volume is negative. */
const lumps = (m: Solid): { volume: number; area: number }[] => {
  const parts = m.decompose(), out = parts.map((p) => ({ volume: p.volume(), area: p.surfaceArea() }));
  for (const p of parts) p.delete();
  return out.filter((p) => p.volume > 0);
};

/** Whether any piece of a tool changes nothing, though the others do (one hole of three beside the body): that is said too, not passed over. */
function idle(from: Solid, tool: Solid, cut: boolean): boolean {
  const parts = tool.decompose();
  let any = false;
  if (parts.length > 1 && parts.length <= 200) for (const p of parts) {
    if (any || p.volume() <= 0) continue;
    const r = cut ? from.intersect(p) : p.subtract(from);
    any = r.volume() <= nothing(from, p.surfaceArea());
    r.delete();
  }
  for (const p of parts) p.delete();
  return any;
}

/** A solid's triangles, points kept double for the output one point again. */
function trianglesOf(m: Solid): { position: Float64Array; index: Uint32Array } {
  const out = m.getMesh(), n = out.numProp, position = new Float64Array(new SharedArrayBuffer((out.vertProperties.length / n) * 24)); // shared: the server's thread only hands it on (Niulang 0253)
  for (let i = 0; i * n < out.vertProperties.length; i++) for (let k = 0; k < 3; k++) position[3 * i + k] = out.vertProperties[i * n + k]!;
  const to = Uint32Array.from({ length: position.length / 3 }, (_, i) => i);
  for (let i = 0; i < out.mergeFromVert.length; i++) to[out.mergeFromVert[i]!] = out.mergeToVert[i]!;
  const index = new Uint32Array(new SharedArrayBuffer(4 * out.triVerts.length));
  for (let i = 0; i < index.length; i++) index[i] = to[out.triVerts[i]!]!;
  return { position, index };
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** A distance in words, never rounded down. */
const up = (x: number): string => { if (!(x > 5e-7)) return "0"; const p = 10 ** (Math.floor(Math.log10(x)) - 1); return String(+(Math.ceil(x / p - 1e-9) * p).toPrecision(2)); };

/** What a mend did, in words (also the look's). */
function mendWords(f: MeshFound): string {
  const filled = f.holes.filter((h) => h.filled);
  return [
    f.joined ? `${many(f.joined, "doubled point")} joined${f.moved ? ` (moved up to ${up(f.moved)} mm)` : ""}` : "",
    f.broken ? `${many(f.broken, "broken triangle")} dropped` : "",
    f.doubled ? `${many(f.doubled, "doubled triangle")} dropped` : "",
    f.flaps ? `${many(f.flaps, "loose triangle")} dropped` : "",
    f.turned ? `${many(f.turned, "triangle")} turned to face out` : "",
    f.cracks ? `${many(f.cracks, "crack")} closed` : "",
    f.filled ? `${many(f.filled, "hole")} filled (the largest ${sizeUp(Math.max(...filled.map((h) => h.size)))} mm across)` : "",
  ].filter(Boolean).join(", ");
}
const insideWords = (f: MeshFound): string => (f.inside ? `; ${many(f.inside, "closed piece")} inside another ${f.inside === 1 ? "faces" : "face"} out and ${f.inside === 1 ? "counts" : "count"} as solid, not as a hollow` : "");
const leftWords = (f: MeshFound): string => `${f.left.slice(0, 5).map((l) => `${l.what}, near (${l.at.join(", ")})`).join("; ")}${f.left.length + f.leftMore > 5 ? `; and ${f.left.length + f.leftMore - 5} more` : ""}`;

const farOf = (P: ArrayLike<number>): number => { let far = 0; for (let i = 0; i < P.length; i++) far = Math.max(far, Math.abs(P[i]!)); return far; };
/** Sides no longer than what the reader takes for one point (Niulang 0242; a tenth more for the digits written): what lies between them would be lost when the result is read. */
function tooShort(t: Triangles): number {
  let n = 0;
  const least = 1.1 * READ_AS_ONE * farOf(t.position), P = t.position;
  for (let i = 0; i < t.index.length; i++) { const a = t.index[i]!, b = t.index[i % 3 === 2 ? i - 2 : i + 1]!; if (Math.hypot(P[3 * a]! - P[3 * b]!, P[3 * a + 1]! - P[3 * b + 1]!, P[3 * a + 2]! - P[3 * b + 2]!) < least) n++; }
  return n;
}
/** Of the largest coordinate: the reader's `ROUNDING` (@zhinu/step mesh-regions.ts). */
const READ_AS_ONE = 1e-5;
/** Of the body's own size: how near points may be to be made one when it is placed, 5 µm on a 100 mm part. A choice (Niulang 0253). */
const PLACE_JOINS = 5e-5;
/**
 * Placed further from the origin, points that would be read as one are made one here, and said, when that is next to nothing
 * by the body's own size and leaves it closed, with the pieces, holes and volume it had. Real files have a few sides of 2 µm
 * on a 100 mm part, and moving one by 3 mm was refused for them. Undefined: something would be lost.
 */
function joined(t: Triangles, was: Solid, volume: number): { next: Solid; points: number; within: number } | undefined {
  const b = was.boundingBox(), scale = Math.cbrt(volume / was.volume()), within = 1.1 * READ_AS_ONE * farOf(t.position);
  if (within > PLACE_JOINS * scale * Math.hypot(...b.max.map((x, k) => x - b.min[k]!))) return undefined;
  const near = joinNear(Float64Array.from(t.position), () => true, within), index: number[] = [];
  for (let i = 0; i < t.index.length; i += 3) {
    const [x, y, z] = [near.of[t.index[i]!]!, near.of[t.index[i + 1]!]!, near.of[t.index[i + 2]!]!];
    if (x !== y && y !== z && x !== z) index.push(x, y, z);
  }
  let next: Solid;
  try { next = good(solid({ position: t.position, index }, "the mesh there")); } catch { return undefined; }
  if (lumps(next).length !== lumps(was).length || next.genus() !== was.genus() || Math.abs(next.volume() - volume) > 1e-4 * volume) { next.delete(); return undefined; }
  return { next, points: near.joined, within };
}
/** As far from the origin as a mesh may lie (the reader's own limit), mm. */
const FAR = 1e6;

const good = (m: Solid): Solid => { const s = m.status(); if (s !== "NoError") { m.delete(); throw new Error(`it failed (${s})`); } return m; };
/** Whether what is left has a loose piece, or is itself, under 0.0002 mm thick. */
const skins = (m: Solid) => lumps(m).some((p) => p.volume <= 1e-4 * p.area);

/**
 * What lies past a plane. A face of the body that lies on the plane and looks to the side kept would stay as a skin of no thickness, joined to
 * what stands on it (a pin cut from a plate kept the plate's whole top): the cut then goes just past that face.
 */
function halfOf(m: Solid, n: [number, number, number], offset: number): Solid {
  const { position: P, index: I } = trianglesOf(m), b = m.boundingBox(), far = Math.max(...[...b.min, ...b.max].map(Math.abs)), band = 1e-5 * far + 2e-4;
  const over = (i: number) => P[3 * i]! * n[0] + P[3 * i + 1]! * n[1] + P[3 * i + 2]! * n[2] - offset;
  let at = -Infinity;
  for (let t = 0; t < I.length; t += 3) {
    const [i, j, k] = [I[t]!, I[t + 1]!, I[t + 2]!], x = over(i), y = over(j), z = over(k);
    if (Math.abs(x) > band || Math.abs(y) > band || Math.abs(z) > band) continue;
    const u = [0, 1, 2].map((c) => P[3 * j + c]! - P[3 * i + c]!) as [number, number, number], v = [0, 1, 2].map((c) => P[3 * k + c]! - P[3 * i + c]!) as [number, number, number];
    if ((u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2] > 0) at = Math.max(at, x, y, z);
  }
  return good(m.trimByPlane(n, offset + (at > -Infinity ? Math.max(at, 0) + 2e-6 * far + 1e-5 : 0)));
}

/** One of the acts that aren't a cut or a join, on a closed mesh; the result, and a word on it. */
function doAct(cur: Solid, act: Exclude<MeshAct, { do: "mend" }>, tools: Triangles[], what: string): { next: Solid; note?: string } {
  const before = cur.volume();
  if (act.do === "overlap") {
    if (!tools.length) throw new Error("there is no other body to keep the overlap with");
    let next: Solid | undefined, gone = false;
    for (const t of tools) {
      const tool = solid(t, what), from = next ?? cur, made = good(from.intersect(tool));
      // By the size of the piece itself: a small overlap of two large bodies is one all the same.
      const none = made.isEmpty() || made.volume() <= nothing(from, made.surfaceArea());
      if (!none && !gone) { const off = from.subtract(tool); gone = !off.isEmpty() && off.volume() > nothing(from, off.surfaceArea()); off.delete(); }
      tool.delete();
      next?.delete();
      if (none) { made.delete(); throw new Error("the bodies don't overlap (at most they touch), so nothing would be left"); }
      next = made;
    }
    if (!gone) { next!.delete(); throw new Error("the body lies wholly in the other one: nothing would change"); }
    if (skins(next!)) { next!.delete(); throw new Error("it would leave a loose skin under 0.0002 mm thick. Move or size one of the bodies a little differently"); }
    return { next: next! };
  }
  if (act.do === "half") {
    const next = halfOf(cur, act.normal, act.offset), off = halfOf(cur, act.normal.map((x) => -x) as [number, number, number], -act.offset);
    const real = (m: Solid) => !m.isEmpty() && m.volume() > nothing(cur, m.surfaceArea()), cuts = real(off); // by the piece's own size: a pin on a large block is one
    off.delete();
    if (!real(next)) { next.delete(); throw new Error("nothing of the body lies on the side to keep"); }
    if (!cuts) { next.delete(); throw new Error("the plane doesn't go through the body: nothing would be cut off"); }
    if (skins(next)) { next.delete(); throw new Error("it would leave a loose skin under 0.0002 mm thick. Move the plane a little"); }
    return { next };
  }
  if (act.do === "place") {
    const m = act.matrix, det = m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) - m[3]! * (m[1]! * m[8]! - m[2]! * m[7]!) + m[6]! * (m[1]! * m[5]! - m[2]! * m[4]!);
    const was = trianglesOf(cur), P = was.position, position = new Float64Array(P.length);
    // Placed here, in double: turned over by a mirror, each triangle is turned back so that it still faces out.
    for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) position[i + k] = P[i]! * m[k]! + P[i + 1]! * m[3 + k]! + P[i + 2]! * m[6 + k]! + m[9 + k]!;
    const index = was.index.slice();
    if (det < 0) for (let i = 0; i < index.length; i += 3) { const x = index[i + 1]!; index[i + 1] = index[i + 2]!; index[i + 2] = x; }
    if (position.some((x) => !(Math.abs(x) <= FAR))) throw new Error("it would lie over a kilometre from the origin, further than a mesh is kept");
    if (tooShort({ position, index }) > tooShort(was)) {
      const j = joined({ position, index }, cur, Math.abs(det) * before);
      if (!j) throw new Error("there its smallest details would be finer than a mesh is kept that far from the origin (1 part in 100 000), and be lost. Keep it nearer to the origin");
      return { next: j.next, note: `${many(j.points, "point")} less than ${up(j.within)} mm from another made one with it: finer than a mesh is kept that far from the origin` };
    }
    const next = good(solid({ position, index }, "the mesh there"));
    if (Math.abs(next.volume() - Math.abs(det) * before) > 1e-3 * Math.abs(det) * before) { next.delete(); throw new Error("its shape would not come out right there: it is too small, or too far from the origin, for the digits a mesh keeps"); }
    return { next };
  }
  // Fewer triangles. Manifold says no surface moves by more than the distance; it is measured here all the same, and less is asked when it did.
  const was = trianglesOf(cur), count = was.index.length / 3, pieces = lumps(cur).length, holes = cur.genus();
  let why = "no triangle can go within that distance";
  for (let ask = act.within, i = 0; i < 4; i++, ask /= 2) {
    const next = good(cur.simplify(ask));
    if (next.isEmpty() || next.numTri() >= count) { next.delete(); break; }
    if (lumps(next).length !== pieces || next.genus() !== holes || skins(next)) { next.delete(); why = "a thin part or a hole of the body would vanish within that distance. Give a smaller one"; continue; }
    const now = trianglesOf(next), off = apart(was, now, act.within);
    if (off > act.within) { next.delete(); why = "the result could not be shown to stay within that distance. Give another one"; continue; }
    return { next, note: `${count} triangles made ${now.index.length / 3}; no point is more than ${up(off)} mm from the shape before, ${act.within} mm was allowed` };
  }
  throw new Error(why);
}

function run(q: MeshEditRequest): MeshEditAnswer {
  if (q.look) {
    const { found } = mendMesh(q.base, q.look);
    return { ok: true, start: 0, steps: [], position: new Float64Array(), index: new Uint32Array(), found };
  }
  // A mesh that a mend is to close first isn't a solid yet.
  let cur: Solid | undefined = q.ops[0]?.act?.do === "mend" ? undefined : solid(q.base, "the mesh");
  const start = cur?.volume() ?? 0;
  const steps: MeshEditStep[] = [];
  const few = (m: Solid) => { if (m.numTri() > q.maxTriangles) throw new Error(`the mesh has ${m.numTri()} triangles; the most that can be cut or joined is ${q.maxTriangles}. Make them fewer first (Fewer triangles)`); };
  for (const op of q.ops) {
    if (op.act) {
      try {
        const before = cur?.volume(), most = op.act.do === "mend" && !cur ? (q.mendTriangles ?? q.maxTriangles) : q.maxTriangles;
        if (cur && op.act.do !== "thin") few(cur);
        let next: Solid, note: string | undefined;
        if (op.act.do === "mend") {
          const { mesh, found } = mendMesh(cur ? trianglesOf(cur) : q.base, op.act), did = mendWords(found);
          if (!found.closed) throw new Error(`it can't be closed: ${leftWords(found)}`);
          if (!did) throw new Error("there is nothing to mend: the mesh is closed and faces out");
          next = solid(mesh, "the mended mesh");
          if (!(next.volume() > 0)) { next.delete(); throw new Error("the mended mesh would have no inside"); }
          note = `${did}${insideWords(found)}`;
        } else ({ next, note } = doAct(cur!, op.act, op.tools, op.what));
        if (next.numTri() > most) { const n = next.numTri(); next.delete(); throw new Error(`the result would have ${n} triangles; the most is ${most}`); }
        const volume = next.volume();
        steps.push({ id: op.id, volume, ...(before !== undefined ? { delta: volume - before } : {}), ...(note ? { note } : {}) });
        cur?.delete();
        cur = next;
      } catch (e) {
        steps.push({ id: op.id, error: (e as Error).message });
        break;
      }
      continue;
    }
    cur = cur!;
    const before = cur.volume();
    let next: Solid | undefined, changes = false;
    try {
      few(cur);
      for (const t of op.tools) {
        const tool = solid(t, op.what);
        const from = next ?? cur;
        if (idle(from, tool, op.cut)) throw new Error(op.cut ? "a part of it doesn't reach the body: nothing would be cut there" : "a part of it adds nothing: it is inside the body already");
        const made = op.cut ? from.subtract(tool) : from.add(tool);
        const status = made.status(); // forces the work, so an error belongs to this step
        if (status !== "NoError") throw new Error(`cutting or joining failed (${status})`);
        // By the size of the piece that goes or comes itself: 1 mm³ is a cut on a 400 mm block too, whatever the size of what cuts it.
        const bit = op.cut ? from.intersect(tool) : tool.subtract(from), real = !bit.isEmpty() && bit.volume() > nothing(from, bit.surfaceArea());
        bit.delete();
        changes ||= real;
        if (op.tools.length > 1 && !real) { made.delete(); throw new Error(op.cut ? "one of its shapes doesn't reach the body, or lies in another one: nothing would be cut there" : "one of its shapes adds nothing: it is inside the body already"); }
        tool.delete();
        if (next) next.delete();
        next = made;
      }
      if (!next) throw new Error("there is nothing to cut or add");
      if (next.isEmpty()) throw new Error("nothing of the body is left");
      const volume = next.volume();
      if (!changes) throw new Error(op.cut ? "it doesn't reach the body: nothing would be cut" : "it adds nothing: it is inside the body already");
      const was = lumps(cur), is = lumps(next);
      if (!op.cut && is.length > was.length) throw new Error("it doesn't touch the body: it would be a loose piece");
      if (is.length > was.length && is.some((p) => p.volume <= 1e-4 * p.area)) throw new Error("it would leave a loose skin under 0.0002 mm thick. Move or size it a little differently");
      if (next.numTri() > q.maxTriangles) throw new Error(`the result would have ${next.numTri()} triangles; the most is ${q.maxTriangles}`);
      steps.push({ id: op.id, volume, delta: volume - before });
      cur.delete();
      cur = next;
    } catch (e) {
      next?.delete();
      steps.push({ id: op.id, error: (e as Error).message });
      break; // the body keeps the shape before it, as an exact one does
    }
  }
  const answer = { ok: true as const, start, steps, ...(cur ? trianglesOf(cur) : { position: Float64Array.from(q.base.position), index: Uint32Array.from(q.base.index) }) };
  cur?.delete();
  return answer;
}

let answer: MeshEditAnswer;
try {
  answer = run(asked);
} catch (e) {
  answer = { ok: false, error: (e as Error).message };
}
parentPort!.postMessage(answer);
