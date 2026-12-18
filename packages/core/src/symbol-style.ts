/**
 * Symbol styles (batch 14 item 19, D0331): one library cell, several drawings, the same pins.
 *
 * Ben, 2026-11-27: "maybe can add more power symbol options to default lib and user be able to configure
 * preference? same for resistors? that way both american, euro, asian, other area users all happy", and,
 * after reading the plan: "let's do that, ansi and iec for now, also check jis, gb if differ".
 *
 * - **Region style** ("ansi" | "iec"): parts whose drawing differs by standard. ANSI / IEEE 315 draws a
 *   resistor as a zigzag; IEC 60617 (S00555) as a rectangle. JIS C 0617 (1997–1999) is an identical
 *   adoption of IEC 60617 and GB/T 4728 (2005–2008) an equivalent one, so Japan and China draw IEC's
 *   symbols: no JIS or GB variant is needed (the older JIS C 0301 zigzag is ANSI's drawing). Checked from
 *   the standards' published scope statements, not their (paid) symbol tables: FITTED, unverified.
 * - **Rail style** ("arrow" | "bar"): how a supply rail is drawn. This is house style, not region: IEEE 315
 *   and IEC 60617 have no supply-rail symbol at all (both draw earth and chassis alike, which are separate
 *   cells here: GND, Earth, Chassis), so it is its own preference (D0331).
 *
 * A styled symbol's libId is the cell's with a suffix (`Zhinu_Generic:R_IEC`, `…:VCC_Bar`), so two styles
 * can sit in one design and export as two KiCad symbols. The default drawing (ANSI, arrow) keeps the
 * plain libId. The binding stays the same cell (`R`): switching style never re-binds.
 *
 * Portable (D0019).
 */
import { z } from "zod";
import type { LibSymbol } from "./model.ts";
import type { LibraryCell, PartKind } from "./library.ts";

export const RegionStyle = z.enum(["ansi", "iec"]);
export type RegionStyle = z.infer<typeof RegionStyle>;
export const RailStyle = z.enum(["arrow", "bar"]);
export type RailStyle = z.infer<typeof RailStyle>;

/** A design's or a person's symbol style: region style, rail style, and per-kind exceptions ("custom per part"). */
export const SymbolStyle = z.object({
  symbols: RegionStyle.optional(),
  rails: RailStyle.optional(),
  /** Exceptions by part kind, e.g. { resistor: "iec" } with symbols "ansi". */
  parts: z.record(z.string(), RegionStyle).optional(),
});
export type SymbolStyle = z.infer<typeof SymbolStyle>;

const SUFFIX: Record<string, string> = { iec: "_IEC", bar: "_Bar" };
const DEFAULTS = new Set(["ansi", "arrow"]);

/** The style a cell is drawn in for these settings (design first, then the person's): a key of its `styles`, or the default. */
export function styleFor(cell: Pick<LibraryCell, "kind" | "styles">, ...settings: (SymbolStyle | undefined)[]): string {
  const pick = <K extends keyof SymbolStyle>(k: K) => settings.find((s) => s?.[k] !== undefined)?.[k];
  const has = (k: string) => !!cell.styles?.[k];
  if (cell.kind === "power") {
    const r = pick("rails") ?? "arrow";
    return has(r) ? r : "arrow";
  }
  const parts = settings.find((s) => s?.parts?.[cell.kind])?.parts?.[cell.kind as PartKind];
  const r = parts ?? pick("symbols") ?? "ansi";
  return has(r) ? r : "ansi";
}

/** The cell's symbol drawn in `style` (same pins; libId suffixed for a non-default style). */
export function styledSymbol(cell: Pick<LibraryCell, "symbol" | "styles">, style: string): LibSymbol {
  const alt = cell.styles?.[style];
  if (!alt || DEFAULTS.has(style)) return cell.symbol;
  return { ...cell.symbol, libId: `${cell.symbol.libId}${SUFFIX[style] ?? `_${style}`}`, graphics: alt.graphics };
}

/** The style a placed symbol is drawn in, from its libId (the default when it has no style suffix). */
export function styleOfLibId(libId: string, cell: Pick<LibraryCell, "kind" | "symbol" | "styles">): string {
  for (const k of Object.keys(cell.styles ?? {})) if (libId === styledSymbol(cell, k).libId && !DEFAULTS.has(k)) return k;
  return cell.kind === "power" ? "arrow" : "ansi";
}
