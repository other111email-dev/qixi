/**
 * Footprint 3D model files (D0304) for the 3D views, shared by the board's 3D view (Board3D.tsx, D0379) and a
 * library footprint's 3D view (Footprint3D.tsx, D0305): one read per path for the page's life.
 *
 * - The server resolves the path on this computer (`footprint.model`, never downloaded); the STEP is read with
 *   @qixi/step (occt-import-js), which runs on the page's thread, so reads go **one at a time**, with a pause
 *   for the page between them (a board of hundreds of parts keeps orbiting while its models come in).
 * - `urgent` (the part view: one footprint someone is looking at) jumps the queue.
 * - A failed read (server gone, STEP not readable) is forgotten, so the next view tries again; a file that
 *   isn't on this computer is remembered as missing (the reason the server gave).
 */
import type { Footprint, Model3d } from "@zhinu/board";
import type { SessionClient } from "@zhinu/core";
import type { OcctResult } from "@qixi/step";
import { readStepOrMesh } from "./step.ts";

/** `record`: the model's record line when it is a recorded model (D0425); `fetchable`: missing, but in KiCad's library (D0426). */
export type ModelRead = { result: OcctResult; file: string; ms: number; record?: string; drawn?: true; fetchable?: { library: string; name: string; tag: string } } | { missing: string; fetchable?: { library: string; name: string; tag: string } };

const models = new Map<string, Promise<ModelRead>>();
/** The content last seen at a path: a part's shape drawn again keeps its path. */
const contents = new Map<string, string>();
export function sameContent(path: string, hash: string | undefined): void {
  if (!hash) return;
  if ((contents.get(path) ?? hash) !== hash) forgetModels([path]);
  contents.set(path, hash);
}
const queue: { path: string; run: () => Promise<void>; urgent: boolean }[] = [];
let busy = false;

const pause = () => new Promise<void>((r) => setTimeout(r, 0));

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const i = queue.findIndex((q) => q.urgent);
      const [job] = queue.splice(i >= 0 ? i : 0, 1);
      await job!.run();
      await pause();
    }
  } finally {
    busy = false;
  }
}

/** What a model is kept under: its path, and an LED's value too, whose colour a drawn one takes (0550). */
export const modelKey = (path: string, value?: string) => (value && /\/LED_[^/]*$/.test(path) ? `${path}\n${value}` : path);

/** Read one model file (cached by its key). */
export function loadModel(client: SessionClient, key: string, opts: { urgent?: boolean } = {}): Promise<ModelRead> {
  const [path = key, value] = key.split("\n");
  let p = models.get(key);
  if (!p) {
    p = new Promise<ModelRead>((resolve, reject) => {
      queue.push({
        path: key,
        urgent: !!opts.urgent,
        run: async () => {
          try {
            // The model's mesh, made on the server (batch 41 m1): the page reads no STEP unless the server sends one.
            const r = await client.call("footprint.model", { path, mesh: true, ...(value ? { value } : {}) });
            if (!r.found) return resolve({ missing: r.reason, ...(r.fetchable ? { fetchable: r.fetchable } : {}) });
            const t0 = performance.now();
            const bin = atob(r.mesh ?? r.base64 ?? "");
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            resolve({ result: await readStepOrMesh(bytes), file: r.file, ms: performance.now() - t0, ...(r.record ? { record: r.record.line } : {}), ...(r.drawn ? { drawn: true as const, ...(r.fetchable ? { fetchable: r.fetchable } : {}) } : {}) });
          } catch (e) {
            reject(e);
          }
        },
      });
      void pump();
    });
    p.catch(() => models.delete(key));
    models.set(key, p);
  } else if (opts.urgent) {
    // Already queued for the board: move it to the front.
    for (const q of queue) if (q.path === key) q.urgent = true;
  }
  return p;
}

/** Forget what was read for these paths (a model was fetched into the workspace, D0426): the next view asks again. */
export function forgetModels(paths?: string[]): void {
  if (!paths) {
    for (const [k, v] of models) void v.then((r) => ("missing" in r || r.drawn) && models.delete(k));
    return;
  }
  for (const p of paths) for (const k of [...models.keys()]) if (k === p || k.startsWith(`${p}\n`)) models.delete(k);
}

/** Already read (or known missing) without waiting? */
export const modelCached = (path: string) => models.has(path);

export const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Parts drawn with their own model, still being read, or as boxes (and why). */
export interface ModelsState {
  /** Parts that are drawn (not DNP, with a model or a box). */
  parts: number;
  shown: number;
  /** Model files still being read. */
  reading: number;
  files: number;
  /** Boxes because the footprint names no 3D model. */
  noModel: string[];
  /** Parts Qixi drew from their footprint, KiCad's own model not being here (0550). */
  drawn: number;
  /** Boxes because no named file is on this computer (or it couldn't be read). */
  missing: string[];
  /** Time spent reading STEP files, ms (for the report of a big board). */
  readMs: number;
}

/** "3 parts without a 3D model: no model named", for the view's foot (D0379; D0392: no stand-in box any more, pads only or a see-through box when the height is known). */
export function modelsNote(m: ModelsState | undefined): string {
  if (!m || !m.parts) return "";
  const parts = (n: number) => `${n} part${n === 1 ? "" : "s"}`;
  if (m.reading) return `reading 3D models ${m.files - m.reading}/${m.files}…`;
  const boxed = m.noModel.length + m.missing.length;
  const made = m.drawn ? `${m.drawn === m.shown ? "3D models" : `${m.drawn} of the 3D models`} drawn by Qixi from the footprints` : "";
  if (!boxed) return made || (m.shown ? "every part with its 3D model" : "");
  const why = m.noModel.length && m.missing.length ? `${m.noModel.length} name none, ${m.missing.length} whose model file isn't here` : m.noModel.length ? "none named" : "model file not here";
  return `${boxed === 1 ? "1 part" : parts(boxed)} without a 3D model (${why}): pads only, or a see-through box where the height is known${made ? `; ${made}` : ""}`;
}

/** The part numbers a board part carries in its fields (MPN, LCSC, …), for per-part model choices (D0427). */
export const partNumbers = (f: Footprint): string[] => Object.entries(f.fields ?? {}).flatMap(([k, v]) => (/mpn|lcsc|part.?(number|no)|manufacturer.?part/i.test(k) && v.trim() ? [v.trim()] : []));

/**
 * The chosen model of each part, from the workspace's model records (models3d.chosenFor, D0431): by refdes, the model
 * line the view draws instead of the footprint's own. A record without its own placement takes the footprint's first
 * model line's. An older server (no such method) or no records: an empty map.
 */
export async function chosenModels(client: SessionClient, parts: Footprint[]): Promise<Map<string, Model3d[]>> {
  const out = new Map<string, Model3d[]>();
  const asked = parts.filter((f) => f.libId);
  if (!asked.length) return out;
  try {
    const r = await client.call("models3d.chosenFor", { parts: asked.map((f) => ({ footprint: f.libId!, mpns: partNumbers(f), ref: f.refdes })) });
    r.chosen.forEach((c, i) => {
      if (!c) return;
      sameContent(c.path, c.hash);
      const f = asked[i]!, own = f.models[0];
      const p = c.placement;
      out.set(f.refdes, [{ path: c.path, offset: p?.offset ?? own?.offset ?? { x: 0, y: 0, z: 0 }, rotation: p?.rotate ?? own?.rotation ?? { x: 0, y: 0, z: 0 }, scale: p?.scale ?? own?.scale ?? { x: 1, y: 1, z: 1 } }]);
    });
  } catch {
    // No records here, or a server without them: the footprints' own model lines.
  }
  return out;
}
