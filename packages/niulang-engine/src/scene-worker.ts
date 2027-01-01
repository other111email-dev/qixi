/** One scene written or read (Niulang 0270), started by scene.ts. */
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { MJCF_LIMITS, MotionSim, readMjcf, sceneOf, sceneParts, writeMjcf } from "@niulang/core";
import { loadMujoco } from "./motion-load.ts";
import { touchPieces } from "./motion-pieces.ts";
import type { SceneWork, WorldIn } from "./scene.ts";

const job = workerData as SceneWork;
try {
  const mj = await loadMujoco();
  if ("out" in job) {
    const { model, touching, title, places, looks } = job.out, sim = new MotionSim(mj, model, undefined, (await touchPieces(touching, undefined, model)).pieces);
    parentPort!.postMessage({ answer: writeMjcf(sceneOf(sim, title, { places, looks })) });
  } else {
    const o = job.in;
    let get: (p: string) => Uint8Array | undefined;
    if ("files" in o) { const m = new Map(o.files.map((f) => [f.name, f.bytes])); get = (p) => m.get(p); }
    else {
      const top = realpathSync(o.dir);
      get = (p) => {
        let real: string;
        try { real = realpathSync(join(top, p)); } catch { return undefined; }
        // A link may point anywhere: where it ends up is what counts.
        if (!real.startsWith(top + sep)) throw new Error(`"${p}" leads out of the folder this file is in: not opened`);
        const s = statSync(real);
        if (!s.isFile()) return undefined;
        if (s.size > MJCF_LIMITS.bytes) throw new Error(`"${p}" has more than ${MJCF_LIMITS.bytes / 1e6} MB`);
        return readFileSync(real);
      };
    }
    const { kinds, ...rest } = sceneParts(readMjcf(mj as never, o.main, { get }, (b) => new TextDecoder().decode(b)));
    parentPort!.postMessage({ answer: { ...rest, kinds: kinds.map(({ obj, ...k }) => ({ ...k, ...(obj === undefined ? {} : { data: Buffer.from(obj).toString("base64") }) })) } satisfies WorldIn });
  }
} catch (e) { parentPort!.postMessage({ error: (e as Error).message ?? String(e) }); }
