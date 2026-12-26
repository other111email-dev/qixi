/**
 * A KiCad file (`fixture/…`, `demo/…`) is a cell of its own from its first edit on, and has the cell's id from then on
 * (Qixi Q0084). The specs share one server, so whether an earlier one has edited it isn't known here: both names are
 * that same cell.
 */
const OLD = /^(?:my|demo|fixture)\//;
/** The names cell `id` may have: as given, and once it is kept. */
export const cellIds = (id: string): string[] => [id, ...(OLD.test(id) ? [id.split("/").pop()!] : [])];
/** A selector for what is about cell `id`: byCell("data-design", "fixture/rc_filter"). */
export const byCell = (attr: string, id: string): string => `:is(${cellIds(id).map((x) => `[${attr}="${x}"]`).join(", ")})`;
/** For toMatch / toHaveAttribute. */
export const cellIdRe = (id: string): RegExp => new RegExp(`^(?:${cellIds(id).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})$`);
