/**
 * Batch 37 H1's migration (kbSchemaVersion → 19; Qixi Q0037): one knowledge home per cell.
 *
 * Ben, 2026-12-14: "We have so many knowledge folders across levels, it'd better be consistenr"; "i thought there's no
 * derived folder directly under cell folder? i thought each view has derived folder?". So, for every cell (project and
 * library cells, `projects/<p>/<cell>/`, `libraries/<lib>/<cell>/`):
 *
 *   - each `views/<view>/knowledge/knowledge.jsonl` merges into the cell's `knowledge/knowledge.jsonl`: ids kept; a
 *     node whose id the cell (or an earlier view) already has with other content is renamed `<id>~<view>` and logged
 *     (the same node twice is kept once); a layout view's kept measurement gains `view: "layout"` (Niulang keeps its
 *     own 3D measurements in the same file now); the view's file goes to the backups;
 *   - every other file under `views/<view>/knowledge/` (decisions, long prose, `sim/`, `debug/`, …) moves to the same
 *     place under the cell's `knowledge/` (a name already taken there with other bytes: ` (from <view>)` before the
 *     extension, logged; the same bytes: the view's copy goes to the backups); a view's `knowledge/derived/` to the
 *     cell's `knowledge/derived/`;
 *   - a `derived/` directly under the cell (Q0008 allowed one; amended) moves to `knowledge/derived/` (a cache, Q0037:
 *     a name already there sends the old one to the backups instead).
 *
 * Backups first: the cell's knowledge.jsonl as it was and every view file merged go under
 * `_kb/local/backups/kb-v19/` (a folder already there from an earlier run: this run's gets its own name by time). Each
 * cell is one all-or-nothing group (cell-layout.ts `runKbStep`, crash-safe, tag "v19"). A symbolic link is never read,
 * followed or moved (noted and left). Idempotent: a second run finds no view knowledge and no cell `derived/`.
 *
 * Numbered 19 after X1's kbSchemaVersion 18 (batch 37 chain A). Its step is separate (`kbV19Steps` in `kb.json`) and
 * needs only a knowledge base at 7 or later (knowledge.jsonl, Q0012), so it also runs on one at 17 when X1's step isn't
 * there (X1's `if (version < 18)` runs before it in the server's start-up list).
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, extname, join } from "node:path";
import { DERIVED_DIR, jsonEqual, JSONL_KB_VERSION, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_MIGRATIONS_DIR, KNOWLEDGE_DIR, KNOWLEDGE_FILE, LIBRARIES_DIR, ONE_KNOWLEDGE_HOME_KB_VERSION, PROJECTS_DIR, readKnowledgeFile, VIEWS_DIR, writeKnowledgeFile, type KnowledgeNode } from "@zhinu/kb";
import { foldFaultNote } from "@zhinu/core";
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

export type V19Step = V6Step;

/** Where the merged and replaced files go (nothing is deleted). */
export const V19_BACKUP = `${KB_BACKUPS_DIR}/kb-v19`;

/** Every cell folder (relative): `projects/<p>/<cell>` and `libraries/<lib>/<cell>` with a README or a `views/` folder. */
export function knowledgeCellFolders(kb: string): string[] {
  const out: string[] = [];
  for (const top of [PROJECTS_DIR, LIBRARIES_DIR]) {
    if (!isDir(join(kb, top))) continue;
    for (const g of entries(join(kb, top))) {
      if (g.startsWith(".") || !isDir(join(kb, top, g))) continue;
      for (const c of entries(join(kb, top, g))) {
        const rel = `${top}/${g}/${c}`;
        if (c.startsWith(".") || !isDir(join(kb, rel))) continue;
        if (isFile(join(kb, rel, "README.md")) || isDir(join(kb, rel, VIEWS_DIR))) out.push(rel);
      }
    }
  }
  return out;
}

/** Every regular file under a folder (relative to it), sorted; links noted, never followed. */
function filesUnder(kb: string, rel: string, links: string[]): string[] {
  const out: string[] = [];
  const walk = (r: string) => {
    for (const n of entries(join(kb, rel, r))) {
      const sub = r ? `${r}/${n}` : n;
      const abs = join(kb, rel, sub);
      if (isLink(abs)) links.push(`${rel}/${sub}`);
      else if (isDir(abs)) walk(sub);
      else if (isFile(abs)) out.push(sub);
    }
  };
  walk("");
  return out;
}

/**
 * Whether a folder between the cell and `rel` (inside the cell, `rel` itself included) is a symbolic link: a move or
 * write there would land wherever the link points, maybe outside the knowledge base (a crafted or cloned one: fixE,
 * batch 37). Such a file is left where it is and noted.
 */
function linkOnTheWay(kb: string, cell: string, rel: string): boolean {
  const parts = rel.slice(cell.length + 1).split("/");
  for (let i = 1; i <= parts.length; i++) if (isLink(join(kb, cell, ...parts.slice(0, i)))) return true;
  return false;
}

/** `name.ext` → `name (from layout).ext`, the first one free. */
function freeName(kb: string, ctx: StepContext, rel: string, view: string): string {
  const ext = extname(rel), stem = rel.slice(0, rel.length - ext.length);
  for (let k = 1; ; k++) {
    const t = `${stem} (from ${view}${k > 1 ? ` ${k}` : ""})${ext}`;
    if (!lstat(join(kb, t)) && !ctx.planned(t)) return t;
  }
}

/** What one cell's merge did (the record). */
export interface CellMerge {
  cell: string;
  /** Nodes merged into the cell's knowledge.jsonl, by view. */
  nodes: Record<string, number>;
  /** `<old id> → <new id> (<view>)` for ids the cell already had with other content. */
  renamed: string[];
  /** Other files moved: `from → to`. */
  files: string[];
}

/** Q0037: each cell's view knowledge into the cell's one knowledge home (see the top of the file). */
export function oneKnowledgeHomeStep(report: CellMerge[] = []): V19Step {
  return {
    id: "one-knowledge-home",
    decisions: ["Q0037", "Q0012", "Q0008"],
    plan(ctx: StepContext) {
      const backups = lstat(join(ctx.kb, V19_BACKUP)) ? `${V19_BACKUP}-${ctx.now.replace(/[:.]/g, "-")}` : V19_BACKUP;
      for (const cell of knowledgeCellFolders(ctx.kb)) {
        const links: string[] = [];
        const kdir = `${cell}/${KNOWLEDGE_DIR}`;
        const kfile = `${kdir}/${KNOWLEDGE_FILE}`;
        if (isLink(join(ctx.kb, kdir)) || isLink(join(ctx.kb, kfile))) {
          ctx.note(`${kdir} is a symbolic link; ${cell} left as it is`);
          continue;
        }
        // The views with a knowledge/ folder (a link: noted, left).
        const views: string[] = [];
        for (const v of entries(join(ctx.kb, cell, VIEWS_DIR))) {
          const vk = `${cell}/${VIEWS_DIR}/${v}/${KNOWLEDGE_DIR}`;
          if (isLink(join(ctx.kb, cell, VIEWS_DIR, v)) || isLink(join(ctx.kb, vk))) {
            if (lstat(join(ctx.kb, vk)) || isLink(join(ctx.kb, cell, VIEWS_DIR, v))) ctx.note(`${vk} (or its view) is a symbolic link; left where it is`);
            continue;
          }
          if (isDir(join(ctx.kb, vk))) views.push(v);
        }
        const cellDerived = `${cell}/${DERIVED_DIR}`;
        const hasDerived = isDir(join(ctx.kb, cellDerived));
        if (isLink(join(ctx.kb, cellDerived))) ctx.note(`${cellDerived} is a symbolic link; left where it is`);
        if (!views.length && !hasDerived) continue;

        const merge: CellMerge = { cell, nodes: {}, renamed: [], files: [] };
        ctx.group(`cell ${cell}`);
        // 1. The knowledge.jsonl files, merged by id.
        const cellText = isFile(join(ctx.kb, kfile)) ? readText(join(ctx.kb, kfile)) : undefined;
        let cellFile: ReturnType<typeof readKnowledgeFile> | undefined;
        try {
          cellFile = cellText !== undefined ? readKnowledgeFile(cellText, { fill: false, conflicts: true }) : undefined;
        } catch (e) {
          ctx.note(`${kfile} can't be read (${(e as Error).message}); ${cell} left as it is`);
          ctx.group(undefined);
          continue;
        }
        const byId = new Map<string, KnowledgeNode>((cellFile?.nodes ?? []).map((n) => [n.id, n]));
        const { kind: _k, schemaVersion: _v, ...headerRest } = cellFile?.header ?? {};
        let mergedAny = false;
        const unreadable: string[] = [];
        const viewFiles: { view: string; rel: string; nodes: KnowledgeNode[] }[] = [];
        for (const v of views) {
          const rel = `${cell}/${VIEWS_DIR}/${v}/${KNOWLEDGE_DIR}/${KNOWLEDGE_FILE}`;
          if (isLink(join(ctx.kb, rel)) || !isFile(join(ctx.kb, rel))) continue;
          try {
            viewFiles.push({ view: v, rel, nodes: readKnowledgeFile(readText(join(ctx.kb, rel)) ?? "", { fill: false, conflicts: true }).nodes });
          } catch (e) {
            unreadable.push(`${rel} (${(e as Error).message})`);
          }
        }
        if (unreadable.length) {
          // Never half a cell: a file this version can't read keeps the whole cell as it is (said, and in `kb check`).
          ctx.note(`${cell}: ${unreadable.join(", ")} can't be read; the cell is left as it is`);
          ctx.group(undefined);
          continue;
        }
        for (const f of viewFiles) {
          let n = 0;
          for (const node0 of f.nodes) {
            let node = node0;
            // Layout measurements share the kind with Niulang's 3D ones in the one file: say whose they are.
            if (f.view === "layout" && node.kind === "measurement" && (node as Record<string, unknown>).view === undefined) node = { ...node, view: "layout" } as KnowledgeNode;
            const had = byId.get(node.id);
            if (had && jsonEqual(had, node)) continue;
            if (had) {
              let id = `${node.id}~${f.view}`;
              for (let k = 2; byId.has(id); k++) id = `${node.id}~${f.view}-${k}`;
              merge.renamed.push(`${node.id} → ${id} (${f.view})`);
              ctx.note(`${cell}: ${f.view}'s node ${node.id} clashes with another of the same id; kept as ${id}`);
              node = { ...node, id };
            }
            byId.set(node.id, node);
            n++;
          }
          merge.nodes[f.view] = n;
          mergedAny = true;
          ctx.move(f.rel, `${backups}/${f.rel}`);
        }
        if (mergedAny) {
          if (cellText !== undefined) ctx.write(`${backups}/${kfile}`, cellText, undefined);
          const text = writeKnowledgeFile([...byId.values()], headerRest);
          if (text !== cellText) ctx.write(kfile, text, cellText);
        }
        // 2. Every other file of a view's knowledge/ (its derived/ to the cell's knowledge/derived/).
        for (const v of views) {
          const vk = `${cell}/${VIEWS_DIR}/${v}/${KNOWLEDGE_DIR}`;
          for (const f of filesUnder(ctx.kb, vk, links)) {
            if (f === KNOWLEDGE_FILE) continue;
            const from = `${vk}/${f}`;
            let to = `${kdir}/${f}`;
            const there = lstat(join(ctx.kb, to)) || ctx.planned(to);
            if (there) {
              const same = !ctx.planned(to) && readText(join(ctx.kb, to)) === readText(join(ctx.kb, from));
              if (same) {
                ctx.move(from, `${backups}/${from}`);
                continue;
              }
              to = freeName(ctx.kb, ctx, to, v);
              ctx.note(`${cell}: ${from}: the cell has ${f} already; moved as ${to.slice(kdir.length + 1)}`);
            }
            if (linkOnTheWay(ctx.kb, cell, to)) {
              ctx.note(`${cell}: ${from} not moved: a symbolic link on the way to ${to}; left where it is`);
              continue;
            }
            ctx.move(from, to);
            merge.files.push(`${from} → ${to}`);
          }
          ctx.prune(vk);
        }
        // 3. A derived/ directly under the cell → knowledge/derived/ (a cache; a name taken there: the old one to the backups).
        if (hasDerived) {
          for (const f of filesUnder(ctx.kb, cellDerived, links)) {
            const from = `${cellDerived}/${f}`, to = `${kdir}/${DERIVED_DIR}/${f}`;
            if (linkOnTheWay(ctx.kb, cell, to)) ctx.note(`${cell}: ${from} not moved: a symbolic link on the way to ${to}; left where it is`);
            else if (lstat(join(ctx.kb, to)) || ctx.planned(to)) ctx.move(from, `${backups}/${from}`);
            else {
              ctx.move(from, to);
              merge.files.push(`${from} → ${to}`);
            }
          }
          ctx.prune(cellDerived);
        }
        ctx.group(undefined);
        for (const l of links) ctx.note(`${l} is a symbolic link; left where it is`);
        const total = Object.values(merge.nodes).reduce((a, b) => a + b, 0);
        ctx.note(`${cell}: ${total} node(s) from ${Object.keys(merge.nodes).join(", ") || "no view"} into ${kfile}${merge.files.length ? `, ${merge.files.length} other file(s) moved` : ""}${merge.renamed.length ? `, ${merge.renamed.length} id(s) renamed` : ""}`);
        report.push(merge);
      }
    },
  };
}

/**
 * Batch 37 H3 (Qixi Q0039), the same kbSchemaVersion 19 (H1's step, extended): each cell's `fault-note` nodes become
 * the FMEA rows they judge, `failure-mode` nodes `fmea:<row>` (reasoned row, check, severity and note kept; a node of
 * that id already there gets only what it lacks). The generated library itself stays where it is
 * (`views/schematic/derived/faults/`, a cache the rows point to); rows are written from it by the next Generate,
 * parts on chains first. The file as it was goes to the backups. A cell whose knowledge.jsonl can't be read is left.
 */
export function fmeaRowsStep(): V19Step {
  return {
    id: "fmea-rows",
    decisions: ["Q0039", "Q0037"],
    plan(ctx: StepContext) {
      const backups = lstat(join(ctx.kb, `${V19_BACKUP}-fmea`)) ? `${V19_BACKUP}-fmea-${ctx.now.replace(/[:.]/g, "-")}` : `${V19_BACKUP}-fmea`;
      for (const cell of knowledgeCellFolders(ctx.kb)) {
        const kfile = `${cell}/${KNOWLEDGE_DIR}/${KNOWLEDGE_FILE}`;
        if (isLink(join(ctx.kb, `${cell}/${KNOWLEDGE_DIR}`)) || isLink(join(ctx.kb, kfile)) || !isFile(join(ctx.kb, kfile))) continue;
        const text = readText(join(ctx.kb, kfile));
        if (text === undefined || !text.includes('"fault-note"')) continue;
        let file: ReturnType<typeof readKnowledgeFile>;
        try {
          file = readKnowledgeFile(text, { fill: false, conflicts: true });
        } catch (e) {
          ctx.note(`${kfile} can't be read (${(e as Error).message}); its fault-notes are left as they are`);
          continue;
        }
        const notes = file.nodes.filter((n) => n.kind === "fault-note" && typeof (n as Record<string, unknown>).row === "string");
        if (!notes.length) continue;
        const map: Record<string, Record<string, unknown>> = {};
        const order: string[] = [];
        for (const n of file.nodes) {
          map[n.id] = { ...(n as Record<string, unknown>) };
          order.push(n.id);
        }
        for (const n of notes) foldFaultNote(map, String((n as Record<string, unknown>).row), () => {});
        // Keep the file's order: each row where its fault-note was (or where a node of that id already was).
        const seen = new Set<string>();
        const nodes: KnowledgeNode[] = [];
        for (const id of order) {
          const row = map[id] ? id : undefined;
          const into = row ?? (() => {
            const was = file.nodes.find((x) => x.id === id) as Record<string, unknown> | undefined;
            return was?.kind === "fault-note" ? `fmea:${String(was.row)}` : undefined;
          })();
          if (!into || seen.has(into) || !map[into]) continue;
          seen.add(into);
          nodes.push(map[into] as KnowledgeNode);
        }
        for (const [id, n] of Object.entries(map)) if (!seen.has(id)) nodes.push(n as KnowledgeNode);
        const { kind: _k, schemaVersion: _v, ...headerRest } = file.header ?? {};
        const out = writeKnowledgeFile(nodes, headerRest);
        if (out === text) continue;
        ctx.group(`fmea ${cell}`);
        ctx.write(`${backups}/${kfile}`, text, undefined);
        ctx.write(kfile, out, text);
        ctx.group(undefined);
        ctx.note(`${cell}: ${notes.length} fault-note(s) → FMEA rows (failure-mode nodes)`);
      }
    },
  };
}

export interface KbV19Migration {
  already: boolean;
  from: number;
  to: number;
  steps: { id: string; moves: number; edits: number; notes: string[]; left: string[]; resumed?: boolean }[];
  moved: V6Move[];
  rewritten: string[];
  notes: string[];
  left: string[];
  cells: CellMerge[];
  record?: string;
}

/**
 * Bring a knowledge base to kbSchemaVersion 19 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV19In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; _crashAfter?: number } = {}): KbV19Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV19Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [], cells: [] };
  // Not a knowledge base, or one before knowledge.jsonl (Q0012, v7: that migration runs first).
  if (!cfg || from < JSONL_KB_VERSION) return base;
  const cells: CellMerge[] = [];
  const all = [oneKnowledgeHomeStep(cells), fmeaRowsStep()];
  const recorded = Array.isArray(cfg.kbV19Steps) ? (cfg.kbV19Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= ONE_KNOWLEDGE_HOME_KB_VERSION ? recorded ?? all.map((s) => s.id) : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v19"));
  if (from >= ONE_KNOWLEDGE_HOME_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v19 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV19Migration = { already: false, from, to: Math.max(from, ONE_KNOWLEDGE_HOME_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [], cells };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v19");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v19-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v19", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left, cells }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV19Steps: steps }));
  return { ...out, record };
}

/**
 * `zhinu kb check`'s finding for knowledge still under a view, or a `derived/` directly under a cell, at
 * kbSchemaVersion 19 (Qixi Q0037): names only.
 */
export function viewKnowledgeFindings(kb: string): { severity: "warning"; code: "knowledge-under-view" | "derived-under-cell"; path: string; message: string }[] {
  const cfg = readJson<{ kbSchemaVersion?: unknown }>(join(kb, KB_CONFIG_PATH));
  if (Number(cfg?.kbSchemaVersion ?? 1) < ONE_KNOWLEDGE_HOME_KB_VERSION) return [];
  const out: ReturnType<typeof viewKnowledgeFindings> = [];
  for (const cell of knowledgeCellFolders(kb)) {
    for (const v of entries(join(kb, cell, VIEWS_DIR))) {
      const vk = `${cell}/${VIEWS_DIR}/${v}/${KNOWLEDGE_DIR}`;
      if (lstat(join(kb, vk))) out.push({ severity: "warning", code: "knowledge-under-view", path: vk, message: `knowledge under a view: a cell's knowledge is all in ${cell}/${KNOWLEDGE_DIR}/ (Qixi Q0037); move it there` });
    }
    if (lstat(join(kb, cell, DERIVED_DIR))) out.push({ severity: "warning", code: "derived-under-cell", path: `${cell}/${DERIVED_DIR}`, message: `derived/ directly under a cell: it lives inside a view or inside knowledge/ (Qixi Q0037)` });
  }
  return out;
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV19(...a: Parameters<typeof migrateKbV19In>): ReturnType<typeof migrateKbV19In> {
  return inFolder(a[0], () => migrateKbV19In(...a));
}
