/**
 * The strength simulation's arithmetic (Niulang 0251), in a thread of its own: a mesh of a few hundred thousand points
 * takes seconds to read and check, and the server answers everyone else meanwhile. One per run, started by
 * strength-solve.ts and ended with it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import {
  add, areaOf, checkElements, densityTonne, endlessPoints, fitFaces, GRAVITY, holdNodes, type Holds, hzOf, len, type Loose, looseWays, looseWord, looseWords, matchSurfaces, nodeAt, norm, orientOutward, parseFrd, parseModes, parseMsh,
  parseShapes, pieces, scale, shapeOf, SPARE_MODES, splitModes, spreadForce, spreadPressure, spreadWeight, stepFaces, type StepMesh, type StrengthField, type StrengthPass, sub, type TetMesh, totalOf, trianglesOn, unaveraged,
  type Vec3, type VibrationField, type VibrationPass, type VibrationShape, boundsOf, vonMises, within, writeDeck, writeModesDeck,
} from "@niulang/core";

/** What a run is of: the part as its STEP is read here, with the faces by number. */
export interface StrengthPart {
  meshes: StepMesh[];
  holds: { faces: number[]; how: "fixed" | "slide" }[];
  loads: ({ faces: number[]; kind: "force"; force: Vec3 } | { faces: number[]; kind: "pressure"; pressure: number })[];
  gravity?: Vec3;
  youngs: number;
  poisson: number;
  /** g/cm³, needed with gravity. */
  density?: number;
  maxPoints: number;
}
export type StrengthAsk = { do: "deck"; msh: string; deck: string } | { do: "read"; frd: string; dat: string; size: number; zone: number } | ModesAsk;
export interface DeckAnswer { points: number; elements: number; folded: number; load: Vec3; /** The part of the load that acts on held points: CalculiX's RF there is the hold's push plus this. */ onHeld: Vec3; volume: number }
export interface ReadAnswer { pass: StrengthPass; field: StrengthField; reaction: Vec3 }

const part = workerData as StrengthPart;
const faces = stepFaces(part.meshes), fits = fitFaces(part.meshes);
let mesh: TetMesh | undefined;
let holds: Holds = new Map();
let endless: ReturnType<typeof endlessPoints> | undefined;
let forces = new Float64Array(0);

/** A refusal the person can act on, not a fault. */
class Refused extends Error {}

/** Gmsh's mesh, checked against the part, with the part's faces found on it again. */
function meshOf(msh: string, used: ReadonlySet<number>): { m: TetMesh; check: { volume: number; bad: number }; map: Map<number, number> } {
  const m = parseMsh(readFileSync(msh, "utf8"), part.maxPoints);
  // The same part, in the same units, at the same place: else every number after this is wrong but looks right.
  const [lo, hi] = boundsOf(m.nodes), size = len(sub(hi, lo));
  const boxes = part.meshes.map((x) => boundsOf(x.attributes.position.array));
  const want = [0, 1, 2].map((k) => [Math.min(...boxes.map((b) => b[0][k]!)), Math.max(...boxes.map((b) => b[1][k]!))] as const);
  if (want.some(([l, h], k) => Math.abs(l - lo[k]!) > 0.02 * size || Math.abs(h - hi[k]!) > 0.02 * size)) throw new Error("the mesh isn't the size of the part (units?)");
  orientOutward(m);
  const check = checkElements(m);
  return { m, check, map: matchSurfaces(m, part.meshes, faces, fits, used) };
}
/** The held faces' points, into `holds`; which triangles they are. */
function holdFaces(m: TetMesh, map: Map<number, number>): { fixed: Set<number>; sliding: Set<number> } {
  holds = new Map();
  const fixed = new Set<number>(), sliding = new Set<number>();
  for (const h of part.holds) for (const f of h.faces) {
    const t = trianglesOn(m, map, new Set([f]));
    if (h.how === "slide" && fits[f]!.surface !== "plane") throw new Refused("only a flat face can be held so it may slide");
    holdNodes(m, t, h.how, holds, fits[f]!.normal);
    for (const x of t) (h.how === "fixed" ? fixed : sliding).add(x);
  }
  return { fixed, sliding };
}

function deck(a: Extract<StrengthAsk, { do: "deck" }>): DeckAnswer {
  const { m, check, map } = meshOf(a.msh, new Set([...part.holds, ...part.loads].flatMap((x) => x.faces)));
  const { fixed, sliding } = holdFaces(m, map);
  const p = pieces(m);
  for (let k = 0; k < p.count; k++) {
    const loose = looseWays([...holds].filter(([i]) => p.of[i] === k).map(([i, dirs]) => ({ at: nodeAt(m, i), dirs })));
    if (loose.length) throw new Refused(p.count > 1 ? `the body is ${p.count} separate pieces, and one of them is loose: ${looseWords(loose)}. Join them, or hold each` : `the part is free to move: ${looseWords(loose)}. Hold another face`);
  }
  forces = new Float64Array(m.nodes.length);
  for (const l of part.loads) {
    const t = trianglesOn(m, map, new Set(l.faces));
    if (!(areaOf(m, t) > 0)) throw new Error("a loaded face isn't on the mesh");
    if (l.kind === "force") spreadForce(m, t, l.force, forces);
    else spreadPressure(m, t, l.pressure, forces);
  }
  if (part.gravity && part.density === undefined) throw new Refused("its weight needs a density: set the part's material");
  const gravity = part.gravity ? { dir: norm(part.gravity), density: densityTonne(part.density!) } : undefined;
  writeFileSync(a.deck, writeDeck({ mesh: m, holds, forces, youngs: part.youngs, poisson: part.poisson, ...(gravity ? { gravity } : {}) }));
  endless = endlessPoints(m, fixed, sliding);
  mesh = m;
  const load = add(totalOf(forces), gravity ? scale(gravity.dir, check.volume * gravity.density * GRAVITY) : [0, 0, 0]);
  const all = Float64Array.from(forces);
  if (gravity) spreadWeight(m, scale(gravity.dir, gravity.density * GRAVITY), all);
  let onHeld: Vec3 = [0, 0, 0];
  for (const i of holds.keys()) onHeld = add(onHeld, [all[3 * i]!, all[3 * i + 1]!, all[3 * i + 2]!]);
  return { points: m.nodes.length / 3, elements: m.tets.length / 10, folded: check.bad, load, onHeld, volume: check.volume };
}

const six = (x: number) => Number(x.toPrecision(6));
/** The surface, with the middles too: each curved triangle as four flat ones. `order`: the mesh's points it uses. */
function surfaceOf(m: TetMesh): { order: number[]; index: number[] } {
  const at = new Map<number, number>(), order: number[] = [], index: number[] = [];
  const id = (i: number) => { let x = at.get(i); if (x === undefined) { at.set(i, (x = order.length)); order.push(i); } return x; };
  for (let t = 0; t < m.tris.length; t += 6) {
    const [p, q, r, pq, qr, rp] = Array.from(m.tris.subarray(t, t + 6), id) as [number, number, number, number, number, number];
    index.push(p, pq, rp, pq, q, qr, rp, qr, r, pq, qr, rp);
  }
  return { order, index };
}

// ── Natural frequencies (Niulang 0261) ─────────────────────────────────────────────────────────────────────

export type ModesAsk = { do: "modes-deck"; msh: string; deck: string; count: number } | { do: "modes-read"; frd: string; dat: string; size: number };
export interface ModesDeckAnswer { points: number; elements: number; folded: number }
export interface ModesReadAnswer { pass: VibrationPass; shapes: Omit<VibrationShape, "changed">[]; field: VibrationField; wholeBody: string[] }
let loose: Loose[] = [];

function modesDeck(a: Extract<ModesAsk, { do: "modes-deck" }>): ModesDeckAnswer {
  const { m, check, map } = meshOf(a.msh, new Set(part.holds.flatMap((x) => x.faces)));
  holdFaces(m, map);
  const p = pieces(m);
  if (p.count > 1) throw new Refused(`the body is ${p.count} separate pieces: join them, or make each a body of its own`);
  // Ways it can move as a whole: no springing back, so no frequency; CalculiX finds one motion of nothing for each.
  loose = looseWays([...holds].map(([i, dirs]) => ({ at: nodeAt(m, i), dirs })));
  if (part.density === undefined) throw new Refused("natural frequencies need a density: set the part's material");
  writeFileSync(a.deck, writeModesDeck({ mesh: m, holds, youngs: part.youngs, poisson: part.poisson, density: densityTonne(part.density), count: a.count + loose.length + SPARE_MODES }));
  mesh = m;
  return { points: m.nodes.length / 3, elements: m.tets.length / 10, folded: check.bad };
}

function modesRead(a: Extract<ModesAsk, { do: "modes-read" }>): ModesReadAnswer {
  const m = mesh!, n = m.nodes.length / 3;
  const values = parseModes(readFileSync(a.dat, "utf8"));
  const moves = parseShapes(readFileSync(a.frd, "utf8"), n, values.length);
  const { own } = splitModes(m, values, moves, loose.length);
  const shown = own.slice(0, own.length - SPARE_MODES);
  const { order, index } = surfaceOf(m);
  const shapes = shown.map((k) => shapeOf(m, moves[k]!, order));
  return {
    pass: { size: a.size, points: n, elements: m.tets.length / 10, hz: shown.map((k) => hzOf(values[k]!)) },
    shapes: shown.map((k, i) => ({ hz: hzOf(values[k]!), at: shapes[i]!.at, along: shapes[i]!.along })),
    field: { position: order.flatMap((i) => nodeAt(m, i).map(six)), index, shapes: shapes.map((x) => x.move) },
    wholeBody: loose.map(looseWord).sort(),
  };
}

/** The reaction forces' sum: CalculiX's own (*NODE PRINT, TOTALS=ONLY). */
function reactionOf(dat: string): Vec3 {
  const h = dat.indexOf("total force (fx,fy,fz)");
  const line = h < 0 ? undefined : dat.slice(dat.indexOf("\n", h) + 1).split("\n").find((l) => l.trim());
  const v = line?.trim().split(/\s+/).map(Number);
  if (v?.length !== 3 || v.some((x) => !Number.isFinite(x))) throw new Error("CalculiX didn't say what the holds give back");
  return v as unknown as Vec3;
}

function read(a: Extract<StrengthAsk, { do: "read" }>): ReadAnswer {
  const m = mesh!, n = m.nodes.length / 3;
  const s = parseFrd(readFileSync(a.frd, "utf8"), n);
  const dat = readFileSync(a.dat, "utf8");
  const raw = unaveraged(dat, m);
  const stress = Float64Array.from({ length: n }, (_, i) => vonMises(s.stress, 6 * i));
  const nearCorner = within(m, endless!.corners, a.zone), nearRim = within(m, endless!.rims, a.zone);
  const most = (ok: (i: number) => boolean) => {
    let b = -1;
    for (let i = 0; i < n; i++) if (ok(i) && (b < 0 || stress[i]! > stress[b]!)) b = i;
    return b < 0 ? undefined : { stress: stress[b]!, at: nodeAt(m, b), raw: raw[b]!, i: b };
  };
  const drop = <T extends { i: number }>({ i: _i, ...x }: T) => x;
  const peak = most(() => true)!, away = most((i) => !nearCorner[i] && !nearRim[i]);
  // Beside both: a corner counts, because a rim is only the model's doing.
  const near = nearCorner[peak.i] ? "corner" as const : nearRim[peak.i] ? "rim" as const : undefined;
  const nearest = (points: Int32Array, at: Vec3) => {
    let of = at, d = Infinity;
    for (const i of points) { const p = nodeAt(m, i), x = len(sub(p, at)); if (x < d) { d = x; of = p; } }
    return of;
  };
  const of = near && nearest(near === "corner" ? endless!.corners : endless!.rims, peak.at);
  const corner = most((i) => !!nearCorner[i]);
  let mi = 0;
  const moved = (i: number) => Math.hypot(s.move[3 * i]!, s.move[3 * i + 1]!, s.move[3 * i + 2]!);
  for (let i = 0; i < n; i++) if (moved(i) > moved(mi)) mi = i;
  const { order, index } = surfaceOf(m);
  const field: StrengthField = {
    position: order.flatMap((i) => nodeAt(m, i).map(six)), index,
    move: order.flatMap((i) => [six(s.move[3 * i]!), six(s.move[3 * i + 1]!), six(s.move[3 * i + 2]!)]), stress: order.map((i) => six(stress[i]!)),
  };
  return {
    pass: { size: a.size, points: n, elements: m.tets.length / 10, peak: { ...drop(peak), ...(near ? { near, of: of! } : {}) }, ...(away ? { away: drop(away) } : {}), ...(corner ? { corner: { ...drop(corner), of: nearest(endless!.corners, corner.at) } } : {}), zone: a.zone, move: { most: moved(mi), at: nodeAt(m, mi) } },
    field, reaction: reactionOf(dat),
  };
}

parentPort!.on("message", (a: StrengthAsk) => {
  try {
    parentPort!.postMessage({ ok: true, result: a.do === "deck" ? deck(a) : a.do === "read" ? read(a) : a.do === "modes-deck" ? modesDeck(a) : modesRead(a) });
  } catch (e) {
    parentPort!.postMessage({ ok: false, error: (e as Error).message, refused: e instanceof Refused || (e as Error).constructor.name === "TooBig" });
  }
});
