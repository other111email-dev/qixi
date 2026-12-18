/**
 * A Zhinü library symbol (`LibSymbol`) as KiCad library text (D0207), so a
 * part placed from a Zhinü library cell exports to KiCad like any other: the
 * schematic's `lib_symbols` embeds this block, and a `.kicad_sym` can hold it.
 *
 * Written the way KiCad 9.0.8's writer does it,
 * `eeschema/sch_io/kicad_sexpr/sch_io_kicad_sexpr_lib_cache.cpp`
 * (`SCH_IO_KICAD_SEXPR_LIB_CACHE::SaveSymbol`, `savePin`, `saveField`, and the
 * graphic writers in `sch_io_kicad_sexpr_common.cpp`): the root symbol with
 * `power`, `pin_numbers` / `pin_names`, `exclude_from_sim` / `in_bom` /
 * `on_board`, its properties, then one `(symbol "<name>_<unit>_<bodyStyle>" …)`
 * per unit and body style with its drawing and pins; coordinates as stored in
 * the library (y up, which is how `LibSymbol` keeps them); symbol text angles in
 * tenths of a degree. Reimplemented, not copied (D0023). The reader
 * (schematic.ts `parseSymbolLibrary`) reads it back to the same `LibSymbol`
 * (symbol-writer.test.ts).
 *
 * Portable (D0019).
 */
import { defaultFieldAt, expandSymbol, type LibGraphic, type LibPin, type LibSymbol } from "@zhinu/core";

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
const n = (v: number) => String(Math.round(v * 1e4) / 1e4);
const xy = (p: { x: number; y: number }) => `${n(p.x)} ${n(p.y)}`;
const font = (size: number) => `(effects (font (size ${n(size)} ${n(size)})))`;
/**
 * Stroke and fill as KiCad's formatFill writes them (sch_io_kicad_sexpr_common.cpp: `(fill (type color) (color r g b
 * a))` with r, g, b 0–255 and alpha as a double) when the shape has its own colour (D0508).
 */
const fillText = (g: LibGraphic) => {
  if (g.fill !== "color" || !g.fillColor) return `(fill (type ${g.fill}))`;
  const h = g.fillColor.slice(1);
  const c = (i: number) => parseInt(h.slice(i, i + 2), 16);
  const a = h.length === 8 ? Math.round((c(6) / 255) * 1e4) / 1e4 : 1;
  return `(fill (type color) (color ${c(0)} ${c(2)} ${c(4)} ${a}))`;
};
const stroke = (g: LibGraphic) => `(stroke (width ${n(g.width)}) (type default)) ${fillText(g)}`;

function graphic(g: LibGraphic): string {
  switch (g.kind) {
    case "polyline": return `(polyline (pts ${g.pts.map((p) => `(xy ${xy(p)})`).join(" ")}) ${stroke(g)})`;
    case "bezier": return `(bezier (pts ${g.pts.map((p) => `(xy ${xy(p)})`).join(" ")}) ${stroke(g)})`;
    case "rect": return `(rectangle (start ${xy(g.a)}) (end ${xy(g.b)}) ${stroke(g)})`;
    case "circle": return `(circle (center ${xy(g.center)}) (radius ${n(g.radius)}) ${stroke(g)})`;
    case "arc": return `(arc (start ${xy(g.start)}) (mid ${xy(g.mid)}) (end ${xy(g.end)}) ${stroke(g)})`;
    case "text": {
      // Symbol text angles are tenths of a degree in the file (sch_io_kicad_sexpr_parser.cpp parseSymbolText).
      const just = [g.style.h !== "center" ? g.style.h : "", g.style.v !== "center" ? g.style.v : ""].filter(Boolean);
      const f = `(font (size ${n(g.style.size)} ${n(g.style.size)})${g.style.bold ? " (bold yes)" : ""}${g.style.italic ? " (italic yes)" : ""})`;
      return `(text "${esc(g.text)}" (at ${xy(g.at)} ${n(g.style.angle * 10)}) (effects ${f}${just.length ? ` (justify ${just.join(" ")})` : ""}${g.style.hidden ? " (hide yes)" : ""}))`;
    }
  }
}

const pinText = (p: LibPin) =>
  `(pin ${p.type} line (at ${xy(p.at)} ${n(p.angle)}) (length ${n(p.length)})${p.hidden ? " (hide yes)" : ""} (name "${esc(p.name || "~")}" ${font(p.nameSize)}) (number "${esc(p.number || "~")}" ${font(p.numberSize)}))`;

/**
 * The symbol as KiCad text named `sym.libId` ("Zhinu_Generic:R"), as embedded
 * in a schematic's `lib_symbols`. Unit blocks are named after the part of the
 * id after the colon, as KiCad names them.
 */
export function libSymbolKicad(sym0: LibSymbol, opts: { inBom?: boolean; onBoard?: boolean; excludeFromSim?: boolean } = {}): string {
  // KiCad symbols have no bus pins: a connector pin is written as one pin per contact (D0508, bundles.ts expandSymbol).
  const sym = expandSymbol(sym0);
  const base = sym.libId.includes(":") ? sym.libId.slice(sym.libId.indexOf(":") + 1) : sym.libId;
  const power = sym.power !== "none";
  const head: string[] = [`(symbol "${esc(sym.libId)}"`];
  if (sym.power === "global") head.push("(power)");
  else if (sym.power === "local") head.push("(power local)");
  if (sym.pinNumbersHidden) head.push("(pin_numbers (hide yes))");
  head.push(`(pin_names (offset ${n(sym.pinNames.offset)})${sym.pinNames.hidden ? " (hide yes)" : ""})`);
  head.push(`(exclude_from_sim ${opts.excludeFromSim ? "yes" : "no"}) (in_bom ${(opts.inBom ?? !power) ? "yes" : "no"}) (on_board ${(opts.onBoard ?? !power) ? "yes" : "no"})`);
  const lines = [head.join(" ")];
  // Each field where the symbol keeps it (library format v6, D0507), else where Zhinü always put it: Reference and
  // Value beside the body, the rest hidden (defaultFieldAt). Placed parts keep their own field positions. As KiCad's
  // saveField writes it: `(at x y angle)` in degrees, y up, `(justify …)` when not centred, `(hide yes)`.
  const places = { ...defaultFieldAt(sym), ...sym.fieldAt };
  for (const [k, v] of Object.entries(sym.fields)) {
    const f = places[k] ?? { at: { x: 0, y: 0 }, angle: 0, h: "center" as const, hidden: true };
    lines.push(`\t(property "${esc(k)}" "${esc(v)}" (at ${xy(f.at)} ${n(f.angle ?? 0)}) (effects (font (size 1.27 1.27))${f.h && f.h !== "center" ? ` (justify ${f.h})` : ""}${f.hidden ? " (hide yes)" : ""}))`);
  }
  const groups = new Map<string, { graphics: LibGraphic[]; pins: LibPin[] }>();
  const group = (u: number, b: number) => {
    const key = `${u}_${b}`;
    if (!groups.has(key)) groups.set(key, { graphics: [], pins: [] });
    return groups.get(key)!;
  };
  for (const g of sym.graphics) group(g.unit, g.bodyStyle).graphics.push(g);
  for (const p of sym.pins) group(p.unit, p.bodyStyle).pins.push(p);
  for (const [key, g] of [...groups].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))) {
    lines.push(`\t(symbol "${esc(base)}_${key}"`);
    for (const x of g.graphics) lines.push(`\t\t${graphic(x)}`);
    for (const p of g.pins) lines.push(`\t\t${pinText(p)}`);
    lines.push("\t)");
  }
  lines.push(")");
  return lines.join("\n");
}

/** A `.kicad_sym` library holding these symbols (named by the part of their ids after the colon). */
export function symbolLibraryText(symbols: readonly LibSymbol[]): string {
  const blocks = symbols.map((s) => {
    const base = s.libId.includes(":") ? s.libId.slice(s.libId.indexOf(":") + 1) : s.libId;
    return libSymbolKicad({ ...s, libId: base }).replace(/^/gm, "\t");
  });
  // SEXPR_SYMBOL_LIB_FILE_VERSION in KiCad 9.0.8 sch_file_versions.h.
  return `(kicad_symbol_lib (version 20241209) (generator "zhinu") (generator_version "9.0")\n${blocks.join("\n")}\n)\n`;
}
