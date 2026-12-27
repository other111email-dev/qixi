/**
 * Cutting and joining meshes off the server's thread (Niulang 0247; the work is in mesh-worker.ts): bounded in
 * triangles, time and how many run at once, so one person's huge mesh doesn't stop the others on a shared server.
 */
import { Worker } from "node:worker_threads";
import { Turns } from "@zhinu/server/turns";

export interface Triangles {
  /** xyz per point, mm. */
  position: ArrayLike<number>;
  /** 3 per triangle. */
  index: ArrayLike<number>;
}
/** What else can be done than a cut or a join (Niulang 0249). */
export type MeshAct =
  /** Only what lies in every tool stays. */
  | { do: "overlap" }
  /** Only what lies on the normal's side of a plane stays (`offset`: along the unit normal, from the origin), closed there. */
  | { do: "half"; normal: [number, number, number]; offset: number }
  /** The whole mesh placed: 3 × 4, column by column (x, y, z axes, then the move). */
  | { do: "place"; matrix: readonly number[] }
  /** Mended: holes up to `hole` mm across are closed, open sides within `join` mm of each other are joined. */
  | { do: "mend"; hole: number; join?: number | undefined }
  /** Fewer triangles, no point of the surface further off than `within` mm. */
  | { do: "thin"; within: number };
export interface MeshEditOp { id: string; cut: boolean; /** What the shape is, in words, for an error about it. */ what: string; tools: Triangles[]; act?: MeshAct }
export interface MeshEditRequest { base: Triangles; ops: MeshEditOp[]; maxTriangles: number; /** A mend that comes first may leave this many. */ mendTriangles?: number; /** Only say what a mend would find and do. */ look?: { hole: number; join?: number | undefined } }
export interface MeshEditStep { id: string; volume?: number; delta?: number; error?: string; /** What a mend did, or how many triangles went and how far off the rest lie. */ note?: string }
/** What a mend found in a mesh, did, and could not do (Niulang 0249). */
export interface MeshFound {
  triangles: number;
  /** Points on open edges joined to another within the distance. */
  joined: number;
  /** The furthest a point was moved to join it, mm, when that is more than rounding. */
  moved?: number;
  /** Closed pieces inside another that face out, so they count as solid, not as hollows. */
  inside?: number;
  /** Triangles with no area. */
  broken: number;
  /** Triangles that were there twice. */
  doubled: number;
  /** Triangles of pieces standing loose on the surface, enclosing nothing. */
  flaps: number;
  /** Triangles that faced the wrong way. */
  turned: number;
  /** Gaps with no width, closed. */
  cracks: number;
  /** How many holes were filled (`holes` lists the 200 largest, filled or not). */
  filled: number;
  holes: { size: number; sides: number; area?: number | undefined; at: [number, number, number]; filled: boolean; why?: string }[];
  /** What keeps it open, and where. */
  left: { what: string; at: [number, number, number] }[];
  /** How many more of those there are than listed. */
  leftMore: number;
  closed: boolean;
}
export type MeshEditAnswer =
  /** `steps` stops at the first that failed; the mesh is the shape before it. `start`: the volume before any. */
  | { ok: true; start: number; steps: MeshEditStep[]; position: Float64Array; index: Uint32Array; found?: MeshFound }
  | { ok: false; error: string };

/**
 * FITTED: the most triangles a mesh may have to be edited, and an edit's result. The faces are looked for again after each
 * edit, and that takes far longer than the cut (Niulang 0242 measured 36 to 52 s for a free shape of half a million).
 */
export const MESH_EDIT_TRIANGLES = 200_000;
/** The most a mesh may have when making fewer of them is the first thing done to it: what the reader takes (Niulang 0242). */
export const MESH_THIN_TRIANGLES = 500_000;
/**
 * The most a mesh may have when it is mended first: an open one can't be made smaller before (Niulang 0253). Measured, on a
 * busy laptop: 349 105 triangles mended and then made fewer in one go, as the history does it, took 46 of the 60 s there are;
 * 496 775 didn't make it.
 */
export const MESH_MEND_TRIANGLES = 350_000;
/** One request's time, waiting not counted. */
export const MESH_EDIT_MS = 60_000;

/** One at a time, people taking turns: each may take a core and some hundred MB. */
const turns = new Turns();

export function editMesh(base: Triangles, ops: MeshEditOp[], opts: { maxTriangles?: number; timeoutMs?: number } = {}): Promise<Extract<MeshEditAnswer, { ok: true }>> {
  const max = opts.maxTriangles ?? MESH_EDIT_TRIANGLES;
  for (const [t, what] of [[base, "The mesh"] as const, ...ops.flatMap((o) => o.tools.map((x) => [x, o.what] as const))]) {
    const most = t === base && ops[0]?.act?.do === "thin" ? Math.max(max, MESH_THIN_TRIANGLES) : t === base && ops[0]?.act?.do === "mend" ? Math.max(max, MESH_MEND_TRIANGLES) : max;
    if (t.index.length / 3 > most) return Promise.reject(new Error(`${what} has ${t.index.length / 3} triangles; the most that can be cut or joined is ${most}. Make them fewer first (Fewer triangles), or in the program it came from.`));
  }
  return queued({ base, ops, maxTriangles: max, mendTriangles: Math.max(max, MESH_MEND_TRIANGLES) }, opts.timeoutMs);
}

/** What mending a mesh would find and do; nothing is changed. */
export async function lookAtMesh(base: Triangles, look: { hole: number; join?: number | undefined }, opts: { timeoutMs?: number } = {}): Promise<MeshFound> {
  if (base.index.length / 3 > MESH_MEND_TRIANGLES) throw new Error(`The mesh has ${base.index.length / 3} triangles; the most that can be mended is ${MESH_MEND_TRIANGLES}`);
  return (await queued({ base, ops: [], maxTriangles: MESH_EDIT_TRIANGLES, look }, opts.timeoutMs)).found!;
}

const queued = (q: MeshEditRequest, ms = MESH_EDIT_MS): Promise<Extract<MeshEditAnswer, { ok: true }>> => turns.run(() => once(q, ms));

function once(q: MeshEditRequest, ms: number): Promise<Extract<MeshEditAnswer, { ok: true }>> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./mesh-worker.ts", import.meta.url), { workerData: q, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    const done = (f: () => void) => { clearTimeout(timer); void w.terminate(); f(); };
    const timer = setTimeout(() => done(() => reject(new Error(`working on the mesh took over ${Math.round(ms / 1000)} s and was stopped`))), ms);
    w.on("message", (a: MeshEditAnswer) => done(() => (a.ok ? resolve(a) : reject(new Error(a.error)))));
    w.on("error", (e) => done(() => reject(new Error(`working on the mesh failed: ${(e as Error).message}`))));
    w.on("exit", (code) => done(() => reject(new Error(`working on the mesh stopped (exit ${code})`))));
  });
}
