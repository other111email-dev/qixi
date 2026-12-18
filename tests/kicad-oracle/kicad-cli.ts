/**
 * kicad-cli for the oracle tests, with its outputs cached by input content (D0128).
 *
 * Why: kicad-cli rebuilds the whole board's connectivity every time it loads a
 * board, before any export. On vme-wren (a 70 MB .kicad_pcb) that alone is about
 * 40 s and 70 s of CPU per call, so the fab test's four exports burn ~5 minutes of
 * CPU and time out when the machine is busy; each call on its schematic is 7–8 s,
 * and the schematic tests make about a dozen. kicad-cli's answer only depends on its
 * version, its arguments and the input files, so we keep it: a test that runs
 * kicad-cli on the same files again (in this run, or a later one) reads the stored
 * output instead of asking kicad-cli again. Changed inputs (an edited fixture, a
 * different export from Zhinü, another kicad-cli) are a different key and run
 * kicad-cli for real.
 *
 * Cache: $ZHINU_ORACLE_CACHE, default ~/.cache/zhinu/kicad-cli; set it to "off" to
 * always run kicad-cli. Entries unused for 14 days are removed.
 */
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { promisify } from "node:util";

const SETTING = process.env.ZHINU_ORACLE_CACHE;
const CACHE = SETTING === "off" ? undefined : SETTING || join(homedir(), ".cache/zhinu/kicad-cli");
const KEEP_DAYS = 14;

export const hasKicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const version = hasKicadCli ? execFileSync("kicad-cli", ["version"], { encoding: "utf8" }).trim() : "none";

/** Files kicad-cli may read next to its input: KiCad files and library tables, in the input's folder and below. */
const kicadFile = (name: string) => /\.(kicad_(sch|pcb|pro|sym|dru|mod|wks|dbl)|lib)$/.test(name) || name.endsWith("lib-table");

const dirHashes = new Map<string, string>();

/** One hash of every KiCad file in a folder (and below), by path and content; remembered while the files don't change. */
function folderHash(dir: string): string {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (kicadFile(e.name)) files.push(p);
    }
  };
  walk(dir);
  files.sort();
  const stamp = files.map((f) => {
    const s = statSync(f);
    return `${f}:${s.size}:${s.mtimeMs}`;
  }).join("\n");
  const known = dirHashes.get(dir);
  if (known?.startsWith(`${stamp}\0`)) return known.slice(stamp.length + 1);
  const h = createHash("sha256");
  for (const f of files) h.update(`${relative(dir, f)}\0`).update(readFileSync(f)).update("\0");
  const hash = h.digest("hex");
  dirHashes.set(dir, `${stamp}\0${hash}`);
  return hash;
}

interface Call { args: string[]; key: string; output: string; staged: string }

/**
 * Split a kicad-cli call (`… -o <output> <input>`, the input last) into a cache key
 * and the output path, with the arguments rewritten to write into `stage`.
 */
function plan(args: string[], stage: string): Call {
  const input = args.at(-1)!;
  const o = args.indexOf("-o");
  if (o < 0) throw new Error(`kicad-cli call without -o: ${args.join(" ")}`);
  const output = args[o + 1]!;
  const isDir = output.endsWith("/");
  // A file is stored under one fixed name (with the asked-for extension, which kicad-cli may look at).
  const ext = /\.[^./]+$/.exec(basename(output))?.[0] ?? "";
  const staged = isDir ? join(stage, "out") + "/" : join(stage, "out", `output${ext}`);
  const keyArgs = args.map((a, i) => (i === o + 1 ? (isDir ? "<dir>/" : `<file>${ext}`) : i === args.length - 1 ? basename(input) : a));
  const key = createHash("sha256").update(JSON.stringify([version, keyArgs, folderHash(dirname(input))])).digest("hex").slice(0, 32);
  const runArgs = [...args];
  runArgs[o + 1] = staged;
  return { args: runArgs, key, output, staged };
}

const entry = (key: string) => join(CACHE!, key);

/** Copy a cached (or just made) output to where the test asked for it. */
function deliver(from: string, c: Call) {
  const src = join(from, "out");
  if (c.output.endsWith("/")) {
    mkdirSync(c.output, { recursive: true });
    for (const f of readdirSync(src)) cpSync(join(src, f), join(c.output, f), { recursive: true });
  } else {
    mkdirSync(dirname(c.output), { recursive: true });
    cpSync(join(src, basename(c.staged)), c.output);
  }
}

function hit(c: Call): boolean {
  if (!CACHE || !existsSync(join(entry(c.key), "out"))) return false;
  const now = new Date();
  try {
    utimesSync(entry(c.key), now, now);
  } catch {}
  deliver(entry(c.key), c);
  return true;
}

/** Keep what kicad-cli made; another worker may have stored the same key meanwhile, which is fine. */
function store(stage: string, c: Call) {
  deliver(stage, c);
  if (!CACHE) return;
  try {
    renameSync(stage, entry(c.key));
  } catch {
    rmSync(stage, { recursive: true, force: true });
  }
}

function stageDir(): string {
  const root = CACHE ?? join(homedir(), ".cache/zhinu");
  mkdirSync(root, { recursive: true });
  const stage = mkdtempSync(join(root, ".stage-"));
  mkdirSync(join(stage, "out"));
  return stage;
}

/** kicad-cli <args>, `-o <output>` among them and the input last; an output folder ends in "/". */
export function kicadCliSync(args: string[]): void {
  const stage = stageDir();
  const c = plan(args, stage);
  if (hit(c)) return void rmSync(stage, { recursive: true, force: true });
  try {
    execFileSync("kicad-cli", c.args, { stdio: "pipe" });
  } catch (e) {
    rmSync(stage, { recursive: true, force: true });
    throw e;
  }
  store(stage, c);
}

const run = promisify(execFile);

/** The same as kicadCliSync, without blocking (several exports can run at once). */
export async function kicadCli(args: string[]): Promise<void> {
  const stage = stageDir();
  const c = plan(args, stage);
  if (hit(c)) return void rmSync(stage, { recursive: true, force: true });
  try {
    await run("kicad-cli", c.args);
  } catch (e) {
    rmSync(stage, { recursive: true, force: true });
    throw e;
  }
  store(stage, c);
}

// Forget entries nobody has used for a while (and stages left by a killed run).
if (CACHE && existsSync(CACHE)) {
  const old = Date.now() - KEEP_DAYS * 86_400_000;
  for (const name of readdirSync(CACHE)) {
    const p = join(CACHE, name);
    try {
      const s = statSync(p);
      if (s.mtimeMs < old || (name.startsWith(".stage-") && s.mtimeMs < Date.now() - 86_400_000)) rmSync(p, { recursive: true, force: true });
    } catch {}
  }
}
