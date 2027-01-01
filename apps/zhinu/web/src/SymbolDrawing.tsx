/** A library symbol's drawing, apart from the window's session: qixi.app's parts page draws it too (Qixi Q0574). */
import type { LibraryCell } from "@zhinu/core";
import { darkTheme, libSymbolPrims, lightTheme, primsToSvg } from "@zhinu/render";
import { useMemo } from "react";

type LibSymbol = LibraryCell["symbol"];

/** A library symbol drawn by the sheet's renderer, cropped to itself. */
export function SymbolDrawing({ symbol, dark, className, label }: { symbol: LibSymbol; dark: boolean; className: string; label: string }) {
  const src = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(primsToSvg(libSymbolPrims(symbol, { x: 0, y: 0 }, 0, null), dark ? darkTheme : lightTheme))}`, [symbol, dark]);
  return <img className={className} src={src} alt={label} draggable={false} />;
}
