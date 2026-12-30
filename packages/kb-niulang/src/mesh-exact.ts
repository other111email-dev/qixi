/**
 * "Make exact" (Niulang 0248): an exact solid from a mesh body, checked before anything is kept. The surfaces, edges and
 * corners come from `@qixi/step/mesh-exact` as STEP text, the engine reads that and says whether it is one closed, valid
 * solid, and the distance between the two shapes is measured over all of both, both ways. Any of it wrong: refused in words.
 */
import { Worker } from "node:worker_threads";
import { type betweenSurfaces, type Body, type BodyTree, cross, dot, type Engine, type FaceFit, fitFaces, type Feature, type Mesh, oneMesh, sub, type Vec3 } from "@niulang/core";
import { type ExactShape, KEPT_FACE, type MeshBody, shareWords } from "@zhinu/server/mesh-source";
import { Turns } from "@zhinu/server/turns";
import type { ReadStep } from "./step.ts";

export type ExactJob = { kind: "shape"; body: MeshBody; straight?: boolean } | { kind: "compare"; a: ReturnType<typeof typed>; b: ReturnType<typeof typed>; spacing: number };
type Areas = { faces: number[]; count: number; share: number };
export type ExactReply = { ok: true; result: unknown } | { ok: false; error: string; refused: boolean; areas?: Areas };

/**
 * A mesh and the exact body made from it are one part in the same place, so its mass, its exports, its drawings and the clash
 * check take one of them: which body is left out, and why in words. The exact one stands for the mesh, unless it isn't there to:
 * its import suppressed, deleted, not built, or a proposal nobody has kept. Then the exact one is left out, not both, not
 * neither. Asked for by name, either is still taken.
 */
export function madeExact(d: { features: ReadonlyMap<string, { value: Feature }>; bodies: ReadonlyMap<string, { value: Pick<Body, "title" | "stepHash"> }>; trees: ReadonlyMap<string, { value: Pick<BodyTree, "result" | "features"> }> }): Map<string, string> {
  const out = new Map<string, string>(), stands = new Map<string, string[]>();
  for (const { value: f } of d.features.values()) {
    if (f.feature !== "imported" || !f.madeFrom) continue;
    const exact = d.bodies.get(f.body)?.value, mesh = d.bodies.get(f.madeFrom.body)?.value, tree = d.trees.get(f.body)?.value;
    if (!exact || !mesh) continue;
    const step = tree?.result?.steps.find((x) => x.feature === f.id);
    const no = f.deleted || (tree && !tree.features.includes(f.id)) ? "its import was deleted" : f.suppressed ? "its import is suppressed" : f.proposal ? "it is a proposal nobody has kept yet" : tree?.result?.status === "empty" || (step && step.status !== "ok") ? "it isn't built" : undefined;
    if (no) out.set(f.body, `${exact.title} is left out (${no}); the mesh ${mesh.title} is taken`);
    else {
      const all = [...(stands.get(f.madeFrom.body) ?? []), exact.title];
      stands.set(f.madeFrom.body, all);
      const changed = mesh.stepHash !== undefined && mesh.stepHash !== f.madeFrom.fileHash;
      out.set(f.madeFrom.body, `The mesh ${mesh.title} is left out: ${all.join(" and ")} ${all.length > 1 ? "were each made from it, and each is counted" : "was made from it"}${changed ? ". The mesh has changed since, and the exact body hasn't" : ""}`);
    }
  }
  return out;
}
/** Those of these bodies that are left out, in words; for the answers. */
export const leftOutWords = (left: ReadonlyMap<string, string>, bodies: Iterable<string>): string[] => [...new Set(bodies)].flatMap((b) => left.get(b) ?? []);

/** What isn't recognised, by the mesh's face numbers, so the view can colour it. */
export class CantMakeExact extends Error {
  readonly areas?: Areas;
  constructor(message: string, areas?: Areas) {
    super(message);
    if (areas) this.areas = areas;
  }
}

/** FITTED: as many triangles as a mesh edit takes (Niulang 0247): a part of flat and round faces has far fewer. */
export const EXACT_TRIANGLES = 200_000;
/** One step's time (the surfaces, the engine's reading, the comparing), waiting not counted. */
export const EXACT_MS = 60_000;

/** Without a distance given, how far the mesh's flat triangles may stand off its rounds, as a share of the part's diagonal. A choice: past it a guess at the round can't be told from a wrong one. */
export const COARSEST = 0.01;

/** One at a time, people taking turns: each may take a core and some hundred MB. */
const turns = new Turns();
/** Requests waiting; more are refused, to try again. */
export const EXACT_WAITING = 8;

/** Its own typed copy: a plain array of a million numbers takes the main thread some 100 ms to hand to a thread, this a few. */
const typed = (m: { position: ArrayLike<number>; index: ArrayLike<number> }) => ({ position: Float64Array.from(m.position), index: Uint32Array.from(m.index) });

function inThread<T>(job: ExactJob, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./exact-worker.ts", import.meta.url), { workerData: job, transferList: job.kind === "compare" ? [job.a, job.b].flatMap((m) => [(m.position as unknown as Float64Array).buffer as ArrayBuffer, (m.index as unknown as Uint32Array).buffer as ArrayBuffer]) : [], resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    const done = (f: () => void) => { clearTimeout(timer); void w.terminate(); f(); };
    const timer = setTimeout(() => done(() => reject(new CantMakeExact(`it took over ${Math.round(ms / 1000)} s and was stopped`))), ms);
    w.on("message", (a: ExactReply) => done(() => (a.ok ? resolve(a.result as T) : reject(a.refused ? new CantMakeExact(a.error, a.areas) : new Error(a.error)))));
    w.on("error", (e: Error & { code?: string }) => done(() => reject(new CantMakeExact(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? "it takes more memory than Niulang gives it" : `it stopped: ${e.message}`))));
    w.on("exit", (code) => done(() => reject(new CantMakeExact(`it stopped (exit ${code})`))));
  });
}

export interface ExactResult {
  step: string;
  faces: ExactShape["faces"];
  /** What isn't recognised and stays the mesh's flat triangles (Niulang 0256). */
  kept?: ExactShape["kept"];
  /** mm: the largest and the usual (root mean square) distance between the two shapes, over all of both, both ways. */
  max: number;
  usual: number;
  /** Where the largest is, mm. */
  at: [number, number, number];
  /** mm: the mesh's corner points from the exact faces, at most. */
  points: number;
  /** mm: how far the mesh's own flat triangles stand off the rounds they stand for. */
  coarse: number;
  /** mm: the distance it had to come within. */
  within: number;
  /** Something to look at before keeping it, in words: rounds the mesh draws with few flat sides, which may be meant flat. */
  careful?: string;
  /** mm³: the solid's volume and the mesh's. */
  volume: number;
  meshVolume: number;
  /** To draw it before it's kept; `keptFaces`: which of its faces are kept triangles (the engine has its own order). */
  mesh: Mesh;
  keptFaces?: number[];
}

const mm = (x: number) => (x < 0.0005 ? "under 0.001 mm" : `${+x.toPrecision(2)} mm`);

/** "10 flat faces, 2 round": what it is made of. */
export function exactFaces(f: ExactShape["faces"]): string {
  const w = [[f.flat, "flat"], [f.round, "round"], [f.cone, "cone"], [f.ball, "ball"]].filter(([n]) => n) as [number, string][];
  return w.map(([n, s]) => `${n} ${s}`).join(", ") + (w.reduce((s, [n]) => s + n, 0) === 1 ? " face" : " faces");
}

/** What stays as triangles, in words: said wherever the faces are, so it is never taken for recognised. */
export function keptWords(k: ExactShape["kept"]): string {
  if (!k) return "";
  const one = k.triangles === 1;
  const why = k.beside ? `${shareWords(k.share - k.beside)} isn't recognised, ${shareWords(k.beside)} was, but couldn't be made or joined to the rest` : "it isn't recognised";
  return ` ${shareWords(k.share)} of the surface stays as ${one ? "one flat triangle" : `${k.triangles} flat triangles`}, in ${k.areas === 1 ? "one area" : `${k.areas} areas`}: ${why}${k.joins ? `; ${k.joins === 1 ? "one thin flat face joins" : `${k.joins} thin flat faces join`} them to round ones` : ""}.`;
}

/**
 * Which faces of the body as built are kept triangles: those lying in the plane of one, over its middle. The engine makes
 * neighbours in one plane one face, so there may be fewer; one that became part of a recognised flat is that flat, and isn't
 * taken. `step`: as `exactShape` wrote it.
 */
export function keptFaces(step: string, built: readonly FaceFit[]): FaceFit[] {
  const line = new Map([...step.matchAll(/^#(\d+)=(.*);$/gm)].map((m) => [m[1]!, m[2]!] as const));
  const ids = (l: string) => [...l.matchAll(/#(\d+)/g)].map((m) => m[1]!), nums = (id: string) => line.get(id)!.match(/\(([^()]*)\)\)$/)![1]!.split(",").map(Number) as Vec3;
  const corners = (face: string): Vec3[] => ids(line.get(ids(face)[0]!)!).flatMap((loop) => ids(line.get(loop)!)).map((o) => { const [a, b] = ids(line.get(ids(line.get(o)!)[0]!)!); return nums(ids(line.get(/\.F\.\)$/.test(line.get(o)!) ? b! : a!)!)[0]!); });
  const planes = built.filter((f) => f.surface === "plane" && f.normal);
  const areas = new Map<number, number>();
  for (const [, l] of line) {
    if (!l.startsWith(`ADVANCED_FACE('${KEPT_FACE}'`)) continue;
    const [a, b, c] = corners(l) as [Vec3, Vec3, Vec3], u = sub(b, a), v = sub(c, a), n = cross(u, v), twice = Math.hypot(...n), mid = a.map((x, k) => (x + b[k]! + c[k]!) / 3) as Vec3;
    // FITTED, only to find them again for their name: a millionth of the way from the origin or of a turn, and a thousandth of the triangle's own size.
    const near = 1e-6 * Math.max(1, ...mid.map(Math.abs));
    const on = planes.filter((f) => dot(f.normal!, n) / twice > 1 - 1e-6 && Math.abs(dot(sub(mid, f.centroid), f.normal!)) <= near + 1e-3 * Math.sqrt(twice) && mid.every((x, k) => x >= f.bbox[0][k]! - near && x <= f.bbox[1][k]! + near));
    const f = on.sort((p, q) => Math.hypot(...sub(p.centroid, mid)) - Math.hypot(...sub(q.centroid, mid)))[0];
    if (f) areas.set(f.index, (areas.get(f.index) ?? 0) + twice / 2);
  }
  // Much larger than the triangles on it: a flat that was recognised and took them in. Half: an arc takes away or adds at most half a triangle.
  return planes.filter((f) => (areas.get(f.index) ?? 0) > f.area / 2);
}

/** FITTED: a round drawn with this many flat sides a turn or fewer may as well be a bar with that many; past it people mean a round. */
export const FEW_SIDES = 36;

/** How close it came, in words. */
export function exactWords(r: Pick<ExactResult, "max" | "usual" | "points" | "coarse" | "within" | "careful"> & { step?: string }): string {
  return `At most ${mm(r.max)} from the mesh, ${mm(r.usual)} typically, both ways over the whole surface (allowed: ${mm(r.within)}).${r.coarse > 2 * r.points && r.coarse >= 0.0005 ? ` The mesh's corners are ${mm(r.points)} from it at most; the rest is the mesh's flat triangles on round faces, up to ${mm(r.coarse)}.` : ""}${r.careful ? ` ${r.careful}` : ""}${r.step?.includes("B_SPLINE_CURVE") ? " Where two of its rounds cross, the engine's volume, and so the mass, can be about 0.02 % off." : ""}`;
}

/** Make a mesh exact. `within`: the most the two shapes may be apart, mm; without it, what the mesh's own points and triangles allow. Throws `CantMakeExact` in words. */
export function makeExact(read: Pick<ReadStep, "meshes" | "about">, engine: Engine, o: { by: string; within?: number; ms?: number }): Promise<ExactResult> {
  if (turns.waiting >= EXACT_WAITING) return Promise.reject(new CantMakeExact("others are being made exact now: try again in a moment"));
  return turns.run(() => once(read, engine, o));
}

async function once(read: Pick<ReadStep, "meshes" | "about">, engine: Engine, o: { by: string; within?: number; ms?: number }): Promise<ExactResult> {
  try { return await attempt(read, engine, o, false); }
  catch (e) {
    // The engine doesn't take the arcs between kept triangles and rounds: once more with those rounds as triangles too.
    if (!(e instanceof EngineRefused) || !e.kept) throw e;
    return attempt(read, engine, o, true);
  }
}
/** The engine made no closed, valid solid of it. */
class EngineRefused extends CantMakeExact { kept = false; }

async function attempt(read: Pick<ReadStep, "meshes" | "about">, engine: Engine, o: { by: string; within?: number; ms?: number }, straight: boolean): Promise<ExactResult> {
  const a = read.about, ms = o.ms ?? EXACT_MS;
  if (!a) throw new CantMakeExact("it isn't a mesh");
  if (o.within !== undefined && !(o.within > 0)) throw new CantMakeExact("the distance allowed must be over 0 mm");
  if (a.triangles > EXACT_TRIANGLES) throw new CantMakeExact(`it has ${a.triangles} triangles; the most is ${EXACT_TRIANGLES}. Reduce it first in the program it came from`);
  const x = await inThread<ExactShape>({ kind: "shape", body: { success: true, root: { name: "", meshes: [0], children: [] }, meshes: read.meshes, about: a } as unknown as MeshBody, ...(straight ? { straight } : {}) }, ms);
  // Refused for something else, what isn't recognised is still said and coloured: it is often why.
  const areas = x.kept && { faces: x.kept.faces, count: x.kept.areas, share: x.kept.share };
  const refused = (why: string) => { const e = new EngineRefused(why, areas); e.kept = !!x.kept; return e; };
  const size = Math.hypot(...[0, 1, 2].map((k) => a.bbox[1][k]! - a.bbox[0][k]!));
  if (o.within === undefined && x.coarse > COARSEST * size) throw new CantMakeExact(`its triangles stand ${mm(x.coarse)} off its round faces, too coarse to be sure of them. Say how far apart the two may be to go on anyway`);
  const label = "engine: check an exact shape";
  const loaded = await engine.call("load", { step: x.step }, { by: o.by, label, timeoutMs: ms }).catch((e: Error) => { throw refused(`the engine couldn't make a solid of its faces (${e.message})`); });
  try {
    const p = loaded.props;
    if (p.solids !== 1 || !p.valid || !(p.volume > 0)) throw refused("its faces don't make one closed, valid solid");
    const n = x.faces.flat + x.faces.round + x.faces.cone + x.faces.ball + (x.kept ? x.kept.triangles + x.kept.joins : 0);
    // Reading it, the engine makes neighbours in one plane one face: only kept triangles can have such.
    if (p.faces > n || p.faces < n - (x.merges ?? 0)) throw refused(`the engine made ${p.faces} faces of its ${n}`);
    if (Math.abs(p.volume - x.volume) > x.volumeRoom + 1e-9 * x.volume) throw new CantMakeExact(`its volume would be ${+p.volume.toPrecision(6)} mm³, the mesh's is ${+x.volume.toPrecision(6)}: more apart than the mesh's own triangles explain`);
    // Drawn finer than the mesh, so what is measured is the mesh's coarseness, not this drawing's; no finer, or a ball takes most of the time.
    const fine = Math.max(1e-5 * size, Math.min(1e-4 * size, x.coarse ? x.coarse / 10 : Infinity));
    const mesh = await engine.call("tessellate", { shape: loaded.shape, linearDeflection: fine, angularDeflection: 0.2, normals: true }, { by: o.by, label, timeoutMs: ms });
    if (mesh.index.length / 3 > 2 * EXACT_TRIANGLES) throw new CantMakeExact("it is too large to compare with the mesh");
    const d = await inThread<ReturnType<typeof betweenSurfaces>>({ kind: "compare", a: typed(mesh), b: typed(oneMesh(read.meshes)), spacing: size / 100 }, ms);
    // The default: the points' own fit and the triangles' stand-off, with what drawing the exact shape for the comparing adds.
    const within = o.within ?? x.within + (x.coarse && x.coarse + 2 * fine); // all flat: drawn exactly
    // Measured on a drawing of the exact shape, which is itself up to `fine` inside its rounds, so a little less than it is: never said to be less than what the surfaces themselves show.
    const max = Math.max(d.max, x.points.max, x.coarse);
    if (max > within) throw new CantMakeExact(`it would be up to ${mm(max)} from the mesh (at ${d.at.map((v) => +v.toFixed(2)).join(", ")}); allowed is ${mm(within)}${x.kept ? `.${keptWords(x.kept).replace(/ stays as /, " would stay as ").replace(/\.$/, "")}` : ""}`, areas);
    const careful = x.sides && x.sides.n <= FEW_SIDES ? `Look closely: the mesh draws ${x.sides.faces === 1 ? "a round face" : `${x.sides.faces} round faces`} with ${x.sides.faces === 1 ? "only" : "as few as"} ${x.sides.n} flat sides a turn. If they are meant to be flat, don't keep this: it makes them round.` : undefined;
    return { ...(careful ? { careful } : {}), step: x.step, faces: x.faces, ...(x.kept ? { kept: x.kept } : {}), max, usual: d.rms, at: d.at, points: x.points.max, coarse: x.coarse, within, volume: p.volume, meshVolume: x.volume, mesh, ...(x.kept ? { keptFaces: keptFaces(x.step, fitFaces([{ name: "", attributes: { position: { array: mesh.position }, ...(mesh.normal ? { normal: { array: mesh.normal } } : {}) }, index: { array: mesh.index }, brep_faces: mesh.faces.map((f) => ({ ...f, color: null })) }] as never)).map((f) => f.index) } : {}) };
  } finally {
    await engine.call("release", { shapes: [loaded.shape] }).catch(() => undefined);
  }
}
