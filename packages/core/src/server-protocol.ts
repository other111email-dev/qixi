/**
 * The Server page (Q0082, batch 49 item 12): how a Qixi others connect to is doing, for its owners. Now and
 * today only; how much people use, never what they write. Additive in zhinu/v5.
 */
import type { AccessLevel } from "./access-protocol.ts";

/** Something that needs the owner, in words, and what the page can do about it. */
export interface ServerLook {
  kind: "limit" | "key" | "model" | "ai" | "off" | "backup" | "disk" | "niulang";
  text: string;
  /** For "limit": whose, and of which model; `ask`: they asked for more. `raise`: more for today would help. */
  person?: string;
  model?: string;
  ask?: boolean;
  raise?: boolean;
}

/** Something heavy that runs now. */
export interface ServerWork {
  id: string;
  kind: "job" | "live";
  /** A person, or an agent's model. */
  who?: string;
  what: string;
  since?: string;
}

export interface ServerState {
  look: ServerLook[];
  people: { name: string; level: AccessLevel; here: boolean; lastSeen?: string }[];
  work: ServerWork[];
  machine: {
    /** Of the disk the knowledge base is on, in bytes. */
    disk?: { free: number; total: number };
    memory: { free: number; total: number };
    /** The knowledge base's size in bytes (measured at most every few minutes). */
    kb?: number;
    /** Whether this Qixi makes backups, and when the last good one was made. */
    backup?: { lastGood?: string };
    version: string;
    /** The server's next midnight, when a day's limits start again. */
    midnight: string;
  };
}

export interface ServerMethods {
  "server.state": { params: Record<string, never>; result: ServerState };
  /** Stop a job or a live run, whoever's it is. */
  "server.stop": { params: { id: string }; result: ServerState };
}
