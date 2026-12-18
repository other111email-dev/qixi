/**
 * What ships in the Qixi app, and how deep it lands on Windows (Qixi Q0049 point 12, batch 40 q5).
 *
 * The first Windows Release run (GitHub run 50324678574) installed a Qixi that couldn't load: a file of
 * `@anthropic-ai/sdk` 280 characters deep was missing, past Windows' 260-character path limit (MAX_PATH, which counts
 * the closing NUL: 259 characters for the path itself). Nothing said so. Three parts here:
 *
 * - `listFiles`: every file of a folder, relative with `/` (the payload's file list, payload format 3, which Setup
 *   checks the installed app against: install.ts `checkAppFiles`).
 * - `pruneTree`: drop the files Qixi never loads from the shipped tree's `node_modules` (type declarations, source
 *   maps, TypeScript sources Node refuses to run there, `examples/` folders nothing imports), and anywhere the
 *   placeholders electron-builder's copy skips (`PACKAGER_SKIPS`). Licence files stay.
 * - `pathReport`: each shipped file's full Windows path at every place it lands (Setup unpacked in %TEMP%, Setup's
 *   staging folder, the installed app) for a long user name, so the build fails on a path over the limit instead.
 *
 * Portable (no Electron), run by the build through `shipped-main.ts`.
 */
import { lstatSync, readdirSync, readFileSync, rmSync, rmdirSync } from "node:fs";
import { join, posix } from "node:path";

/** Every regular file under `root`, relative with `/`, sorted; links are not followed (nor listed). */
export function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const r = rel ? `${rel}/${name}` : name;
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p, r);
      else if (st.isFile()) out.push(r);
    }
  };
  walk(root, "");
  return out.sort();
}

/** Licence and notice files: never pruned, wherever they are. */
export const isLicence = (name: string) => /^(licen[cs]e|copying|notice|copyright|authors|patents|third[-_]party)([-_. ]|$)/i.test(name);

/**
 * A file under `node_modules` that Qixi never loads:
 * - `.d.ts` / `.d.mts` / `.d.cts`: type declarations, for editors and the type checker only;
 * - `.js.map`, `.mjs.map`, `.cjs.map`, `.css.map`, `.ts.map` …: source maps (Qixi runs without --enable-source-maps);
 * - `.ts` / `.mts` / `.cts` / `.tsx`: TypeScript sources, which Node refuses to run from under `node_modules`
 *   (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING), so a package can only ship them for source maps and editors.
 * Qixi's own TypeScript is never under `node_modules` (pnpm's links point at `packages/`, which `listFiles` and
 * `pruneTree` don't follow).
 */
export const PRUNE_FILE = /\.(d\.[cm]?ts|[cm]?ts|tsx|(?:[cm]?js|css|[cm]?ts|tsx|jsx)\.map)$/i;

/** A folder of example programs inside a package; dropped unless something shipped imports from it. */
export const PRUNE_DIR = "examples";

const inNodeModules = (rel: string) => rel.split("/").includes("node_modules");

/**
 * Names electron-builder's own copy always skips, wherever they are (builder-util 26.x `out/fs.js` `walk`: `.DS_Store`
 * and `.gitkeep`), so the AppImage never holds them: dropped here too, or the payload's file list would name a file
 * the download lacks (the first AppImage built with the list refused to install over terser's `dist/.gitkeep`).
 */
export const PACKAGER_SKIPS = new Set([".DS_Store", ".gitkeep"]);

/** The package a file under node_modules belongs to: its folder and name (`@scope/name` or `name`). */
export function packageOf(rel: string): { dir: string; name: string } | undefined {
  const parts = rel.split("/");
  const i = parts.lastIndexOf("node_modules");
  if (i < 0 || i + 1 >= parts.length - 1) return undefined;
  const scoped = parts[i + 1]!.startsWith("@");
  const n = scoped ? 2 : 1;
  if (i + n >= parts.length) return undefined;
  return { dir: parts.slice(0, i + 1 + n).join("/"), name: parts.slice(i + 1, i + 1 + n).join("/") };
}

/**
 * Module specifiers a source file names: `import … from`, `export … from`, `import(…)`, `require(…)`. Comments are
 * skipped, line by line: JSDoc's `@type {import('./list.d.ts').X}` names a declaration file without loading it
 * (side-channel-list does). A specifier after `//` or `/*` on its line, or on a line starting with `*`, is a comment's.
 */
export function specifiers(src: string): string[] {
  const out = new Set<string>();
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(["'])([^"'\n]{1,300})\1/g;
  for (const line of src.split("\n")) {
    if (/^\s*\*/.test(line)) continue;
    for (const m of line.matchAll(re)) {
      const before = line.slice(0, m.index);
      if (before.includes("/*") || /(^|[^:"'`])\/\//.test(before)) continue;
      out.add(m[2]!);
    }
  }
  return [...out];
}

const CODE = /\.(m?js|cjs|jsx|m?ts|cts|tsx)$/i;

export interface PruneResult {
  /** Files removed, relative. */
  removed: string[];
  bytes: number;
  /** `examples` folders kept because a shipped file imports from them. */
  keptDirs: string[];
  /** Imports of a removed file (none on a good tree: the build stops on any). */
  broken: { from: string; spec: string; to: string }[];
}

/**
 * Plan (and, unless `dryRun`, do) the pruning of `root`. Only files physically under a `node_modules` folder are
 * candidates; links are never followed. Every kept code file is then read for its imports: an `examples` folder that
 * something imports is kept, and an import that still lands on a removed file is reported in `broken` (the build
 * stops on it) and nothing is removed.
 */
export function pruneTree(root: string, opts: { dryRun?: boolean } = {}): PruneResult {
  const all = listFiles(root);
  const cand = new Set<string>();
  const dirs = new Map<string, { pkg: string; files: string[] }>();
  for (const f of all) {
    const name = posix.basename(f);
    if (PACKAGER_SKIPS.has(name)) {
      cand.add(f);
      continue;
    }
    if (!inNodeModules(f)) continue;
    if (isLicence(name)) continue;
    const pkg = packageOf(f);
    if (pkg) {
      const inside = f.slice(pkg.dir.length + 1).split("/");
      // The outermost `examples` folder in the package (a folder, never a file of that name).
      const k = inside.slice(0, -1).indexOf(PRUNE_DIR);
      if (k >= 0) {
        const d = `${pkg.dir}/${inside.slice(0, k + 1).join("/")}`;
        const e = dirs.get(d) ?? { pkg: pkg.name, files: [] };
        e.files.push(f);
        dirs.set(d, e);
        continue;
      }
    }
    if (PRUNE_FILE.test(name)) cand.add(f);
  }
  const fileSet = new Set(all);
  const dirOf = (f: string) => [...dirs.keys()].find((d) => f.startsWith(`${d}/`));
  const keptDirs = new Set<string>();
  const broken: PruneResult["broken"] = [];
  const kept = all.filter((f) => !cand.has(f) && !dirOf(f));
  // What each import lands on (Node's extension and index guesses for CommonJS; exact for ESM).
  const land = (from: string, spec: string): string[] => {
    if (spec.startsWith(".")) {
      const base = posix.normalize(posix.join(posix.dirname(from), spec));
      return [base, `${base}.js`, `${base}.mjs`, `${base}.cjs`, `${base}.json`, `${base}/index.js`].filter((p) => fileSet.has(p));
    }
    return [];
  };
  for (const f of kept) {
    if (!CODE.test(f)) continue;
    let src: string;
    try {
      src = readFileSync(join(root, f), "utf8");
    } catch {
      continue;
    }
    for (const spec of specifiers(src)) {
      if (spec.startsWith(".")) {
        for (const to of land(f, spec)) {
          const d = dirOf(to);
          if (d) keptDirs.add(d);
          else if (cand.has(to)) broken.push({ from: f, spec, to });
        }
        continue;
      }
      // A package's subpath (`three/examples/jsm/…`): keep that package's examples folders.
      const m = /^((?:@[^/]+\/)?[^/@][^/]*)\/(.+)$/.exec(spec);
      if (!m) continue;
      const [, pkg, sub] = m;
      if (sub!.split("/").includes(PRUNE_DIR)) for (const [d, e] of dirs) if (e.pkg === pkg) keptDirs.add(d);
      if (PRUNE_FILE.test(sub!)) for (const c of cand) if (packageOf(c)?.name === pkg && c.endsWith(`/${sub}`)) broken.push({ from: f, spec, to: c });
    }
  }
  const removed = [...cand];
  for (const [d, e] of dirs) if (!keptDirs.has(d)) removed.push(...e.files);
  removed.sort();
  let bytes = 0;
  for (const f of removed) bytes += lstatSync(join(root, f)).size;
  if (!opts.dryRun && broken.length === 0) {
    for (const f of removed) rmSync(join(root, f));
    // Folders left empty by the pruning (never one that was empty before: those may be meant).
    const touched = new Set(removed.map((f) => posix.dirname(f)));
    const byDepth = [...touched].sort((a, b) => b.split("/").length - a.split("/").length);
    for (let d of byDepth) {
      while (d && d !== "." && inNodeModules(d)) {
        try {
          rmdirSync(join(root, d));
        } catch {
          break;
        }
        d = posix.dirname(d);
      }
    }
  }
  return { removed, bytes, keptDirs: [...keptDirs].sort(), broken };
}

/** Windows' MAX_PATH (260) less the closing NUL: the longest full path a program that isn't long-path aware can use. */
export const WINDOWS_MAX_PATH = 259;
/** The build's limit: under MAX_PATH by a margin, for a user name of `DEFAULT_USER_LENGTH` characters. */
export const DEFAULT_PATH_LIMIT = 250;
export const DEFAULT_USER_LENGTH = 20;

/** One place the shipped files land: `prefix` (a Windows path ending in `\`) and the folder whose files go there. */
export interface Stage {
  name: string;
  prefix: string;
  dir: string;
  /** Put before each file's path below `prefix`, with `/` (e.g. `resources/app/qixi`, when `dir` is only that tree). */
  under?: string;
}

export interface StageReport {
  name: string;
  prefix: string;
  files: number;
  longest: { path: string; length: number }[];
  over: { path: string; length: number }[];
}

/** The places Qixi's files land for a person whose user name is `user` characters long (Setup's, as it is built). */
export function windowsPrefixes(user = DEFAULT_USER_LENGTH, unpackDirName = "qxXXXX") {
  const home = `C:\\Users\\${"u".repeat(user)}`;
  return {
    /** The portable .exe unpacks Setup into %TEMP%\<unpackDirName> (electron-builder templates/nsis/portable.nsi). */
    portable: `${home}\\AppData\\Local\\Temp\\${unpackDirName}\\`,
    /** install.ts: the new app is copied into `<appDir>.qixi-new` first, then renamed. */
    staging: `${home}\\AppData\\Local\\Programs\\Qixi\\app.qixi-new\\`,
    installed: `${home}\\AppData\\Local\\Programs\\Qixi\\app\\`,
  };
}

/** Each stage's longest full paths and those over `limit`. */
export function pathReport(stages: Stage[], limit = DEFAULT_PATH_LIMIT, top = 5): StageReport[] {
  return stages.map((s) => {
    const files = listFiles(s.dir);
    const full = files.map((f) => {
      const rel = (s.under ? `${s.under}/${f}` : f).split("/").join("\\");
      return { path: s.prefix + rel, length: s.prefix.length + rel.length };
    });
    full.sort((a, b) => b.length - a.length);
    return { name: s.name, prefix: s.prefix, files: files.length, longest: full.slice(0, top), over: full.filter((x) => x.length > limit) };
  });
}
