#!/usr/bin/env node
/**
 * Get KiCad's symbol and footprint libraries at the pinned version (scripts/kicad-libraries.json, Zhinü D0523) and lay
 * them out as Qixi reads them: <out>/symbols/*.kicad_sym, <out>/footprints/<Lib>.pretty/*.kicad_mod, each with KiCad's
 * own LICENSE.md, and <out>/SOURCE.txt (version, addresses, hashes, credit). The library files are KiCad's, unchanged.
 *
 *   node scripts/fetch-kicad-libraries.mjs [--out <dir>] [--cache <dir>] [--offline]
 *   node scripts/fetch-kicad-libraries.mjs --check <dir>      is <dir> exactly the pinned libraries?
 *
 *   --out      default vendor/kicad-libraries (ignored by git): a source checkout finds them there.
 *              scripts/build-setup.sh puts them in the Qixi app's resources/kicad.
 *   --cache    where the downloaded archives are kept (default ~/.cache/zhinu/kicad-libraries). A cache (Q0055): its
 *              bound is the two archives of the pinned version (22.8 MB, their measured size); archives of another
 *              version, and any that turned out wrong, are removed; safe to delete, downloaded again when next needed.
 *   --pin      another pin file (tests).
 *
 * Two checks. The archive's sha256 is checked first; GitLab makes these archives on request, so the same commit could
 * one day be packed into different bytes. Then the content's hash (over every file laid out) decides: a different
 * archive with exactly the pinned files is taken, with a warning; anything else is refused and nothing is written.
 * When GitLab refuses the archive (HTTP 406 to GitHub's build machines, 2026-12-23), the pinned commit is fetched with git
 * instead; the content's hash decides there too.
 * Left out: the repositories' own build and CI files (CMake, .git*, .gitlab-ci.yml). Uses only Node, `tar`, and `git` for that second way.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const here = resolve(import.meta.dirname, "..");
const { values: o } = parseArgs({ options: { out: { type: "string" }, cache: { type: "string" }, offline: { type: "boolean" }, check: { type: "string" }, pin: { type: "string" } } });
const pin = JSON.parse(readFileSync(o.pin ?? join(here, "scripts/kicad-libraries.json"), "utf8"));
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const stop = (m) => {
  console.error(`fetch-kicad-libraries: ${m}`);
  process.exit(1);
};

/** Files at the top of a repository that aren't library content. */
const LEFT_OUT = /^(\.git.*|CMake.*)$/;
const SOURCE = "SOURCE.txt";

/** Every library file under `dir` (SOURCE.txt is ours, not counted), with one hash over names and contents. */
function content(dir) {
  const files = [];
  const walk = (d, rel) => {
    for (const n of readdirSync(d)) {
      const r = rel ? `${rel}/${n}` : n;
      const st = lstatSync(join(d, n));
      if (st.isDirectory()) walk(join(d, n), r);
      else if (!st.isFile()) stop(`${r} is neither a file nor a folder`);
      else if (r !== SOURCE) files.push(r);
    }
  };
  walk(dir, "");
  files.sort();
  const h = createHash("sha256");
  let bytes = 0;
  for (const f of files) {
    const b = readFileSync(join(dir, f));
    bytes += b.length;
    h.update(`${sha256(b)}  ${f}\n`);
  }
  return { files: files.length, bytes, sha256: h.digest("hex") };
}
const same = (c) => c.sha256 === pin.content.sha256;
const said = (c) => `${c.files} files, ${(c.bytes / 1e6).toFixed(0)} MB, content sha256 ${c.sha256}`;

if (o.check) {
  if (!existsSync(o.check)) stop(`no folder ${o.check}`);
  const c = content(o.check);
  if (!same(c)) stop(`${o.check} isn't KiCad ${pin.version}'s libraries as pinned (${said(c)}; pinned ${said(pin.content)})`);
  console.log(`fetch-kicad-libraries: ${o.check} is KiCad ${pin.version}'s libraries as pinned (${said(c)})`);
  process.exit(0);
}

const out = resolve(o.out ?? join(here, "vendor/kicad-libraries"));
const cache = resolve(o.cache ?? join(homedir(), ".cache/zhinu/kicad-libraries"));
if (existsSync(out)) {
  if (same(content(out))) {
    console.log(`fetch-kicad-libraries: KiCad ${pin.version}'s libraries are already in ${out}`);
    process.exit(0);
  }
  // Only a folder this script made (or an empty one) is replaced.
  if (readdirSync(out).length && !existsSync(join(out, SOURCE))) stop(`${out} exists and isn't a copy this script made: move it away or give another --out`);
}

const nameOf = (a) => basename(new URL(a.url).pathname);
/** Archives whose hash isn't the pinned one: dropped from the cache if the content check refuses them. */
const doubtful = [];

/** The pinned commit by git into `dir`, bytes as committed (no line-end changes on Windows). Why not, or undefined. */
function byGit(a, dir) {
  // Started from a git hook, these name the repository being worked in: `checkout` would overwrite its files.
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX"]) delete env[k];
  const git = (...args) => spawnSync("git", ["-c", "core.autocrlf=false", "-c", "core.eol=lf", "-c", "core.longpaths=true", ...args], { cwd: dir, encoding: "utf8", timeout: 600_000, env });
  for (const args of [["init", "-q"], ["fetch", "-q", "--depth", "1", `${a.repository}.git`, a.commit], ["checkout", "-q", "FETCH_HEAD"]]) {
    const r = git(...args);
    if (r.status !== 0) return `git ${args[0]}: ${(r.stderr || r.error?.message || "failed").trim().slice(-300)}`;
  }
  return undefined;
}

/** The archive's file, or undefined when it couldn't be downloaded (said on the way). */
async function archive(a) {
  const file = join(cache, nameOf(a));
  if (!existsSync(file)) {
    if (o.offline) stop(`${file} isn't there and --offline was given`);
    console.log(`fetch-kicad-libraries: downloading ${a.url} (${(a.bytes / 1e6).toFixed(0)} MB)`);
    let body, why;
    for (let i = 0; i < 3 && !body; i++) {
      try {
        const r = await fetch(a.url, { signal: AbortSignal.timeout(600_000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        body = Buffer.from(await r.arrayBuffer());
      } catch (e) {
        why = e.message;
      }
    }
    if (!body) return void console.error(`fetch-kicad-libraries: couldn't download ${a.url}: ${why}; trying git`);
    mkdirSync(cache, { recursive: true });
    writeFileSync(`${file}.part`, body);
    renameSync(`${file}.part`, file);
  }
  const got = sha256(readFileSync(file));
  if (got !== a.sha256) {
    doubtful.push(file);
    console.error(`fetch-kicad-libraries: warning: ${file} has sha256 ${got}, not the pinned ${a.sha256}; its files are checked one by one below`);
  }
  return file;
}

const refuse = (m) => {
  for (const f of doubtful) rmSync(f, { force: true });
  stop(m);
};

mkdirSync(dirname(out), { recursive: true });
// Beside `out`, so the last step is a rename.
const work = mkdtempSync(join(dirname(out), ".kicad-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
const tree = join(work, "t");
for (const a of pin.archives) {
  const file = await archive(a);
  // Unpacked by a relative name in its own folder: GNU tar reads "D:" in a Windows path as a remote host. Without the
  // archive's own top folder: Windows' path limit is near for the longest footprint names.
  const dir = join(tree, a.name);
  mkdirSync(dir, { recursive: true });
  if (file) {
    copyFileSync(file, join(dir, "a.tar.gz"));
    const r = spawnSync("tar", ["-xzf", "a.tar.gz", "--strip-components=1"], { cwd: dir, stdio: ["ignore", "ignore", "inherit"] });
    if (r.status !== 0) refuse(`tar couldn't unpack ${file}${r.error ? `: ${r.error.message}` : ""}`);
    rmSync(join(dir, "a.tar.gz"));
  } else {
    const why = byGit(a, dir);
    if (why) refuse(`couldn't get ${a.repository} at ${a.commit} either: ${why}`);
  }
  for (const n of readdirSync(dir)) if (LEFT_OUT.test(n)) rmSync(join(dir, n), { recursive: true, force: true });
}
const c = content(tree);
if (!same(c)) refuse(`the archives don't hold KiCad ${pin.version}'s libraries as pinned (${said(c)}; pinned ${said(pin.content)}). Nothing was written.`);
writeFileSync(join(tree, SOURCE), `KiCad's symbol and footprint libraries, version ${pin.version}, by the KiCad Libraries contributors.
Copied unchanged from KiCad's repositories by Qixi's scripts/fetch-kicad-libraries.mjs; only the repositories' own
build and CI files (CMake, .git*, .gitlab-ci.yml) are left out. The 3D models are not included.

Licence: ${pin.licence}: symbols/LICENSE.md and footprints/LICENSE.md.
The licence itself: https://creativecommons.org/licenses/by-sa/4.0/legalcode

${pin.archives.map((a) => `${a.name}/\n  ${a.repository} (commit ${a.commit})\n  ${a.url}\n  sha256 ${a.sha256}`).join("\n")}
`);
rmSync(out, { recursive: true, force: true });
renameSync(tree, out);
// The cache's bound: only the pinned version's archives stay.
const keep = new Set(pin.archives.map(nameOf));
for (const n of existsSync(cache) ? readdirSync(cache) : []) if (/^kicad-(symbols|footprints)-.*\.tar\.gz(\.part)?$/.test(n) && !keep.has(n)) rmSync(join(cache, n));
console.log(`fetch-kicad-libraries: KiCad ${pin.version}'s libraries in ${out} (${said(c)})`);
