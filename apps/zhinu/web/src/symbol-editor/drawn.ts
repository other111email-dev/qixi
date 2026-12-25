/** What "Add a part" needs of a drawn symbol, apart from the editor itself (SymbolEditor.tsx), whose code loads on first use. */
import type { DrawnShape, LibSymbol, PinType } from "@zhinu/core";

type Pt = LibSymbol["pins"][number]["at"];

/** A drawn symbol as datasheet.symbol.make takes it (the old Make symbol route, D0166): its shapes and placed pins. */
export function drawnSpec(sym: LibSymbol): { shapes: DrawnShape[]; pins: { number: string; name: string; type: PinType; at: Pt; angle: number; length: number }[] } {
  const shapes: DrawnShape[] = sym.graphics.map((g): DrawnShape =>
    g.kind === "rect" ? { kind: "rect", a: g.a, b: g.b, fill: g.fill !== "none" }
    : g.kind === "polyline" || g.kind === "bezier" ? { kind: "line", pts: g.pts }
    : g.kind === "circle" ? { kind: "circle", center: g.center, radius: g.radius, fill: g.fill !== "none" }
    : g.kind === "text" ? { kind: "text", at: g.at, text: g.text, size: g.style.size }
    : { kind: "line", pts: [g.start, g.mid, g.end] });
  return { shapes, pins: sym.pins.map((p) => ({ number: p.number, name: p.name, type: p.type, at: p.at, angle: p.angle, length: p.length })) };
}

/** An empty symbol to start drawing on. */
export const blankSymbol = (name = "Symbol", reference = "U"): LibSymbol => ({
  libId: `Zhinu_Drawn:${name}`, fields: { Reference: reference, Value: name, Footprint: "", Datasheet: "", Description: "" }, power: "none", unitCount: 1, pins: [], graphics: [],
  pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false,
});
