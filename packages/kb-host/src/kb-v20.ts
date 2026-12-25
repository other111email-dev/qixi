/**
 * Batch 38 b7's migration (kbSchemaVersion → 20; Qixi Q0042, amends Q0037): the knowledge folder by kind.
 *
 * Ben, 2026-12-15: "yes, add b6 and b7 that way" (split by kind only; nothing ever moves between files); "i believe
 * each view has a history folder ... shouldn't it also have history tracked? ... model it after wikipedia"; "do we even
 * need expected.jsonl if can just lookup real sim results?". For every knowledge folder in the knowledge base (a cell's,
 * project and library cells alike; a project's, a unit's, the knowledge base's own `knowledge/`):
 *
 *   - "knowledge-by-kind": its `knowledge.jsonl` split into one file per kind (@zhinu/kb knowledge-files.ts's table),
 *     ids kept; each `expected` record becomes a `probe` keeping its quantity, unit, condition and source run, its
 *     copied number dropped (the drop logged in the migration record; the old file in the backups) unless a person
 *     entered it; the old file moved to `_kb/local/backups/kb-v20/`. Then the folder's own history,
 *     `knowledge/history/YYYY-MM.jsonl`: each record's current text as its first version (where the history has no line
 *     for it yet), and, for a cell, the knowledge lines of its views' histories (the schematic's "wrote power chain …",
 *     "recorded 24 facts …") copied in (kept in the view's file too, nothing deleted);
 *   - "ownership-homes": `_kb/ownership.md`'s homes naming `knowledge/knowledge.jsonl` name `knowledge/roles.jsonl`
 *     (the interface rule: an interface is in roles.jsonl now), `probe` beside `expected` in a rule's kinds;
 *   - "gitattributes": the knowledge files' `merge=qixi` lines added to the knowledge base's `.gitattributes`.
 *
 * Each folder is one all-or-nothing group (cell-layout.ts `runKbStep`, crash-safe, tag "v20"). A symbolic link is never
 * read, followed or written through (noted and left). Idempotent: a second run finds no `knowledge.jsonl`, no
 * `expected` record and every record already in the history.
 */
import { createHash } from "node:crypto";
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import {
  appendHistoryMany, expectedToProbe, historyMonthFile, historySecond, historyTime, readKnowledgeFile, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, KNOWLEDGE_BY_KIND_KB_VERSION, KNOWLEDGE_FILES, KNOWLEDGE_HISTORY_DIR, knowledgeFileOf, knowledgeHistoryEntry,
  knowledgeLayoutFindings, JSONL_KB_VERSION, LEGACY_KNOWLEDGE_FILE, mergeGitattributes, readHistory, readKnowledgeTexts, splitKnowledge, type KnowledgeChange, type KnowledgeNode, type ProbeSource,
} from "@zhinu/kb";
import { kbStepPending, runKbStep, type StepContext, type V6Move, type V6Step } from "./cell-layout.ts";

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
const readJson = <T>(p: string): T | undefined => {
  const t = readText(p);
  if (t === undefined) return undefined;
  try {
    return JSON.parse(t) as T;
  } catch {
    return undefined;
  }
};
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
const entries = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};
const isLink = (p: string) => !!lstat(p)?.isSymbolicLink();
const isDir = (p: string) => {
  const st = lstat(p);
  return !!st && !st.isSymbolicLink() && st.isDirectory();
};
const isFile = (p: string) => {
  const st = lstat(p);
  return !!st && !st.isSymbolicLink() && st.isFile();
};

export type V20Step = V6Step;

/** Where the split files' sources go (nothing is deleted). */
export const V20_BACKUP = `${KB_BACKUPS_DIR}/kb-v20`;

/** Folders never looked into for knowledge folders: personal, this machine's, rebuilt, append-only, the trash. */
const SKIP = new Set([".git", "node_modules", "chat", "derived", "history", ".trash", "trash"]);

/** Every `knowledge/` folder in the knowledge base (relative), links noted and never followed. */
export function knowledgeFolders(kb: string, links: string[] = []): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const n of entries(rel ? join(kb, rel) : kb)) {
      const r = rel ? `${rel}/${n}` : n;
      if (r === "_kb/local" || r === "_kb" || n.startsWith(".") || SKIP.has(n)) continue;
      const abs = join(kb, r);
      if (isLink(abs)) {
        if (n === "knowledge") links.push(r);
        continue;
      }
      if (!isDir(abs)) continue;
      if (n === "knowledge") out.push(r);
      // A knowledge folder's own subfolders (decisions, sim, debug) aren't knowledge folders, but a folder may hold one.
      walk(r);
    }
  };
  walk("");
  return out;
}

/** A deterministic history id for a migrated line (`<second>-<4 base-36>` from a hash), free in `taken`. */
function migratedId(at: string, key: string, taken: Set<string>): string {
  const sec = historySecond(at);
  for (let k = 0; ; k++) {
    const h = createHash("sha256").update(`${key}#${k}`).digest();
    let r = "";
    for (let i = 0; i < 4; i++) r += "0123456789abcdefghijklmnopqrstuvwxyz"[h[i]! % 36];
    const id = `${sec}-${r}`;
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
}

/**
 * A view's history change that is about knowledge (the schematic session's knowledge commands, @zhinu/core history.ts
 * `describe`): by its words, as the line names no record. FITTED from the words those commands write (history.ts);
 * a line kept by mistake is only copied (the view's file keeps it), never moved.
 */
export const KNOWLEDGE_CHANGE_WORDS = /^(recorded (a|an|\d+) |recorded that |removed fact |(re)?wrote (\w+ )?chain |removed chain |made a walkthrough playing chain |synced \d+ FMEA row|wrote FMEA row |noted FMEA row |marked knowledge |grouped |created group |put group |took group |removed knowledge group |created walkthrough |removed walkthrough |corrected the answer |retired a corrected answer |(wrote|changed) answer template |wrote the \w+ words of answer template |verified |disputed |acknowledged |restored [\w-]+ \S+ to an earlier version)/;

/** What one folder's split did (the record). */
export interface FolderSplit {
  folder: string;
  /** Records per file after. */
  files: Record<string, number>;
  /** Records per kind before (the old file's and any by-kind file's). */
  kinds: Record<string, number>;
  /** `expected` → `probe`: id, the source found (or none: Missing), what number was dropped. */
  probes: { id: string; source?: ProbeSource; dropped?: Record<string, unknown> }[];
  /** First versions written to the folder's history, and view history lines copied in. */
  history: { versions: number; copied: number };
}

/** Q0042: each knowledge folder split by kind, expected → probe, its history (see the top of the file). */
export function knowledgeByKindStep(report: FolderSplit[] = []): V20Step {
  return {
    id: "knowledge-by-kind",
    decisions: ["Q0042", "Q0037", "Q0012"],
    plan(ctx: StepContext) {
      const backups = lstat(join(ctx.kb, V20_BACKUP)) ? `${V20_BACKUP}-${ctx.now.replace(/[:.]/g, "-")}` : V20_BACKUP;
      const links: string[] = [];
      for (const folder of knowledgeFolders(ctx.kb, links)) {
        const abs = join(ctx.kb, folder);
        // The files (a link: the folder left as it is, said).
        const linked = [LEGACY_KNOWLEDGE_FILE, ...KNOWLEDGE_FILES, KNOWLEDGE_HISTORY_DIR].filter((f) => isLink(join(abs, f)));
        if (linked.length) {
          ctx.note(`${folder}: ${linked.join(", ")} is a symbolic link; the folder is left as it is`);
          continue;
        }
        const texts: Record<string, string | undefined> = {};
        for (const f of [LEGACY_KNOWLEDGE_FILE, ...KNOWLEDGE_FILES]) if (isFile(join(abs, f))) texts[f] = readText(join(abs, f));
        if (!Object.keys(texts).length) continue;
        let read: ReturnType<typeof readKnowledgeTexts>;
        try {
          read = readKnowledgeTexts(texts, { fill: false, conflicts: true });
        } catch (e) {
          // Never half a folder: a file this version can't read keeps the whole folder as it is (said, and in `kb check`).
          ctx.note(`${folder}: can't be read (${(e as Error).message}); left as it is`);
          continue;
        }
        const split: FolderSplit = { folder, files: {}, kinds: {}, probes: [], history: { versions: 0, copied: 0 } };
        // One id in two files with different text (a hand edit, a copy): one copy is kept (readKnowledgeTexts' rule),
        // the other only in the backups. Said by id, so nobody has to find it there (fixK7).
        if (Object.keys(texts).length > 1) {
          const seen = new Map<string, { file: string; text: string }>();
          for (const [f, t] of Object.entries(texts)) {
            for (const n of readKnowledgeFile(t ?? "", { fill: false, conflicts: true }).nodes) {
              const s = JSON.stringify(n), had = seen.get(n.id);
              if (had && had.text !== s) ctx.note(`${folder}: record ${n.id} is in ${had.file} and ${f} with different text; the copy in ${read.fileOf.get(n.id)} is kept, the other stays in ${backups}/${folder}/`);
              else if (!had) seen.set(n.id, { file: f, text: s });
            }
          }
        }
        for (const n of read.nodes) split.kinds[n.kind] = (split.kinds[n.kind] ?? 0) + 1;
        const nodes: KnowledgeNode[] = read.nodes.map((n) => {
          const r = expectedToProbe(n);
          if (n.kind === "expected") split.probes.push({ id: n.id, ...(r.source ? { source: r.source } : {}), ...(r.dropped ? { dropped: r.dropped } : {}) });
          return r.node;
        });
        const { kind: _k, schemaVersion: _v, ...header } = read.header;
        const parts = splitKnowledge(nodes, header);
        const fileChanges = KNOWLEDGE_FILES.filter((f) => parts[f] !== texts[f]);
        // History: what the folder's history doesn't have yet.
        const histDir = `${folder}/${KNOWLEDGE_HISTORY_DIR}`;
        const months = new Map<string, string | undefined>();
        for (const m of entries(join(ctx.kb, histDir))) if (/^\d{4}-\d{2}\.jsonl$/.test(m) && isFile(join(ctx.kb, histDir, m))) months.set(m, readText(join(ctx.kb, histDir, m)));
        const have = readHistory([...months.values()].map((t) => t ?? "")).entries;
        const taken = new Set(have.map((e) => e.id));
        const logged = new Set(have.map((e) => (typeof e.record === "string" ? e.record : undefined)).filter((x): x is string => !!x));
        const add = new Map<string, Record<string, unknown>[]>();
        const push = (at: string, e: Record<string, unknown>) => {
          const f = historyMonthFile(at);
          (add.get(f) ?? add.set(f, []).get(f)!).push(e);
        };
        for (const n of nodes) {
          if (n.kind === "conflict" || logged.has(n.id)) continue;
          const p = (n.prov ?? {}) as { by?: unknown; at?: unknown; why?: unknown; model?: unknown; for?: unknown };
          // A time a month file can be named by (fixK7: Date.parse took year 275760, whose month file no reader lists).
          const at = historyTime(p.at) ?? ctx.now;
          const c: KnowledgeChange = { record: n.id, recordKind: n.kind, change: "written", by: typeof p.by === "string" ? p.by : "unknown", ...(typeof p.model === "string" ? { model: p.model } : {}), ...(typeof p.for === "string" ? { for: p.for } : {}), at, why: typeof p.why === "string" ? p.why : "the record as it was when the knowledge folder was split by kind (kbSchemaVersion 20): its first version in this history", after: n, file: knowledgeFileOf(n.kind) };
          push(at, { ...knowledgeHistoryEntry(c), id: migratedId(at, `version:${n.id}`, taken), migrated: "kb-v20" });
          split.history.versions++;
        }
        // A cell's views' history lines about knowledge, copied in (kept where they are).
        const cell = dirname(folder);
        if (cell !== "." && isDir(join(ctx.kb, cell, "views"))) {
          for (const v of entries(join(ctx.kb, cell, "views"))) {
            const vh = `${cell}/views/${v}/history`;
            if (isLink(join(ctx.kb, cell, "views", v)) || isLink(join(ctx.kb, vh)) || !isDir(join(ctx.kb, vh))) continue;
            for (const m of entries(join(ctx.kb, vh))) {
              if (!/^\d{4}-\d{2}\.jsonl$/.test(m) || !isFile(join(ctx.kb, vh, m))) continue;
              for (const e of readHistory([readText(join(ctx.kb, vh, m)) ?? ""]).entries) {
                const ch = Array.isArray(e.changes) ? (e.changes as { text?: unknown }[]) : [];
                const mine = ch.filter((c) => typeof c?.text === "string" && KNOWLEDGE_CHANGE_WORDS.test(c.text));
                if (!mine.length) continue;
                const id = `${e.id}~${v}`;
                if (taken.has(id)) continue;
                taken.add(id);
                // fixK7: a line whose id isn't a time either (a hand-edited or crafted view history) threw in
                // historySecond and stopped the whole migration at server start; it is copied dated now instead.
                const at = historyTime(e.at) ?? historyTime(e.id.slice(0, 20)) ?? ctx.now;
                push(at, { id, at, by: e.by, ...(e.why ? { why: e.why } : {}), changes: mine, from: `${vh}/${m}#${e.id}`, migrated: "kb-v20" });
                split.history.copied++;
              }
            }
          }
        }
        if (!fileChanges.length && texts[LEGACY_KNOWLEDGE_FILE] === undefined && !add.size) continue;
        ctx.group(`knowledge ${folder}`);
        // Backups first: every file this rewrites, as it was.
        for (const f of KNOWLEDGE_FILES) if (texts[f] !== undefined && fileChanges.includes(f)) ctx.write(`${backups}/${folder}/${f}`, texts[f]!, undefined);
        for (const f of fileChanges) {
          if (parts[f] !== undefined) ctx.write(`${folder}/${f}`, parts[f]!, texts[f]);
          else ctx.move(`${folder}/${f}`, `${backups}/${folder}/${f}.emptied`);
        }
        if (texts[LEGACY_KNOWLEDGE_FILE] !== undefined) ctx.move(`${folder}/${LEGACY_KNOWLEDGE_FILE}`, `${backups}/${folder}/${LEGACY_KNOWLEDGE_FILE}`);
        for (const [m, lines] of add) {
          const was = months.get(m);
          const text = appendHistoryMany(was, lines.sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1)).map((l) => ({ entry: l as never, at: String(l.at) }))).text;
          ctx.write(`${histDir}/${m}`, text, was);
        }
        ctx.group(undefined);
        for (const f of KNOWLEDGE_FILES) if (parts[f] !== undefined) split.files[f] = (parts[f]!.match(/\n/g)?.length ?? 1) - 1;
        const dropped = split.probes.filter((p) => p.dropped).length, missing = split.probes.filter((p) => !p.source).length;
        ctx.note(`${folder}: ${read.nodes.length} record(s) into ${Object.keys(split.files).length} file(s)${split.probes.length ? `, ${split.probes.length} expected → probe (${dropped} copied number(s) dropped, ${missing} with no source: Missing)` : ""}${split.history.versions ? `, ${split.history.versions} first version(s)` : ""}${split.history.copied ? `, ${split.history.copied} view history line(s) copied` : ""}`);
        report.push(split);
      }
      for (const l of links) ctx.note(`${l} is a symbolic link; left where it is`);
    },
  };
}

/** `_kb/ownership.md`: the knowledge homes by kind (Q0042). Only the home paths and the kinds list change. */
export function ownershipKnowledgeStep(): V20Step {
  return {
    id: "ownership-homes",
    decisions: ["Q0042", "D0111"],
    plan(ctx: StepContext) {
      const rel = "_kb/ownership.md";
      if (isLink(join(ctx.kb, "_kb")) || isLink(join(ctx.kb, rel)) || !isFile(join(ctx.kb, rel))) return;
      const text = readText(join(ctx.kb, rel))!;
      const out = text
        .split("\n")
        .map((l) => {
          let x = l;
          if (/^\s*home:/.test(x)) x = x.replace(/knowledge\/knowledge\.jsonl/g, "knowledge/roles.jsonl");
          if (/^\s*-?\s*kinds:\s*\[/.test(x) && /\bexpected\b/.test(x) && !/\bprobe\b/.test(x)) x = x.replace(/\bexpected\b/, "expected, probe");
          return x;
        })
        .join("\n");
      if (out === text) return;
      ctx.group("ownership");
      ctx.write(`${V20_BACKUP}-ownership/${rel}`, text, undefined);
      ctx.write(rel, out, text);
      ctx.group(undefined);
      ctx.note(`${rel}: knowledge homes by kind (knowledge/knowledge.jsonl → knowledge/roles.jsonl), probe beside expected`);
    },
  };
}

/** `.gitattributes`: the knowledge files' merge lines (Q0011's lines, Q0042's added). Never removes the person's. */
export function gitattributesV20Step(): V20Step {
  return {
    id: "gitattributes",
    decisions: ["Q0042", "Q0011"],
    plan(ctx: StepContext) {
      const rel = ".gitattributes";
      if (isLink(join(ctx.kb, rel))) {
        ctx.note(`${rel} is a symbolic link; left as it is`);
        return;
      }
      const was = isFile(join(ctx.kb, rel)) ? readText(join(ctx.kb, rel)) : undefined;
      if (was === undefined) return; // a knowledge base without one gets it from `zhinu kb git-setup`
      const out = mergeGitattributes(was);
      if (out !== was) ctx.write(rel, out, was);
    },
  };
}

export interface KbV20Migration {
  already: boolean;
  from: number;
  to: number;
  steps: { id: string; moves: number; edits: number; notes: string[]; left: string[]; resumed?: boolean }[];
  moved: V6Move[];
  rewritten: string[];
  notes: string[];
  left: string[];
  folders: FolderSplit[];
  record?: string;
}

/**
 * Bring a knowledge base to kbSchemaVersion 20 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV20In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; _crashAfter?: number } = {}): KbV20Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV20Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [], folders: [] };
  // Not a knowledge base, or one before knowledge.jsonl (Q0012, v7: that migration runs first).
  if (!cfg || from < JSONL_KB_VERSION) return base;
  const folders: FolderSplit[] = [];
  const all = [knowledgeByKindStep(folders), ownershipKnowledgeStep(), gitattributesV20Step()];
  const recorded = Array.isArray(cfg.kbV20Steps) ? (cfg.kbV20Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= KNOWLEDGE_BY_KIND_KB_VERSION ? recorded ?? all.map((s) => s.id) : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v20"));
  if (from >= KNOWLEDGE_BY_KIND_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v20 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV20Migration = { already: false, from, to: Math.max(from, KNOWLEDGE_BY_KIND_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [], folders };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v20");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v20-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v20", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left, folders }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV20Steps: steps }));
  return { ...out, record };
}

/** `zhinu kb check`'s findings for every knowledge folder (Q0042): a leftover knowledge.jsonl, a record in the wrong file, a file past ~1,000 records. */
export function knowledgeKindFindings(kb: string): ReturnType<typeof knowledgeLayoutFindings> {
  const cfg = readJson<{ kbSchemaVersion?: unknown }>(join(kb, KB_CONFIG_PATH));
  if (Number(cfg?.kbSchemaVersion ?? 1) < KNOWLEDGE_BY_KIND_KB_VERSION) return [];
  const out: ReturnType<typeof knowledgeLayoutFindings> = [];
  for (const folder of knowledgeFolders(kb)) {
    const texts: Record<string, string | undefined> = {};
    for (const f of [LEGACY_KNOWLEDGE_FILE, ...KNOWLEDGE_FILES]) if (isFile(join(kb, folder, f))) texts[f] = readText(join(kb, folder, f));
    if (Object.keys(texts).length) out.push(...knowledgeLayoutFindings(folder, texts));
  }
  return out;
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV20(...a: Parameters<typeof migrateKbV20In>): ReturnType<typeof migrateKbV20In> {
  return inFolder(a[0], () => migrateKbV20In(...a));
}
