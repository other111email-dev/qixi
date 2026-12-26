/**
 * What A finds without KiCad's libraries (batch 49, the first tester's visit): the generic parts that come with Qixi and
 * the knowledge base's own library cells, searched as the Library window does (`libraries.cells`) and placed as from it
 * (`libraries.place`: the part keeps its value and its binding).
 */
import { type CellSummary, GENERIC_LIBRARY, KICAD_LIBRARY, kicadLibrariesHowTo, type LibraryInfo, type LibSymbol, partQueryWords, searchKindOfCell, type SessionClient } from "@zhinu/core";
import type { PlaceCell } from "./Editor.ts";

export interface CellHit { libId: string; description: string; symbol: LibSymbol; cell: PlaceCell; generic: boolean }

const wordsOf = (s: string) => s.toLowerCase().split(/[^a-z0-9+]+/).filter(Boolean);

/** How well a cell answers `q`: 0 its name, then its kind ("R", "resistor"), its name's beginning, a word of its description; undefined: not at all. */
export function cellRank(c: Pick<CellSummary, "name" | "kind" | "description">, q: string): number | undefined {
  const typed = q.trim().toLowerCase(), words = wordsOf(typed);
  if (c.name.toLowerCase() === typed) return 0;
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

export async function findCells(client: Pick<SessionClient, "call">, libs: readonly LibraryInfo[], q: string): Promise<CellHit[]> {
  const read = libs.filter((l) => !l.error && l.name !== KICAD_LIBRARY && !(l.mechanical && l.builtin));
  const all = await Promise.all(read.map((l) => client.call("libraries.cells", { library: l.name, text: q, symbols: true }).then((r) => r.cells, () => [] as CellSummary[])));
  return rankCells(all.flat(), q).slice(0, 60);
}

/** The line under the list. `guest`: on somebody's server, where a person can't add KiCad's libraries. */
export function noKicadText(guest: boolean, q: string, found: boolean): string {
  const none = found ? "" : `Nothing here is called “${q}”. Try what it is: resistor, op amp, connector. `;
  return guest ? `${none}This Qixi doesn't have KiCad's parts.` : `${none}KiCad's symbol libraries aren't here: the generic parts and your own libraries still work, and Load .kicad_sym… reads a symbol library file. ${kicadLibrariesHowTo("symbol")}`;
}
