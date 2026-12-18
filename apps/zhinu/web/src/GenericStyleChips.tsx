/**
 * The Library view's Style chips for a generic cell (batch 33 g1, b9, D0511): masks are about sourcing,
 * which a generic part doesn't have until it is bound to a real one, so its Inputs show the symbol style
 * instead (ANSI / IEC; for rails, arrow / bar). Ben, 2026-12-11: "the jlc masks don't apply for generic zhinu
 * parts. instead what would apply more in input is to select iec vs ansi etc symbol styles".
 *
 * The style starts as the design's, else the person's (`symbolStyle`, D0331); a chip picks another for the
 * preview and the part placed; "Use as my style" makes it the person's. A cell drawn the same both ways says so
 * ("Same in ANSI and IEC") rather than showing no chips.
 */
import { type LibraryCell, librariesOf, type SymbolStyle, styleFor } from "@zhinu/core";
import { useEffect, useState } from "react";
import { useZhinu } from "./context.tsx";

/** The style a generic cell is shown and placed in: the one picked here, else the design's, else the person's. */
export function useGenericStyle(cell: LibraryCell | undefined, generic: boolean): { style: string | undefined; pick(s: string): void; mine: SymbolStyle; setMine(s: SymbolStyle): void } {
  const z = useZhinu();
  const [picked, setPicked] = useState<{ cell: string; style: string } | undefined>(undefined);
  const mine: SymbolStyle = z.prefs.symbolStyle ?? {};
  useEffect(() => setPicked(undefined), [cell?.name]);
  if (!cell || !generic) return { style: undefined, pick: () => {}, mine, setMine: () => {} };
  const own = styleFor(cell, z.project ? librariesOf(z.project).style : undefined, mine);
  const style = picked?.cell === cell.name && (cell.styles?.[picked.style] || picked.style === "ansi" || picked.style === "arrow") ? picked.style : own;
  return { style, pick: (s) => setPicked({ cell: cell.name, style: s }), mine, setMine: (s) => z.setPrefs({ symbolStyle: s }) };
}

/** The chips: ANSI / IEC (arrow / bar for a rail), or "Same in ANSI and IEC", and "Use as my style". */
export function GenericStyleChips({ cell, style, onPick, mine, setMine }: { cell: LibraryCell; style: string | undefined; onPick(s: string): void; mine: SymbolStyle; setMine(s: SymbolStyle): void }) {
  const rail = cell.kind === "power";
  const options: [string, string][] = rail ? [["arrow", "Arrow"], ["bar", "Bar"]] : [["ansi", "ANSI"], ["iec", "IEC"]];
  const differs = options.some(([k]) => !!cell.styles?.[k]);
  const theirs = rail ? (mine.rails ?? "arrow") : (mine.parts?.[cell.kind] ?? mine.symbols ?? "ansi");
  // A per-kind style wins over `symbols` (styleFor), so it is set too when there is one (batch 33 review).
  const useAsMine = () => setMine(rail ? { ...mine, rails: style as "arrow" | "bar" } : { ...mine, symbols: style as "ansi" | "iec", ...(mine.parts?.[cell.kind] ? { parts: { ...mine.parts, [cell.kind]: style as "ansi" | "iec" } } : {}) });
  return (
    <div className="libview-params libview-style" data-param="style" aria-label="Style">
      <dl className="libview-dl">
        <div>
          <dt title={rail ? "How a supply rail is drawn (house style, D0331)" : "The drawing standard: ANSI (IEEE 315, US) or IEC 60617 (Europe, Asia; JIS and GB follow it)"}>Style</dt>
          <dd>
            {differs ? (
              <span className="libview-chips" role="group" aria-label="Style">
                {options.map(([k, text]) => <button key={k} className={`chip${style === k ? " on" : ""}`} aria-pressed={style === k} onClick={() => onPick(k)}>{text}</button>)}
                {style && style !== theirs && <button className="mini" onClick={useAsMine} title="Make this the style your parts are placed in (Settings › Symbol style)">Use as my style</button>}
              </span>
            ) : (
              <span className="muted" data-same="1">Same in ANSI and IEC</span>
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}
