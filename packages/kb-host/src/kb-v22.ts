/**
 * kbSchemaVersion → 22 (Qixi Q0577, Q0578): a cell's folder name ends in `.cell`, and folders under `projects/` are free.
 *
 *   - "cell-folders": every cell folder under `projects/` and `libraries/` is renamed, `projects/p/amp` →
 *     `projects/p/amp.cell`. Nothing else moves: no project folder is renamed, emptied or made. Shared text that names the
 *     old folder is rewritten, relative links in Markdown too; history, chats, `derived/`, this machine's own files, the
 *     trash, kept versions of shared parts and the files of the shared library (each checked by its hash) stay as written,
 *     because an old path still finds its cell (`bareCellPath`). A cell's id never changes.
 *   - "ownership": homes in `_kb/ownership.md` that gave a cell two folders under `projects/` give it any depth.
 *   - "readmes": Qixi's own part of AGENTS.md, `projects/README.md` and `libraries/README.md` in today's words.
 *
 * Each cell is one all-or-nothing group (`runKbStep`, crash-safe, tag "v22"); every rewritten file is copied to
 * `_kb/local/backups/kb-v22/` first. A symbolic link below `projects/` or `libraries/` is left and said; so is a cell whose new name is taken. Running it
 * again changes nothing. Undo by hand: rename the folders back, move the backup's files over (not left there: a second run keeps a backup it finds), set kb.json's kbSchemaVersion to 21.
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join, posix } from "node:path";
import {
  CELL_EXT_KB_VERSION, cellFolderOf, hasCellExt, KB_AGENTS_PART, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_LOCAL_DIR, KB_MIGRATIONS_DIR, OWNERSHIP_PATH, PROJECTS_README_V22, ZHINU_PART_START, withCellHomes, withCellWords, withZhinuPart,
} from "@zhinu/kb";
import { kbStepPending, rewritePaths, runKbStep, type V6Move, type V6Step } from "./cell-layout.ts";
import { cellFolders, projectCellDirs } from "./cell-walk.ts";
import { invalidateCellIndex } from "./cell-index.ts";

/** Where the rewritten files' old texts go (nothing is deleted). */
export const V22_BACKUP = `${KB_BACKUPS_DIR}/kb-v22`;

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const readJson = (p: string): Record<string, unknown> | undefined => {
  try {
    return JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
  } catch {
    return undefined;
  }
};
const entries = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

const TEXT_FILE = /\.(md|json|jsonl|txt|yaml|yml|cir)$/i;
const NOT_REWRITTEN = new Set([KB_LOCAL_DIR, "chat", "_kb/backups", "_kb/index", "_kb/metrics", "_kb/trash", "_kb/migrations", "_kb/shared-versions", "libraries/shared"]);
const NOT_REWRITTEN_NAMES = new Set(["history", "derived", "node_modules", "trash", "talk.jsonl"]);
/** The shared text files that may name a cell's folder. */
function textFiles(kb: string, rel = "", out: string[] = [], depth = 0): string[] {
  if (depth > 40) return out;
  for (const n of entries(rel ? join(kb, rel) : kb)) {
    const r = rel ? `${rel}/${n}` : n;
    if (n.startsWith(".") || NOT_REWRITTEN.has(r) || NOT_REWRITTEN_NAMES.has(n)) continue;
    const st = lstat(join(kb, r));
    if (!st || st.isSymbolicLink()) continue;
    if (st.isDirectory()) textFiles(kb, r, out, depth + 1);
    else if (st.isFile() && TEXT_FILE.test(n) && st.size < 8 * 1024 * 1024) out.push(r);
  }
  return out;
}

/** Relative links of a Markdown file (`](../amp/README.md)`) that go into a renamed folder. */
function relativeLinks(text: string, file: string, moves: ReadonlyMap<string, string>): string {
  return text.replace(/(\]\(<?)((?![a-z][a-z0-9+.-]*:|#|\/)[^)>#?\s]+)/gi, (all, open: string, link: string) => {
    let plain = link;
    try {
      plain = decodeURI(link);
    } catch {
      /* not encoded */
    }
    const parts = posix.join(posix.dirname(file), plain).split("/");
    // The renamed folder the link goes through, and how many of the link's own last parts are below it.
    for (let n = parts.length; n > 0; n--) {
      const to = moves.get(parts.slice(0, n).join("/"));
      if (!to) continue;
      const own = link.split("/"), at = own.length - 1 - (parts.length - n);
      if (at < 0 || own[at] === ".." || own[at] === "." || !own[at]) return all;
      own[at] = cellFolderOf(own[at]!);
      return open + own.join("/");
    }
    return all;
  });
}

const cellFoldersStep: V6Step = {
  id: "cell-folders",
  decisions: ["Q0577", "Q0578"],
  plan(ctx) {
    const { kb } = ctx;
    const real = new Set(projectCellDirs(kb));
    for (const d of projectCellDirs(kb, { links: true })) if (!real.has(d) && !hasCellExt(d)) ctx.note(`${d}: reached through a symbolic link; left as it is`);
    const moves = new Map<string, string>();
    for (const from of cellFolders(kb)) {
      if (hasCellExt(from)) continue;
      const to = `${dirname(from)}/${cellFolderOf(basename(from))}`;
      if (lstat(join(kb, to))) {
        ctx.note(`${from}: left as it is, because ${to} is there already`);
        continue;
      }
      ctx.group(from);
      ctx.move(from, to);
      ctx.group(undefined);
      moves.set(from, to);
    }
    if (!moves.size) return;
    // What stays beside them: a mention of `amp 2` isn't one of `amp`.
    const stay = [...new Set([...moves.keys()].map((d) => dirname(d)))].flatMap((p) => entries(join(kb, p)).map((n) => `${p}/${n}`));
    for (const f of textFiles(kb)) {
      const t = readText(join(kb, f));
      if (t === undefined) continue;
      let n = t.includes("projects/") || t.includes("libraries/") ? rewritePaths(t, moves, undefined, stay) : t;
      if (/\.md$/i.test(f) && n.includes("](")) n = relativeLinks(n, f, moves);
      if (n === t) continue;
      let owner: string | undefined;
      for (let d = dirname(f); d !== "." && !owner; d = dirname(d)) if (moves.has(d)) owner = d;
      ctx.group(owner);
      ctx.write(`${V22_BACKUP}/${f}`, t, undefined);
      ctx.write(f, n, t);
      ctx.group(undefined);
    }
  },
};

/** A file of Qixi's own words, kept in the backup and written anew when it changes. */
function rewriteOwn(id: string, edits: (kb: string) => [rel: string, next: (text: string) => string][]): V6Step {
  return {
    id,
    decisions: ["Q0577", "Q0578"],
    plan(ctx) {
      for (const [rel, next] of edits(ctx.kb)) {
        const st = lstat(join(ctx.kb, rel)), t = st?.isFile() ? readText(join(ctx.kb, rel)) : undefined;
        if (t === undefined) continue;
        const n = next(t);
        if (n === t) continue;
        ctx.write(`${V22_BACKUP}/${id}/${rel}`, t, undefined);
        ctx.write(rel, n, t);
      }
    },
  };
}
// Only a file that has Qixi's marked part: one a person wrote whole is theirs.
const ownPart = (part: string) => (t: string) => (t.includes(ZHINU_PART_START) ? withZhinuPart(t, part) : t);
const ownershipStep = rewriteOwn("ownership", () => [[OWNERSHIP_PATH, withCellHomes]]);
const readmesStep = rewriteOwn("readmes", () => [["AGENTS.md", ownPart(KB_AGENTS_PART)], ["projects/README.md", ownPart(PROJECTS_README_V22)], ["libraries/README.md", withCellWords]]);

export const V22_STEPS: readonly V6Step[] = [cellFoldersStep, ownershipStep, readmesStep];

export interface KbV22Migration {
  already: boolean;
  from: number;
  to: number;
  steps: { id: string; moves: number; edits: number; notes: string[]; left: string[]; resumed?: boolean }[];
  /** The cell folders renamed (or that would be). */
  moved: V6Move[];
  rewritten: string[];
  notes: string[];
  left: string[];
  record?: string;
}

/** Bring a knowledge base to kbSchemaVersion 22 (see the top of this file). `dryRun`: the plan only. Tests: `_crashAfter` stops as a crash would. */
function migrateKbV22In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; _crashAfter?: number } = {}): KbV22Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH), cfg = readJson(cfgPath), from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV22Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [] };
  // Not a knowledge base, or one the earlier migrations haven't brought to 21 yet.
  if (!cfg || from < CELL_EXT_KB_VERSION - 1) return base;
  const recorded = Array.isArray(cfg.kbV22Steps) ? cfg.kbV22Steps.filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= CELL_EXT_KB_VERSION ? recorded ?? V22_STEPS.map((s) => s.id) : []);
  const todo = V22_STEPS.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v22"));
  if (from >= CELL_EXT_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString(), by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v22 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV22Migration = { already: false, from, to: Math.max(from, CELL_EXT_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [] };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v22");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits.filter((e) => !e.startsWith(`${V22_BACKUP}/`)));
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  invalidateCellIndex(kb);
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v22-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v22", decisions: ["Q0577", "Q0578"], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left }));
  const cur = readJson(cfgPath) ?? cfg;
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV22Steps: [...new Set([...had, ...todo.map((t) => t.id)])] }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV22(...a: Parameters<typeof migrateKbV22In>): ReturnType<typeof migrateKbV22In> {
  return inFolder(a[0], () => migrateKbV22In(...a));
}
