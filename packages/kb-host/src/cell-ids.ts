/**
 * One id for a cell (Qixi Q0084). Until batch 50 a cell had two: Zhinü's `my/<folder>` (or, for a copy of a KiCad file,
 * the file's address `demo/<name>`) and Niulang's, the id its README carries. The README's is the one: it is unique in
 * the knowledge base (Q0007), links and units already use it, and it stays when the cell moves.
 *
 *  - `cellIdAt` says a cell's id. Two cells that carry the same id (a folder copied by hand) are each called by their
 *    folder, `projects/<project>/<cell>`: a name that means two cells never opens one of them by chance.
 *  - `resolveCell` finds a cell by what is written down about it and never guesses: calls, saves and stored lists go
 *    through it. `cellOfOldLink` also tries the folder's name, for opening an old link, and nothing else.
 */
import { basename } from "node:path";
import { cellIndex, cellIndexOnce, type CellEntry } from "./cell-index.ts";

/** Every cell's id by its folder, worked out once per index (`cellIndex` gives the same one while nothing changed). */
const idsOf = new WeakMap<readonly CellEntry[], Map<string, string>>();
function idsByDir(index: readonly CellEntry[]): Map<string, string> {
  let ids = idsOf.get(index);
  if (!ids) {
    const times = new Map<string, number>();
    for (const c of index) times.set(c.id, (times.get(c.id) ?? 0) + 1);
    ids = new Map(index.map((c) => [c.dir, times.get(c.id)! > 1 ? c.dir : c.id]));
    idsOf.set(index, ids);
  }
  return ids;
}

/** A cell's id: its README's when no other cell carries it, else its folder in the knowledge base. */
export const cellIdOfEntry = (c: CellEntry, index: readonly CellEntry[]): string => idsByDir(index).get(c.dir) ?? c.id;

/** The id of the cell in `dir` (relative to the knowledge base); undefined: no cell folder there. */
export const cellIdAt = (kb: string, dir: string, index: readonly CellEntry[] = cellIndex(kb)): string | undefined => idsByDir(index).get(dir);

/** Everything that means this cell and no other: for finding it in what was written with an older name (a chat's lines, a part's Design field). */
export const cellNames = (kb: string, c: CellEntry, index: CellEntry[]): string[] => [...new Set([cellIdOfEntry(c, index), c.id, `my/${c.folder}`, ...(c.source ? [c.source] : [])])].filter((n) => cellOfOldLink(kb, n, index)?.dir === c.dir);

const only = (list: CellEntry[]): CellEntry | undefined => (list.length === 1 ? list[0] : undefined);

/** Names from before Q0084, each kind by its own rule: they were folders and addresses, so never tried as ids first. */
const OLD_NAME = /^(my\/|lib:|demo\/|fixture\/)/;
export const isOldCellName = (ref: string): boolean => OLD_NAME.test(ref);

/**
 * The cell a name means, only by what is written down about it, so a write that names a cell can't land in another:
 *  - its id; its folder or a path in it; a folder its README says it had (`formerPaths`);
 *  - `my/<x>`: the cell whose id is x, unless another's folder is called x (Zhinü's old name was the folder's, and a
 *    cell's id was its folder's name when it was made);
 *  - `demo/<name>`, `fixture/<name>`: the copy whose README says it was made from that file (of several, the first project's);
 *  - `lib:<library>/<name>`: the library's cell of that folder or name.
 * Undefined when there is none, or when the name means several. A folder's name alone is not enough: `cellOfOldLink`.
 */
export function resolveCell(kb: string, ref: string, index = cellIndex(kb)): CellEntry | undefined {
  const r = ref.replace(/\\/g, "/").replace(/\/+$/, "").trim();
  if (!r) return undefined;
  if (r.startsWith("my/")) {
    const x = r.slice(3), c = only(index.filter((e) => e.id === x));
    return c && (c.folder === x || !index.some((e) => e.folder === x)) ? c : undefined;
  }
  if (r.startsWith("lib:")) {
    const [library, ...rest] = r.slice(4).split("/");
    const name = rest.join("/"), inLib = index.filter((c) => c.top === "libraries" && c.home === library);
    return only(inLib.filter((c) => c.folder === name)) ?? only(inLib.filter((c) => c.name === name));
  }
  if (OLD_NAME.test(r)) {
    const made = index.filter((c) => c.source === r);
    return made.find((c) => c.top === "projects") ?? made[0];
  }
  const byId = index.filter((c) => c.id === r);
  if (byId.length) return only(byId);
  return index.find((c) => r === c.dir || r.startsWith(`${c.dir}/`)) ?? only(index.filter((c) => (c.formerPaths ?? []).some((f) => r === f || r.startsWith(`${f}/`))));
}

/**
 * The cell an old link opens: as `resolveCell`, else by the folder's name in `my/<folder>`, when exactly one
 * cell fits. A path isn't guessed: `projects/<project>/<cell>` is today's id of a cell whose id two carry. A guess (`guess: true`), so only for opening
 * something from outside, or reading what an old name says: never for where a thing is written, for an open window's
 * cell or for a stored list. A bare word is an id, and an id is never guessed.
 */
export function cellOfOldLink(kb: string, ref: string, index = cellIndex(kb)): (CellEntry & { guess?: true }) | undefined {
  const known = resolveCell(kb, ref, index);
  if (known) return known;
  if (!ref.startsWith("my/")) return undefined;
  const folder = ref.slice(3).replace(/\/+$/, "");
  const c = only(index.filter((e) => e.folder === folder)) ?? (index.some((e) => e.folder === folder) ? undefined : only(index.filter((e) => (e.formerPaths ?? []).some((f) => basename(f) === folder))));
  return c && { ...c, guess: true };
}

/**
 * The cell a write names, or an error. A folder's name isn't enough to write by (Qixi Q0084): when a cell's folder has
 * the name, the error says that cell's id, so whoever asked can say which one they mean.
 */
export function cellToWrite(kb: string, ref: string, index = cellIndex(kb)): CellEntry {
  const c = resolveCell(kb, ref, index);
  if (c) return c;
  const folder = ref.replace(/\/+$/, "").split("/").pop();
  const like = index.filter((e) => e.folder === folder).map((e) => `"${cellIdOfEntry(e, index)}" (${e.dir})`);
  throw new Error(`No cell "${ref}" in this knowledge base${like.length ? `. By its folder's name it could be ${like.join(" or ")}: name it by its id` : ""}`);
}

/** Today's id of the cell `ref` means, or `ref` itself when it means none (a KiCad file not kept yet, a cell deleted since). Never a guess. */
export function cellIdNow(kb: string, ref: string, index = cellIndex(kb)): string {
  const c = resolveCell(kb, ref, index);
  return c ? cellIdOfEntry(c, index) : ref;
}

const list = (names: string) => names.trim().split(/\s+/);
/**
 * Which parameters of which calls are cells' ids. By call, for the same word is something else elsewhere: `cell` in
 * `libraries.*`, `masks.*` and Niulang's `library.*` is a library cell's name (packages/server/src/cell-params.test.ts
 * says which are left out, and fails when a call with such a parameter is in neither list).
 */
export const CELL_PARAMS: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([
  ...list("cell.open cell.pages cell.outline cell.symbol cell.updateParts cell.saveSymbol cell.removeSymbol").map((m) => [m, ["id"]] as const),
  ...list("bom.whole bom.plan bom.setPlan bom.setLines cell.table cell.copy cell.setRow cell.removeRow cell.move examples.newer kb.conflicts steps.get steps.show steps.clear port.netlist files.write code.write sim.testbench.list knowledge.wiki knowledge.talk knowledge.restore knowledge.wikiExport").map((m) => [m, ["cell"]] as const),
  ["chat.recent", ["cell", "design", "item"]],
  ["arms.of", ["assembly"]],
  ["arms.set", ["arm.assembly"]],
  ...list("kb.ink.list kb.ink.across.list kb.whiteboard.list kb.whiteboard.get kb.whiteboard.put kb.whiteboard.rename kb.whiteboard.remove kb.keep").map((m) => [m, ["item"]] as const),
  ...list(`item.get assembly.get open body.get feature.add drawing.create drawing.list draw.read draw.keep draw.check review.last review.before
    walkthrough.get walkthrough.set walkthrough.play sketch.list sketch.edit step.import direct pad measure measurements.get measurements.clear measurements.set
    params.get params.set tolerance.get colour.set make.get make.check mass.get export.mesh export.parts slicer.slice slicer.stop slicer.now slicer.save slicer.open sheet.flat strength.get strength.field strength.set
    strength.run vibration.get vibration.field vibration.set vibration.run heat.get heat.field heat.time heat.set heat.run motion.get motion.frames motion.set
    motion.run motion.export motion.scene motion.drive motion.steer motion.driving library.add`).map((m) => [`niulang.${m}`, ["item"]] as const),
  ...list(`assembly.supplied assembly.remove assembly.mirror assembly.place assembly.shape drive interface.add interface.propose fit.check across mates.get mate.hit mate.propose mate.add
    mate.edit mate.decide mate.remove mate.suggest route.get route.set route.remove route.decide route.length route.lengthDecide route.drive clash.check
    clash.sweep clash.settings explode library.place`).map((m) => [`niulang.${m}`, ["assembly"]] as const),
  ["niulang.assembly.add", ["assembly", "item"]],
  ["niulang.assembly.create", ["parts[].item"]],
]);

/** `v` with what is at `path` (`cell`, `arm.assembly`, `parts[].item`) through `now`; the same object when nothing changed. */
function withNow(v: unknown, path: string[], now: (ref: string) => string): unknown {
  if (Array.isArray(v)) {
    const next = v.map((x) => withNow(x, path, now));
    return next.some((x, i) => x !== v[i]) ? next : v;
  }
  if (!path.length) return typeof v === "string" && v ? now(v) : v;
  if (!v || typeof v !== "object") return v;
  const o = v as Record<string, unknown>, k = path[0]!, was = o[k], next = withNow(was, path.slice(1), now);
  return next === was ? v : { ...o, [k]: next };
}

/**
 * A call's parameters with every cell in them by today's id (the session's calls, Niulang's commands, agents' tools:
 * everything that arrives goes through here). Exact names only: a name that means no cell stays as it is, for the call
 * to refuse or, where it makes one (`sketch.edit`), to make. The same object when nothing changed.
 */
export function cellNamesNow<T>(kb: string, method: string, params: T): T {
  const paths = CELL_PARAMS.get(method);
  if (!paths || !params || typeof params !== "object" || Array.isArray(params)) return params;
  const index = cellIndexOnce(kb);
  const now = (ref: string) => cellIdNow(kb, ref, index());
  return paths.reduce<unknown>((v, path) => withNow(v, path.replaceAll("[]", "").split("."), now), params) as T;
}
