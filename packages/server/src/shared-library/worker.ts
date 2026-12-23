/** Unpacks and checks a downloaded shared library off the server's main thread (batch 43 l2; host.ts starts one per look). */
import { parentPort, workerData } from "node:worker_threads";
import { digestLibrary, type Incoming, libraryFiles } from "./digest.ts";
import { SharedLibraryError } from "./unpack.ts";

export type SharedWorkerRequest = { gz: Uint8Array; files?: string[] };
export type SharedWorkerReply = { incoming?: Incoming; files?: Record<string, Uint8Array>; error?: string };

const { gz, files } = workerData as SharedWorkerRequest;
let reply: SharedWorkerReply;
try {
  reply = files ? { files: libraryFiles(gz, files) } : { incoming: digestLibrary(gz) };
} catch (e) {
  reply = { error: e instanceof SharedLibraryError ? e.message : `The download couldn't be checked (${(e as Error).message}). Nothing was taken.` };
}
parentPort!.postMessage(reply);
