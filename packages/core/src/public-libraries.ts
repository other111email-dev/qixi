/**
 * The libraries Qixi can get and update as a whole (Qixi Q0577), and what the Library window groups and filters by
 * (Q0580). They come from one public repository, where a part's name is used once: a part that moves from one of these
 * libraries to another is the same part, with the same versions, so a design bound to it under the old one finds it.
 */
import { type CellTableRow, type Library, type LibraryCell, type LibraryTagField, type PartKind } from "./library.ts";
import { GENERIC_LIBRARY, type StackEntry } from "./library-stack.ts";

export interface PublicLibrary {
  /** Its name and folder, `libraries/<name>/`. */
  name: string;
  /** Shown name. */
  title: string;
  /** What's in it, in a few words. */
  about: string;
  /** Its folder in the repository. */
  from: string;
}
export const SHARED_PARTS = "shared";
export const JLC_PARTS = "jlc-parts";
export const PUBLIC_LIBRARIES: readonly PublicLibrary[] = [
  { name: JLC_PARTS, title: "JLC parts", about: "Real parts on JLCPCB's list", from: "jlc-parts" },
  { name: SHARED_PARTS, title: "Qixi shared parts", about: "Parts people share", from: "parts" },
];
export const publicLibrary = (name: string | undefined): PublicLibrary | undefined => PUBLIC_LIBRARIES.find((l) => l.name === name);

/** Are these the same library part? One that moved between the public libraries is. */
export const samePart = (a: { library: string; cell: string }, b: { library: string; cell: string }): boolean =>
  a.cell === b.cell && (a.library === b.library || (!!publicLibrary(a.library) && !!publicLibrary(b.library)));

/**
 * Where a library's cell is: in that library, in the one it is listed from by link (Q0009 point 3), or in the public
 * library it moved to. Undefined: nowhere here. `get` gives a library, or undefined or an error when it isn't here.
 */
export function cellHome(get: (library: string) => Library | undefined, library: string, name: string): { lib: Library; cell: LibraryCell } | undefined {
  const at = (l: string) => {
    try {
      const lib = get(l);
      return lib && Object.hasOwn(lib.cells, name) ? { lib, cell: lib.cells[name]! } : undefined;
    } catch {
      return undefined;
    }
  };
  const own = at(library);
  if (own) return own;
  let link: string | undefined;
  try {
    link = get(library)?.links?.[name]?.library;
  } catch {
    // not here
  }
  if (link && link !== library) return at(link);
  if (publicLibrary(library)) for (const l of PUBLIC_LIBRARIES) if (l.name !== library) {
    const moved = at(l.name);
    if (moved) return moved;
  }
  return undefined;
}

/** What a category is called. Kinds have a name each; a library's own words are shown as they are. */
export const KIND_NAME: Record<PartKind, string> = {
  resistor: "Resistors", potentiometer: "Potentiometers", capacitor: "Capacitors", inductor: "Inductors", diode: "Diodes", led: "LEDs", zener: "Zener diodes",
  "bjt-npn": "NPN transistors", "bjt-pnp": "PNP transistors", "mosfet-n": "N-MOSFETs", "mosfet-p": "P-MOSFETs",
  opamp: "Op amps", comparator: "Comparators", crystal: "Crystals", switch: "Switches", fuse: "Fuses", connector: "Connectors", source: "Sources", battery: "Batteries",
  power: "Power symbols", nport: "N-port blocks", ic: "ICs", module: "Modules", other: "Other",
};
export const categoryName = (k: string): string => KIND_NAME[k as PartKind] ?? k;
const plain = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "").replace(/(?<=batter)ies$/, "y").replace(/(?<=switch|fuse)e?s$/, "").replace(/s$/, "");
const KIND_OF = new Map(Object.entries(KIND_NAME).map(([k, n]) => [plain(n), k]));

/**
 * The categories a cell is under, for people looking (Q0580 point 4, Zhinü D0347): its kind, and its tags. A tag is a
 * `category:<name>` keyword, or a keyword that is a kind's own name ("op amp" on an LM358, whose kind is ic). Part
 * lookup goes on comparing the one kind (D0206).
 */
export function cellCategories(c: Pick<LibraryCell, "kind" | "keywords">): string[] {
  const tags = c.keywords.flatMap((k) => (k.startsWith("category:") ? [KIND_OF.get(plain(k.slice(9))) ?? k.slice(9).trim()] : KIND_OF.has(plain(k)) ? [KIND_OF.get(plain(k))!] : []));
  const all = [...new Set([c.kind as string, ...tags])].filter(Boolean);
  return all.length > 1 ? all.filter((k) => k !== "other") : all;
}

/** One part number of a cell: a row of its table, or the cell itself. */
export interface CellPartNumber { mpn?: string; manufacturer?: string; lcsc?: string; tags: string[]; /** The inputs that make it, with the package. */ values: Record<string, string>; row?: number }
const handTags = (c: Pick<LibraryCell, "keywords">): string[] => c.keywords.flatMap((k) => (k.startsWith("tag:") && k.slice(4).trim() ? [k.slice(4).trim()] : []));
type Tagged = Pick<LibraryCell, "table" | "sourcing" | "keywords">;
/**
 * A cell's part numbers, each with its tags (Q0580): those written by hand, for the cell (`tag:<name>` keyword) or the
 * row (`identity.tags`), and those its library offers from a field it has anyway (`fields`, the README's `tagFields`),
 * so a fact is never kept twice. A row's own field counts; the cell's only where no row has one. Facts of the datasheet
 * view (RoHS) can come the same way: one more place for a field to be read from, here.
 */
export function partNumbers(c: Tagged, fields: readonly LibraryTagField[] = []): CellPartNumber[] {
  const hand = handTags(c), own = c.sourcing, rows = c.table?.rows ?? [];
  const at = (o: object | undefined, f: string) => {
    const v = o && Object.hasOwn(o, f) ? (o as Record<string, unknown>)[f] : undefined;
    return typeof v === "string" && v ? v : undefined;
  };
  const shared = fields.map((f) => ({ ...f, cell: rows.some((r) => at(r.identity, f.field)) ? undefined : at(own, f.field) }));
  const tagsOf = (row?: CellTableRow["identity"]) => [...new Set([
    ...shared.flatMap((f) => { const v = at(row, f.field) ?? f.cell; return v ? [f.show && Object.hasOwn(f.show, v) ? f.show[v]! : v] : []; }),
    ...(row?.tags ?? "").split("|").map((x) => x.trim()).filter(Boolean), ...hand,
  ])];
  const out = rows.flatMap((r, row): CellPartNumber[] => {
    const { mpn, manufacturer, lcsc } = r.identity ?? {};
    return mpn || lcsc ? [{ ...(mpn ? { mpn } : {}), ...(manufacturer ? { manufacturer } : {}), ...(lcsc ? { lcsc } : {}), tags: tagsOf(r.identity), values: r.values, row }] : [];
  });
  if (out.length || !(own?.mpn || own?.lcsc)) return out;
  return [{ ...(own.mpn ? { mpn: own.mpn } : {}), ...(own.manufacturer ? { manufacturer: own.manufacturer } : {}), ...(own.lcsc ? { lcsc: own.lcsc } : {}), tags: tagsOf(), values: {} }];
}
/** A cell's tags, each with how many part numbers have it (1 for a cell that has none to count); undefined: no tags. */
export function tagCounts(c: Tagged, fields: readonly LibraryTagField[] = []): Record<string, number> | undefined {
  const n = new Map<string, number>(handTags(c).map((t) => [t, 0]));
  for (const p of partNumbers(c, fields)) for (const t of p.tags) n.set(t, (n.get(t) ?? 0) + 1);
  return n.size ? Object.fromEntries([...n].map(([t, x]) => [t, x || 1])) : undefined;
}
/** The cell with only the part numbers that have a tag: what its inputs then offer. The same cell when there is nothing to narrow. */
export function onlyTagged(c: LibraryCell, tag: string | undefined, fields: readonly LibraryTagField[] = []): LibraryCell {
  if (!tag || !c.table) return c;
  const keep = new Set(partNumbers(c, fields).filter((p) => p.tags.includes(tag)).map((p) => p.row));
  return keep.size ? { ...c, table: { ...c.table, rows: c.table.rows.filter((_, i) => keep.has(i)) } } : c;
}
/** A library's shown name. */
export const libraryTitle = (name: string, title?: string): string => publicLibrary(name)?.title ?? (name === GENERIC_LIBRARY ? "Qixi generic parts" : title || name);

/** `links.json` in a library's folder: cells of other libraries that it lists, by id, never as copies (Q0009 point 3). */
export const LIBRARY_LINKS_FILE = "links.json";
export const LIBRARY_LINKS_VERSION = 1;
export interface LibraryLink { id: string; library: string }

/**
 * A design's stack that names the shared parts also takes from JLC parts, right after them and by the same rule, until
 * the stack says something of its own about JLC parts: those parts were in the shared library (Q0577). `here`: they are
 * in this knowledge base.
 */
export function withJlcParts(stack: readonly StackEntry[], here: boolean): StackEntry[] {
  const at = stack.findIndex((e) => e.library === SHARED_PARTS);
  return here && at >= 0 && !stack.some((e) => e.library === JLC_PARTS) ? [...stack.slice(0, at + 1), { library: JLC_PARTS, policy: stack[at]!.policy }, ...stack.slice(at + 1)] : [...stack];
}
