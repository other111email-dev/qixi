/**
 * Folder links in a Windows payload (Qixi Q0049, batch 39 n5).
 *
 * Qixi's tree is a pnpm install: `node_modules` is mostly links (into `node_modules/.pnpm`, and to the workspace
 * packages in `packages/`). The links matter: Node runs Qixi's TypeScript directly, and refuses to strip types from a
 * file under `node_modules`, so `@zhinu/core` must stay a link to `packages/core`, not a copy. On Linux and macOS the
 * links survive packaging (AppImage, zip). On Windows they don't: electron-builder's Windows archives follow links
 * (app-builder-lib `archive.js` `shouldPreserveSymlinks`), and making a symbolic link there needs admin rights or
 * Developer Mode, which testers don't have.
 *
 * So for Windows the build takes the links out of the tree and lists them (`collectLinks`, written next to the payload
 * manifest as `links`), and Setup puts them back when it installs (`restoreLinks`) as directory junctions, which any
 * user may make. Junctions hold absolute paths, so they're made for the app's final folder.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, statSync, symlinkSync, unlinkSync, copyFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";

/** One folder link: `path` inside the app folder, `target` relative to the link's own folder (both with `/`). */
export interface LinkEntry {
  path: string;
  target: string;
}

export interface LinkList {
  linksSchemaVersion: 1;
  links: LinkEntry[];
}

export const LINKS_SCHEMA_VERSION = 1;

const toPosix = (p: string) => p.split(sep).join("/");
/** Windows' readlink on a junction can give `\\?\C:\…`. */
const stripLongPrefix = (p: string) => p.replace(/^\\\\\?\\/, "");

/**
 * Take every link out of the folder `root` (not following any), listing the folder links; a link to a file is replaced
 * by a copy of the file. `prefix` is put before each path (where `root` will sit inside the app folder, e.g.
 * `resources/app/qixi`). A link pointing outside `root`, or to nothing, stops the build.
 */
export function collectLinks(root: string, prefix = ""): LinkList {
  const base = realpathSync(root);
  const links: LinkEntry[] = [];
  const fileLinks: { p: string; abs: string }[] = [];
  const dirLinks: string[] = [];
  // First every link is read and resolved, then they are taken out: a link reached through another stays resolvable.
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) {
        const raw = stripLongPrefix(readlinkSync(p));
        const abs = isAbsolute(raw) ? raw : resolve(dir, raw);
        if (!existsSync(abs)) throw new Error(`link to nothing: ${relative(base, p)} -> ${raw}`);
        const real = realpathSync(abs);
        const rel = relative(base, real);
        if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`link out of the tree: ${relative(base, p)} -> ${raw}`);
        if (statSync(abs).isDirectory()) {
          // The target relative to the link's folder, through the real path (no chains of links).
          links.push({ path: toPosix(join(prefix, relative(base, p))), target: toPosix(relative(dirname(p), real)) || "." });
          dirLinks.push(p);
        } else {
          fileLinks.push({ p, abs: real });
        }
      } else if (st.isDirectory()) {
        walk(p);
      }
    }
  };
  walk(base);
  for (const f of fileLinks) {
    unlinkSync(f.p);
    copyFileSync(f.abs, f.p);
  }
  for (const p of dirLinks) unlinkSync(p);
  return { linksSchemaVersion: LINKS_SCHEMA_VERSION, links };
}

/**
 * A path or target this Setup accepts: `/`-separated (a backslash would be a separator on Windows and slip past the checks
 * below), no `:` (drive letters, drive-relative paths, NTFS streams), no control characters, no empty or `.` segments,
 * and `..` only at the start (as `collectLinks` writes them). Then the text says exactly where the link goes: no
 * `name/..` that the system would resolve through a link while the check below resolves it as text (fixS2).
 */
function plainSegments(s: string, dotsAllowed: boolean): boolean {
  if (s === "" || /[\\:\u0000-\u001f]/.test(s)) return false;
  if (s === ".") return dotsAllowed;
  let named = false;
  for (const seg of s.split("/")) {
    if (seg === "" || seg === ".") return false;
    if (seg === "..") {
      if (!dotsAllowed || named) return false;
    } else named = true;
  }
  return true;
}

/** Checks a link list against the app folder: every path and target stays inside it. Returns the problems found. */
export function checkLinks(list: LinkList): string[] {
  const bad: string[] = [];
  if (list?.linksSchemaVersion !== LINKS_SCHEMA_VERSION || !Array.isArray(list.links)) return ["not a link list this Setup reads"];
  const paths = new Set<string>();
  for (const l of list.links) {
    if (typeof l?.path !== "string" || typeof l?.target !== "string") { bad.push("an entry without path or target"); continue; }
    if (l.path.startsWith("/") || !plainSegments(l.path, false)) { bad.push(`link outside the app: ${l.path}`); continue; }
    if (l.target.startsWith("/") || /^[A-Za-z]:/.test(l.target)) { bad.push(`absolute link target: ${l.path} -> ${l.target}`); continue; }
    if (!plainSegments(l.target, true)) { bad.push(`link target not plain: ${l.path} -> ${l.target}`); continue; }
    const to = posix.normalize(posix.join(posix.dirname(l.path), l.target));
    if (to === ".." || to.startsWith("../")) { bad.push(`link out of the app: ${l.path} -> ${l.target}`); continue; }
    if (paths.has(l.path)) bad.push(`link listed twice: ${l.path}`);
    paths.add(l.path);
  }
  // A link inside another link would be made through it, wherever that one points (the build never lists one).
  for (const p of paths) {
    const segs = p.split("/");
    for (let i = 1; i < segs.length; i++) {
      if (paths.has(segs.slice(0, i).join("/"))) { bad.push(`link inside another link: ${p}`); break; }
    }
  }
  return bad;
}

/**
 * Put the links back into `staging` (the copied app folder), as they must be once it is renamed to `finalDir`.
 * Windows: directory junctions to the absolute folder under `finalDir` (no admin rights needed). Elsewhere: relative
 * symbolic links, which survive the rename as they are. `pathMod` joins `finalDir` (win32 paths on Windows).
 */
export function restoreLinks(staging: string, finalDir: string, list: LinkList, windows: boolean, pathMod: typeof posix = posix): number {
  const bad = checkLinks(list);
  if (bad.length) throw new Error(`The payload's link list is wrong: ${bad.slice(0, 3).join("; ")}`);
  for (const l of list.links) {
    const at = join(staging, ...l.path.split("/"));
    if (existsSync(at) || isLink(at)) throw new Error(`${l.path} is already in the copied app`);
    // Never make a folder or a link through a link already in the copy (copied, or put back just now): it could
    // point anywhere, and the link would land outside the app folder (fixS2).
    const segs = l.path.split("/");
    let dir = staging;
    for (const seg of segs.slice(0, -1)) {
      dir = join(dir, seg);
      if (isLink(dir)) throw new Error(`${l.path} would be made through the link ${relative(staging, dir).split(sep).join("/")}`);
      if (existsSync(dir) && !statSync(dir).isDirectory()) throw new Error(`${l.path}: ${relative(staging, dir).split(sep).join("/")} isn't a folder`);
    }
    mkdirSync(dirname(at), { recursive: true });
    if (realpathSync(dirname(at)) !== join(realpathSync(staging), ...segs.slice(0, -1))) throw new Error(`${l.path} would be made outside the copied app`);
    if (windows) {
      const to = pathMod.join(finalDir, ...posix.normalize(posix.join(posix.dirname(l.path), l.target)).split("/"));
      symlinkSync(to, at, "junction");
    } else {
      symlinkSync(l.target, at);
    }
  }
  return list.links.length;
}

/**
 * Take every link (and Windows junction) out of `dir` without following any, so that removing the folder afterwards
 * can't reach through one. On Windows the junctions Setup made hold absolute paths into the app folder: once an old
 * app is set aside for an upgrade, its junctions point into the NEW app, and a removal that followed them would empty
 * it (fixS2). Returns how many were taken out; a missing folder is nothing to do.
 */
export function unlinkLinksIn(dir: string): number {
  let n = 0;
  const walk = (d: string) => {
    for (const ent of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, ent.name);
      if (isLink(p)) {
        unlinkSync(p);
        n++;
      } else if (ent.isDirectory()) walk(p);
    }
  };
  if (existsSync(dir) && !isLink(dir) && statSync(dir).isDirectory()) walk(dir);
  return n;
}

function isLink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}
