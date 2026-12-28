/**
 * What A finds without KiCad's libraries (batch 49, the first tester's visit): the generic parts that come with Qixi and
 * the knowledge base's own library cells, searched as the Library window does (`libraries.cells`) and placed as from it
 * (`libraries.place`: the part keeps its value and its binding).
 */
import { type CellSummary, GENERIC_LIBRARY, KICAD_LIBRARY, kicadLibrariesHowTo, type LibraryInfo, type LibSymbol, partQueryWords, searchKindOfCell, type SessionClient, stableJson } from "@zhinu/core";
import type { PlaceCell } from "./Editor.ts";

export interface CellHit { libId: string; description: string; symbol: LibSymbol; cell: PlaceCell; generic: boolean }

const wordsOf = (s: string) => s.toLowerCase().split(/[^a-z0-9+]+/).filter(Boolean);

const SUPPLY = /^((power|voltage|dc) )?(supply|source)$/;

/** How well a cell answers `q`: 0 its name, then its kind ("R", "resistor"), its name's beginning, a word of its description; undefined: not at all. */
export function cellRank(c: Pick<CellSummary, "name" | "kind" | "description">, q: string): number | undefined {
  const typed = q.trim().toLowerCase(), words = wordsOf(typed);
  if (c.name.toLowerCase() === typed) return 0;
  // Who types "supply" wants something that gives a voltage: a power symbol only names its net.
  if (SUPPLY.test(typed)) return c.name === "V" ? 0 : c.kind === "source" || c.kind === "battery" ? 1 : 2;
  const kinds = partQueryWords(typed).kinds as readonly string[];
  if (kinds.includes(searchKindOfCell(c.kind) as string)) return 1;
  if (words.length && words.every((w) => wordsOf(c.name).some((x) => x.startsWith(w)))) return 2;
  // One or two letters are in nearly every description.
  if (typed.length <= 2) return undefined;
  return words.every((w) => wordsOf(`${c.name} ${c.description}`).some((x) => x.startsWith(w))) ? 3 : 4;
}

/** A cell that can be put on a sheet: kept by a person, with a symbol. */
const placeable = (c: CellSummary): c is CellSummary & { symbol: LibSymbol } => !c.proposed && !!c.symbol && (c.symbol.pins.length > 0 || c.symbol.graphics.length > 0);

/** The generic parts first, then the knowledge base's own, each by how well they answer. */
export function rankCells(cells: readonly CellSummary[], q: string): CellHit[] {
  return cells.flatMap((c) => {
    const rank = placeable(c) ? cellRank(c, q) : undefined;
    return rank === undefined ? [] : [{ rank, c: c as CellSummary & { symbol: LibSymbol }, generic: c.library === GENERIC_LIBRARY }];
  })
    .sort((a, b) => Number(b.generic) - Number(a.generic) || a.rank - b.rank)
    .map(({ c, generic }) => ({ libId: c.symbol.libId, description: c.description, symbol: c.symbol, cell: { library: c.library, cell: c.name }, generic }));
}

/** KiCad's libraries aren't among the session's. */
export const withoutKicad = (libs: readonly LibraryInfo[]) => !libs.some((l) => l.name === KICAD_LIBRARY);

/** What is searched when the list of libraries couldn't be read: the generic parts come with Qixi. */
export const GENERIC_ONLY: readonly Pick<LibraryInfo, "name">[] = [{ name: GENERIC_LIBRARY }];

/** `failed`: the libraries that couldn't be searched, and why. */
export async function findCells(client: Pick<SessionClient, "call">, libs: readonly (Pick<LibraryInfo, "name"> & Partial<LibraryInfo>)[], q: string): Promise<{ hits: CellHit[]; failed: string[] }> {
  const read = libs.filter((l) => !l.error && l.name !== KICAD_LIBRARY && !(l.mechanical && l.builtin)), failed: string[] = [];
  // The voltage source's own words have "supply", not "power supply".
  const text = SUPPLY.test(q.trim().toLowerCase()) ? q.trim().split(/\s+/).at(-1)! : q;
  const all = await Promise.all(read.map((l) => client.call("libraries.cells", { library: l.name, text, symbols: true }).then((r) => r.cells, (e: Error) => (failed.push(`${l.name}: ${e.message}`), [] as CellSummary[]))));
  return { hits: rankCells(all.flat(), q).slice(0, 60), failed };
}

/**
 * The library cell a symbol of the open cell is, when it is drawn as that cell is: then it is placed as the library's, with
 * its value and binding. A symbol changed in the cell keeps its libId but not its drawing: it is placed as it is there,
 * bound to nothing, and the library's own is listed beside it.
 */
export function sameCell(symbol: LibSymbol, cells: readonly CellHit[]): CellHit | undefined {
  const named = cells.filter((c) => c.libId === symbol.libId);
  return named.length === 1 && stableJson(named[0]!.symbol) === stableJson(symbol) ? named[0] : undefined;
}

/** The line under the list. `guest`: on somebody's server, where a person can't add KiCad's libraries. */
export function noKicadText(guest: boolean, q: string, found: boolean): string {
  const none = found ? "" : `Nothing here is called “${q}”. Try what it is: resistor, op amp, connector. `;
  return guest ? `${none}This Qixi doesn't have KiCad's parts.` : `${none}KiCad's symbol libraries aren't here: the generic parts and your own libraries still work, and Load .kicad_sym… reads a symbol library file. ${kicadLibrariesHowTo("symbol")}`;
}
