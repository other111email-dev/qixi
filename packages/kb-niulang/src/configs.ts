/**
 * Niulang's configurations (named parameter sets, Niulang 0165) are configs of the cell's config view since
 * kbSchemaVersion 10 (Qixi Q0021, batch 32 g9): a config with `params` is a configuration, its parameter values the
 * config's changes. Ben, 2026-12-10, on the config mockup: "bracket: short" is a config of the bracket cell. The
 * part's 3D view keeps its parameters and which configuration is active; the parameter table reads and writes the
 * configurations here.
 */
import { type CellRow, cellTableText, emptyTable, parseCellTable } from "@zhinu/core";
import { cellPaths } from "@zhinu/kb";
import { readCellTableText, writeCellTableText } from "@zhinu/kb-host";
import type { ParamTable } from "@niulang/core";

type Configuration = ParamTable["configurations"][number];

/** The config view's file of a cell (relative). */
export const configViewPath = (cellDir: string) => cellPaths(cellDir).config;

/** The cell's configurations (its configs with `params`), or undefined when its config view has none. */
export function configurationsOf(root: string, cellDir: string): Configuration[] | undefined {
  const text = readCellTableText(root, cellDir);
  if (text === undefined) return undefined;
  let rows: CellRow[];
  try {
    rows = parseCellTable(text).rows;
  } catch {
    return undefined; // a config view that doesn't read: the release check and kb check say why
  }
  const out = rows.filter((r) => r.params !== undefined).map((r) => ({ name: r.row, values: { ...r.params! }, ...(typeof r.note === "string" && r.note ? { note: r.note } : {}) }));
  return out.length ? out : undefined;
}

/**
 * Write the cell's configurations into its config view: each one's values as its config's `params` (a config of the
 * same name keeps its other changes); a configuration removed or renamed takes its params away (and its config, when
 * that held nothing else and no other config is based on it nor is it the default). Returns the file written, undefined when nothing changed.
 */
export function writeConfigurations(root: string, cellDir: string, configs: readonly Configuration[]): string | undefined {
  const cur = readCellTableText(root, cellDir);
  const t = cur !== undefined ? parseCellTable(cur) : emptyTable();
  const names = new Set(configs.map((c) => c.name));
  // A config another one is based on, or the default, stays (without its params): dropping it would leave them dangling.
  const named = new Set([...t.rows.filter((r) => r.basedOn).map((r) => r.basedOn!), ...(t.default ? [t.default] : [])]);
  const rows: CellRow[] = t.rows.flatMap((r) => {
    if (r.params === undefined || names.has(r.row)) return [r];
    const { params: _p, note: _n, ...rest } = r;
    return Object.keys(rest).length > 1 || named.has(r.row) ? [rest as CellRow] : [];
  });
  for (const c of configs) {
    const i = rows.findIndex((r) => r.row === c.name);
    const row: CellRow = { ...(i >= 0 ? rows[i]! : { row: c.name }), params: { ...c.values } };
    if (c.note) row.note = c.note;
    else delete row.note;
    if (i >= 0) rows[i] = row;
    else rows.push(row);
  }
  if (cur === undefined && !rows.length) return undefined;
  const text = cellTableText({ ...t, rows });
  if (text === cur) return undefined;
  return writeCellTableText(root, cellDir, text);
}
