/**
 * What may stand in the terminal. A server's words, a name or a pasted line can hold orders to the terminal (move the
 * cursor, write over a line, fill the clipboard) or letters that turn the reading direction round, and so make the
 * question "is that yours?" show another address. All control and format characters, and what has no meaning, go.
 */
export const shown = (s: unknown): string => String(s ?? "").replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, " ").trim();
/** The same for a text of several lines of our own. */
export const shownLines = (s: string): string => s.split("\n").map((l) => l.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, " ")).join("\n");
