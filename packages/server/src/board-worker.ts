/** Imports (or reads from the cache) a design's board off the session's thread (D0205); see boardJsonOffThread. */
import { parentPort, workerData } from "node:worker_threads";
import { boardJson, type BoardPart, type BoardWhere } from "./board.ts";

const { where, cacheDir, part } = workerData as { where: BoardWhere; cacheDir?: string; part?: BoardPart };
try {
  parentPort!.postMessage({ text: boardJson(where, cacheDir, part) });
} catch (e) {
  parentPort!.postMessage({ error: (e as Error).message });
}
