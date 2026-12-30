/** What a part's `value` may be, for the tools that place parts (Q0210). */
import type { LibraryCell } from "@zhinu/core";

type Choices = { values: readonly string[]; default?: string | undefined };

/** The values a parameter takes, when it is a list: said before an agent has to run into it. */
const LISTED = 12;
export const choiceText = (name: string, c: Choices): string =>
  `${name}: ${c.values.slice(0, LISTED).join(" | ")}${c.values.length > LISTED ? ` | … (${c.values.length}, up to ${c.values.at(-1)})` : ""}${c.default !== undefined ? ` (default ${c.default})` : ""}`;

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * A value that only says the part's name again (KiCad's own way: an LED's value is "LED") where the cell has a list of
 * values: the same as none given, so the cell's default, which the words say. Only for a list of words (a colour), without
 * a unit or a digit in any choice: a resistance or a voltage ("3.3V") is never made up here, that stays refused.
 */
export function nameAsValue(cell: Pick<LibraryCell, "name" | "kind" | "parameters">, value: string | undefined): string | undefined {
  const p = cell.parameters["value"];
  if (value === undefined || !p?.choices || p.unit || p.default === undefined || p.choices.some((c) => /\d/.test(c)) || p.choices.some((c) => plain(c) === plain(value))) return undefined;
  if (![cell.name, cell.kind].some((n) => plain(n) === plain(value))) return undefined;
  return ` "${value}" is the part's name, not a value of it, so it was taken as not given: ${p.default}, the default (one of ${p.choices.join(", ")}).`;
}
