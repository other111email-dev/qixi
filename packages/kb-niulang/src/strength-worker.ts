/**
 * The strength simulation's arithmetic (Niulang 0251), in a thread of its own: a mesh of a few hundred thousand points
 * takes seconds to read and check, and the server answers everyone else meanwhile. One per run, started by
 * strength-solve.ts and ended with it.
 */
import { SHORT } from "./heat-steps.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import {
  add, areaOf, checkElements, densityTonne, endlessPoints, fitFaces, GRAVITY, holdNodes, type Holds, hzOf, len, type Loose, looseWays, looseWord, looseWords, matchSurfaces, nodeAt, norm, orientOutward, parseFrd, parseModes, parseMsh,
  parseShapes, pieces, scale, shapeOf, SPARE_MODES, splitModes, spreadForce, spreadPressure, spreadWeight, stepFaces, type StepMesh, type StrengthField, type StrengthPass, sub, type TetMesh, totalOf, trianglesOn, unaveraged,
  type Vec3, type VibrationField, type VibrationPass, type VibrationShape, boundsOf, vonMises, within, writeDeck, writeModesDeck, writeHeatDeck, heatTimes, parseTimes, settlesIn, writeHeatTimeDeck, conductivityMm, coolingMm, type HeatDeckInput, type HeatField, type HeatPass, parseTemperatures, spreadWatts, spreadWattsInside, wattsHeld, wattsToAir,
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
  /** What heats and cools it, for steady heat. */
  heat?: HeatPart;
}
/** W, °C, W/(m·K), W/(m²·K); a source without faces is all through the body, air without faces on every face that has nothing else. */
export interface HeatPart {
  conductivity: number;
  /** °C the arithmetic counts from. */
  zero: number;
  sources: { watts: number; faces?: number[] }[];
  fixed: { faces: number[]; celsius: number }[];
  air: { h: number; celsius: number; faces?: number[] }[];
  /** For how it warms up: J/(kg·K), g/cm³ and the °C it starts at. */
  time?: { capacity: number; density: number; start: number };
}
export type StrengthAsk = { do: "deck"; msh: string; deck: string } | { do: "read"; frd: string; dat: string; size: number; zone: number } | ModesAsk | HeatAsk;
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

// ── Steady heat (Niulang 0261) ─────────────────────────────────────────────────────────────────────────────

export type HeatAsk = { do: "heat-deck"; msh: string; deck: string } | { do: "heat-read"; frd: string; dat: string; size: number }
  /** How it warms up, on the mesh of the last heat-deck: 1 W of one source, or (`rest`) no source and the real temperatures around it. `stretch`: that many times longer than first thought. */
  /** `last`: how far, s; without, a guess. `first`: its first step, as a share of that. */
  | { do: "heat-time-deck"; deck: string; drive: number | "rest"; last?: number; first: number }
  | { do: "heat-time-read"; dat: string }
  | { do: "heat-surface" };
/** `seconds`: how far it goes. */
export interface HeatTimeDeckAnswer { steps: number; seconds: number }
/** `rows` as HeatCurves has them; `short`: how much of its way was left at the last step, as a share. */
export interface HeatTimeReadAnswer { times: number[]; rows: string; /** What is still to go at the last step, as a share of the largest. */ short: number; /** What has gone already in the first step, the same way. */ early: number; /** The first step, s, after which nowhere more than `SHORT` is still to go. */ settled: number }
export interface HeatDeckAnswer { points: number; elements: number; folded: number }
export interface HeatReadAnswer { pass: HeatPass; /** W into the part: sources, fixed, air, in the order given. */ flows: number[]; field: HeatField }
let heat: Omit<HeatDeckInput, "mesh" | "conductivity"> | undefined;
/** Each source's watts for 1 W of it. */
let each: Float64Array[] = [];
let timed: { times: number[]; shown: Int32Array } | undefined;

function heatDeck(a: Extract<HeatAsk, { do: "heat-deck" }>): HeatDeckAnswer {
  const h = part.heat!, { m, check, map } = meshOf(a.msh, new Set([...h.sources, ...h.fixed, ...h.air].flatMap((x) => x.faces ?? [])));
  const p = pieces(m);
  if (p.count > 1) throw new Refused(`the body is ${p.count} separate pieces: join them, or make each a body of its own`);
  const on = (faces: number[]) => {
    const t = trianglesOn(m, map, new Set(faces));
    if (!(areaOf(m, t) > 0)) throw new Error("a face that is heated or cooled isn't on the mesh");
    return t;
  };
  const watts = new Float64Array(m.nodes.length / 3), taken = new Set<number>(), kept = new Map<number, number>();
  // "Every other face" leaves out the heated ones as well: something sits there.
  each = h.sources.map((s) => {
    const one = new Float64Array(watts.length);
    if (s.faces) { const t = on(s.faces); for (const x of t) taken.add(x); spreadWatts(m, t, 1, one); } else spreadWattsInside(m, 1, one);
    one.forEach((w, i) => { watts[i]! += w * s.watts; });
    return one;
  });
  const fixed = h.fixed.map((f) => {
    const points: number[] = [];
    for (const t of on(f.faces)) {
      taken.add(t);
      for (const i of m.tris.subarray(6 * t, 6 * t + 6)) {
        const had = kept.get(i);
        if (had !== undefined && had !== f.celsius) throw new Refused("two faces that meet at an edge are kept at different temperatures, and the heat from one straight to the other there has no limit: leave one of them out");
        // A point on two such faces belongs to the first, so its heat is counted once.
        if (had === undefined) { kept.set(i, f.celsius); points.push(i); }
      }
    }
    return { points, at: f.celsius - h.zero };
  });
  const named = h.air.map((x) => (x.faces ? on(x.faces) : undefined));
  for (const t of named.flatMap((x) => x ?? [])) taken.add(t);
  const rest = Array.from({ length: m.tris.length / 6 }, (_, t) => t).filter((t) => !taken.has(t));
  if (h.air.some((x) => !x.faces) && !rest.length) throw new Refused("every face has heat, a temperature or cooling of its own already, so there is no other face to cool: remove that entry");
  heat = { watts, fixed, air: h.air.map((x, i) => ({ tris: named[i] ?? rest, h: coolingMm(x.h), at: x.celsius - h.zero })) };
  writeFileSync(a.deck, writeHeatDeck({ mesh: m, conductivity: conductivityMm(h.conductivity), ...heat }));
  mesh = m;
  return { points: m.nodes.length / 3, elements: m.tets.length / 10, folded: check.bad };
}

function heatRead(a: Extract<HeatAsk, { do: "heat-read" }>): HeatReadAnswer {
  const m = mesh!, h = part.heat!, n = m.nodes.length / 3, t = parseTemperatures(readFileSync(a.frd, "utf8"), n);
  if (t.some((x) => !Number.isFinite(x))) throw new Error("CalculiX's temperatures aren't numbers");
  const toAir = new Float64Array(n), air = heat!.air.map((x) => -wattsToAir(m, x.tris, x.h, x.at, t, toAir));
  let hi = 0, lo = 0;
  for (let i = 0; i < n; i++) { if (t[i]! > t[hi]!) hi = i; if (t[i]! < t[lo]!) lo = i; }
  const { order, index } = surfaceOf(m), at = (i: number) => ({ celsius: t[i]! + h.zero, at: nodeAt(m, i) });
  const flows = [...h.sources.map((s) => s.watts), ...(h.fixed.length ? wattsHeld(readFileSync(a.dat, "utf8"), heat!.fixed, heat!.watts, toAir) : []), ...air];
  return {
    pass: { size: a.size, points: n, elements: m.tets.length / 10, into: flows.reduce((s, x) => s + Math.max(0, x), 0), hottest: at(hi), coldest: at(lo) },
    flows,
    field: { position: order.flatMap((i) => nodeAt(m, i).map(six)), index, celsius: order.map((i) => six(t[i]! + h.zero)) },
  };
}

function heatTimeDeck(a: Extract<HeatAsk, { do: "heat-time-deck" }>): HeatTimeDeckAnswer {
  const m = mesh!, h = part.heat!, t = h.time!, rest = a.drive === "rest", [lo, hi] = boundsOf(m.nodes);
  const seconds = a.last ?? settlesIn({ held: heat!.fixed.length > 0, conductivity: h.conductivity, capacity: t.capacity, density: t.density, volume: checkElements(m).volume, length: len(sub(hi, lo)), cooling: heat!.air.reduce((s, x) => s + x.h * areaOf(m, x.tris), 0) });
  const times = heatTimes(seconds, a.first), shown = surfaceOf(m).order;
  // Counted from the start: 0 everywhere, and around it the difference to that, or 0 for a source alone.
  const at = (x: { at: number }) => (rest ? x.at + h.zero - t.start : 0);
  writeFileSync(a.deck, writeHeatTimeDeck({
    mesh: m, conductivity: conductivityMm(h.conductivity), capacity: t.capacity, density: t.density, times, shown,
    watts: a.drive === "rest" ? new Float64Array(m.nodes.length / 3) : each[a.drive]!,
    fixed: heat!.fixed.map((x) => ({ ...x, at: at(x) })), air: heat!.air.map((x) => ({ ...x, at: at(x) })),
  }));
  timed = { times, shown: Int32Array.from(shown) };
  return { steps: times.length, seconds: times.at(-1)! };
}
function heatSurface(): Pick<HeatField, "position" | "index"> {
  const { order, index } = surfaceOf(mesh!);
  return { position: order.flatMap((i) => nodeAt(mesh!, i).map(six)), index };
}
function heatTimeRead(a: Extract<HeatAsk, { do: "heat-time-read" }>): HeatTimeReadAnswer {
  const { times, shown } = timed!, n = shown.length, rows = parseTimes(readFileSync(a.dat, "utf8"), shown, times.length + 1);
  let most = 0;
  for (let i = 0; i < n; i++) most = Math.max(most, Math.abs(rows[times.length * n + i]!));
  // At the first step it may also have gone past its end, where a place is heated before the cold gets there.
  const far = (row: number, from: (i: number) => number) => { let x = 0; for (let i = 0; i < n; i++) x = Math.max(x, Math.abs(from(i) - rows[row * n + i]!)); return most > 0 ? x / most : 0; };
  const left = (row: number) => far(row, (i) => rows[times.length * n + i]!);
  let at = times.length - 1;
  while (at > 0 && left(at - 1) <= SHORT) at--;
  return { times, rows: Buffer.from(rows.buffer).toString("base64"), short: left(times.length - 1), early: far(0, () => 0), settled: times[at]! };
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
    parentPort!.postMessage({ ok: true, result: a.do === "deck" ? deck(a) : a.do === "read" ? read(a) : a.do === "modes-deck" ? modesDeck(a) : a.do === "modes-read" ? modesRead(a) : a.do === "heat-deck" ? heatDeck(a) : a.do === "heat-read" ? heatRead(a) : a.do === "heat-time-deck" ? heatTimeDeck(a) : a.do === "heat-time-read" ? heatTimeRead(a) : heatSurface() });
  } catch (e) {
    parentPort!.postMessage({ ok: false, error: (e as Error).message, refused: e instanceof Refused || (e as Error).constructor.name === "TooBig" });
  }
});
