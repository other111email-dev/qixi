/**
 * The open cell's table and the row this page shows (Qixi Q0007, batch 27 e10): a configurable cell (options, SKUs,
 * variants in the cell's config view `<cell>/views/config/config.jsonl`, Q0021) is shown as one of its rows; the cell pill names it ("workstation · WS-A") and
 * switches it; the BOM table and the layout (unfitted parts marked DNP) follow it. The default is the config view's
 * (its header's `default`, else the first).
 * Kept per cell for this page (not saved: the table is the cell's, which row someone looks at is theirs).
 */
import { useEffect, useSyncExternalStore } from "react";
import { applyRow, type CellRowsTable, defaultRow, inView, isViewFolder, type Project, unfittedRefs } from "@zhinu/core";
import type { SessionClient } from "@zhinu/core";

interface State {
  tables: Map<string, CellRowsTable | null>;
  rows: Map<string, string>;
  version: number;
}
const state: State = { tables: new Map(), rows: new Map(), version: 0 };
const listeners = new Set<() => void>();
const bump = () => {
  state.version++;
  for (const f of listeners) f();
};

export const cellRows = {
  subscribe(f: () => void) {
    listeners.add(f);
    return () => listeners.delete(f);
  },
  version: () => state.version,
  table: (cell: string) => state.tables.get(cell) ?? null,
  /** The config shown for a cell: the one picked, else the default; none when it has no configs. */
  row(cell: string): string | undefined {
    const t = state.tables.get(cell);
    if (!t?.rows.length) return undefined;
    const picked = state.rows.get(cell);
    return picked && t.rows.some((r) => r.row === picked) ? picked : defaultRow(t)!;
  },
  setRow(cell: string, row: string) {
    state.rows.set(cell, row);
    bump();
  },
  setTable(cell: string, t: CellRowsTable | null) {
    state.tables.set(cell, t);
    bump();
  },
};

/**
 * The reads under way, one per connection and cell (batch 41 z1): the schematic, the layout, the BOM and the table
 * windows each asked for the same table as the cell opened. Bound: the reads in flight; each entry goes when its read
 * answers. A read for a changed file (`again`) never joins one that started before the change.
 */
const reading = new WeakMap<object, Map<string, Promise<void>>>();

/** Read the open cell's table from the session (again when `stamp` changes: a file changed on disk). */
export function loadCellTable(client: Pick<SessionClient, "call" | "on"> | undefined, cell: string, again = false): Promise<void> {
  if (!client || !cell) return Promise.resolve();
  const mine = reading.get(client) ?? new Map<string, Promise<void>>();
  reading.set(client, mine);
  const was = mine.get(cell);
  if (was && !again) return was;
  const p = readCellTable(client, cell).finally(() => {
    if (mine.get(cell) === p) mine.delete(cell);
  });
  mine.set(cell, p);
  return p;
}
async function readCellTable(client: Pick<SessionClient, "call" | "on">, cell: string): Promise<void> {
  try {
    const r = await client.call("cell.table", {});
    cellRows.setTable(cell, r.table && r.table.rows.length ? r.table : null);
  } catch {
    cellRows.setTable(cell, null); // no knowledge base, or a table that doesn't parse (the release check says so)
  }
}

/** The open cell's table and shown row; loads the table when the cell (or `stamp`) changes. */
export function useCellRows(client: Pick<SessionClient, "call" | "on"> | undefined, cell: string, stamp?: unknown): { table: CellRowsTable | null; row: string | undefined; setRow(row: string): void } {
  useSyncExternalStore(cellRows.subscribe, cellRows.version);
  useEffect(() => {
    if (!cell) return;
    // A `stamp` means a file changed: never join a read that started before.
    void loadCellTable(client, cell, stamp !== undefined);
    // The table written by anyone (an agent's set_config, `zhinu cell row`): read again.
    return client?.on("kbChanged", (k) => {
      if (k.paths.some((x) => x.endsWith("table.jsonl") || x.endsWith("views/config/config.jsonl") || (isViewFolder(x) && inView(x, "config")))) void loadCellTable(client, cell, true);
    });
  }, [client, cell, stamp]);
  return { table: cellRows.table(cell), row: cellRows.row(cell), setRow: (row) => cellRows.setRow(cell, row) };
}

/** The project as the shown row builds it (unfitted parts DNP, changed values), or as it is without a table. */
export function projectForShownRow(p: Project, cell: string): Project {
  const t = cellRows.table(cell);
  return t ? applyRow(p, t, cellRows.row(cell)).project : p;
}

/** Designators the shown row leaves unfitted. */
export function shownUnfitted(cell: string): Set<string> {
  const t = cellRows.table(cell);
  return t ? unfittedRefs(t, cellRows.row(cell)) : new Set();
}

/**
 * The schematic of a config (BOM & configs, Qixi Q0022): its parts not fitted drawn faint and crossed, over the sheet.
 * Returns the designators drawn (the canvas's `data-unfitted`, for tests).
 */
export function drawUnfitted(
  ctx: CanvasRenderingContext2D,
  v: { scale: number; ox: number; oy: number },
  project: Project,
  scene: { file: string; path: string },
  boxes: Map<string, { min: { x: number; y: number }; max: { x: number; y: number } }>,
  off: ReadonlySet<string>,
  colors: { background: string; line: string },
): string[] {
  if (!off.size) return [];
  const doc = project.sheets[scene.file];
  if (!doc) return [];
  const drawn: string[] = [];
  ctx.save();
  for (const s of doc.symbols) {
    const ref = s.annotations.find((a) => a.path === scene.path)?.reference ?? s.fields["Reference"];
    const b = ref && off.has(ref) ? boxes.get(s.uuid) : undefined;
    if (!b) continue;
    const pad = 0.8;
    const x0 = (b.min.x - pad) * v.scale + v.ox, y0 = (b.min.y - pad) * v.scale + v.oy;
    const x1 = (b.max.x + pad) * v.scale + v.ox, y1 = (b.max.y + pad) * v.scale + v.oy;
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = colors.background;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.globalAlpha = 0.8;
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = Math.max(1, v.scale * 0.2);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.moveTo(x1, y0);
    ctx.lineTo(x0, y1);
    ctx.stroke();
    drawn.push(ref!);
  }
  ctx.restore();
  return drawn;
}
