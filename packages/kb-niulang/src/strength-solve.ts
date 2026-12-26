/**
 * One strength simulation from a STEP to an answer (Niulang 0251): Gmsh makes the mesh, CalculiX solves it, on a coarse
 * mesh, a finer one, and, when the largest stress hasn't settled, one finer still where it is. Everything it takes is
 * bounded: the mesh's points, each program's memory and time, and the whole run's time.
 */
import { closeSync, existsSync, mkdirSync, openSync, readSync, rmSync, writeFileSync } from "node:fs";
import { freemem, totalmem } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { boundsOf, dist, gb, len, type StepMesh, type StrengthField, type StrengthPass, type StrengthVerdict, sub, type Vec3, verdictOf } from "@niulang/core";
import { type Programs, runProgram, ShortOfMemory, Stopped, TookTooLong } from "./strength-programs.ts";
import type { DeckAnswer, ReadAnswer, StrengthAsk, StrengthPart } from "./strength-worker.ts";

/**
 * The most points a mesh may have. Measured (n2 and fx2 reports, "Limits"): the memory usually says no first, sooner for
 * a lump than for a sheet.
 */
export const MAX_POINTS = 250_000;
/**
 * The most points the finer mesh has when no mesh size is set (a choice, for the time and memory it takes, not a limit): Ben's
 * bent sheet with 92 000 points solved in under a minute with 1.8 GB on a busy 4-core laptop.
 */
export const AUTO_POINTS = 100_000;

export interface Room {
  /** The most address space each program may take, bytes (held to it on Linux only). */
  memory: number;
  /** A program is ended when the computer has less than this left. */
  leave?: number;
  /** Too little is free to start, in words. */
  short?: string;
}
/** Below this nothing useful is solved: the programs need some 0.4 GB before the first point (`memoryFor`). */
const LEAST = 0.5 * 1024 ** 3;
/**
 * What a run may take of the computer's memory now (choices, in quarters of what is built in): a program at most one
 * quarter, and one quarter stays free for everything else when it starts. A share of what is *free* (60 %, as this was
 * first) left a 16 GB laptop with 1 GB once other programs wanted some too. Those can still grow during the minutes a run
 * takes, so it is ended when half of the quarter left free is gone. `NIULANG_STRENGTH_MEMORY` (GB) sets another limit
 * and takes the person's word for it.
 */
export function roomFor(free = freemem(), total = totalmem(), system: string = process.platform): Room {
  const own = Number(process.env["NIULANG_STRENGTH_MEMORY"]);
  if (own > 0) return { memory: own * 1024 ** 3 };
  // macOS counts what it would hand out at once as used, so what is free says nothing there.
  if (system === "darwin") return { memory: total / 4 };
  const memory = Math.min(total / 4, free - total / 4);
  if (memory < LEAST) return { memory: 0, short: `too little memory is free: ${gb(free)} of ${gb(total)}, and a simulation leaves ${gb(total / 4)} for everything else. Close something large and run it again` };
  return { memory, leave: total / 8 };
}
/**
 * The address space CalculiX takes for a mesh, bytes, about: the solver's work for a mesh in space grows with points^(4/3)
 * (nested dissection), and how much of it depends on how solid the part is. Fitted to measurements (fx2
 * report); FITTED, so it only plans and warns: the limit itself is what stops a program.
 */
export function memoryFor(points: number, solid: number): number {
  const k = SHEET + (LUMP - SHEET) * Math.min(1, Math.max(0, (solid - 0.08) / (0.33 - 0.08)));
  return 0.4 * 1024 ** 3 + k * points ** (4 / 3);
}
const SHEET = 480, LUMP = 1700;
/** How solid a part is: its wall (2V/A) against the side of a cube of the same volume. A cube has 0.33, a wide thin sheet near 0. */
export function solidOf(meshes: readonly StepMesh[]): number {
  const { volume, area } = amounts(meshes);
  return (2 * volume) / area / Math.cbrt(volume);
}
export const MESH_MS = 5 * 60_000;
export const SOLVE_MS = 12 * 60_000;
/** A whole run, all its meshes. */
export const RUN_MS = 30 * 60_000;

/** Elements the first mesh aims for, and the most it starts with on a thin part. The second has about four times as many. */
const FIRST = 6_000, FIRST_MOST = 25_000;
/** Each mesh is this much finer than the one before. */
export const FINER = 1.6;
/** Elements round a full circle of the part's own rounds, mesh by mesh. */
const CURVE = [16, 24, 32];
/** The mesh is loosened at most this much to make it fit: 6 elements round a circle in the first mesh, 9 in the finer one (a choice). */
const LOOSEST = 16 / 6;
/**
 * A mesh with fewer than this many times the points of the one before isn't a finer one (a choice), so it checks nothing: a size
 * larger than the part's own faces and thickness allow gives the same mesh twice.
 */
const CLEARLY_FINER = 1.5;
/** The finer mesh has at least this many times the points: on a sheet one element thick it is 1.6² (2.56), less what its edges change. */
const LEAST_GROWTH = 2.2;

export class CantSimulate extends Error {}

/** Volume and area of the part's own triangles, mm³ and mm². */
function amounts(meshes: readonly StepMesh[]) {
  let volume = 0, area = 0;
  for (const m of meshes) {
    const p = m.attributes.position.array, x = m.index.array;
    const v = (i: number): Vec3 => [p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!];
    for (let t = 0; t < x.length; t += 3) {
      const [a, b, c] = [v(x[t]!), v(x[t + 1]!), v(x[t + 2]!)], u = sub(b, a), w = sub(c, a);
      const n: Vec3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      area += len(n) / 2;
      volume += (a[0] * n[0] + a[1] * n[1] + a[2] * n[2]) / 6;
    }
  }
  return { volume: Math.abs(volume), area };
}
/** The first mesh's size, mm: from the volume, no more than the wall's thickness (2V/A) where that isn't too many. */
export function firstSize(meshes: readonly StepMesh[]): number {
  const { volume, area } = amounts(meshes);
  if (!(volume > 0) || !(area > 0)) throw new CantSimulate("the body has no volume");
  // A regular tetrahedron of edge h holds h³/(6√2).
  const forCount = (n: number) => Math.cbrt((6 * Math.SQRT2 * volume) / n);
  return Math.max(forCount(FIRST_MOST), Math.min(forCount(FIRST), (2 * volume) / area));
}

const n4 = (x: number) => Number(x.toPrecision(4)).toString();
const n9 = (x: number) => Number(x.toPrecision(9)).toString();
/**
 * Gmsh's script: only our numbers and our file's name. `near`: balls with a finer mesh. Curved elements are smoothed
 * (HighOrderOptimize); `plain` leaves that out, `straight` gives them straight edges.
 */
export function geoText(size: number, curve: number, near: { at: Vec3; radius: number; size: number }[], shape: "curved" | "plain" | "straight" = "curved"): string {
  return [
    'SetFactory("OpenCASCADE");', 'Geometry.OCCTargetUnit = "MM";', 'Merge "part.step";',
    `Mesh.MeshSizeMax = ${n9(size)};`, `Mesh.MeshSizeMin = ${n9(Math.min(size / 30, ...near.map((b) => b.size)))};`,
    `Mesh.MeshSizeFromCurvature = ${curve};`, "Mesh.ElementOrder = 2;", { curved: "Mesh.HighOrderOptimize = 1;", plain: "Mesh.HighOrderOptimize = 0;", straight: "Mesh.SecondOrderLinear = 1;" }[shape],
    "Mesh.Algorithm3D = 1;", "Mesh.MshFileVersion = 2.2;", "Mesh.Binary = 0;", "Mesh.SaveAll = 1;",
    ...near.flatMap((b, i) => [`Field[${i + 1}] = Ball;`, ...(["X", "Y", "Z"] as const).map((k, j) => `Field[${i + 1}].${k}Center = ${n9(b.at[j]!)};`), `Field[${i + 1}].Radius = ${n9(b.radius)};`, `Field[${i + 1}].Thickness = ${n9(2 * b.radius)};`, `Field[${i + 1}].VIn = ${n9(b.size)};`, `Field[${i + 1}].VOut = ${n9(size)};`]),
    ...(near.length ? [`Field[${near.length + 1}] = Min;`, `Field[${near.length + 1}].FieldsList = {${near.map((_, i) => i + 1).join(", ")}};`, `Background Field = ${near.length + 1};`] : []),
    "",
  ].join("\n");
}

export interface SimulateInput {
  step: Uint8Array;
  part: Omit<StrengthPart, "maxPoints">;
  yield?: number;
  size?: number;
  /** Its own empty folder, under the home folder. */
  dir: string;
  programs: Programs;
  stop: AbortSignal;
  onText?(text: string): void;
  maxPoints?: number;
  /** For the tests: exactly these meshes, none added. */
  sizes?: number[];
}
export interface SimulateAnswer { passes: StrengthPass[]; verdict: StrengthVerdict; load: Vec3; reaction: Vec3; field: StrengthField; volume: number; notes: string[]; /** The person stopped it after its first answer. */ stopped: boolean }

export type Mesh = { size: number; curve: number; near?: { at: Vec3; radius: number; size: number }[] };
export interface SolverInput extends Pick<SimulateInput, "step" | "size" | "sizes" | "dir" | "programs" | "stop" | "onText" | "maxPoints"> {
  part: Omit<StrengthPart, "maxPoints">;
}
/** What every study of a part shares (strength 0251, natural frequencies and heat 0261): the mesh, the programs, the bounds. */
export interface Solver {
  say(text: string): void;
  ask<T>(a: StrengthAsk): Promise<T>;
  /** The first two meshes, chosen so the finer one fits. */
  plan(): Promise<Mesh[]>;
  /** Makes a mesh, writes the deck with `deck`, solves it. Refuses in words what wouldn't fit. */
  solve<D extends { points: number; folded: number }>(m: Mesh, nth: string, deck: (msh: string, deck: string) => StrengthAsk): Promise<D>;
  /** Solves another deck on the mesh solved last (`deck` writes it). */
  again<D>(text: string, deck: (deck: string) => StrengthAsk): Promise<D>;
  /** Why a mesh after the first gave no answer, in words; anything that is a fault is thrown on. */
  why(e: unknown): string;
  /** The person stopped it (known once `why` was asked). */
  stopped(): boolean;
}
export const MESH_NAMES = ["first", "finer", "finest"];

/** Runs `work` with a solver, inside the whole run's time; the person's Stop and the time both end all its programs. */
export async function withSolver<T>(o: SolverInput, work: (s: Solver) => Promise<T>): Promise<T> {
  const { dir, stop } = o;
  const say = o.onText ?? (() => undefined);
  const room = roomFor(), most = o.maxPoints ?? MAX_POINTS;
  if (room.short) throw new CantSimulate(room.short);
  mkdirSync(dir, { recursive: true });
  const out = new AbortController();
  // The whole run's time, and the person's Stop, both end whatever is running.
  let over = false;
  const timer = setTimeout(() => { over = true; out.abort(); }, RUN_MS);
  const onStop = () => out.abort();
  stop.addEventListener("abort", onStop, { once: true });
  if (stop.aborted) out.abort();
  const w = new Worker(new URL("./strength-worker.ts", import.meta.url), { workerData: { ...o.part, maxPoints: most } satisfies StrengthPart, resourceLimits: { maxOldGenerationSizeMb: 2048 } });
  const ask = <T>(a: StrengthAsk) => new Promise<T>((ok, no) => {
    // Only our own listeners off again: removeAllListeners would take the worker's own with them.
    const clean = () => { w.off("message", said); w.off("error", broke); w.off("exit", gone); out.signal.removeEventListener("abort", ended); };
    const said = (m: { ok: true; result: T } | { ok: false; error: string; refused: boolean }) => { clean(); if (m.ok) ok(m.result); else no(m.refused ? new CantSimulate(m.error) : new Error(m.error)); };
    const broke = (e: Error & { code?: string }) => { clean(); no(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? new CantSimulate("reading the answer takes more memory than it may: take a larger mesh size") : e); };
    const gone = () => { clean(); no(new Error("the simulation's own thread stopped")); };
    const ended = () => { clean(); no(new Stopped()); };
    if (out.signal.aborted) return no(new Stopped());
    out.signal.addEventListener("abort", ended, { once: true });
    w.on("message", said);
    w.on("error", broke);
    w.on("exit", gone);
    w.postMessage(a);
  });

  const limits = (ms: number) => ({ ms, memory: room.memory, ...(room.leave ? { leave: room.leave } : {}) });
  /** Gmsh's mesh for this script, made once: choosing the size and solving use the same file. Its number of points, from the file's head. */
  const made = new Map<string, Promise<{ msh: string; points: number }>>();
  async function gmsh(m: Mesh, shape: "curved" | "plain" | "straight" = "curved"): Promise<{ msh: string; points: number }> {
    const geo = geoText(m.size, m.curve, m.near ?? [], shape), had = made.get(geo);
    if (had) return had;
    const go = async () => {
      const msh = join(dir, `mesh-${made.size}.msh`);
      writeFileSync(join(dir, "part.geo"), geo);
      const g = await runProgram(o.programs.gmsh!, ["part.geo", "-3", "-nt", "1", "-o", msh.slice(dir.length + 1)], dir, limits(MESH_MS), out.signal);
      if (g.code === 0) return { msh, points: pointsIn(msh) };
      // Gmsh 4.15.2's smoothing of curved elements crashes on some meshes (seen on a bent sheet, batch 44 fx2); the mesh itself is sound, and checked.
      if (shape === "curved") return gmsh(m, "plain");
      throw new CantSimulate(`Gmsh couldn't make a mesh of the part: ${lastError(g.said) ?? `it stopped (exit ${g.code})`}`);
    };
    const x = go();
    made.set(geo, x);
    return x;
  }

  async function solve<D extends { points: number; folded: number }>(m: Mesh, nth: string, askDeck: (msh: string, deck: string) => StrengthAsk): Promise<D> {
    let deck: D | undefined;
    // A curved element can fold over itself in a tight round; then the same mesh with straight edges.
    for (const shape of ["curved", "straight"] as const) {
      say(`Making the ${nth} mesh`);
      const { msh, points } = await gmsh(m, shape);
      if (points > most) throw new CantSimulate(`the mesh has ${points.toLocaleString("en")} points, over the ${most.toLocaleString("en")} taken: take a larger mesh size`);
      deck = await ask<D>(askDeck(msh, join(dir, "run.inp")));
      if (!deck.folded) break;
      if (shape === "straight") throw new CantSimulate("Gmsh's mesh has elements folded over themselves: take a smaller mesh size");
    }
    say(`Solving the ${nth} mesh, ${deck!.points.toLocaleString("en")} points, about ${gb(memoryFor(deck!.points, solidOf(o.part.meshes)))} of memory`);
    await ccx();
    say(`Reading the ${nth} answer`);
    return deck!;
  }
  async function ccx(): Promise<void> {
    for (const f of ["run.frd", "run.dat"]) rmSync(join(dir, f), { force: true });
    const c = await runProgram(o.programs.ccx!, ["-i", "run"], dir, limits(SOLVE_MS), out.signal);
    if (c.code !== 0 || /\*ERROR/.test(c.said)) throw new CantSimulate(/alloc|memory/i.test(c.said) || c.code === null ? "solving takes more memory than it may: take a larger mesh size" : `CalculiX couldn't solve it: ${lastError(c.said) ?? `it stopped (exit ${c.code})`}`);
    if (!["run.frd", "run.dat"].every((f) => existsSync(join(dir, f)))) throw new CantSimulate("CalculiX ended without an answer");
  }

  try {
    writeFileSync(join(dir, "part.step"), o.step);
    const own = o.size ?? o.sizes?.[0], start = own ?? firstSize(o.part.meshes);
    // Far too many is seen before Gmsh spends minutes on it: some 1.4 to 1.8 points per element (n2 report), with room to spare.
    const guess = (1.4 * 6 * Math.SQRT2 * amounts(o.part.meshes).volume) / start ** 3;
    if (guess > 3 * most) throw new CantSimulate(`a mesh size of ${n9(start)} mm would give some ${Number(guess.toPrecision(2)).toLocaleString("en")} points; the most taken is ${most.toLocaleString("en")}. Take a larger one`);
    const solid = solidOf(o.part.meshes);
    /** Why a mesh of so many points isn't solved, or nothing. */
    const tooMany = (points: number): string | undefined => {
      if (points > most) return `it has ${points.toLocaleString("en")} points, and the most taken is ${most.toLocaleString("en")}`;
      const need = memoryFor(points, solid);
      return need > room.memory ? `it has ${points.toLocaleString("en")} points and would take about ${gb(need)} of memory, and it may take ${gb(room.memory)} now` : undefined;
    };
    const fits = (points: number) => !tooMany(points) && (own !== undefined || points <= AUTO_POINTS);
    /**
     * The first two meshes. On a bent sheet or a part full of small rounds it is the rounds that make the points, not
     * the mesh size, so both are loosened together until Gmsh's own finer mesh fits; a size the person set stays, and
     * only the rounds are loosened. Gmsh takes seconds where CalculiX takes minutes, so asking it is cheap.
     */
    const choose = async (): Promise<Mesh[]> => {
      let g = 1, before = Infinity;
      for (;;) {
        const h = own ?? start * g, two: Mesh[] = [{ size: h, curve: Math.round(CURVE[0]! / g) }, { size: h / FINER, curve: Math.round(CURVE[1]! / g) }];
        say(own === undefined ? "Choosing the mesh size" : "Making the first mesh");
        const first = (await gmsh(two[0]!)).points;
        let finer = LEAST_GROWTH * first;
        if (fits(finer)) {
          try {
            finer = (await gmsh(two[1]!)).points;
          } catch (e) {
            if (e instanceof CantSimulate || e instanceof TookTooLong || e instanceof ShortOfMemory) return two; // said when its turn comes
            throw e;
          }
          if (fits(finer)) return two;
        }
        // As loose as it goes, or loosening the rounds changes nothing: what fits is solved, the rest is said.
        if (g >= LOOSEST || (own !== undefined && first > 0.95 * before)) return two;
        before = first;
        let k = 1;
        while (k < LOOSEST && !fits(finer / k ** 2)) k *= 1.1;
        g = Math.min(LOOSEST, g * Math.max(1.15, k));
      }
    };
    let stopped = false, solved = 0;
    return await work({
      say, ask,
      plan: async () => (o.sizes ? o.sizes.map((size, i) => ({ size, curve: CURVE[0]! + 8 * i })) : choose()),
      async solve<D extends { points: number; folded: number }>(m: Mesh, nth: string, deck: (msh: string, deck: string) => StrengthAsk): Promise<D> {
        const { points } = await gmsh(m), no = tooMany(points);
        if (no && !o.sizes) throw new CantSimulate(nth === MESH_NAMES[0] ? `solving this part's mesh takes more memory than it may: take a larger mesh size (at ${n4(m.size)} mm ${no})` : no);
        // One that is finer only in places (`near`) needn't have many more.
        if (solved && !o.sizes && !m.near && points < CLEARLY_FINER * solved) throw new CantSimulate(`it came out with ${points.toLocaleString("en")} points after ${solved.toLocaleString("en")}, nearly the same mesh, because the part itself keeps the elements smaller than the size given: take a smaller mesh size`);
        const d = await solve<D>(m, nth, deck);
        solved = d.points;
        return d;
      },
      async again<D>(text: string, deck: (deck: string) => StrengthAsk): Promise<D> {
        const d = await ask<D>(deck(join(dir, "run.inp")));
        say(text);
        await ccx();
        return d;
      },
      why(e) {
        if (e instanceof Stopped) {
          stopped = !over;
          return over ? `the whole simulation may take ${RUN_MS / 60_000} min and that was over` : "it was stopped";
        }
        if (e instanceof CantSimulate || e instanceof TookTooLong || e instanceof ShortOfMemory) return e.message;
        throw e;
      },
      stopped: () => stopped,
    });
  } catch (e) {
    if (over) throw new TookTooLong(`the simulation took over ${RUN_MS / 60_000} min and was stopped: take a larger mesh size`);
    throw e;
  } finally {
    clearTimeout(timer);
    stop.removeEventListener("abort", onStop);
    void w.terminate();
  }
}

export function simulate(o: SimulateInput): Promise<SimulateAnswer> {
  /** Something to compare a balance of nothing with (a pressure all round has no total): the stress on the part's own size, N. */
  const diagonal = Math.max(...o.part.meshes.map((m) => dist(...boundsOf(m.attributes.position.array))));
  const scaleOf = (r: ReadAnswer) => r.pass.peak.stress * diagonal ** 2;
  return withSolver(o, async (s) => {
    const notes: string[] = [];
    const plan = await s.plan();
    // Kept the same for every mesh, or "away from the corner" would come nearer each time.
    const zone = 2 * (plan[1] ?? plan[0]!).size;
    const onMesh = async (m: Mesh, nth: string) => {
      const deck = await s.solve<DeckAnswer>(m, nth, (msh, deck) => ({ do: "deck", msh, deck }));
      const r = await s.ask<ReadAnswer>({ do: "read", frd: join(o.dir, "run.frd"), dat: join(o.dir, "run.dat"), size: Math.min(m.size, ...(m.near ?? []).map((b) => b.size)), zone });
      // What the holds give back is the loads, or the answer isn't one. CalculiX's RF on a held point is the hold's push
      // plus whatever load acts on that same point, so that part comes off first.
      const load = deck.load, reaction = [0, 1, 2].map((k) => r.reaction[k]! - deck.onHeld[k]!) as unknown as Vec3;
      if (len([0, 1, 2].map((k) => load[k]! + reaction[k]!) as unknown as Vec3) > 0.01 * Math.max(len(load), 1e-9) + 1e-6 * scaleOf(r)) throw new Error(`the holds give back (${reaction.map(n4).join(", ")}) N for a load of (${load.map(n4).join(", ")}) N, so the answer can't be right`);
      return { ...r, reaction, deck };
    };
    const passes: StrengthPass[] = [];
    let last: Awaited<ReturnType<typeof onMesh>> | undefined;
    // A mesh after the first may fail, run out or be stopped: what is solved already is kept, and why there is no more is said.
    for (const [i, m] of plan.entries()) {
      try {
        last = await onMesh(m, MESH_NAMES[i] ?? `${i + 1}th`);
      } catch (e) {
        if (!last) throw e;
        notes.push(`Only one mesh was solved. The finer one wasn't: ${s.why(e)}. So the stress and the movement above weren't checked on a finer mesh, how far off they are isn't known, and there is no safety factor.`);
        break;
      }
      passes.push(last.pass);
    }
    let verdict = verdictOf(passes, o.yield);
    // Not settled, or endless: once more, much finer only where the largest stresses are.
    if (!o.sizes && passes.length === 2 && ((verdict.changed ?? 1) > 0.03 || verdict.endless)) {
      const p = last!.pass, h = plan[1]!.size;
      const at: Vec3[] = [];
      for (const x of [p.peak.at, p.away?.at, verdict.endless?.kind === "corner" ? p.corner?.at : undefined]) if (x && at.every((y) => dist(x, y) > h)) at.push(x);
      try {
        last = await onMesh({ size: h, curve: Math.round((CURVE[2]! * plan[1]!.curve) / CURVE[1]!), near: at.map((x) => ({ at: x, radius: 2 * h, size: h / (FINER * FINER) })) }, MESH_NAMES[2]!);
        passes.push(last.pass);
        verdict = verdictOf(passes, o.yield);
      } catch (e) {
        notes.push(`A third mesh, finer where the stress is largest, wasn't solved: ${s.why(e)}.`);
      }
    }
    return { passes, verdict, load: last!.deck.load, reaction: last!.reaction, field: last!.field, volume: last!.deck.volume, notes, stopped: s.stopped() };
  });
}

/** How many points Gmsh's file has, from its head: the file itself is tens of megabytes. */
function pointsIn(msh: string): number {
  const fd = openSync(msh, "r"), b = Buffer.alloc(4096);
  try {
    const n = Number(/\$Nodes\r?\n\s*(\d+)/.exec(b.toString("latin1", 0, readSync(fd, b, 0, b.length, 0)))?.[1]);
    if (!(n > 0)) throw new CantSimulate("Gmsh made an empty mesh of the part: take another mesh size");
    return n;
  } finally {
    closeSync(fd);
  }
}

/** The line a program gave its reason in. */
function lastError(said: string): string | undefined {
  const l = said.split("\n").map((x) => x.trim()).filter(Boolean);
  const i = l.findIndex((x) => /^\*ERROR|^Error\s*:/i.test(x));
  return i < 0 ? undefined : l.slice(i, i + 2).join(" ").replace(/^\*ERROR[^:]*:?\s*|^Error\s*:\s*/i, "").slice(0, 300);
}
