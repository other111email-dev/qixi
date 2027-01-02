/**
 * What a downloaded shared library holds, checked (Qixi Q0057, batch 43 l2): the parts that may be taken, each file's
 * hash, and the parts that are refused with the reason. Reads bytes only; run in a worker (worker.ts).
 */
import { createHash } from "node:crypto";
import { loadLibrary, SHARED_PARTS } from "@zhinu/core";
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
  /** The download's parts that are in another of its libraries: name → which. */
  homes?: Record<string, string>;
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
 * An entry as the rules read it. They know one library, named shared, and every id in the repository starts with that
 * (so an id stays when a part moves to another library). The repository's other libraries are checked with it, as one:
 * each name once, and a part may point at one in another of them. Only the library's name is read as shared, and its README's `tagFields`, which they don't know, is left out.
 */
function asShared(e: LibraryEntry, library: string): LibraryEntry {
  const page = e.path === "README.md";
  if (library === SHARED_PARTS || e.type !== "file" || !/\.(md|jsonl?)$/.test(e.path)) return e;
  return {
    ...e,
    read: () => {
      const text = Buffer.from(e.read()).toString("latin1");
      const out = e.path.endsWith(".md") ? text.replace(new RegExp(`^(\\s*(?:- )?(?:library|name): *)(["']?)${library}\\2(?=\\s*$)`, "gm"), `$1${SHARED_PARTS}`).replace(page ? /^tagFields:.*\r?\n(?:(?:[ \t]|- ).*\r?\n)*/m : /$^/, "") : text.replaceAll(`libraries/${library}/`, `libraries/${SHARED_PARTS}/`);
      return Uint8Array.from(Buffer.from(out, "latin1"));
    },
  };
}

/**
 * Checks every library in the download. A part the rules refuse is left out and named, and the rest is checked again
 * without it (a part pointing at a refused one is then refused too). Anything wrong outside a part refuses everything.
 */
export function digestLibraries(gz: Uint8Array): Record<string, Incoming> {
  const { commit, libraries } = unpackLibrary(gz);
  const homes = new Map<string, string>(), refused = new Map<string, Map<string, string>>(Object.keys(libraries).map((l) => [l, new Map()]));
  const readmes: Record<string, LibraryEntry> = {};
  let left: LibraryEntry[] = [];
  for (const library of Object.keys(libraries).sort((a, b) => Number(b === SHARED_PARTS) - Number(a === SHARED_PARTS))) {
    const readme = libraries[library]!.find((e) => e.path === "README.md" && e.type === "file");
    if (library !== SHARED_PARTS) {
      // Its own page, by the same rules as the shared parts': it is out already, so the public format before this one is read too.
      if (!readme) throw new SharedLibraryError(`The library was refused: ${library}: the library's README is missing. Nothing was taken.`);
      const wrong = checkLibrary([asShared(readme, library)], { released: true }).problems[0];
      if (wrong) throw new SharedLibraryError(`The library was refused: ${library}/${plain(wrong.path)}: ${plain(wrong.message)}. Nothing was taken.`);
      if (frontMatter(utf8(readme)).fm?.["name"] !== library) throw new SharedLibraryError(`The library was refused: ${library}/README.md: the library's name isn't ${library}. Nothing was taken.`);
    }
    if (readme) readmes[library] = readme;
    for (const e of libraries[library]!) {
      if (library !== SHARED_PARTS && !e.path.includes("/") && e.type === "file") {
        if (e !== readme) throw new SharedLibraryError(`The library was refused: ${library}/${plain(e.path)}: not a part. Nothing was taken.`);
        continue;
      }
      const name = partOf(e.path), home = homes.get(name);
      if (e.path.includes("/") && home !== undefined && home !== library) {
        refused.get(library)!.set(name, `a part of this name is in ${home} too`);
        continue;
      }
      if (e.path.includes("/")) homes.set(name, library);
      left.push(asShared(e, library));
    }
  }
  const no = (name: string, why: string) => {
    const r = refused.get(homes.get(name) ?? SHARED_PARTS)!;
    if (!r.has(name)) r.set(name, why);
  };
  for (;;) {
    const { problems, notes } = checkLibrary(left, { released: true });
    if (!problems.length) {
      const names = [...new Set(left.filter((e) => e.type === "file" && e.path.includes("/")).map((e) => partOf(e.path)))].sort();
      return Object.fromEntries(Object.keys(libraries).map((library) => {
        const readme = readmes[library]!, parts: Record<string, IncomingPart> = {};
        for (const name of names) {
          if (homes.get(name) !== library) continue;
          // As they came, not as the rules read them.
          const own = libraries[library]!.filter((e) => e.type === "file" && e.path.startsWith(`${name}/`));
          const read = readPart(readme, own);
          if ("why" in read) {
            no(name, plain(read.why));
            continue;
          }
          parts[name] = {
            version: read.version, versions: read.versions,
            files: Object.fromEntries(own.map((e) => [e.path.slice(name.length + 1), fileHash(e.read())])),
            description: plain(read.description.trim().split("\n")[0]!), // its first line; the rest is on the part's page
            notes: notes.filter((n) => n.path === name).map((n) => plain(n.message)),
          };
        }
        return [library, {
          commit, readme: fileHash(readme.read()), parts, homes: Object.fromEntries([...homes].filter(([, h]) => h !== library)),
          refused: [...refused.get(library)!].map(([name, why]) => ({ name: plain(name).slice(0, 80), why })).sort((a, b) => a.name.localeCompare(b.name)),
        }];
      }));
    }
    const folders = new Set(left.filter((e) => e.path.includes("/")).map((e) => partOf(e.path)));
    const whole = problems.find((p) => !folders.has(partOf(p.path)) || ["", ".", ".."].includes(partOf(p.path)));
    if (whole) throw new SharedLibraryError(`The library was refused: ${plain(whole.path)}: ${plain(whole.message)}. Nothing was taken.${whole.path === "README.md" && /format/.test(whole.message) ? " A newer Qixi may read it." : ""}`);
    const bad = new Set(problems.map((p) => partOf(p.path)));
    for (const p of problems) no(partOf(p.path), plain(`${p.path}: ${p.message}`));
    left = left.filter((e) => !bad.has(partOf(e.path)));
  }
}
/** The shared parts' alone. */
export const digestLibrary = (gz: Uint8Array): Incoming => digestLibraries(gz)[SHARED_PARTS]!;

/** The bytes of the named files (paths relative to the library folder), for writing what digestLibraries let through. */
export function libraryFiles(gz: Uint8Array, want: readonly string[], library: string = SHARED_PARTS): Record<string, Uint8Array> {
  const names = new Set(want), out: Record<string, Uint8Array> = {};
  for (const e of unpackLibrary(gz).libraries[library] ?? []) if (e.type === "file" && names.has(e.path)) out[e.path] = Uint8Array.from(e.read());
  return out;
}
