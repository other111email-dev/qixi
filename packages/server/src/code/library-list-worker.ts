/** Reads Arduino's list off the server's main thread (library-add.ts, D0540). */
import { readFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { readList } from "./library-list.ts";

try {
  parentPort!.postMessage({ all: readList(readFileSync((workerData as { file: string }).file, "utf8")) });
} catch (e) {
  parentPort!.postMessage({ error: (e as Error).message });
}
