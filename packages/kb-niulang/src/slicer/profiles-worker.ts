/**
 * Cura's profiles read and worked out off the server's main thread (Qixi Q0094, Q0054's budget): some hundred files and
 * 670 settings take a second. One thread per question, started by profiles-thread.ts and gone when it has answered.
 */
import { parentPort, workerData } from "node:worker_threads";
import { type CuraChoice, type CuraPrinter, CuraProfiles, type Resolved, Which } from "./cura-profiles.ts";

export type ProfilesJob = { resources: string; settings: string; preferences?: string | undefined } & ({ ask: "printers" } | { ask: "resolve"; choice: CuraChoice });
export type ProfilesReply = { ok: true; result: CuraPrinter[] | Resolved } | { ok: false; error: string; options?: string[] };

const j = workerData as ProfilesJob;
let reply: ProfilesReply;
try {
  const p = new CuraProfiles(j.resources, j.settings);
  reply = { ok: true, result: j.ask === "printers" ? p.printers(j.preferences) : p.resolve(j.choice, j.preferences) };
} catch (e) {
  reply = { ok: false, error: (e as Error).message, ...(e instanceof Which ? { options: e.options } : {}) };
}
parentPort!.postMessage(reply);
