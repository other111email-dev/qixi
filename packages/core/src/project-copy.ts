/**
 * Copying a project between two Qixis (Qixi Q0063, batch 46 item 13): the file, what is shown before anything is
 * written, and the session methods. The file is made on one side, downloaded, and opened on the other: neither machine
 * reaches the other.
 *
 * The file (`<project>-<date>.qixi`) is a zip:
 *   qixi.json             ProjectCopyManifest
 *   kb/projects/<p>/…     the project: its page and its cells with every view, history and unit
 *   kb/libraries/<l>/…    the library parts its cells use
 *   kb/technologies/<t>/… the technologies its layouts are drawn in
 *   kb/chat/…             chats and drawings, only when the person ticked them
 *
 * Portable (D0019): the reading and writing are the host's (packages/server/src/project-copy/).
 */

export const PROJECT_COPY_FORMAT = "qixi-project";
/** The file's own format. The knowledge base inside has its own version (`kbSchemaVersion`), migrated on arrival. */
export const PROJECT_COPY_SCHEMA_VERSION = 1;
/** The knowledge base format of the first Qixi that could make a project file: one that says it is older was made up. */
export const PROJECT_COPY_KB_MIN = 21;
export const PROJECT_COPY_EXT = ".qixi";
export const PROJECT_COPY_MANIFEST = "qixi.json";
/** One piece of the file per call, before base64: well under a server's message limit (Q0059: 16 MiB unless its owner set less). */
export const PROJECT_COPY_PIECE = 1024 * 1024;

/** Chosen, not measured (Q0063): room for a project with imported 3D models and simulation results, and a bound on what a hostile file can take. */
export const PROJECT_COPY_LIMITS = {
  /** The .qixi file. */
  packedBytes: 256 * 1024 * 1024,
  /** All files unpacked. */
  unpackedBytes: 1024 * 1024 * 1024,
  /** One file unpacked. */
  fileBytes: 256 * 1024 * 1024,
  files: 20_000,
  manifestBytes: 16 * 1024 * 1024,
} as const;

export interface ProjectCopyManifest {
  format: typeof PROJECT_COPY_FORMAT;
  schemaVersion: number;
  /** The knowledge base format of what is in `kb/`, and which of its migrations' steps had run. */
  kbSchemaVersion: number;
  kbSteps?: Record<string, string[]>;
  /** The schematic format (core SCHEMA_VERSION) of the Qixi that made it. */
  designSchemaVersion: number;
  project: { folder: string; id: string; title: string };
  /** Who made the file, as their name stands in that Qixi's history, and when. The receiver can't check it. */
  sentBy: string;
  sentAt: string;
  /** In words: what stayed behind. */
  leftOut: string[];
  /** Every file by its path in `kb/`. */
  files: Record<string, { sha256: string; size: number }>;
}

/** What is in the file against what is here. `elsewhere`: a cell with this id is here, in another project or library. */
export type CopyState = "new" | "same" | "different" | "elsewhere";
/**
 * add: write it (nothing of it is here). mine: keep what is here. theirs: what is here goes to the trash and the
 * file's takes its place. both: the file's comes in beside it, under another name.
 */
export type CopyChoice = "add" | "leave" | "mine" | "theirs" | "both";

export interface CopyItem {
  /** `cell:<id>`, `project`, `library:<library>/<cell>`, `beside:<library>` (files beside its parts), `technology:<id>`, `chats`. */
  key: string;
  kind: "project" | "cell" | "library" | "technology" | "chats";
  title: string;
  /** Where it goes, relative to the knowledge base. */
  path: string;
  state: CopyState;
  /** Files that are new, changed, or only here (when different). */
  counts?: { added: number; changed: number; onlyHere: number };
  /** Up to 12 of their names, for a person to look at. */
  names?: string[];
  /** What the person may choose, the default first; empty: nothing to choose. */
  choices: CopyChoice[];
  /** `both`: the name it would get. */
  otherName?: string;
  /** In words: what to know about this one. */
  note?: string;
}

export interface CopyPlan {
  id: string;
  /** What was looked at: `project.copy.take` refuses when something here changed since. */
  stamp: string;
  project: { title: string; folder: string; here: boolean };
  sentBy: string;
  sentAt: string;
  files: number;
  bytes: number;
  items: CopyItem[];
  /** What the sender's Qixi left out, as it said. */
  leftOut: string[];
  /** To know before taking it in. */
  warnings: string[];
}

export interface CopyDone {
  project: { title: string; folder: string };
  /** What was written: the item's key and where it is now. `design`: a cell that opens. */
  written: { key: string; title: string; path: string; choice: CopyChoice; design?: string }[];
  /** What was kept as it was here, by key. */
  kept: string[];
  /** The trash entry holding what `theirs` replaced. */
  trash?: string;
  notes: string[];
}

export interface CopyMade {
  id: string;
  name: string;
  bytes: number;
  files: number;
  cells: number;
  libraryParts: number;
  leftOut: string[];
  /** Written here instead of kept for downloading (`folder`). */
  path?: string;
}

export interface ProjectCopyMethods {
  /**
   * Make a project's file. It waits on the server, for the person who asked, until they fetch it (`read`) or drop it.
   * `chats`: also the chats that are about this project's cells only, and the drawings on them (the owner's to send).
   * `folder`: write it into this folder of the server's disk instead (the owner's). Additive.
   */
  "project.copy.make": { params: { project: string; chats?: boolean; folder?: string }; result: CopyMade };
  /** A piece of the file, base64, from `offset`; `done` when it is the last. */
  "project.copy.read": { params: { id: string; offset: number }; result: { data: string; bytes: number; done: boolean } };
  /** Start handing over a file to take in: its size, then `add` its pieces in order. `path`: a file on the server's disk (the owner's). */
  "project.copy.start": { params: { bytes?: number; path?: string }; result: { id: string } };
  "project.copy.add": { params: { id: string; offset: number; data: string }; result: { have: number } };
  /** Check the file and say what it would write. Nothing in the knowledge base changes. */
  "project.copy.look": { params: { id: string }; result: CopyPlan };
  /**
   * Take it in: `choices` by item key, the item's default for the rest. `stamp`: the plan the person saw. An agent only
   * adds what is new; replacing or doubling a cell is a person's choice.
   */
  "project.copy.take": { params: { id: string; stamp: string; choices?: Record<string, CopyChoice> }; result: CopyDone };
  /** Forget a file made or handed over. */
  "project.copy.drop": { params: { id: string }; result: { dropped: boolean } };
}

/** Bytes for people. */
export const copySize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`);
