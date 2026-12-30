/**
 * A Qixi doesn't write to a knowledge base newer than itself (Qixi Q0111, point 6.4), nor to one whose format it can't tell. A newer format may keep things where
 * this version doesn't look, so a save would lose or double them. `refuseNewerKb` is asked before anything else is done
 * with the folder: by the session (every app), the command line, both MCP servers that work on a folder, and every
 * migration (`inFolder`). Only node:fs and the version's number here, so asking costs nothing.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { KB_CONFIG_PATH, KB_SCHEMA_VERSION, newerKbText, unreadableKbText } from "@zhinu/kb";

/** The knowledge base is newer than this Qixi. The message is for a person. */
export class NewerKbError extends Error {
  readonly folder: string;
  readonly version: number;
  constructor(folder: string, version: number) {
    super(newerKbText(version));
    this.folder = folder;
    this.version = version;
  }
}

/**
 * There is a `kb.json`, and it doesn't say a format: a merge's conflict is left in it, another program saved it, or the number is
 * missing. Every version of Qixi wrote the number, so without it the file isn't an old one: it is damaged. Taken for the oldest format,
 * every migration would run over what may be the newest.
 */
export class UnreadableKbError extends Error {
  readonly folder: string;
  constructor(folder: string) {
    super(unreadableKbText);
    this.folder = folder;
  }
}

/** The format of the knowledge base in this folder; undefined: there is none; "?": it can't be told. */
function formatOf(folder: string): number | "?" | undefined {
  let text: string;
  try {
    text = readFileSync(join(folder, KB_CONFIG_PATH), "utf8");
  } catch (e) {
    return ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "") ? undefined : "?";
  }
  try {
    const v = (JSON.parse(text) as { kbSchemaVersion?: unknown } | null)?.kbSchemaVersion;
    return typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : "?";
  } catch {
    return "?";
  }
}

/** Why this Qixi doesn't write to the knowledge base in this folder; undefined: it does, or there is none. */
export function whyKbShut(folder: string): NewerKbError | UnreadableKbError | undefined {
  const v = formatOf(folder);
  return v === "?" ? new UnreadableKbError(folder) : v !== undefined && v > KB_SCHEMA_VERSION ? new NewerKbError(folder, v) : undefined;
}
/** The format of the knowledge base in this folder when it is newer than this Qixi's. */
export function newerKb(folder: string): number | undefined {
  const e = whyKbShut(folder);
  return e instanceof NewerKbError ? e.version : undefined;
}

export function refuseNewerKb(folder: string): void {
  const e = whyKbShut(folder);
  if (e) throw e;
}

/** The same for a path anywhere in a knowledge base (a cell's folder, a file that isn't there yet). */
export function refuseInNewerKb(path: string): void {
  for (let d = resolve(path), up = dirname(d); ; d = up, up = dirname(d)) {
    refuseNewerKb(d);
    if (up === d) return;
  }
}
