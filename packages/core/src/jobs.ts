/**
 * Heavy jobs in worker processes (D0251, D0252): what the session says about
 * them. The runner itself is a host thing (packages/server/src/jobs.ts); these
 * are the plain shapes clients see in `jobs.list`, the `jobs` event and the
 * session map. Portable (D0019): types and pure helpers only.
 */

/** Bumped when JobInfo or the worker messages change shape (D0013). */
export const JOBS_VERSION = 1;

/** The line a worker sends first, and the protocol every worker message belongs to (D0252). */
export const WORKER_PROTOCOL = "qixi-worker/1";

export type JobState = "running" | "done" | "failed" | "cancelled";

/** Why a job ended without a result. */
export type JobFailure = "cancelled" | "crashed" | "timeout" | "failed";

export interface JobInfo {
  id: string;
  /** What kind of work, e.g. "ngspice", "engine". */
  kind: string;
  /** For people: "simulate amp.sim", "pad sketch-1". */
  label: string;
  /** Who asked for it (a person's handle or an agent's model), when known. */
  by?: string;
  /** The worker it runs in, for a request to a long-lived worker. */
  worker?: string;
  startedAt: string;
  endedAt?: string;
  state: JobState;
  progress?: { fraction?: number; text?: string };
  /** The process, while it runs. */
  pid?: number;
  /** Why it failed or who stopped it. */
  error?: string;
  /** Who stopped it, when it was cancelled. */
  cancelledBy?: string;
}

/** A long-lived worker process (an engine): shown in the session map as its own box. */
export interface WorkerInfo {
  name: string;
  /** e.g. "replicad-opencascadejs 1.2.1 (OCCT 8.0)", from its ready message. */
  title?: string;
  state: "starting" | "ready" | "stopped" | "crashed";
  pid?: number;
  startedAt?: string;
  /** Resident memory in bytes (Linux: /proc), when known. */
  memory?: number;
  /** Lines from its ready message (engine, build, version). */
  lines?: string[];
  lastError?: string;
}

/**
 * Messages between the server and a worker: one JSON object per line (D0252).
 *   server → worker  { type: "request", id, method, params } | { type: "cancel", id } | { type: "stop" }
 *   worker → server  { type: "ready", protocol, title?, lines? }
 *                    { type: "progress", id, fraction?, text? }
 *                    { type: "result", id, result } | { type: "error", id, message }
 */
export type ToWorker =
  | { type: "request"; id: string; method: string; params?: unknown }
  | { type: "cancel"; id: string }
  | { type: "stop" };

export type FromWorker =
  | { type: "ready"; protocol: string; title?: string; lines?: string[] }
  | { type: "progress"; id: string; fraction?: number; text?: string }
  | { type: "result"; id: string; result: unknown }
  | { type: "error"; id: string; message: string };

/** One line for a job, for agents and the session map. */
export function jobLine(j: JobInfo): string {
  const pct = j.progress?.fraction !== undefined ? ` ${Math.round(j.progress.fraction * 100)}%` : "";
  const what = j.progress?.text ? ` · ${j.progress.text}` : "";
  const who = j.by ? ` (for ${j.by})` : "";
  const end = j.state === "running" ? "" : j.state === "cancelled" ? ` · stopped${j.cancelledBy ? ` by ${j.cancelledBy}` : ""}` : j.error ? ` · ${j.error}` : "";
  return `${j.label}${who}: ${j.state}${pct}${what}${end}`;
}
