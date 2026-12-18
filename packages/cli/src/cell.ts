/**
 * `zhinu cell …` (Qixi Q0007, batch 27 e10): cells by id across the knowledge base, their tables (options, SKUs,
 * variants in the cell's config view `<cell>/views/config/config.jsonl`, Q0021) and moving a cell between projects.
 *
 *   zhinu cell list  <kb>                              every cell: id, folder (duplicate ids marked)
 *   zhinu cell table <kb> <cell>                       its options and rows
 *   zhinu cell row   <kb> <cell> set '<row json>'      add or replace a row ({"row":"low-cost","notFitted":["R7"],…})
 *   zhinu cell row   <kb> <cell> remove <row>
 *   zhinu cell bom   <kb> <cell> [--row R] [--json]    the BOM as that row builds it (unfitted parts out)
 *   zhinu cell move  <kb> <cell> <project> [--dry-run] into another project; links by id keep working
 */
import { resolve } from "node:path";
import { applyRow, bomCsv, cellTableSummary as tableText, cellTableText, checkCellTable, emptyTable, parseCellTable, removeRow, schematicRefs, setRow, type CellRow } from "@zhinu/core";
import { cellIndex, duplicateCellIds, findCellByRef, moveCell, readCellTableText, writeCellTableText } from "@zhinu/kb-host";
import { loadDesignAt, resolveDesignDir } from "@zhinu/kb-zhinu";

export const cellUsage = [
  "  zhinu cell list  <kb>                            every cell by id and folder (Q0007: ids unique across the knowledge base)",
  "  zhinu cell table <kb> <cell>                     a cell's options and configs (SKUs, variants; <cell>/views/config/)",
  "  zhinu cell row   <kb> <cell> set '<json>' | remove <row>   add, replace or remove one config (row, basedOn, kind, models, …)",
  "  zhinu cell bom   <kb> <cell> [--row R]           the BOM as a row builds it (unfitted parts out)",
  "  zhinu cell move  <kb> <cell> <project> [--dry-run]   into another project; links by id keep working",
].join("\n");

const say = (s: string) => console.log(s);

export function runCell(args: string[], values: { row?: string; json?: boolean; "dry-run"?: boolean; actor?: string }): number {
  const [sub, kbArg, ref, ...rest] = args;
  if (!sub || !kbArg) return (say(cellUsage), 1);
  const kb = resolve(kbArg);
  if (sub === "list") {
    const idx = cellIndex(kb);
    const dup = duplicateCellIds(kb, idx);
    say(idx.map((c) => `${c.id}${dup.has(c.id) ? " (DUPLICATE id)" : ""}  ${c.dir}`).join("\n") || "No cells.");
    return dup.size ? 1 : 0;
  }
  if (!ref) return (say(cellUsage), 1);
  if (sub === "move") {
    const project = rest[0];
    if (!project) return (say(cellUsage), 1);
    const r = moveCell(kb, ref, project, { by: values.actor ?? "zhinu", ...(values["dry-run"] ? { dryRun: true } : {}) });
    say(`${values["dry-run"] ? "Would move" : "Moved"} ${r.id}: ${r.from} → ${r.to}`);
    for (const f of r.rewritten) say(`  ${values["dry-run"] ? "would rewrite" : "rewrote"} ${f}`);
    for (const n of r.notes) say(`  ${n}`);
    return 0;
  }
  const cell = findCellByRef(kb, ref);
  if (!cell) return (say(`No cell "${ref}" in ${kb}`), 1);
  const text = readCellTableText(kb, cell.dir);
  const table = text === undefined ? undefined : parseCellTable(text);
  const design = loadDesignAt(kb, resolveDesignDir(kb, cell.dir));
  const ids = new Set(cellIndex(kb).map((c) => c.id));
  const check = (t: typeof table) => (t ? checkCellTable(t, design ? schematicRefs(design) : new Set(), ids) : []);
  switch (sub) {
    case "table": {
      if (values.json) say(JSON.stringify(table ?? null, null, 2));
      else say(tableText(cell.id, table ?? null));
      const f = check(table);
      for (const x of f) say(`${x.level === "error" ? "✗" : "!"} ${x.message}`);
      return f.some((x) => x.level === "error") ? 1 : 0;
    }
    case "row": {
      const [what, arg] = rest;
      let t = table ?? emptyTable();
      if (what === "set" && arg) t = setRow(t, JSON.parse(arg) as CellRow);
      else if (what === "remove" && arg) t = removeRow(t, arg);
      else return (say(cellUsage), 1);
      const errors = check(t).filter((x) => x.level === "error");
      if (errors.length) return (say(`Not written:\n${errors.map((x) => `✗ ${x.message}`).join("\n")}`), 1);
      say(`Wrote ${writeCellTableText(kb, cell.dir, cellTableText(t))}`);
      say(tableText(cell.id, t));
      return 0;
    }
    case "bom": {
      if (!design) return (say(`${cell.id} has no schematic`), 1);
      const applied = applyRow(design, table, values.row);
      // A Simulation only config (Qixi Q0022) builds nothing, so it has no BOM: the same refusal as Export BOM….
      if (applied.row?.kind === "simulation") return (say(`${applied.row.row} is Simulation only: it has no bill of materials${values.row ? "" : " (it is the default config; pick a Build one with --row)"}`), 1);
      if (applied.row) say(`Row ${applied.row.row}${applied.row.partNumber ? ` (${applied.row.partNumber})` : ""}${applied.applied.length ? `: ${applied.applied.join(", ")}` : ""}`);
      for (const w of applied.warnings) say(`! ${w}`);
      process.stdout.write(bomCsv(applied.project, applied.row ? { excludeDnp: true } : {}));
      return 0;
    }
  }
  say(cellUsage);
  return 1;
}
