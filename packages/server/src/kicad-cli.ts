/**
 * kicad-cli, found and run without touching the person's KiCad settings (batch 41 f1, finding F23).
 *
 * kicad-cli saves its settings on every run: even `kicad-cli version` rewrites
 * `<config>/9.0/kicad_common.json` with its working directory (seen 2026-12-20 with kicad-cli 9.0.9: the file's
 * hash changed and `working_dir` became the caller's folder). So:
 *
 * - **Finding it** never runs it: {@link kicadCliPath} looks on PATH (or `$ZHINU_KICAD_CLI`) for an executable file.
 * - **Running it** always gives it a throwaway config folder: {@link kicadCliConfig} copies the person's KiCad config
 *   (library tables, path variables, everything kicad-cli reads) into a fresh temp folder and points
 *   `KICAD_CONFIG_HOME` at it; the folder is removed after the run. kicad-cli reads the same settings and writes
 *   only into the copy.
 *
 * Where KiCad looks (read in KiCad 9.0.8's source, D0023; not copied):
 * - common/paths.cpp `PATHS::CalculateUserSettingsPath`: `$KICAD_CONFIG_HOME` if set and not empty, else
 *   `KIPLATFORM::ENV::GetUserConfigPath()` + `kicad` (CMake's KICAD_CONFIG_DIR); then the `major.minor` folder.
 * - libs/kiplatform/os/unix/environment.cpp `GetUserConfigPath`: `g_get_user_config_dir()`, i.e. `$XDG_CONFIG_HOME`
 *   or `~/.config`.
 * - libs/kiplatform/os/apple/environment.mm: `wxStandardPaths::GetUserConfigDir()`, `~/Library/Preferences`.
 * - libs/kiplatform/os/windows/environment.cpp: `wxStandardPaths::GetUserConfigDir()`, `%APPDATA%`.
 *
 * Not a cache: one folder per run, removed in `finally` (a crash leaves one `zhinu-kicad-config-*` folder in the
 * temp dir; safe to delete). Its size is the person's KiCad config folder (372 KB on Ben's machine, 2026-12-20).
 */
import { severalKbs } from "./several.ts";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { execFile, execFileSync, type ExecFileOptions, type ExecFileSyncOptions } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

function isExecutableFile(p: string): boolean {
  try {
    const s = statSync(p);
    return s.isFile() && (process.platform === "win32" || (s.mode & 0o111) !== 0);
  } catch {
    return false;
  }
}

/**
 * The kicad-cli to run, found without running it: `$ZHINU_KICAD_CLI` (a path, a name on PATH, or `none`), else
 * `kicad-cli` on PATH. Undefined when there is none.
 */
export function kicadCliPath(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const bin = env["ZHINU_KICAD_CLI"] || "kicad-cli";
  if (bin === "none") return undefined;
  if (isAbsolute(bin) || bin.includes("/") || bin.includes("\\")) return isExecutableFile(bin) ? bin : undefined;
  const exts = process.platform === "win32" ? ["", ...(env["PATHEXT"] ?? ".EXE;.CMD;.BAT").split(";").map((e) => e.toLowerCase())] : [""];
  for (const dir of (env["PATH"] ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = join(dir, bin + ext);
      if (isExecutableFile(p)) return p;
    }
  }
  return undefined;
}

/** Is kicad-cli installed? Looks, never runs it. */
export const kicadCliInstalled = (env: NodeJS.ProcessEnv = process.env): boolean => kicadCliPath(env) !== undefined;

/** The folder KiCad keeps its settings in, without the version folder (as `CalculateUserSettingsPath(false)`). */
export function kicadUserConfigBase(env: NodeJS.ProcessEnv = process.env): string {
  const own = env["KICAD_CONFIG_HOME"];
  if (own) return own;
  if (process.platform === "darwin") return join(homedir(), "Library", "Preferences", "kicad");
  if (process.platform === "win32") return join(env["APPDATA"] || join(homedir(), "AppData", "Roaming"), "kicad");
  return join(env["XDG_CONFIG_HOME"] || join(homedir(), ".config"), "kicad");
}

/**
 * Copy `from` into `to` as plain files and folders: a symlink's target is copied, never the link, so kicad-cli can't
 * write through one into the person's files (`cpSync`'s `dereference` keeps links below the top folder, seen with
 * Node 24). A folder seen twice (a link loop) is skipped; anything that isn't a file or folder is skipped.
 */
export function copyConfigTree(from: string, to: string, seen = new Set<string>()): void {
  const real = realpathSync(from);
  if (seen.has(real)) return;
  seen.add(real);
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const src = join(from, name), dst = join(to, name);
    let st;
    try {
      st = statSync(src);
    } catch {
      continue; // a broken link
    }
    // One file or folder kicad-cli can't have (unreadable, gone meanwhile) is left out, not the run (batch 41 ra):
    // kicad-cli reads what's there and makes its defaults for the rest, as with no config at all.
    try {
      if (st.isDirectory()) copyConfigTree(src, dst, seen);
      else if (st.isFile()) copyFileSync(src, dst);
    } catch {
      continue;
    }
  }
}

/**
 * A throwaway KiCad config folder seeded with a copy of the person's, and the environment pointing kicad-cli at it.
 * Call `dispose()` when kicad-cli is done (the run helpers below do).
 */
export function kicadCliConfig(base: NodeJS.ProcessEnv = process.env): { dir: string; env: NodeJS.ProcessEnv; dispose: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-kicad-config-"));
  const dispose = () => rmSync(dir, { recursive: true, force: true });
  const from = kicadUserConfigBase(base);
  try {
    if (existsSync(from)) copyConfigTree(from, dir);
  } catch {
    // The person's config folder itself can't be read: kicad-cli runs on an empty one (its defaults), still never
    // writing theirs, and the folder made above isn't left behind (batch 41 ra).
    dispose();
    mkdirSync(dir, { recursive: true });
  }
  return { dir, env: { ...base, KICAD_CONFIG_HOME: dir }, dispose };
}

function notInstalled(): NodeJS.ErrnoException {
  const e: NodeJS.ErrnoException = new Error("kicad-cli not found");
  e.code = "ENOENT";
  return e;
}

const which = (env: NodeJS.ProcessEnv, bin?: string) => kicadCliPath(bin ? { ...env, ZHINU_KICAD_CLI: bin } : env);

/**
 * Run kicad-cli (sync) with a throwaway config. Throws an ENOENT error, without running anything, when it isn't
 * installed. `bin`: a kicad-cli other than {@link kicadCliPath}'s (a path or a name on PATH).
 */
export function runKicadCliSync(args: string[], opts: ExecFileSyncOptions = {}, bin?: string): string | Buffer {
  const exe = which(opts.env ?? process.env, bin);
  if (!exe) throw notInstalled();
  const cfg = kicadCliConfig(opts.env ?? process.env);
  try {
    return execFileSync(exe, args, { ...opts, env: cfg.env });
  } finally {
    cfg.dispose();
  }
}

/** Run kicad-cli (async) with a throwaway config; as {@link runKicadCliSync}. */
export async function runKicadCli(args: string[], opts: ExecFileOptions = {}, bin?: string): Promise<{ stdout: string; stderr: string }> {
  // Outside the box simulations run in, on files that a knowledge base's people write (Q0140, point 8).
  if (severalKbs()) throw new Error("KiCad's program isn't used on a server with several knowledge bases");
  const exe = which(opts.env ?? process.env, bin);
  if (!exe) throw notInstalled();
  const cfg = kicadCliConfig(opts.env ?? process.env);
  try {
    const r = await execFileP(exe, args, { ...opts, env: cfg.env, encoding: "utf8" });
    return { stdout: String(r.stdout), stderr: String(r.stderr) };
  } finally {
    cfg.dispose();
  }
}
