/**
 * The shared parts library as it is downloaded (Qixi Q0057, batch 43 l2): one `.tar.gz` of the repository, read in
 * memory as data. Nothing here writes a file, follows a link or runs anything; what it gives goes to the rules
 * (rules.mjs) before any of it reaches the knowledge base.
 *
 * Format: POSIX.1-2017 pax interchange / ustar (512-byte headers, octal fields, a checksum), as `git archive` writes it.
 * git puts the commit in the archive's global pax header (`comment`), so one download gives the parts and their commit.
 */
import { gunzipSync } from "node:zlib";
import { PUBLIC_LIBRARIES, SHARED_PARTS } from "@zhinu/core";
import { cellNameOf } from "@zhinu/kb";
import type { LibraryEntry } from "./rules.mjs";

/**
 * Bounds, chosen, not derived: the library's first three parts were 1.1 MB packed and 7.0 MB unpacked on 2026-12-22
 * (`git archive | gzip`), so these leave room for about 30 times that. Raise them when the library gets near.
 */
export const MAX_DOWNLOAD = 32 * 1024 * 1024;
export const MAX_UNPACKED = 200 * 1024 * 1024;
export const MAX_ENTRIES = 20_000;

export class SharedLibraryError extends Error {}
const bad = (why: string): never => {
  throw new SharedLibraryError(`The download isn't a library Qixi can read: ${why}. Nothing was taken.`);
};

interface TarEntry { path: string; type: LibraryEntry["type"]; mode: number; data: Uint8Array }

const text = (b: Uint8Array) => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return bad("a name in it isn't UTF-8");
  }
};
const field = (h: Uint8Array, at: number, len: number) => {
  const f = h.subarray(at, at + len), end = f.indexOf(0);
  return text(end < 0 ? f : f.subarray(0, end));
};
const octal = (h: Uint8Array, at: number, len: number) => {
  const s = field(h, at, len).trim();
  return s === "" ? 0 : /^[0-7]+$/.test(s) ? parseInt(s, 8) : bad("a damaged header");
};

/** A pax header's records: "<length> <key>=<value>\n". */
function paxRecords(b: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  for (let at = 0; at < b.length; ) {
    const space = b.indexOf(32, at);
    const len = space < 0 ? NaN : Number(text(b.subarray(at, space)));
    if (!Number.isInteger(len) || len <= space - at + 1 || at + len > b.length) return bad("a damaged header");
    const rec = text(b.subarray(space + 1, at + len - 1)), eq = rec.indexOf("=");
    if (eq < 1) return bad("a damaged header");
    out.set(rec.slice(0, eq), rec.slice(eq + 1));
    at += len;
  }
  return out;
}

function readTar(tar: Uint8Array): { entries: TarEntry[]; commit?: string } {
  const entries: TarEntry[] = [];
  let commit: string | undefined, pax = new Map<string, string>(), longName: string | undefined;
  for (let at = 0; ; ) {
    if (at + 512 > tar.length) return bad("it ends too early");
    const h = tar.subarray(at, at + 512);
    if (h.every((x) => x === 0)) break;
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
    if (sum !== octal(h, 148, 8)) return bad("a damaged header");
    const type = String.fromCharCode(h[156]!);
    const size = pax.has("size") && type !== "x" && type !== "g" ? Number(pax.get("size")) : octal(h, 124, 12);
    if (!Number.isInteger(size) || size < 0 || at + 512 + size > tar.length) return bad("it ends too early");
    const data = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === "g") commit = paxRecords(data).get("comment") ?? commit;
    else if (type === "x") pax = paxRecords(data);
    else if (type === "L") longName = field(data, 0, data.length);
    else if (type === "K") continue; // a link's long target: links are refused whatever they point at
    else {
      const prefix = field(h, 257, 5) === "ustar" ? field(h, 345, 155) : "";
      const path = pax.get("path") ?? longName ?? (prefix ? `${prefix}/${field(h, 0, 100)}` : field(h, 0, 100));
      entries.push({ path, mode: octal(h, 100, 8), data, type: type === "0" || type === "\0" ? "file" : type === "5" ? "dir" : type === "1" || type === "2" ? "link" : "other" });
      if (entries.length > MAX_ENTRIES) return bad(`more than ${MAX_ENTRIES} files`);
      pax = new Map();
      longName = undefined;
    }
  }
  return { entries, ...(commit !== undefined ? { commit } : {}) };
}

/**
 * The libraries' folders of the repository's archive (`parts/`, `jlc-parts/`: PUBLIC_LIBRARIES), with the commit it is
 * from. `entries`: the shared parts'. The rest of the repository is left alone.
 */
export function unpackLibrary(gz: Uint8Array): { commit: string; entries: LibraryEntry[]; libraries: Record<string, LibraryEntry[]> } {
  if (gz.length > MAX_DOWNLOAD) return bad(`it is over ${MAX_DOWNLOAD / 1024 / 1024} MB`);
  let tar: Uint8Array;
  try {
    tar = gunzipSync(gz, { maxOutputLength: MAX_UNPACKED });
  } catch (e) {
    return bad((e as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? `it is over ${MAX_UNPACKED / 1024 / 1024} MB unpacked` : "it isn't a .tar.gz file");
  }
  const { entries: items, commit } = readTar(tar);
  if (!commit || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) return bad("it doesn't say which commit it is");
  const libraries: Record<string, LibraryEntry[]> = {}, seen = new Set<string>(), top = items[0]?.path.split("/")[0];
  for (const e of items) {
    const [first, folder, ...rest] = e.path.replace(/\/$/, "").split("/");
    if (first !== top) return bad("it has more than one top folder");
    const library = PUBLIC_LIBRARIES.find((l) => l.from === folder)?.name;
    if (library === undefined) continue;
    if (!rest.length) {
      if (e.type !== "dir") return bad(`${folder} isn't a folder`);
      continue;
    }
    // Left as it is written (a "..", an empty name): the rules refuse those by name.
    // A cell's folder ends in .cell (Qixi Q0578); libraries from before don't have it, and the names here are without.
    const path = [cellNameOf(rest[0]!), ...rest.slice(1)].join("/");
    if (seen.has(`${folder}/${path}`)) return bad("it has a file twice");
    seen.add(`${folder}/${path}`);
    (libraries[library] ??= []).push({ path, type: e.type, size: e.data.length, executable: e.type === "file" && (e.mode & 0o111) !== 0, read: () => e.data });
  }
  const entries = libraries[SHARED_PARTS];
  if (!entries) return bad("it has no parts folder");
  return { commit, entries, libraries };
}
