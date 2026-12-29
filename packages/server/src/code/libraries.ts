/**
 * The Arduino libraries already on this computer (D0540): which one has a header, and a copy of its source for one build.
 *
 * A build never reads the person's Arduino folders themselves. The source files of the libraries it uses, and nothing else
 * of them (no hidden files, no links, no examples), are copied into the build's own folder and built there under the same
 * checks as the program (build.ts). So a program from someone else can't have a library's folder read for what else is in
 * it, and no folder of this computer is named in what is built.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { isInside } from "@zhinu/kb-host";

export interface Library {
  name: string;
  version?: string;
  /** Its folder, and the one that is copied and that #include looks in (`src`, or for the old layout the folder itself). */
  dir: string;
  root: string;
  /** The new layout: every source below `src` is built. The old one: those beside the header and in `utility`. */
  recursive: boolean;
  architectures: string[];
  /** The names of the libraries it says it needs. */
  depends: string[];
}

export const libraryLabel = (l: Library): string => `${/\blibrary$/i.test(l.name) ? l.name : `${l.name} library`} ${l.version ?? "(no version given)"}`;

/** The person's own Arduino folders (the sketchbooks): where a library is added. */
export function sketchbooks(env: NodeJS.ProcessEnv = process.env): string[] {
  const home = homedir(), said = env["ARDUINO_DIRECTORIES_USER"];
  return said ? [said] : [join(home, "Arduino"), join(home, "Documents", "Arduino")];
}

/** Where Arduino keeps libraries: the person's own first, then the core's (Wire, SPI, …), then those that came with the IDE. */
export function libraryPlaces(t: { core: string }, env: NodeJS.ProcessEnv = process.env): string[] {
  const data = resolve(t.core, "..", "..", "..", "..", "..");
  return [...sketchbooks(env).map((b) => join(b, "libraries")), join(t.core, "libraries"), join(data, "libraries"), "/usr/share/arduino/libraries"];
}

const PLACE_MAX = 2000;
const plain = (s: string | undefined, max: number) => s?.replace(/[^\x20-\x7e]/g, "").trim().slice(0, max) || undefined;

function readLibrary(dir: string): Library | undefined {
  try {
    const real = realpathSync(dir); // the person may have linked a library they work on
    if (!statSync(real).isDirectory()) return undefined;
    const file = join(real, "library.properties"), has = existsSync(file) && lstatSync(file).isFile() && statSync(file).size < 64 * 1024;
    const text = has ? readFileSync(file, "utf8") : "", of = (k: string) => new RegExp(`^${k}=(.*)$`, "m").exec(text)?.[1]?.trim();
    const src = join(real, "src"), recursive = has && existsSync(src) && statSync(src).isDirectory(), root = recursive ? realpathSync(src) : real;
    if (root !== real && !isInside(root, real)) return undefined;
    const list = (k: string) => (of(k) ?? "").slice(0, 4000).split(",").map((x) => plain(x.split("(", 1)[0], 80)).filter((x): x is string => !!x);
    const version = /^[\w.+-]{1,30}$/.exec(of("version") ?? "")?.[0];
    return { name: plain(of("name"), 80) ?? plain(basename(dir), 80) ?? "a library", ...(version ? { version } : {}), dir, root, recursive, architectures: list("architectures"), depends: list("depends") };
  } catch {
    return undefined;
  }
}

export function librariesIn(places: string[]): Library[] {
  return places.flatMap((p) => {
    try {
      return readdirSync(p).filter((n) => !n.startsWith(".")).sort().slice(0, PLACE_MAX).map((n) => readLibrary(join(p, n))).filter((l) => l !== undefined);
    } catch {
      return [];
    }
  });
}

/** The same, giving way to the server's other work: a person may have hundreds. */
export async function librariesFound(places: string[]): Promise<Library[]> {
  const out: Library[] = [];
  let until = performance.now() + 8;
  for (const p of places) {
    let names: string[];
    try {
      names = readdirSync(p).filter((n) => !n.startsWith(".")).sort().slice(0, PLACE_MAX);
    } catch {
      continue;
    }
    for (const n of names) {
      const l = readLibrary(join(p, n));
      if (l) out.push(l);
      if (performance.now() < until) continue;
      await new Promise((r) => setImmediate(r));
      until = performance.now() + 8;
    }
  }
  return out;
}

const isFor = (l: Library, architecture: string) => !l.architectures.length || l.architectures.some((a) => a === "*" || a === architecture);

/** What counts as a library's source, and nothing else is copied or found. In `src` a header may have no extension (`vector`). */
const isCode = (l: Library, name: string) => CODE.has(extname(name).toLowerCase()) || (l.recursive && !extname(name));
const goesInto = (l: Library, dir: string, depth: number) => depth < DEPTH && NAME.test(dir) && (l.recursive || !NOT_CODE.has(dir.toLowerCase()));
/** Whether copyLibrary would copy this file: its real place, so a folder that is a link tells nothing about what is behind it. */
function hasFile(l: Library, header: string): boolean {
  const dirs = header.split("/"), name = dirs.pop()!, p = join(l.root, header);
  if (!NAME.test(name) || !isCode(l, name) || !dirs.every((d, i) => goesInto(l, d, i))) return false;
  try {
    return realpathSync(p) === p && lstatSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * The library that has a header: one that names this chip's architecture first, then one called like the header, then by
 * place. The Arduino builder chooses by the same three things; how it weighs them wasn't looked up in its source (FITTED).
 */
export function libraryWith(all: Library[], header: string, architecture = "avr"): { library?: Library; /** Has it, but isn't for this board. */ other?: Library } {
  if (!/^[\w.+-]+(\/[\w.+-]+)*$/.test(header) || /(^|\/)\./.test(header)) return {};
  const word = header.replace(/\.\w+$/, "").toLowerCase();
  const score = (l: Library) => {
    const n = basename(l.dir).toLowerCase();
    return (l.architectures.includes(architecture) ? 1000 : 0) + (n === word ? 500 : n === `${word}-master` ? 400 : n.startsWith(word) ? 300 : n.endsWith(word) ? 200 : n.includes(word) ? 100 : 0);
  };
  const have = all.filter((l) => hasFile(l, header)), fit = have.filter((l) => isFor(l, architecture));
  // The sort keeps the places' order between equals.
  const best = fit.sort((a, b) => score(b) - score(a))[0];
  return best ? { library: best } : have[0] ? { other: have[0] } : {};
}

const CODE = new Set([".h", ".hh", ".hpp", ".hxx", ".inc", ".ipp", ".tpp", ".def", ".c", ".cc", ".cpp", ".cxx", ".ino"]);
const NOT_CODE = new Set(["examples", "example", "extras", "extra", "test", "tests", "docs", "doc", "media", "node_modules"]);
const NAME = /^[\w][\w .+()-]*$/;
const DEPTH = 8;
const COPY_FILES = 4000;
const COPY_BYTES = 48 << 20;

/** Copies a library's source files to `to`; gives the ones to compile, relative to it, and whether it has assembly files, which aren't built. */
export function copyLibrary(l: Library, to: string): { units: string[]; assembly: boolean } {
  const units: string[] = [];
  let files = 0, bytes = 0, assembly = false;
  const go = (rel: string, depth: number) => {
    mkdirSync(join(to, rel), { recursive: true });
    for (const e of readdirSync(join(l.root, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      if (!NAME.test(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (goesInto(l, e.name, depth)) go(r, depth + 1);
        continue;
      }
      if (!e.isFile()) continue; // a link or a device
      const x = extname(e.name), built = l.recursive || !rel || rel === "utility";
      if (x === ".S") assembly ||= built;
      if (!isCode(l, e.name)) continue;
      if (++files > COPY_FILES || (bytes += lstatSync(join(l.root, r)).size) > COPY_BYTES) throw new Error(`${l.name} is too big for a build here`);
      copyFileSync(join(l.root, r), join(to, r));
      utimesSync(join(to, r), 1, 1); // as the program's own: see asksIn in build.ts
      if (built && /\.(c|cc|cpp|cxx)$/i.test(x)) units.push(r);
    }
  };
  go("", 0);
  return { units, assembly };
}
