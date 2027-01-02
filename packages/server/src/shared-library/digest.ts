/**
 * What a downloaded shared library holds, checked (Qixi Q0057, batch 43 l2): the parts that may be taken, each file's
 * hash, and the parts that are refused with the reason. Reads bytes only; run in a worker (worker.ts).
 */
import { createHash } from "node:crypto";
import { loadLibrary } from "@zhinu/core";
import { parseFrontMatter } from "@zhinu/kb";
import { checkLibrary, frontMatter, type LibraryEntry } from "./rules.mjs";
import { SharedLibraryError, unpackLibrary } from "./unpack.ts";

export interface IncomingPart {
  /** Its version (Q0573), and what its README says of each. */
  version: number;
  versions: { version: number; note?: string; mistake?: string }[];
  /** Path inside the part's folder → sha256 (fileHash). */
  files: Record<string, string>;
  description: string;
  /** What the rules found worth showing, such as failing checks. */
  notes: string[];
}
export interface Incoming {
  commit: string;
  /** The library's own README.md. */
  readme: string;
  parts: Record<string, IncomingPart>;
  refused: { name: string; why: string }[];
}

/** A file's sha256, its line endings aside: git may have changed them in a knowledge base kept in git on Windows. */
export function fileHash(b: Uint8Array): string {
  const h = createHash("sha256");
  if (!b.includes(13)) return h.update(b).digest("hex");
  return h.update(Buffer.from(b).toString("latin1").replaceAll("\r\n", "\n"), "latin1").digest("hex");
}

/** File names and texts are a stranger's: no control characters or endless lines reach a message. */
const plain = (s: string) => s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "?").slice(0, 300);
const partOf = (path: string) => path.split("/")[0]!;
const utf8 = (e: LibraryEntry) => new TextDecoder().decode(e.read());

/** Qixi's own reader on one part, so a part it can't read never makes the whole library unreadable. */
function readPart(readme: LibraryEntry, files: LibraryEntry[]): Pick<IncomingPart, "description" | "version" | "versions"> | { why: string } {
  try {
    // Checked by the rules' own small YAML reader, used by Qixi's full one: both must have read the same.
    for (const f of [readme, ...files.filter((x) => x.path.endsWith("/README.md"))]) if (JSON.stringify(frontMatter(utf8(f)).fm) !== JSON.stringify(parseFrontMatter(utf8(f)).fm)) return { why: `${f.path}: its front matter can be read in two ways` };
    const lib = loadLibrary({ "README.md": utf8(readme), ...Object.fromEntries(files.filter((f) => !f.path.endsWith(".step")).map((f) => [f.path, utf8(f)])) });
    const [cell, ...more] = Object.values(lib.cells);
    return cell && !more.length ? { description: cell.description, version: cell.revision, versions: cell.revisions.map((r) => ({ version: r.revision, ...(r.note ? { note: plain(r.note) } : {}), ...(r.mistake ? { mistake: plain(r.mistake) } : {}) })) } : { why: Object.values(lib.leftOut ?? {})[0] ?? "Qixi doesn't read it as a library part" };
  } catch (e) {
    return { why: `Qixi can't read it: ${(e as Error).message}` };
  }
}

/**
 * Checks the whole library. A part the rules refuse is left out and named, and the rest is checked again without it (a
 * part pointing at a refused one is then refused too). Anything wrong outside a part refuses everything.
 */
export function digestLibrary(gz: Uint8Array): Incoming {
  const { commit, entries } = unpackLibrary(gz);
  const refused = new Map<string, string>();
  let left = entries;
  for (;;) {
    const { problems, notes } = checkLibrary(left, { released: true });
    if (!problems.length) {
      const files = left.filter((e) => e.type === "file");
      const readme = files.find((e) => e.path === "README.md")!;
      const parts: Record<string, IncomingPart> = {};
      for (const name of [...new Set(files.filter((e) => e.path.includes("/")).map((e) => partOf(e.path)))].sort()) {
        const own = files.filter((e) => e.path.startsWith(`${name}/`));
        const read = readPart(readme, own);
        if ("why" in read) {
          refused.set(name, plain(read.why));
          continue;
        }
        parts[name] = {
          version: read.version, versions: read.versions,
          files: Object.fromEntries(own.map((e) => [e.path.slice(name.length + 1), fileHash(e.read())])),
          description: plain(read.description.trim().split("\n")[0]!), // its first line; the rest is on the part's page
          notes: notes.filter((n) => n.path === name).map((n) => plain(n.message)),
        };
      }
      return { commit, readme: fileHash(readme.read()), parts, refused: [...refused].map(([name, why]) => ({ name: plain(name).slice(0, 80), why })).sort((a, b) => a.name.localeCompare(b.name)) };
    }
    const folders = new Set(left.filter((e) => e.path.includes("/")).map((e) => partOf(e.path)));
    const whole = problems.find((p) => !folders.has(partOf(p.path)) || ["", ".", ".."].includes(partOf(p.path)));
    if (whole) throw new SharedLibraryError(`The library was refused: ${plain(whole.path)}: ${plain(whole.message)}. Nothing was taken.${whole.path === "README.md" && /format/.test(whole.message) ? " A newer Qixi may read it." : ""}`);
    for (const p of problems) if (!refused.has(partOf(p.path))) refused.set(partOf(p.path), plain(`${p.path}: ${p.message}`));
    left = left.filter((e) => !refused.has(partOf(e.path)));
  }
}

/** The bytes of the named files (paths relative to the library folder), for writing what digestLibrary let through. */
export function libraryFiles(gz: Uint8Array, want: readonly string[]): Record<string, Uint8Array> {
  const names = new Set(want), out: Record<string, Uint8Array> = {};
  for (const e of unpackLibrary(gz).entries) if (e.type === "file" && names.has(e.path)) out[e.path] = Uint8Array.from(e.read());
  return out;
}
