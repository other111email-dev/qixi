/**
 * OS paths on every system (batch 40 q6). Qixi's server, kb-host and kb-niulang were written on Linux, where a path's
 * separator is "/", so containment checks read `file.startsWith(dir + "/")` and knowledge-base keys came straight from
 * `path.relative`. On Windows the separator is "\": every such check refused every file ("Not allowed: buses.kicad_sch"
 * on GitHub's Windows runner) and keys came out as `projects\demo\x`.
 *
 * Two rules, one helper each:
 *   - "is this absolute path inside that folder" goes through `isInside` (path.relative-based: not `..`, not absolute,
 *     so another drive or UNC share is outside; Windows compares case-insensitively, as path.win32.relative does);
 *   - an OS path turned into a knowledge-base key or URL path (stored, compared, sent to the page, written to a file)
 *     goes through `toKey` / `relKey`, which give `/`-separated keys. A key turned back into an OS path uses
 *     join / resolve, which accept "/" on Windows too.
 *
 * On Linux and macOS both are exactly what the code did before: `toKey` changes nothing (a "\" is a legal file-name
 * character there), and `isInside` agrees with `startsWith(dir + "/")` on normalised absolute paths.
 *
 * The `path` parameter is for tests: pass `path.win32` to check Windows behaviour from Linux.
 */
import * as nodePath from "node:path";

/** The parts of node:path these helpers use (path.posix or path.win32 in tests). */
export type PathModule = Pick<typeof nodePath.posix, "relative" | "resolve" | "isAbsolute" | "sep">;

/**
 * True when `file` is inside folder `dir` (strictly, at any depth), both absolute OS paths. With `orSame`, the folder
 * itself counts too. Neither path is followed through links: callers that care pass realpaths.
 */
export function isInside(file: string, dir: string, opts: { orSame?: boolean; path?: PathModule } = {}): boolean {
  const p = opts.path ?? nodePath;
  if (!file || !dir) return false;
  const rel = p.relative(p.resolve(dir), p.resolve(file));
  if (rel === "") return !!opts.orSame;
  if (p.isAbsolute(rel)) return false; // another drive (C: vs D:) or share
  return rel !== ".." && !rel.startsWith(`..${p.sep}`) && !(p.sep === "\\" && rel.startsWith("../"));
}

/** An OS path (usually relative) as a `/`-separated knowledge-base key; unchanged where the separator is "/". */
export function toKey(p: string, path: Pick<PathModule, "sep"> = nodePath): string {
  return path.sep === "\\" ? p.replace(/\\/g, "/") : p;
}

/** `path.relative(from, to)` as a `/`-separated key. */
export function relKey(from: string, to: string, path: Pick<PathModule, "relative" | "sep"> = nodePath): string {
  return toKey(path.relative(from, to), path);
}

/** True when a relative OS path leaves its base (`..` or `../…`, or absolute: another drive). */
export function leavesBase(rel: string, path: Pick<PathModule, "isAbsolute" | "sep"> = nodePath): boolean {
  const k = toKey(rel, path);
  return k === ".." || k.startsWith("../") || path.isAbsolute(rel);
}

/** A saved `~` path (`~`, `~/…`, `~\…`) under `home`; on Windows normalised, so `~/Desktop/Qixi` reads `C:\…\Desktop\Qixi`. */
export function expandHome(p: string, home: string, path: Pick<PathModule, "sep"> & { normalize: (p: string) => string } = nodePath): string {
  if (!/^~(?=$|[\\/])/.test(p)) return p;
  const r = home + p.slice(1);
  return path.sep === "\\" ? path.normalize(r) : r;
}
