/**
 * Making a mesh exact, the parts that are only arithmetic (Niulang 0248): finding the exact surfaces, edges and corners
 * and writing them as STEP, and afterwards the distance between the two shapes. One thread per request, started by
 * mesh-exact.ts and gone when it has answered, so a crafted file holds up nobody and its memory goes with it.
 */
import { parentPort, workerData } from "node:worker_threads";
import { exactShape, NotExact } from "@zhinu/server/mesh-source";
import type { ExactJob, ExactReply } from "./mesh-exact.ts";

let reply: ExactReply;
try {
  const j = workerData as ExactJob;
  reply = j.kind === "shape" ? { ok: true, result: exactShape(j.body, j.straight ? { straight: true } : {}) } : { ok: true, result: (await import("@niulang/core")).betweenSurfaces(j.a, j.b, j.spacing) };
} catch (e) {
  reply = { ok: false, error: (e as Error).message, refused: e instanceof NotExact, ...(e instanceof NotExact && e.areas ? { areas: e.areas } : {}) };
}
parentPort!.postMessage(reply);
