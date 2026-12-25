/**
 * Backups of a Qixi on a server (Qixi Q0065): what an owner sees in Settings, under Backups, and may ask for. Additive
 * in zhinu/v5. Owners only, and people only: an agent, whoever it works for, neither makes nor fetches one.
 */

/** When it was made: at night, because an owner asked in Settings, by hand on the server, or before an update. */
export type BackupKind = "nightly" | "asked" | "hand" | "update";

export interface BackupFile {
  /** Its file name on the server. */
  name: string;
  kind: BackupKind;
  /** When it was made. */
  at: string;
  bytes: number;
  /**
   * checked: compared with the data when it was made, and it read back the same; unchecked: made by a version of Qixi
   * that didn't check, or its checksum is broken, which the next backup mends; damaged: a later look found it changed.
   */
  state: "checked" | "unchecked" | "damaged";
}

export interface BackupsState {
  /** Why the backups can't be seen, in words with what to do. The rest is empty then. */
  problem?: string;
  /** Newest first. */
  backups: BackupFile[];
  /** How the last try went, whatever started it. */
  last?: { at: string; kind: BackupKind; ok: boolean; why?: string };
  /** When the newest backup that was checked was made; none: there is no good one. */
  lastGood?: string;
  /** The newest good one is more than two days old, or there is none. */
  old: boolean;
  /** What an interrupted backup left on the server, with every key in it: the next backup removes it. */
  unfinished?: { at: string; bytes: number };
  /** Somebody asked for one now, and the server hasn't finished it. */
  asked?: string;
  /** Somebody is downloading one. */
  downloading?: { name: string; person: string };
}

/**
 * A one-time address on this Qixi for one download: it works once, for a minute, and only for the device that asked.
 * `file` is the name the browser saves it under.
 */
export interface BackupLink {
  path: string;
  file: string;
}

export interface BackupMethods {
  "backups.list": { params: Record<string, never>; result: BackupsState };
  /** Ask the server for one now. Qixi stops for the time of the copy, so everyone is interrupted. */
  "backups.make": { params: Record<string, never>; result: BackupsState };
  /** `designsOnly`: without AI keys, people, sign-in data and settings. */
  "backups.download": { params: { name: string; designsOnly?: boolean }; result: BackupLink };
}
