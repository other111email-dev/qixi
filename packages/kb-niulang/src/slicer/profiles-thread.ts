/** Asks profiles-worker.ts, so the server answers everybody else meanwhile (Qixi Q0094). */
import { Worker } from "node:worker_threads";
import { type CuraChoice, type CuraPrinter, type Resolved, Which } from "./cura-profiles.ts";
import type { CuraReady } from "./find.ts";
import type { ProfilesJob, ProfilesReply } from "./profiles-worker.ts";

const MS = 60_000;

function ask(job: ProfilesJob): Promise<CuraPrinter[] | Resolved> {
  return new Promise((ok, fail) => {
    const w = new Worker(new URL("./profiles-worker.ts", import.meta.url), { name: "cura-profiles", workerData: job, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    const no = (why: string) => end(() => fail(new Error(`Cura's profiles couldn't be read: ${why}`)));
    const end = (f: () => void) => { clearTimeout(timer); void w.terminate(); f(); };
    const timer = setTimeout(() => no(`it took over ${MS / 1000} s and was stopped`), MS);
    w.on("message", (r: ProfilesReply) => end(() => (r.ok ? ok(r.result) : fail(r.options ? new Which(r.error, r.options, true) : new Error(r.error)))));
    w.on("error", (e) => no(e.message));
    w.on("exit", (code) => no(`its thread stopped (exit ${code})`));
  });
}
type Of = Pick<CuraReady, "resources" | "preferences"> & { settings: string };
const of = ({ resources, settings, preferences }: Of) => ({ resources, settings, preferences });
export const printersOf = (c: Of) => ask({ ...of(c), ask: "printers" }) as Promise<CuraPrinter[]>;
export const resolveFor = (c: Of, choice: CuraChoice) => ask({ ...of(c), ask: "resolve", choice }) as Promise<Resolved>;
