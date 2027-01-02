/**
 * F2's step of night B's migration (kbSchemaVersion 6 → 7, `V7_STEPS` in kb-v7.ts): every cell's layout view to
 * `layout.jsonl` (batch 27 e17, Zhinü D0483; writing rules Qixi Q0011; layout format 7 → 8).
 *
 * For each cell with `views/layout/layout.json` (layout format ≤ 7) and / or `views/schematic/layout.json` (the
 * schematic's layout settings and placement proposals):
 *   1. Every object of the top cell gets an id (`ensureLayoutIds` without a base: the objects' order, `v000003`, the same ids every run).
 *   2. `layout.jsonl`: the header (unit nm, technology, top cell; the schematic's settings and placements folded in:
 *      one layout file, not two) and one line per object; `technology.json` beside it (the board's copy, D0449).
 *   3. Sub-cells: a footprint copy the library gives back unchanged goes to `derived/footprints.json` (a load cache).
 *      **A footprint that differs from its library's, or one no library here has, becomes a cell of its own in the
 *      project** (`<project>/<board>-<footprint>/views/layout/layout.jsonl`, with a README) and the board names it by
 *      id: visible, reusable, never a silent divergence. Any other sub-cell (an IC block, one with sub-cells of its own)
 *      stays whole in `layout.jsonl` as a `cell` line, its hierarchy as it was. Comparing needs the KiCad library, which
 *      only a host has (`setLayoutFootprintSource`, the server and the CLI set it); without one, the copies are kept
 *      in `layout.jsonl` too (tracked, so a clone has them) and the migration says so.
 *   4. Fills to `derived/fills.json` (derived: the filler rebuilds them; kept here so DRC and Gerbers are the same as
 *      before the migration).
 *   5. Pending proposals (`proposals.json`) to the person's `chat/proposals/layout/<cell id>.json`.
 *   6. `history.jsonl` (numbered `n`) to `history/YYYY-MM.jsonl` (id = the time to the second + 4 letters from a hash
 *      of the line, so a rerun of a cut-short plan gives the same ids; `by` = the actor).
 *   7. The old files to `_kb/local/backups/kb-v7/<their path>` (nothing deleted).
 * Crash-safe and resumable by the runner (the whole plan is written before anything changes); a second run does nothing.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  type Cell, ensureLayoutIds, footprintLibId, sameFootprint, type Layout, layoutHash, layoutToLines, LAYOUT_JSONL, layoutFileVersion, LAYOUT_SCHEMA_VERSION, LAYOUT_TECHNOLOGY_JSON, readOldLayout, type Technology,
} from "@zhinu/board";
import { CHAT_LAYOUT_PROPOSALS_DIR, canonicalLine, readJsonl, cellReadmeText, CELL_README_SCHEMA_VERSION, folderSlug, historySecond, HISTORY_SPEC, jsonlSpecFor, writeJsonl } from "@zhinu/kb";
import { cellFolders, type V6Step } from "./cell-layout.ts";
import { cellIdentity, cellIndex } from "./cell-index.ts";

/** Where a step puts an old file it replaces (kb-v7.ts's KB_V7_BACKUPS; repeated to keep the import one-way). */
const BACKUPS = "_kb/local/backups/kb-v7";

/** A library footprint as a layout cell (the host's KiCad library), to tell an unchanged copy from one changed on the board. */
export type LayoutFootprintSource = (libId: string, technology: Technology) => Cell | undefined;
let footprintSource: LayoutFootprintSource | undefined;
/** Set by the host before migrating (server, CLI): where library footprints come from. */
export function setLayoutFootprintSource(fn: LayoutFootprintSource | undefined): void {
  footprintSource = fn;
}

const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const sortDeep = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortDeep) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => [k, sortDeep((v as Record<string, unknown>)[k])])) : v;
const stableJson = (v: unknown) => `${JSON.stringify(sortDeep(v), null, 2)}\n`;
/** Caches in derived/: sorted keys, one line (rebuildable, never read by people). */
const compactJson = (v: unknown) => `${JSON.stringify(sortDeep(v))}\n`;
const B36 = "0123456789abcdefghijklmnopqrstuvwxyz";
/** A history id from the time and a hash of the line (deterministic: a resumed plan gives the same ids). */
function stableHistoryId(at: string, line: string, taken: Set<string>): string {
  let h = layoutHash(line);
  for (let n = 0; ; n++) {
    let r = "";
    let x = parseInt(h, 16);
    for (let i = 0; i < 4; i++) {
      r += B36[x % 36];
      x = Math.floor(x / 36);
    }
    const id = `${historySecond(at)}-${r}`;
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
    h = layoutHash(`${line}#${n}`);
  }
}

/** The layout of one cell, split for the new files. */
export interface LayoutV7Plan {
  /** Files to write (relative to the knowledge base) and the old files to back up. */
  writes: { rel: string; text: string }[];
  backups: string[];
  notes: string[];
}

/**
 * Plan one cell's layout view (relative paths). `existing(rel)` reads a file of the knowledge base; `takenIds` are cell
 * ids already in use (new project cells get a free one). Exported for tests and the trial.
 */
export function planCellLayout(kb: string, cellRel: string, existing: (rel: string) => string | undefined, takenIds: Set<string>): LayoutV7Plan {
  const out: LayoutV7Plan = { writes: [], backups: [], notes: [] };
  const view = `${cellRel}/views/layout`;
  const sch = `${cellRel}/views/schematic`;
  const oldDb = existing(`${view}/layout.json`);
  const oldSettings = existing(`${sch}/layout.json`);
  if (oldDb === undefined && oldSettings === undefined) return out;
  // The schematic's settings and placements (core Project.layout): into the header. A layout.jsonl already there with
  // only those (written by a save before this step ran) is merged with the old layout.json, never left hiding it.
  const extra: Record<string, unknown> = {};
  const already = existing(`${view}/${LAYOUT_JSONL}`);
  if (already !== undefined) {
    let header: Record<string, unknown> | undefined;
    try {
      header = readJsonl(already).header;
    } catch {
      /* unreadable: left as it is below */
    }
    if (!header || header.technology || header.top || oldDb === undefined) {
      out.notes.push(`${view}: has ${LAYOUT_JSONL} already; old files left as they are`);
      return out;
    }
    if (header.settings !== undefined) extra.settings = header.settings;
    if (header.placements !== undefined) extra.placements = header.placements;
    out.notes.push(`${view}: ${LAYOUT_JSONL} held only the schematic's settings; merged with the old layout.json`);
  }
  if (oldSettings !== undefined) {
    try {
      const v = JSON.parse(oldSettings) as { settings?: unknown; placements?: Record<string, unknown> };
      if (v.settings !== undefined && extra.settings === undefined) extra.settings = v.settings;
      if (v.placements && Object.keys(v.placements).length && extra.placements === undefined) extra.placements = v.placements;
      out.backups.push(`${sch}/layout.json`);
    } catch (e) {
      out.notes.push(`${sch}/layout.json isn't JSON (${(e as Error).message}); left where it is`);
    }
  }
  const spec = jsonlSpecFor(LAYOUT_JSONL);
  if (oldDb === undefined) {
    if (Object.keys(extra).length) out.writes.push({ rel: `${view}/${LAYOUT_JSONL}`, text: writeJsonl({ header: { kind: "layout", schemaVersion: layoutFileVersion([]), unit: "nm", ...extra }, objects: [] }, spec) });
    return out;
  }
  let db: Layout;
  try {
    const r = readOldLayout(JSON.parse(oldDb));
    db = ensureLayoutIds(r.said.length ? { ...r.db, warnings: [...r.db.warnings, ...r.said] } : r.db);
    out.notes.push(...r.said.map((x) => `${view}: ${x}`));
  } catch (e) {
    out.notes.push(`${view}/layout.json couldn't be read (${(e as Error).message}); left as it is`);
    out.backups.length = 0;
    return out;
  }
  // Sub-cells: a library footprint the library gives back unchanged → the cache; one changed on this board (or one no
  // library here has) → a cell of its own in the project, named by id; anything else (a sub-cell with sub-cells of its
  // own, an IC block, or every footprint when there's no library here to compare with) → a `cell` line in layout.jsonl,
  // whole, so nothing lives only in the git-ignored derived/ (review of F2).
  const cache = new Set<string>();
  const rename = new Map<string, string>();
  const project = dirname(cellRel);
  const board = basename(cellRel);
  let compared = 0, uncompared = 0, kept = 0;
  const placedBy = new Set(db.cells.flatMap((c) => (c.name === db.top ? [] : c.instances.map((i) => i.cell))));
  for (const c of db.cells) {
    if (c.name === db.top) continue;
    const tech = c.technology && c.technology !== db.technology.id ? db.technologies?.find((t) => t.id === c.technology) ?? db.technology : db.technology;
    const libId = footprintLibId(c);
    const leaf = !c.instances.length && !placedBy.has(c.name);
    if (!libId || !leaf) {
      kept++;
      continue;
    }
    if (!footprintSource) {
      uncompared++;
      continue;
    }
    const lib = footprintSource(libId, tech);
    if (lib && sameFootprint(lib, c)) {
      cache.add(c.name);
      compared++;
      continue;
    }
    // A cell of its own in the project.
    const base = folderSlug(`${board}-${libId.split(":").pop()}`) || "layout-cell";
    let id = base;
    for (let n = 2; takenIds.has(id) || existing(`${project}/${id}/README.md`) !== undefined; n++) id = `${base}-${n}`;
    takenIds.add(id);
    rename.set(c.name, id);
    const why = lib ? `differs from the library's ${libId} (changed on this board)` : `${libId} isn't in a library here`;
    out.notes.push(`${view}: sub-cell ${c.name} → its own cell ${project}/${id} (${why})`);
    const own: Layout = { layoutSchemaVersion: LAYOUT_SCHEMA_VERSION, technology: tech, top: id, cells: [{ ...c, name: id }], source: { format: "zhinu", files: [] }, warnings: [] };
    const parts = layoutToLines(own);
    out.writes.push({ rel: `${project}/${id}/views/layout/${LAYOUT_TECHNOLOGY_JSON}`, text: stableJson(parts.technology) });
    out.writes.push({ rel: `${project}/${id}/views/layout/${LAYOUT_JSONL}`, text: writeJsonl({ header: parts.header, objects: parts.objects }, spec) });
    out.writes.push({
      rel: `${project}/${id}/README.md`,
      text: cellReadmeText(
        { id, kind: "cell", schemaVersion: CELL_README_SCHEMA_VERSION, title: `${libId} (as on ${cellIdentity(kb, cellRel).title})`, importedFrom: libId, provenance: { by: "zhinu kb migrate", why: `batch 27 e17 (D0483): ${why}` } },
        `# ${libId} as on ${board}\n\nThe footprint the board \`${cellRel}\` uses, made a cell of its own when its layout moved to \`layout.jsonl\` (D0483): it ${why}. The board names it by id.\n`,
      ),
    });
  }
  if (uncompared) out.notes.push(`${view}: ${uncompared} footprint cop${uncompared === 1 ? "y" : "ies"} kept in layout.jsonl (no footprint library here to compare with)`);
  if (compared) out.notes.push(`${view}: ${compared} footprint cop${compared === 1 ? "y" : "ies"} the same as the library's: derived/ only`);
  if (kept) out.notes.push(`${view}: ${kept} sub-cell${kept === 1 ? "" : "s"} with no library behind ${kept === 1 ? "it" : "them"} kept in layout.jsonl`);
  if (rename.size) {
    db = {
      ...db,
      cells: db.cells
        .filter((c) => !rename.has(c.name))
        .map((c) => ({ ...c, instances: c.instances.map((i) => (rename.has(i.cell) ? { ...i, cell: rename.get(i.cell)! } : i)) })),
    };
  }
  const parts = layoutToLines(db, { extra, keepInFile: (c) => !cache.has(c.name) });
  const tech = parts.technologies?.length ? { ...parts.technology, technologies: parts.technologies } : parts.technology;
  out.writes.push({ rel: `${view}/${LAYOUT_TECHNOLOGY_JSON}`, text: stableJson(tech) });
  out.writes.push({ rel: `${view}/${LAYOUT_JSONL}`, text: writeJsonl({ header: parts.header, objects: parts.objects }, spec) });
  out.writes.push({ rel: `${view}/derived/footprints.json`, text: compactJson({ kind: "layout-cells", note: "A load cache of the sub-cells this layout names (D0483): rebuilt from the library or the knowledge base when missing.", cells: parts.subcells }) });
  out.writes.push({ rel: `${view}/derived/fills.json`, text: compactJson({ kind: "layout-fills", note: "Pour fills as last computed (D0483): derived; the filler rebuilds them.", fills: parts.fills }) });
  out.backups.push(`${view}/layout.json`);

  // Proposals: the person's drafts, to chat/.
  const props = existing(`${view}/proposals.json`);
  if (props !== undefined) {
    let list: unknown[] = [];
    try {
      list = JSON.parse(props) as unknown[];
    } catch {
      out.notes.push(`${view}/proposals.json isn't JSON; backed up only`);
    }
    if (Array.isArray(list) && list.length) {
      const cid = cellIdentity(kb, cellRel).id.replace(/[\\/:*?"<>|]/g, "_");
      const to = `${CHAT_LAYOUT_PROPOSALS_DIR}/${cid}.json`;
      out.writes.push({ rel: to, text: `${JSON.stringify(list, null, 1)}\n` });
      out.notes.push(`${view}: ${list.length} pending proposal${list.length === 1 ? "" : "s"} → ${to}`);
    }
    out.backups.push(`${view}/proposals.json`);
  }

  // History: month files.
  const hist = existing(`${view}/history.jsonl`);
  if (hist !== undefined) {
    const months = new Map<string, string[]>();
    const taken = new Set<string>();
    for (const line of hist.split("\n")) {
      if (!line.trim()) continue;
      let e: Record<string, unknown>;
      try {
        e = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue; // a torn last line
      }
      const at = typeof e.at === "string" ? e.at : undefined;
      if (!at) continue;
      const { n: _n, actor, ...rest } = e;
      const id = stableHistoryId(at, line, taken);
      const m = historySecond(at).slice(0, 7);
      (months.get(m) ?? months.set(m, []).get(m)!).push(canonicalLine({ ...rest, id, by: actor }, HISTORY_SPEC));
    }
    for (const [m, lines] of months) {
      const rel = `${view}/history/${m}.jsonl`;
      const before = existing(rel);
      const have = new Set((before ?? "").split("\n").filter(Boolean));
      const add = lines.filter((l) => !have.has(l));
      const all = [...(before ?? "").split("\n").filter(Boolean), ...add].sort((a, b) => (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0));
      out.writes.push({ rel, text: `${all.join("\n")}\n` });
    }
    out.backups.push(`${view}/history.jsonl`);
  }
  return out;
}
const idOf = (line: string) => /^\{"id":"([^"]+)"/.exec(line)?.[1] ?? "";

/** F2 (e17, D0483): the layout view to `layout.jsonl`. */
export const layoutStep: V6Step = {
  id: "layout",
  decisions: ["D0483", "Q0011"],
  plan(ctx) {
    const taken = new Set(cellIndex(ctx.kb).map((c) => c.id));
    const read = (rel: string) => readText(join(ctx.kb, rel));
    for (const cell of cellFolders(ctx.kb)) {
      if (!existsSync(join(ctx.kb, cell, "views"))) continue;
      const p = planCellLayout(ctx.kb, cell, read, taken);
      for (const w of p.writes) ctx.write(w.rel, w.text, read(w.rel));
      for (const b of p.backups) ctx.move(b, `${BACKUPS}/${b}`);
      for (const n of p.notes) ctx.note(n);
    }
  },
};
