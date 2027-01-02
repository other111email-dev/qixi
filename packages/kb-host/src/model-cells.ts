/**
 * Which cell a model belongs to (Qixi Q0020, batch 32 g8): shared by the kbSchemaVersion 9 migration (kb-v9.ts) and
 * the model writer (`sim.model.write`, packages/server/src/sim/models.ts), so both put a part's model in the same place.
 *
 * - A part number belongs to the library cell whose name, part number or an alternate's part number it is (the
 *   knowledge base's own `parts` library first, then the other libraries), else to a project cell of that name.
 * - When no cell has it, a new cell in `libraries/parts/` holds it: a plain box symbol with the model's ports (FITTED),
 *   its sourcing the part number, its provenance the model's. Said to the person each time.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bareCellPath, cellFolderOf, cellKeyOf, cellNameOf, libraryCellFolder, libraryCellId, libraryReadmeText, OWN_PARTS_LIBRARY, parseFrontMatter } from "@zhinu/kb";
import { LIBRARY_SCHEMA_VERSION, LibraryCell, modelCellSymbol, saveLibraryCell } from "@zhinu/core";
import { cellFolders } from "./cell-layout.ts";

const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const isDir = (p: string) => !!lstat(p)?.isDirectory();
const isFile = (p: string) => !!lstat(p)?.isFile();
const entries = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};
const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A cell's front matter ({} when it has no README yet, as a cell just made; undefined: one that can't be read, noted). */
export function cellFm(kb: string, d: string, note: (m: string) => void = () => {}): Record<string, unknown> | undefined {
  const t = readText(join(kb, d, "README.md"));
  if (t === undefined) return {};
  try {
    const fm = parseFrontMatter(t).fm as Record<string, unknown>;
    return isObj(fm) ? fm : undefined;
  } catch (e) {
    note(`${d}/README.md: its front matter can't be read (${(e as Error).message.split("\n")[0]}); its models are left where they are`);
    return undefined;
  }
}

const norm = (s: string) => s.toUpperCase().replace(/[\s_-]+/g, ""); // as core's modelForPart

/** A cell's id (its README's, else what a library cell's would be). */
export function cellIdOf(d: string, fm: Record<string, unknown>): string {
  if (typeof fm.id === "string" && fm.id) return fm.id;
  return d.startsWith("libraries/") ? libraryCellId(d.split("/")[1] ?? "", String(fm.name ?? cellNameOf(d))) : `cell-${cellKeyOf(d).replace(/\//g, "-")}`.toLowerCase();
}

export interface ModelCellInfo {
  /** The cell's folder, relative to the knowledge base. */
  dir: string;
  id: string;
  library?: string;
  /** What it is called: name, title, part number, alternates' part numbers. */
  names: string[];
  /** Entry ids taken (on disk, or planned). */
  taken: Set<string>;
}

/** Every cell of the knowledge base: library cells first (the knowledge base's own `parts` library before others), then project cells. */
export function cellInfos(kb: string, note: (m: string) => void = () => {}): ModelCellInfo[] {
  const out: ModelCellInfo[] = [];
  const order = (d: string) => (d.startsWith(`libraries/${OWN_PARTS_LIBRARY}/`) ? 0 : d.startsWith("libraries/") ? 1 : 2);
  for (const d of [...cellFolders(kb)].sort((a, b) => order(a) - order(b) || a.localeCompare(b))) {
    const fm = cellFm(kb, d, note);
    if (!fm) continue;
    const sourcing = isObj(fm.sourcing) ? fm.sourcing : {};
    const alt = Array.isArray(sourcing.alternates) ? (sourcing.alternates as unknown[]).filter(isObj).map((a) => String(a.mpn ?? "")) : [];
    const names = [fm.name, fm.title, fm.partNumber, sourcing.mpn, ...alt].filter((x): x is string => typeof x === "string" && !!x.trim());
    out.push({ dir: d, id: cellIdOf(d, fm), ...(d.startsWith("libraries/") ? { library: d.split("/")[1]! } : {}), names, taken: new Set(entries(join(kb, d, "views", "models"))) });
  }
  return out;
}

/** The cell a part number belongs to: a library cell by name or part number, else a project cell by name. */
export function cellForPart(cells: ModelCellInfo[], mpn: string, aliases: string[] = []): ModelCellInfo | undefined {
  const want = [mpn, ...aliases].map(norm).filter(Boolean);
  return cells.find((c) => c.library && c.names.some((n) => want.includes(norm(n)))) ?? cells.find((c) => !c.library && c.names.some((n) => want.includes(norm(n))));
}

/** A cell by its id, its folder (relative), the "my/<folder>" it had before Qixi Q0084, or its folder's last part / name when that is unique. */
export function cellByRef(cells: ModelCellInfo[], ref: string): ModelCellInfo | undefined {
  const own = /^my\//.test(ref.trim()), r = bareCellPath(ref.trim().replace(/\/+$/, "").replace(/^my\//, ""));
  const at = (c: ModelCellInfo) => bareCellPath(c.dir);
  const k = r.toLowerCase();
  // That one was a folder, never an id: another cell may carry it as its id.
  const folder = own ? cells.filter((c) => at(c).endsWith(`/${r}`)) : [];
  if (folder.length) return folder.find((c) => c.dir.startsWith("projects/")) ?? folder[0];
  const exact = cells.find((c) => c.id.toLowerCase() === k || at(c) === r);
  if (exact) return exact;
  const byName = cells.filter((c) => at(c).endsWith(`/${r}`) || c.names.some((n) => n.toLowerCase() === k));
  return byName.length === 1 ? byName[0] : undefined;
}

/**
 * A new cell in the knowledge base's own library to hold a model of a part no cell has (its files, relative to the
 * knowledge base; the library's README too when the library is new). `prov`: the model's provenance (D0111 stamp).
 */
export function newModelCell(kb: string, part: { mpn: string; manufacturer?: string }, ports: string[], prov: Record<string, unknown>, o: { now: string; by: string; why: string; from: string; taken?: string[]; /** Before kbSchemaVersion 22 (the v9 migration): a folder without `.cell`. */ plain?: boolean }): { dir: string; id: string; library: string; files: Record<string, string> } {
  const lib = OWN_PARTS_LIBRARY;
  const libDir = `libraries/${lib}`;
  const files: Record<string, string> = {};
  if (!isFile(join(kb, libDir, "README.md"))) files[`${libDir}/README.md`] = libraryReadmeText({ name: lib, title: "Parts", description: "The knowledge base's own parts.", schemaVersion: LIBRARY_SCHEMA_VERSION });
  const base = libraryCellFolder(part.mpn);
  let folder = base;
  for (let i = 2; isDir(join(kb, libDir, folder)) || isDir(join(kb, libDir, cellFolderOf(folder))) || (o.taken ?? []).some((t) => bareCellPath(t) === `${libDir}/${folder}`); i++) folder = `${base}_${i}`;
  const onDisk = o.plain ? folder : cellFolderOf(folder);
  const human = prov.origin === "human";
  const cell = LibraryCell.parse({
    id: libraryCellId(lib, folder),
    name: part.mpn,
    kind: "ic",
    description: `Made to hold the simulation model of ${part.mpn} (${o.from}): no library cell had this part number (Qixi Q0020). Its symbol is a plain box with the model's ports (FITTED); replace it with the part's real symbol.`,
    symbol: modelCellSymbol(part.mpn, ports),
    sourcing: { mpn: part.mpn, ...(part.manufacturer ? { manufacturer: part.manufacturer } : {}) },
    provenance: {
      origin: human ? "human" : "ai",
      createdBy: human ? { kind: "human", id: String(prov.by ?? o.by) } : { kind: "agent", id: String(prov.by ?? o.by), model: String(prov.model ?? prov.by ?? "unknown"), provider: String(prov.provider ?? "unknown") },
      createdAt: String(prov.date ?? o.now),
      why: o.why,
      verification: { level: "unverified", stale: false, history: [] },
    },
  });
  for (const [p, t] of Object.entries(saveLibraryCell(lib, cell))) files[`${libDir}/${p.replace(/^[^/]+/, onDisk)}`] = t;
  return { dir: `${libDir}/${onDisk}`, id: cell.id!, library: lib, files };
}
