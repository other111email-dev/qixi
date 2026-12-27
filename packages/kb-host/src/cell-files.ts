/**
 * Cell files (Zhinü D0467; kbSchemaVersion 3 → 4), once per knowledge base: every `item.json` (a Niulang cell from
 * before D0452's words) becomes `cell.json` with its fields renamed: `kind: "item"` → `"cell"`, `is: { item }` →
 * `is: { cell }`, `itemKind` → `cellKind`, `children: [{ item }]` → `[{ cell }]`, `schemaVersion` 1 → 2. Nothing
 * else in the cell folder moves (the folder layout inside a cell is redesigned separately, docs/batch-26.md).
 * `_kb/ownership.md` follows: `item.json` in a home pattern → `cell.json`, and `item` in a `kinds:` list gains `cell`.
 *
 * Old names keep working without the migration: readers take `cell.json`, else `item.json` (Niulang's
 * `upgradeCell`), and the knowledge base engine reads an `item:<id>` subject as `cell:<id>`.
 *
 * Crash-safe without a plan file: `cell.json` is written (temporary file, renamed over) before `item.json` is
 * removed, and a folder that has both is finished on the next run when the two say the same thing; when they differ
 * the folder is left alone and reported (`clashes`). A file named `item.json` that isn't a cell (no `kind` "item" /
 * "cell") is not touched. Symbolic links are never followed; backups, the index and other tools' folders
 * (`node_modules`, dot-folders) are skipped. The record goes to `_kb/migrations/`. With `dryRun`, nothing is written.
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import { FRONT_MATTER, KB_CONFIG_PATH, OWNERSHIP_PATH } from "@zhinu/kb";

/** The knowledge base version that has cell files (D0467). */
export const CELL_FILES_KB_VERSION = 4;
export const CELL_FILE = "cell.json";
export const LEGACY_CELL_FILE = "item.json";
export const CELL_FILE_SCHEMA_VERSION = 2;

export interface CellFilesMigration {
  already: boolean;
  from: number;
  to: number;
  /** Cell folders (relative) whose item.json became cell.json. */
  renamed: string[];
  /** Other files rewritten (`_kb/ownership.md`). */
  rewritten: string[];
  /** Folders with an item.json and a different cell.json: left as they are. */
  clashes: string[];
  /** The record under _kb/migrations/ (relative). */
  record?: string;
}

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const readJson = (p: string): unknown => {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return undefined;
  }
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/**
 * A cell file's content from before D0467 → today's field names (the same renames as Niulang's `upgradeCell`, kept
 * here so Zhinü's host needs no Niulang package). Fields it doesn't know are kept as they are.
 */
export function upgradeCellFile(raw: Record<string, unknown>): Record<string, unknown> {
  const { itemKind, ...o } = raw;
  const is = isObj(o.is) ? o.is : undefined;
  return {
    ...o,
    ...(o.kind === "item" ? { kind: "cell" } : {}),
    ...(o.schemaVersion === 1 ? { schemaVersion: CELL_FILE_SCHEMA_VERSION } : {}),
    ...(is && "item" in is && !("cell" in is) ? { is: { cell: is.item } } : {}),
    ...(o.cellKind === undefined && itemKind !== undefined ? { cellKind: itemKind } : {}),
    ...(Array.isArray(o.children)
      ? {
          children: o.children.map((c) => {
            if (!isObj(c) || !("item" in c) || "cell" in c) return c;
            const { item, ...rest } = c;
            return { cell: item, ...rest };
          }),
        }
      : {}),
  };
}

const SKIP = new Set(["node_modules", "_kb/index", "_kb/migrations", "_kb/metrics", "_kb/trash", "_kb/backups"]);
/** Folders (relative) holding an item.json, not following links or looking into dot-folders and backups. */
function legacyCellDirs(kb: string): string[] {
  const out: string[] = [];
  const walk = (rel: string, depth: number) => {
    if (depth > 12) return;
    let names: string[];
    try {
      names = readdirSync(join(kb, rel));
    } catch {
      return;
    }
    for (const n of names) {
      if (n.startsWith(".")) continue;
      const r = rel ? `${rel}/${n}` : n;
      if (SKIP.has(r) || n === "node_modules") continue;
      let st;
      try {
        st = lstatSync(join(kb, r));
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(r, depth + 1);
      else if (st.isFile() && n === LEGACY_CELL_FILE) out.push(rel);
    }
  };
  walk("", 0);
  return out.sort();
}

/**
 * `_kb/ownership.md`'s rules (front matter only, written as text so comments and layout stay): a kind list with
 * `item` gains `cell` (flow `kinds: [item]`, block `kinds:` / `- item`, and the singular `kind: item`, which
 * becomes `kinds: [cell, item]`); a home naming an `item.json` file gains the same pattern with `cell.json`
 * beside it. `item.json` stays a home: a folder the migration left (a clash) or an older Niulang still has one.
 * Only whole tokens match (`item-note`, `my-item.json` are left).
 */
export function rewriteOwnershipForCells(text: string): string {
  const m = FRONT_MATTER.exec(text);
  if (!m) return text;
  const at = m[0].indexOf("\n") + 1;
  return text.slice(0, at) + rewriteRules(m[1]!) + text.slice(at + m[1]!.length);
}

const unquote = (t: string) => t.trim().replace(/^(["'])(.*)\1$/, "$2");
const isItemFile = (t: string) => /(^|\/)item\.json$/.test(unquote(t));
const cellFileOf = (t: string) => t.replace(/(^|\/)item\.json(["']?\s*)$/, `$1${CELL_FILE}$2`);
/** What a list of `kinds` or `home` entries becomes (each entry as written, quotes kept). */
function rewriteList(key: "kinds" | "home", items: string[]): string[] {
  const words = items.map(unquote);
  if (key === "kinds") {
    const i = words.indexOf("item");
    if (i < 0 || words.includes("cell")) return items;
    const q = /^\s*(["'])/.exec(items[i]!)?.[1] ?? "";
    return [...items.slice(0, i), `${q}cell${q}`, ...items.slice(i)];
  }
  return items.flatMap((t) => (isItemFile(t) && !words.includes(unquote(cellFileOf(t))) ? [cellFileOf(t).trim(), t.trim()] : [t]));
}

function rewriteRules(fm: string): string {
  const lines = fm.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const k = /^(\s*(?:-\s+)?)(kinds?|home):([ \t]*)(.*?)(\s+#.*)?(\r?)$/.exec(line);
    if (!k) {
      out.push(line);
      continue;
    }
    const [, prefix, name, gap, value, comment = "", cr] = k as unknown as [string, string, string, string, string, string | undefined, string];
    const key = name === "home" ? "home" : "kinds";
    if (value === "") {
      // A block list: the `- entry` lines below, indented at least as far as the key.
      out.push(line);
      const col = prefix.length;
      const block: { indent: string; entry: string; cr: string }[] = [];
      while (i + 1 < lines.length) {
        const b = /^(\s*)-\s+(.*?)(\r?)$/.exec(lines[i + 1]!);
        if (!b || b[1]!.length < col || /^[\w-]+:(\s|$)/.test(b[2]!)) break;
        block.push({ indent: b[1]!, entry: b[2]!, cr: b[3]! });
        i++;
      }
      const ind = block[0]?.indent ?? " ".repeat(col + 2);
      const crl = block[0]?.cr ?? cr;
      for (const e of rewriteList(key, block.map((x) => x.entry))) out.push(`${ind}- ${e}${crl}`);
      continue;
    }
    const flow = /^\[(.*)\]$/.exec(value);
    const items = flow ? (flow[1]!.trim() ? flow[1]!.split(",") : []) : [value];
    const next = rewriteList(key, items);
    if (next === items || (next.length === items.length && next.every((x, j) => x === items[j]))) {
      out.push(line);
      continue;
    }
    // `kind: item` (one) becomes a list under `kinds`; a list keeps its key.
    const keyOut = !flow && name === "kind" ? "kinds" : name;
    out.push(`${prefix}${keyOut}:${gap || " "}[${next.map((x) => x.trim()).join(", ")}]${comment}${cr}`);
  }
  return out.join("\n");
}

function migrateCellFilesIn(kb: string, opts: { dryRun?: boolean; now?: string; by?: string } = {}): CellFilesMigration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson(cfgPath);
  const from = Number((isObj(cfg) ? cfg.kbSchemaVersion : undefined) ?? 1);
  const base: CellFilesMigration = { already: true, from, to: from, renamed: [], rewritten: [], clashes: [] };
  // Not a knowledge base, or one not yet at the root layout (those migrations run first).
  if (!isObj(cfg) || from < 3) return base;
  const to = Math.max(from, CELL_FILES_KB_VERSION);

  const renamed: string[] = [];
  const clashes: string[] = [];
  const work: { dir: string; text: string; same: boolean }[] = [];
  for (const dir of legacyCellDirs(kb)) {
    const old = readJson(join(kb, dir, LEGACY_CELL_FILE));
    if (!isObj(old) || (old.kind !== "item" && old.kind !== "cell")) continue; // not a cell file
    const text = json(upgradeCellFile(old));
    const existing = readJson(join(kb, dir, CELL_FILE));
    if (existing !== undefined) {
      // An interrupted run (cell.json written, item.json not yet removed) finishes; a different cell.json is kept.
      if (JSON.stringify(existing) === JSON.stringify(JSON.parse(text))) work.push({ dir, text, same: true });
      else clashes.push(dir);
      continue;
    }
    work.push({ dir, text, same: false });
  }
  const ownPath = join(kb, OWNERSHIP_PATH);
  let own: string | undefined;
  try {
    own = readFileSync(ownPath, "utf8");
  } catch {
    own = undefined;
  }
  const ownNew = own !== undefined ? rewriteOwnershipForCells(own) : undefined;
  const rewritten = ownNew !== undefined && ownNew !== own ? [OWNERSHIP_PATH] : [];

  if (from >= CELL_FILES_KB_VERSION && !work.length && !rewritten.length) return { ...base, clashes };
  const result: CellFilesMigration = { already: false, from, to, renamed: work.map((w) => w.dir), rewritten, clashes };
  if (opts.dryRun) return result;

  for (const w of work) {
    if (!w.same) writeAtomic(join(kb, w.dir, CELL_FILE), w.text);
    unlinkSync(join(kb, w.dir, LEGACY_CELL_FILE));
    renamed.push(w.dir);
  }
  if (ownNew !== undefined && rewritten.length) writeAtomic(ownPath, ownNew);
  const now = opts.now ?? new Date().toISOString();
  const record = `_kb/migrations/cell-files-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(
    join(kb, record),
    json({
      kind: "migration",
      migration: "cell-files",
      decision: "D0467",
      from,
      to,
      at: now,
      by: opts.by ?? "zhinu kb migrate",
      renamed: renamed.map((d) => ({ from: d ? `${d}/${LEGACY_CELL_FILE}` : LEGACY_CELL_FILE, to: d ? `${d}/${CELL_FILE}` : CELL_FILE })),
      rewritten,
      clashes,
    }),
  );
  if (from < to) writeAtomic(cfgPath, json({ ...cfg, kbSchemaVersion: to }));
  return { ...result, renamed, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateCellFiles(...a: Parameters<typeof migrateCellFilesIn>): ReturnType<typeof migrateCellFilesIn> {
  return inFolder(a[0], () => migrateCellFilesIn(...a));
}
