/** Turns for ngspice programs: the whole server's, and in server mode each person's own (Q0059). */
import { cpus } from "node:os";
import { defaultJobs } from "@zhinu/core";
import { asked } from "../access/limits.ts";

/**
 * Batch 31 review fix 6: ngspice jobs of every run on this server together, at most `processJobs()` at once (each
 * run's Jobs at once applies within this). Defaults to min(cores − 1, 3); ZHINU_SIM_JOBS overrides it.
 */
const processJobs = () => Math.max(1, Number(process.env.ZHINU_SIM_JOBS) || defaultJobs(cpus().length));
let running = 0;
const waiting: (() => void)[] = [];
async function serverSlot<T>(fn: () => Promise<T>): Promise<T> {
  while (running >= processJobs()) await new Promise<void>((ok) => waiting.push(ok));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

/** The person's own turn first: waiting for it must not hold one of the server's. */
export function withJobSlot<T>(fn: () => Promise<T>): Promise<T> {
  const who = asked();
  return who ? who.simulationTurn(() => serverSlot(fn)) : serverSlot(fn);
}
