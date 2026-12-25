/**
 * The root layout migration (Zhinü D0459, D0460; kbSchemaVersion 2 → 3), once per knowledge base:
 *
 *  1. Migration backups at the top (`.qixi-before-projects/`, `.zhinu-before-kb/`, …) move under `_kb/backups/`.
 *  2. `units/` moves to `production/units/` (D0459); files that name `units/<serial>…` are rewritten (the unit
 *     records and logs, knowledge, `_kb/ownership.md`; designs, chats and history are left as written).
 *  3. Raw conversation kept in the knowledge base moves into `chat/` (D0460): `ink/` and `whiteboards/` at the top
 *     and in item folders (`projects/<p>/<item>/ink|whiteboards/`, Niulang's) go to `chat/ink/` and
 *     `chat/whiteboards/`. Each file already names its item (`item`), which is what a cell's lists filter on.
 *     A design's own whiteboards (`hardware/whiteboards/`, part of the saved design) and per-design chats stay for now.
 *  4. `libraries/`, `production/` and `chat/` get their READMEs when missing.
 *
 * Nothing is deleted: every file is moved (a rename), never copied and removed. A unit keeps its serial: when
 * `production/units/<serial>/` already exists (older code still writing `units/`), the old folder is merged in file by
 * file, and a file whose name is taken there stays where it is and is reported (`clashes`). Backups, ink and
 * whiteboards whose name is taken get " (2)", " (3)", … (their files name what they are), and the record says so.
 * The folder itself keeps its name and place: it is never moved (D0459).
 *
 * Crash-safe: the whole plan (moves, and each rewritten file's new text with a hash of its old one) is written to
 * `_kb/migrations/.root-layout-pending.json` before anything moves; a run that finds it finishes that plan (a move
 * already made, a text already written, is skipped; a file changed since is left alone and reported) and only then
 * plans anew. Texts and kb.json are written to a temporary file and renamed over. The record of every move goes to
 * `_kb/migrations/`. Idempotent: a knowledge base at kbSchemaVersion 3 with nothing left in the old places is left
 * alone; files that appear in an old place later (older code) are moved the same way. Symbolic links are never
 * followed. With `dryRun`, nothing is written and the plan is returned.
 */
import { createHash } from "node:crypto";
import { existsSync, inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join, posix } from "node:path";
import {
  addKeptKinds, BACKUPS_DIR, CELL_LAYOUT_KB_VERSION, CHAT_DIR, CHAT_INK_DIR, CHAT_README, CHAT_WHITEBOARDS_DIR, KB_CONFIG_PATH, LEGACY_UNITS_DIR, LIBRARIES_DIR, LIBRARIES_README, PRODUCTION_DIR,
  PRODUCTION_README, PROJECTS_DIR, rewriteUnitsPaths, ROOT_LAYOUT_KB_VERSION, UNITS_DIR,
} from "@zhinu/kb";

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const readJson = <T>(p: string): T | undefined => {
  try {
    return JSON.parse(readFileSync(p, "utf8")) as T;
  } catch {
    return undefined;
  }
};
/** A real folder (a symbolic link to one is not: links are never followed out of the knowledge base). */
const isDir = (p: string) => {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};
const entries = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};
const subdirs = (p: string) => entries(p).filter((n) => !n.startsWith(".") && !n.startsWith("_") && isDir(join(p, n)));

/** Top-level migration backups: hidden folders made by earlier migrations. */
const BACKUP_RE = /^\.(qixi|zhinu)-before-/;

export interface RootLayoutMove {
  from: string;
  to: string;
  /** Why the name changed ("taken"), when it did. */
  renamed?: string;
}

export interface RootLayoutMigration {
  /** Nothing to do. */
  already: boolean;
  from: number;
  to: number;
  moved: RootLayoutMove[];
  /** Files whose text named `units/…` (relative, as after the move). */
  rewritten: string[];
  /** READMEs and folders made. */
  made: string[];
  /** Files left in an old place because their name is taken at the new one (a unit's file), or changed since a plan was made. */
  clashes: string[];
  /** A plan an interrupted run left (`_kb/migrations/.root-layout-pending.json`) was finished first. */
  resumed?: boolean;
  /** The record under _kb/migrations/ (relative). */
  record?: string;
}

/** A free name at `dir/name`: the name, else "<stem> (2)<ext>", … */
function freeName(kb: string, dir: string, name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 && !isDir(join(kb, dir, name)) ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let n = name;
  for (let k = 2; existsSync(join(kb, dir, n)) || taken.has(`${dir}/${n}`); k++) n = `${stem} (${k})${ext}`;
  return n;
}

/** Text files the units rewrite may touch: unit records, knowledge, `_kb/*.md`, the top READMEs. Never designs, chats, history, the index. */
const REWRITE_EXT = /\.(json|jsonl|md|ya?ml|txt)$/i;
const SKIP_DIRS = new Set(["node_modules", "chat", "chats", "history", "hardware", "mechanical", "sheets", "whiteboards", "ink"]);
const SKIP_KB = new Set(["_kb/index", "_kb/migrations", "_kb/metrics", "_kb/trash", "_kb/backups"]);
function textFiles(kb: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const n of entries(join(kb, rel))) {
      if (n.startsWith(".")) continue;
      const r = rel ? `${rel}/${n}` : n;
      if (SKIP_KB.has(r)) continue;
      let st;
      try {
        st = lstatSync(join(kb, r));
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(n)) walk(r);
      } else if (REWRITE_EXT.test(n) && st.size <= 32 * 1024 * 1024) out.push(r);
    }
  };
  walk("");
  return out;
}

/**
 * Relative links in Markdown (`[x](../../units/7/record.md)`, `hint: ../units/7/record.md`) after files move: each
 * resolved from the file's old place; when the file or its target moved, rewritten relative to the new places.
 * Links that start with `/`, a scheme or `#`, and links that leave the knowledge base, are left alone.
 */
export function relinkMarkdown(text: string, oldFile: string, map: (rel: string) => string, others: (rest: string) => string = (x) => x): string {
  const newFile = map(oldFile);
  const fix = (raw: string): string => {
    if (!raw || /^([a-z][a-z0-9+.-]*:|\/|#)/i.test(raw)) return raw;
    const at = raw.search(/[#?]/);
    const path = at < 0 ? raw : raw.slice(0, at), rest = at < 0 ? "" : raw.slice(at);
    if (!path) return raw;
    const target = posix.normalize(posix.join(posix.dirname(oldFile), path));
    if (target.startsWith("..")) return raw;
    const moved = map(target);
    if (moved === target && newFile === oldFile) return raw;
    let rel = posix.relative(posix.dirname(newFile), moved) || ".";
    if (path.endsWith("/") && !rel.endsWith("/")) rel += "/";
    return `${rel}${rest}`;
  };
  // Links are relinked and set aside, `others` (the top-relative rewrite) runs on the rest, then they come back.
  const kept: string[] = [];
  const hold = (v: string) => `\u0000${kept.push(v) - 1}\u0000`;
  const held = text
    .replace(/(\]\()([^)\s"]+)/g, (_m, a: string, p: string) => `${a}${hold(fix(p))}`)
    .replace(/(\bhint:\s*)([^\s,}\]]+)/g, (_m, a: string, p: string) => `${a}${hold(fix(p))}`);
  return others(held).replace(/\u0000(\d+)\u0000/g, (_m, i: string) => kept[Number(i)]!);
}

/** Whether a JSON file is a kept ink or whiteboard file (D0226), not something else that happens to sit in such a folder. */
const isKept = (p: string, kind: "ink" | "whiteboard") => readJson<{ kind?: string }>(p)?.kind === kind;

/** Where an interrupted run's plan is (a dot-file: never indexed). */
export const ROOT_LAYOUT_PENDING = "_kb/migrations/.root-layout-pending.json";

const sha = (t: string) => createHash("sha256").update(t).digest("hex");
/** Is there anything (a file, a folder, a link) at `p`; links are not followed. */
const lexists = (p: string) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
/** Written whole or not at all: a temporary dot-file beside it, renamed over. */
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
/** Empty folders under (and including) `dir` go, deepest first; anything with a file in it stays. */
function pruneEmpty(dir: string) {
  if (!isDir(dir)) return;
  for (const n of entries(dir)) pruneEmpty(join(dir, n));
  if (!entries(dir).length) {
    try {
      rmdirSync(dir);
    } catch {
      /* stays */
    }
  }
}

/** One file's new text (relative to where it is after the moves), and a hash of the text it was planned from. */
interface PlannedEdit {
  rel: string;
  before: string;
  text: string;
}
interface Plan {
  kind: "root-layout-plan";
  from: number;
  to: number;
  at: string;
  by: string;
  moves: RootLayoutMove[];
  edits: PlannedEdit[];
  made: string[];
  clashes: string[];
}

/** Carries a plan out; every step may already have been done by an interrupted run, and is then skipped. */
function applyPlan(kb: string, plan: Plan, places: string[], crashAfter?: number): { record: string; clashes: string[] } {
  const clashes = [...plan.clashes];
  // Tests only: stop as a crash would, after this many moves and writes.
  let steps = 0;
  const step = () => {
    if (crashAfter !== undefined && steps++ >= crashAfter) throw new Error(`root layout migration cut short after ${crashAfter} step(s) (test)`);
  };
  // Moves (renames only: nothing is copied and removed, nothing deleted).
  for (const m of plan.moves) {
    const src = join(kb, m.from), dst = join(kb, m.to);
    if (!lexists(src)) continue; // moved already
    if (lexists(dst)) {
      clashes.push(m.from); // something took the name since the plan: the file stays where it is
      continue;
    }
    step();
    mkdirSync(dirname(dst), { recursive: true });
    renameSync(src, dst);
  }
  // Old folders left empty go; one with something we didn't move (a person's file, a clash) stays.
  pruneEmpty(join(kb, LEGACY_UNITS_DIR));
  for (const d of new Set(["ink", "whiteboards", ...places])) {
    if (isDir(join(kb, d)) && !entries(join(kb, d)).length) {
      try {
        rmdirSync(join(kb, d));
      } catch {
        /* stays */
      }
    }
  }
  for (const e of plan.edits) {
    let cur: string;
    try {
      cur = readFileSync(join(kb, e.rel), "utf8");
    } catch {
      continue; // gone since: nothing to rewrite
    }
    if (cur === e.text) continue; // written already
    if (sha(cur) !== e.before) {
      clashes.push(`${e.rel} (changed since the plan; not rewritten)`);
      continue;
    }
    step();
    writeAtomic(join(kb, e.rel), e.text);
  }
  step();
  for (const [p, text] of README_FILES) if (plan.made.includes(p) && !existsSync(join(kb, p))) writeAtomic(join(kb, p), text);
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<{ kbSchemaVersion?: number } & Record<string, unknown>>(cfgPath) ?? {};
  if (Number(cfg.kbSchemaVersion ?? 1) < plan.to) writeAtomic(cfgPath, json({ ...cfg, kbSchemaVersion: plan.to }));
  const record = `_kb/migrations/root-layout-${plan.at.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({
    kind: "migration", migration: "root-layout", decisions: ["D0459", "D0460"], from: plan.from, to: plan.to, at: plan.at, by: plan.by,
    moved: plan.moves, rewritten: plan.edits.map((e) => e.rel).sort(), made: plan.made, ...(clashes.length ? { clashes } : {}),
  }));
  try {
    unlinkSync(join(kb, ROOT_LAYOUT_PENDING));
  } catch {
    /* none */
  }
  return { record, clashes };
}

const README_FILES: [string, string][] = [
  [`${LIBRARIES_DIR}/README.md`, LIBRARIES_README],
  [`${PRODUCTION_DIR}/README.md`, PRODUCTION_README],
  [`${CHAT_DIR}/README.md`, CHAT_README],
];

/** The item folders' ink/ and whiteboards/ (Niulang's, before D0460). */
function itemPlaces(kb: string): { dir: string; kind: "ink" | "whiteboard"; into: string }[] {
  const places: { dir: string; kind: "ink" | "whiteboard"; into: string }[] = [
    { dir: "ink", kind: "ink", into: CHAT_INK_DIR },
    { dir: "whiteboards", kind: "whiteboard", into: CHAT_WHITEBOARDS_DIR },
  ];
  for (const p of subdirs(join(kb, PROJECTS_DIR)))
    for (const i of subdirs(join(kb, PROJECTS_DIR, p))) {
      places.push({ dir: `${PROJECTS_DIR}/${p}/${i}/ink`, kind: "ink", into: CHAT_INK_DIR });
      places.push({ dir: `${PROJECTS_DIR}/${p}/${i}/whiteboards`, kind: "whiteboard", into: CHAT_WHITEBOARDS_DIR });
    }
  return places;
}

function migrateRootLayoutIn(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; /** tests only */ _crashAfter?: number } = {}): RootLayoutMigration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<{ kbSchemaVersion?: number } & Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: RootLayoutMigration = { already: true, from, to: from, moved: [], rewritten: [], made: [], clashes: [] };
  // Not a knowledge base, or one not yet at projects (that migration runs first).
  if (!cfg || from < 2) return base;
  // From v6 (Qixi Q0005) units live with their cells and the shared production/ is gone: this layout's places
  // (production/README.md, production/units/) must not be made again on every start. v6's own steps read old places.
  if (from >= CELL_LAYOUT_KB_VERSION) return base;

  // 0. An interrupted run's plan is finished first (its moves and texts were planned from the old places).
  const pending = readJson<Plan>(join(kb, ROOT_LAYOUT_PENDING));
  if (pending?.kind === "root-layout-plan") {
    const report = (record?: string, clashes = pending.clashes): RootLayoutMigration => ({
      already: false, from: pending.from, to: pending.to, moved: pending.moves, rewritten: pending.edits.map((e) => e.rel).sort(), made: pending.made, clashes, resumed: true, ...(record ? { record } : {}),
    });
    if (opts.dryRun) return report();
    const done = applyPlan(kb, pending, itemPlaces(kb).map((p) => p.dir));
    if (lexists(join(kb, ROOT_LAYOUT_PENDING))) throw new Error(`Couldn't remove ${ROOT_LAYOUT_PENDING} after finishing it`);
    const next = migrateRootLayout(kb, { ...opts, _crashAfter: undefined }); // anything an old place gained since
    return next.already ? report(done.record, done.clashes) : { ...next, resumed: true, clashes: [...done.clashes, ...next.clashes] };
  }

  const to = Math.max(from, ROOT_LAYOUT_KB_VERSION);
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";

  // 1. The plan: what moves where (relative paths).
  const moves: RootLayoutMove[] = [];
  const clashes: string[] = [];
  const taken = new Set<string>();
  const plan = (fromRel: string, toDir: string, name: string) => {
    const n = freeName(kb, toDir, name, taken);
    taken.add(`${toDir}/${n}`);
    moves.push({ from: fromRel, to: `${toDir}/${n}`, ...(n !== name ? { renamed: "taken" } : {}) });
  };
  for (const n of entries(kb)) if (BACKUP_RE.test(n) && isDir(join(kb, n))) plan(n, BACKUPS_DIR, n.slice(1));
  // A unit keeps its serial: a folder already at production/units/ (older code still writing units/) is merged
  // file by file; a file whose name is taken there stays in units/ and is reported.
  const unitNames = entries(join(kb, LEGACY_UNITS_DIR));
  const planUnit = (fromRel: string, toRel: string) => {
    if (!lexists(join(kb, toRel)) && !taken.has(toRel)) {
      taken.add(toRel);
      moves.push({ from: fromRel, to: toRel });
    } else if (isDir(join(kb, fromRel)) && isDir(join(kb, toRel))) {
      for (const c of entries(join(kb, fromRel))) planUnit(`${fromRel}/${c}`, `${toRel}/${c}`);
    } else clashes.push(fromRel);
  };
  for (const n of unitNames) planUnit(`${LEGACY_UNITS_DIR}/${n}`, `${UNITS_DIR}/${n}`);
  // Raw conversation (D0460): the top's ink/ and whiteboards/, and each item folder's.
  const places = itemPlaces(kb);
  for (const pl of places)
    for (const n of entries(join(kb, pl.dir)))
      if (n.endsWith(".json") && !lstatSync(join(kb, pl.dir, n)).isSymbolicLink() && isKept(join(kb, pl.dir, n), pl.kind)) plan(`${pl.dir}/${n}`, pl.into, n);

  // The units whose paths change: any with something moved (a serial whose every file clashed keeps its old paths).
  const movedUnits = unitNames.filter((n) => moves.some((m) => m.from === `${LEGACY_UNITS_DIR}/${n}` || m.from.startsWith(`${LEGACY_UNITS_DIR}/${n}/`)));
  const made = README_FILES.filter(([p]) => !existsSync(join(kb, p))).map(([p]) => p);
  if (from >= ROOT_LAYOUT_KB_VERSION && !moves.length && !made.length) return { ...base, clashes };

  // 2. Which files name units/<serial>… (read before anything moves; given as they will be after the move).
  const after = (rel: string) => {
    const m = moves.find((x) => rel === x.from || rel.startsWith(`${x.from}/`));
    return m ? `${m.to}${rel.slice(m.from.length)}` : rel;
  };
  const edits: PlannedEdit[] = [];
  if (movedUnits.length || from < ROOT_LAYOUT_KB_VERSION) {
    const units = (t: string) => rewriteUnitsPaths(t, movedUnits);
    for (const rel of textFiles(kb)) {
      let text: string;
      try {
        text = readFileSync(join(kb, rel), "utf8");
      } catch {
        continue;
      }
      // Paths from the top (`units/7/…` in front matter, logs); in Markdown, links and hints are relative to the file.
      // The ownership rules' homes (`units/*`, `units/**`) are rewritten whatever is in units/ now.
      const next = rel === "_kb/ownership.md" ? addKeptKinds(rewriteUnitsPaths(text)) : rel.endsWith(".md") ? relinkMarkdown(text, rel, after, units) : units(text);
      if (next !== text) edits.push({ rel: after(rel), before: sha(text), text: next });
    }
  }
  const report: RootLayoutMigration = { already: false, from, to, moved: moves, rewritten: edits.map((e) => e.rel).sort(), made, clashes };
  if (opts.dryRun) return report;

  // 3. The plan is written down before anything moves, so a run that is cut short can be finished by the next.
  const p: Plan = { kind: "root-layout-plan", from, to, at: now, by, moves, edits, made, clashes };
  writeAtomic(join(kb, ROOT_LAYOUT_PENDING), json(p));
  const done = applyPlan(kb, p, places.map((x) => x.dir), opts._crashAfter);
  return { ...report, clashes: done.clashes, record: done.record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateRootLayout(...a: Parameters<typeof migrateRootLayoutIn>): ReturnType<typeof migrateRootLayoutIn> {
  return inFolder(a[0], () => migrateRootLayoutIn(...a));
}
