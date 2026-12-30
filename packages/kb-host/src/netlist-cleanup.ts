/**
 * Old `enriched-netlist.json` files out of the knowledge base (batch 31 f8, D0506). D0028 wrote one on every save in
 * `<cell>/views/schematic/derived/exports/`; Zhinü now writes a plain `derived/netlist.json` instead, and the join of
 * netlist and knowledge is made on demand. Nothing read the old file back.
 *
 * `netlistFileStep` is a step of batch 31's schema 8 migration (`V8_STEPS` in kb-v8.ts, after `simulation-view`), so it
 * runs once per knowledge base through the same runner (`runKbStep`): the plan is written down before anything moves,
 * an interrupted run finishes on the next start, and nothing is deleted: each old file is moved to
 * `_kb/local/backups/enriched-netlist/<time>/<its path>`. `removeEnrichedNetlists` runs it on its own (tests, a
 * knowledge base an older Zhinü wrote to after its migration); a second run finds nothing and changes nothing. A save
 * that finds one beside the exports moves it the same way (`backupEnrichedNetlist`, session.ts `flushOne`).
 */
import { lstatSync, mkdirSync, readdirSync, renameSync } from "./confined-fs.ts";
import { dirname, join, relative, sep } from "node:path";
import { DERIVED_DIR, KB_BACKUPS_DIR, VIEWS_DIR } from "@zhinu/kb";
import { runKbStep, type V6Step } from "./cell-layout.ts";
import { relKey } from "./os-path.ts";

const OLD_FILE = "enriched-netlist.json";
/** Where the step puts the old files (never deleted). */
export const ENRICHED_NETLIST_BACKUPS = `${KB_BACKUPS_DIR}/enriched-netlist`;
/** Folders never walked: the knowledge base's own, chats, git. */
const SKIP_TOP = new Set(["_kb", "chat", ".git", "node_modules"]);

const isDir = (p: string) => {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};
const isFile = (p: string) => {
  try {
    return lstatSync(p).isFile();
  } catch {
    return false;
  }
};
const list = (p: string) => {
  try {
    return readdirSync(p);
  } catch {
    return [];
  }
};

const stamp = (now: string) => now.slice(0, 19).replace(/:/g, "-");

/**
 * One old enriched netlist (an absolute path) to the backups, as the step moves them (`<backups>/<time>/<its path in
 * the knowledge base>`): for a save that finds one (session.ts). Outside the knowledge base, or no file: nothing.
 * Returns where it went.
 */
export function backupEnrichedNetlist(kb: string, file: string, now = new Date().toISOString()): string | undefined {
  const rel = relKey(kb, file);
  if (!rel || rel.startsWith("..") || !isFile(file)) return undefined;
  const to = join(kb, ENRICHED_NETLIST_BACKUPS, stamp(now), rel.split(sep).join("/"));
  if (isFile(to)) return undefined; // the same second twice: leave it for the step
  mkdirSync(dirname(to), { recursive: true });
  renameSync(file, to);
  return to;
}

/** Every old enriched netlist in the knowledge base, relative to it (`…/views/schematic/derived/exports/enriched-netlist.json`). */
export function findEnrichedNetlists(kb: string): string[] {
  const out: string[] = [];
  const walk = (rel: string, depth: number) => {
    if (depth > 12) return;
    for (const name of list(join(kb, rel)).sort()) {
      if (!rel && SKIP_TOP.has(name)) continue;
      if (name.startsWith(".") || name === DERIVED_DIR) continue;
      const r = rel ? `${rel}/${name}` : name;
      if (!isDir(join(kb, r))) continue;
      if (name === VIEWS_DIR) {
        const f = `${r}/schematic/${DERIVED_DIR}/exports/${OLD_FILE}`;
        if (isFile(join(kb, f))) out.push(f);
        continue;
      }
      walk(r, depth + 1);
    }
  };
  walk("", 0);
  return out;
}

/** The step (D0506): each old enriched netlist to the backups; its exports/ folder goes if that leaves it empty. */
export const netlistFileStep: V6Step = {
  id: "enriched-netlist",
  decisions: ["D0506"],
  plan(ctx) {
    const found = findEnrichedNetlists(ctx.kb);
    // Under the run's time, so an old file written again later (an older Zhinü on the same folder) never meets the first.
    const at = stamp(ctx.now);
    for (const f of found) {
      ctx.move(f, `${ENRICHED_NETLIST_BACKUPS}/${at}/${f}`);
      ctx.prune(f.slice(0, -OLD_FILE.length - 1));
    }
    if (found.length) ctx.note(`${found.length} enriched-netlist.json moved to ${ENRICHED_NETLIST_BACKUPS}/ (D0506: the plain derived/netlist.json replaces it)`);
  },
};

/**
 * Run the step on its own (outside the schema 8 migration). Idempotent and safe to interrupt; `dryRun`
 * lists what would move. Returns the files moved.
 */
export function removeEnrichedNetlists(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; _crash?: () => void } = {}): { moved: string[]; notes: string[]; left: string[]; resumed?: boolean } {
  const r = runKbStep(kb, netlistFileStep, opts.now ?? new Date().toISOString(), opts.by ?? "zhinu", !!opts.dryRun, opts._crash, "d0506");
  return { moved: r.moves.map((m) => m.from), notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) };
}
