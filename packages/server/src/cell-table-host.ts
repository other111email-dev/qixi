/**
 * A cell's configs and moving cells (Qixi Q0007, batch 27 e10; the config view since Q0021, batch 32 g9):
 * `cell.table`, `cell.setRow`, `cell.removeRow`, `cell.move`. Core (D0127): every cell may have options, SKUs and
 * variants; the outputs that take a config (BOM, netlist, simulation, KiCad export, release check, units, the system
 * netlist) read the config view through these. A config's note (why it exists) is a node of the config view's
 * knowledge, `views/config/knowledge/knowledge.jsonl`, about `config:<cell id>/<config>` (Q0013).
 */
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { type Actor, type AppliedRow, applyRow, cellTableText, checkCellTable, type ConfigUse, effectiveRow, emptyTable, keepGivenFor, type CellRowsTable, type CellTableInfo, type Methods, parseCellTable, type Project, pickRow, removeRow, schematicRefs, setRow, type SimModelEntry } from "@zhinu/core";
import { cellOfDesignDir, cellPaths, CONFIG_VIEW, knowledgeFileOf, shortNodeId, TESTBENCHES_DIR, testbenchTests } from "@zhinu/kb";
import { type CellEntry, isInside, cellFrontMatter, cellIndex, cellToWrite, resolveCell, isLibraryPartId, moveCell, openKb, readCellTableText, readKnowledgeDir, writeCellTableText, writeNode } from "@zhinu/kb-host";
import { loadDesignAt, resolveDesignDir } from "@zhinu/kb-zhinu";
import { madeBy } from "./whose.ts";
import { writeCellMeta } from "./workspace.ts";
import { modelsFor } from "./shared-library/versions.ts";

type TableMethod = "cell.table" | "cell.setRow" | "cell.removeRow" | "cell.move" | "cell.configUses";
type Handlers = { [M in TableMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

export interface CellTableHost {
  workspace(): string | undefined;
  /** The open design's folder (absolute), if one is open and in the knowledge base. */
  openDesignDir(): string | undefined;
  /** The open design's id, in the knowledge base or not (a KiCad demo, a test design). */
  openId(): string | undefined;
  /** The open design's live state. */
  state(): Project | undefined;
  /** Write every open design's pending changes (before its folder moves: open designs find their folder by name). */
  flush(): void;
  /** A cell's folder moved: its open copy goes with it (Qixi Q0084). */
  moved(from: string, to: string): void;
  /** Files changed on disk (the explorer, the cell list). */
  changed(paths: string[]): void;
}

/** A config's subject in the knowledge base (Q0021): `config:<cell id>/<config>`. */
export const configSubject = (cellId: string, config: string) => `config:${cellId}/${config}`;
/** The knowledge file a cell's config notes are in (relative): the cell's own since kbSchemaVersion 19 (Qixi Q0037; was views/config/knowledge/). */
export const configKnowledgePath = (cellDir: string) => `${cellPaths(cellDir).knowledge}/${knowledgeFileOf("decision")}`; // the cell's one home (Q0037), a decision's file (Q0042)

/** The notes on a cell's configs ("why this config"): every node of the config view's knowledge about one of them. */
export function configNotes(kb: string, cellId: string, cellDir: string): NonNullable<CellTableInfo["notes"]> {
  const out: NonNullable<CellTableInfo["notes"]> = [];
  try {
    // Every file of the cell's knowledge folder (Qixi Q0042): a note on a config may be any kind.
    for (const n of readKnowledgeDir(join(kb, cellPaths(cellDir).knowledge), { fill: true, conflicts: false }).nodes) {
      const subj = (n.about ?? []).map((a) => a.subject ?? "").find((x) => x.startsWith(`config:${cellId}/`));
      if (!subj || n.status === "retired") continue;
      const prov = (n.prov ?? {}) as { by?: unknown; at?: unknown };
      out.push({ config: subj.slice(`config:${cellId}/`.length), id: n.id, text: String(n.text ?? n.title ?? ""), ...(typeof prov.by === "string" ? { by: prov.by } : {}), ...(typeof prov.at === "string" ? { at: prov.at } : {}) });
    }
  } catch {
    // A knowledge file that doesn't read: no notes here (`kb check` says why).
  }
  return out;
}

/** The open cell's folder, if what is open is in the knowledge base. */
function openCellOf(h: CellTableHost, kb: string): string | undefined {
  const open = h.openDesignDir();
  return open ? cellOfDesignDir(relative(kb, open).replace(/\\/g, "/")) : undefined;
}

/** Which cell a name is, for core's rule; the cells are read when first asked for. */
const cellsIn = (kb: string) => {
  let index: CellEntry[] | undefined;
  return (name: string) => resolveCell(kb, name, (index ??= cellIndex(kb)))?.dir;
};

/** The cell a request names (`cell`), or the open one. */
function cellOf(h: CellTableHost, cell: string | undefined): { kb: string; id: string; dir: string; project?: Project } {
  const kb = h.workspace();
  if (!kb) throw new Error("Cell tables need a knowledge base; this server has none");
  const openCell = openCellOf(h, kb);
  const named = cell || openCell;
  if (!named) throw new Error("No cell is open: name one with `cell`");
  const c = cellToWrite(kb, named);
  const project = c.dir === openCell ? h.state() : loadDesignAt(kb, resolveDesignDir(kb, c.dir));
  return { kb, id: c.id, dir: c.dir, ...(project ? { project } : {}) };
}

/** The table of a cell (undefined: none). A table that doesn't parse throws, naming the line. */
export function readTable(kb: string, cellDir: string): CellRowsTable | undefined {
  const t = readCellTableText(kb, cellDir);
  return t === undefined ? undefined : parseCellTable(t);
}

function info(kb: string, id: string, dir: string, table: CellRowsTable | undefined, project: Project | undefined): CellTableInfo {
  const ids = new Set(cellIndex(kb).map((c) => c.id));
  const notes = configNotes(kb, id, dir);
  return { cell: id, dir, table: table ?? null, findings: table ? checkCellTable(table, project ? schematicRefs(project) : new Set(), ids) : [], ...(notes.length ? { notes } : {}) };
}

/**
 * The open design as a config of its cell builds it (none asked and no configs: as it is). `models`: the model
 * entries, so each part's model is picked by the config's rule (the simulation, Q0021).
 */
export function projectForRow(kb: string | undefined, designDir: string | undefined, state: Project, row: string | undefined, opts: { dropUnfitted?: boolean; models?: Pick<SimModelEntry, "doc" | "text">[] } = {}): { project: Project; row?: string; /** The parts the row leaves unfitted. */ notFitted?: string[]; simulation?: true; applied: string[]; uses?: ConfigUse[]; warnings?: string[]; /** What to check before ordering, in words. */ checks?: string[]; /** All that `applyRow` says: what each changed part is ordered as. */ by?: AppliedRow } {
  if (!kb || !designDir) {
    if (row) throw new Error("Rows come from the cell's table, in a knowledge base; this design has none");
    return { project: state, applied: [] };
  }
  const cell = cellOfDesignDir(relative(kb, designDir).replace(/\\/g, "/"));
  let table: CellRowsTable | undefined;
  try {
    table = cell ? readTable(kb, cell) : undefined;
  } catch (e) {
    // A broken table stops only what asked for a row; the rest shows the cell as drawn (the release check says why).
    if (row) throw e;
    return { project: state, applied: [] };
  }
  if (row && !table) throw new Error(`This cell has no configs (${cell}/views/config/), so no config "${row}"`);
  const r = applyRow(state, table, row, { ...opts, cellOf: cellsIn(kb) });
  return { project: r.project, ...(r.row ? { row: r.row.row } : {}), ...(r.row?.notFitted?.length ? { notFitted: r.row.notFitted } : {}), ...(r.row?.kind === "simulation" ? { simulation: true as const } : {}), applied: r.applied, ...(r.uses.length ? { uses: r.uses } : {}), ...(r.warnings.length ? { warnings: r.warnings } : {}), ...(r.checks.length ? { checks: r.checks } : {}), ...(r.row ? { by: r } : {}) };
}

export function cellTableHandlers(h: CellTableHost): Handlers {
  const write = (kb: string, id: string, dir: string, t: CellRowsTable, project: Project | undefined) => {
    const res = info(kb, id, dir, t, project);
    const errors = res.findings.filter((f) => f.level === "error");
    if (errors.length) throw new Error(`Not written: ${errors.map((f) => f.message).join("; ")}`);
    const rel = writeCellTableText(kb, dir, cellTableText(t));
    h.changed([rel]);
    return res;
  };
  return {
    "cell.table": ({ cell }) => {
      // A KiCad demo or a test design is open: it has no folder in the knowledge base, so no configs. An answer, not a
      // failure: the page asks at every open, and "Report a problem" offered that failure as the last error (batch 46).
      const open = h.openId();
      if (!cell && open && h.workspace() && !openCellOf(h, h.workspace()!)) return { cell: open, dir: "", table: null, findings: [] };
      const c = cellOf(h, cell);
      try {
        return info(c.kb, c.id, c.dir, readTable(c.kb, c.dir), c.project);
      } catch (e) {
        // A table that doesn't parse: no rows, and an error finding (a release-check blocker), not a failed call.
        return { cell: c.id, dir: c.dir, table: null, findings: [{ level: "error" as const, message: (e as Error).message }] };
      }
    },
    "cell.setRow": async ({ cell, row, options, default: makeDefault, note, confirm }, client) => {
      const c = cellOf(h, cell);
      if (!row?.row || typeof row.row !== "string") throw new Error("A config needs its name (`row`)");
      const before = readTable(c.kb, c.dir);
      let t = before ?? emptyTable();
      if (options) t = { ...t, options };
      t = setRow(t, row);
      if (makeDefault) t = { ...t, default: row.row };
      const cellAt = cellsIn(c.kb);
      const who = client.actor, vouch = { by: who.kind === "human" ? who.id : who.model, kind: who.kind === "human" ? "person" as const : "agent" as const, at: new Date().toISOString() };
      t = keepGivenFor(c.project, before, t, row.row, { cellOf: cellAt, given: vouch, ...(confirm?.length ? { checked: { refs: confirm, ...vouch } } : {}) });
      const checks = c.project && effectiveRow(t, row.row).kind !== "simulation" ? applyRow(c.project, t, row.row, { cellOf: cellAt }).checks : [];
      const res = { ...write(c.kb, c.id, c.dir, t, c.project), ...(checks.length ? { checks } : {}) };
      if (!note?.trim()) return res;
      // Why this config (Q0021): a node of the config view's knowledge, through the knowledge base engine (provenance, D0111).
      const path = configKnowledgePath(c.dir);
      const { index } = await openKb(c.kb);
      const id = shortNodeId((x) => !!index.nodes[x]);
      const a = client.actor;
      const r = await writeNode(c.kb, { path, node: { id, kind: "decision", about: [{ subject: configSubject(c.id, row.row) }, { subject: `cell:${c.id}` }], text: note.trim() } }, a.kind === "human" ? { kind: "human", id: a.id } : { kind: "agent", id: a.model, model: a.model, provider: a.provider, ...(a.onBehalfOf ? { onBehalfOf: a.onBehalfOf } : {}) });
      if (!r.written) throw new Error(`The config was written; its note wasn't: ${r.message}`);
      h.changed([path]);
      return { ...res, notes: configNotes(c.kb, c.id, c.dir) };
    },
    "cell.removeRow": ({ cell, row }) => {
      const c = cellOf(h, cell);
      const t = readTable(c.kb, c.dir);
      if (!t) throw new Error(`${c.id} has no configs`);
      pickRow(t, row);
      return write(c.kb, c.id, c.dir, removeRow(t, row), c.project);
    },
    // BOM & configs (Q0022): the Uses column, by the config's rule over the model entries there are (Q0020).
    "cell.configUses": ({ config }) => {
      const state = h.state();
      if (!state) throw new Error("Open a cell first");
      const kb = h.workspace();
      const r = projectForRow(kb, h.openDesignDir(), state, config, { dropUnfitted: true, models: modelsFor(kb, state) });
      return { ...(r.row ? { config: r.row } : {}), uses: r.uses ?? [], warnings: r.warnings ?? [] };
    },
    "cell.move": ({ cell, project, library, folder, testbenchFor, dryRun }, client) => {
      const kb = h.workspace();
      if (!kb) throw new Error("Moving cells needs a knowledge base; this server has none");
      const c = cellToWrite(kb, cell);
      if (!library && (folder !== undefined || testbenchFor !== undefined)) throw new Error("folder and testbenchFor are for a move into a library");
      if (!library && !project) throw new Error("Say where to: project or library");
      // A bench into libraries/testbenches/ (Qixi Q0045; no longer beside its part, D0514 point 4 superseded): the part
      // must be a library part; it becomes the bench's first tests: entry.
      const part = testbenchFor !== undefined ? cellToWrite(kb, testbenchFor) : undefined;
      if (part && part.dir === c.dir) throw new Error("A cell can't be its own testbench");
      if (part && library !== TESTBENCHES_DIR) throw new Error(`A testbench goes into libraries/${TESTBENCHES_DIR}/ (library "${TESTBENCHES_DIR}"), not beside its part: every cell of a library of parts must be placeable (Qixi Q0045)`);
      if (part && !isLibraryPartId(kb, part.id)) throw new Error(`${part.id} isn't a library part: a bench in libraries/${TESTBENCHES_DIR}/ tests only library parts (give fits: in its README for project cells, or keep the bench in a project)`);
      // Renaming the open cell's folder would leave its window on a folder that's gone: close it first.
      const open = h.openDesignDir();
      if (folder !== undefined && folder !== c.folder && open && isInside(open, join(kb, c.dir), { orSame: true })) throw new Error(`${c.id} is open: open another cell first, then move and rename it`);
      if (!dryRun) h.flush();
      // A renamed cell keeps its id: one without a README id has its folder name as id, so write that down first, or
      // links, bindings and testbench_for naming it would break (batch 34 review, chain B #2).
      if (!dryRun && ((folder !== undefined && folder !== c.folder) || !existsSync(join(kb, c.dir, "README.md")))) writeCellMeta(join(kb, c.dir), { id: c.id });
      const r = moveCell(kb, c.dir, project ?? "", { ...madeBy(client.actor), ...(dryRun ? { dryRun } : {}), ...(library ? { library } : {}), ...(folder !== undefined ? { folder } : {}), ...(part ? { testbench: true } : {}) });
      if (part) {
        const had = testbenchTests(cellFrontMatter(kb, dryRun ? c.dir : r.to));
        if (!dryRun) writeCellMeta(join(kb, r.to), { testbench_for: undefined, tests: [...new Set([part.id, ...had])] });
        r.notes.push(`${dryRun ? "would say" : "says"} tests: ${part.id} (a bench of ${part.dir}; never placed as a part)`);
      }
      if (!dryRun) h.moved(r.from, r.to);
      if (!dryRun) h.changed([r.from, r.to, ...r.rewritten]);
      return r;
    },
  };
}
