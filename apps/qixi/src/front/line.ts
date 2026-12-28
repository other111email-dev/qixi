/**
 * What the front and a knowledge base's process say to each other (Q0112), on the line that Node opens between a program and one it started.
 * The key and the people go this way, not by the environment, which the programs a process starts can read.
 */
import type { Carrier } from "@zhinu/server/between";
import type { KbMember } from "@zhinu/server/behind-front";
import type { Busy } from "./processes.ts";

/** To the process. `begin` comes first and once. */
export type ToKb =
  | { say: "begin"; id: string; key: string; signInDir: string; members: readonly KbMember[] }
  | { say: "members"; n: number; members: readonly KbMember[] }
  | { say: "busy"; n: number }
  /** A project to or from another knowledge base (Q0118): the front has asked who may. */
  | { [D in keyof Carrier]: { say: "carry"; n: number; do: D; with: Parameters<Carrier[D]>[0] } }[keyof Carrier];
/** From the process: `answer` to a message with that `n`. */
export type FromKb = { say: "ready"; port: number } | { say: "failed"; why: string } | { say: "answer"; n: number; busy?: Busy; carried?: unknown; refused?: string };

/** Set for a process that has a front. */
export const BEHIND = "QIXI_BEHIND_FRONT";
