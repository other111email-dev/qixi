/** Scenes out to MJCF and in from it (Niulang 0270), each in a thread of its own that ends with it: a stranger's file can't hold up or fill the server. */
import { Worker } from "node:worker_threads";
import type { MotionModel, SceneKind, SceneParts, Transform } from "@niulang/core";
import type { Triangles } from "./mesh-edit.ts";

export interface SceneOut { title: string; model: MotionModel; touching: { part: string; name: string; bodies: Triangles[] }[]; places: Record<string, Transform>; looks: { part: string; position: ArrayLike<number>; index: ArrayLike<number>; colour?: string }[] }
/** `dir`: a folder on this computer; or the files themselves, by name. */
export type SceneIn = { main: string } & ({ dir: string } | { files: { name: string; bytes: Uint8Array }[] });
export type SceneWork = { out: SceneOut } | { in: SceneIn };
/** Choices: the longest one may take (ms), the most memory it may have (MB). */
const PATIENCE = 60_000, MEMORY = 512;
/** One at a time in this process, whoever asks; so many may wait (a choice), more are refused. */
const WAIT = 4;
let last: Promise<unknown> = Promise.resolve(), waiting = 0;
async function inTurn<T>(f: () => Promise<T>): Promise<T> {
  if (waiting > WAIT) throw new Error("other worlds are being read or written now: try again in a minute");
  waiting++;
  const mine = last.then(f);
  last = mine.catch(() => undefined);
  try { return await mine; } finally { waiting--; }
}
/** What a world becomes here, its meshes as OBJ in base64: made in the thread, since a big one takes seconds. */
export type WorldIn = Omit<SceneParts, "kinds"> & { kinds: (Omit<SceneKind, "obj"> & { data?: string })[] };

function work<T>(data: SceneWork): Promise<T> {
  return new Promise((ok, no) => {
    const w = new Worker(new URL("./scene-worker.ts", import.meta.url), { workerData: data, resourceLimits: { maxOldGenerationSizeMb: MEMORY } });
    const end = (f: () => void) => { clearTimeout(late); f(); void w.terminate(); };
    const late = setTimeout(() => end(() => no(new Error("it took longer than a minute: it is too much for one world"))), PATIENCE);
    w.on("message", (a: { answer: T } | { error: string }) => end(() => ("error" in a ? no(new Error(a.error)) : ok(a.answer))));
    w.on("error", (e) => end(() => no(e as Error)));
    w.on("exit", () => end(() => no(new Error("it ended without an answer"))));
  });
}
export const writeWorld = (o: SceneOut): Promise<string> => inTurn(() => work({ out: o }));
export const readWorld = (o: SceneIn): Promise<WorldIn> => inTurn(() => work({ in: o }));
