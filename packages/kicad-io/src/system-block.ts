/**
 * A block symbol for a board, cable or sub-assembly in a system design
 * (D0114): a box whose pins are the item's connector pins ("J1.3"), named
 * after the board net on each, grouped by connector, as KiCad library text so
 * the system schematic exports to KiCad like any other (its netlist is then
 * the interconnect between boards).
 */
import { type BoardInterface, collapseBlockSymbol, INTERFACE_FIELD, ITEM_FIELD } from "@zhinu/core";
import { libSymbolKicad } from "./symbol-writer.ts";
import { type LibraryEntry, parseSymbolLibrary } from "./schematic.ts";

const G = 2.54;
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const f = (n: number) => String(Math.round(n * 1e4) / 1e4);

/** Library id for an item's block: one per item, so every copy of the board shares it. */
export const blockLibId = (item: string) => `Zhinu_Blocks:${item.replace(/\/hardware$/, "").replace(/[^\w.-]+/g, "_")}`;

/**
 * The block's reference prefix (D0114: boards and assemblies are A, cables are W). Batch 32 g5: a cable was placed as
 * A2 and had to be renamed by hand; the host passes `cable` from isCableDesign.
 */
export const blockPrefix = (cable: boolean) => (cable ? "W" : "A");

export function blockSymbolText(name: string, item: string, iface: BoardInterface, opts: { cable?: boolean } = {}): string {
  // Connectors alternate between the left and right sides, larger ones first, a blank row between them.
  const conns = [...iface.connectors].sort((a, b) => b.pins.length - a.pins.length);
  const sides: { left: typeof conns; right: typeof conns } = { left: [], right: [] };
  const rows = (cs: typeof conns) => cs.reduce((n, c) => n + c.pins.length, 0) + Math.max(0, cs.length - 1);
  for (const c of conns) (rows(sides.left) <= rows(sides.right) ? sides.left : sides.right).push(c);
  const height = Math.max(rows(sides.left), rows(sides.right), 1) + 1;
  const label = (p: { net: string; pinName: string }) => p.net.replace(/^\//, "") || p.pinName || "~";
  const longest = Math.max(4, ...iface.connectors.flatMap((c) => c.pins.map((p) => label(p).length)));
  const w = Math.max(15.24, Math.ceil((longest * 1.27 * 2 + 5) / G) * G);
  const top = (height * G) / 2;
  const pin = (num: string, nm: string, x: number, y: number, angle: number) =>
    `(pin passive line (at ${f(x)} ${f(y)} ${angle}) (length ${G}) (name "${esc(nm)}" (effects (font (size 1.27 1.27)))) (number "${esc(num)}" (effects (font (size 1.27 1.27)))))`;
  const pins: string[] = [];
  const texts: string[] = [];
  for (const [side, list] of [["left", sides.left], ["right", sides.right]] as const) {
    let row = 1;
    for (const c of list) {
      const x = side === "left" ? -w / 2 - G : w / 2 + G;
      texts.push(`(text "${esc(c.ref)}${c.value ? ` ${esc(c.value)}` : ""}" (at ${f(side === "left" ? -w / 2 + 6 : w / 2 - 6)} ${f(top - G * row + 1.27)} 0) (effects (font (size 1 1) italic)))`);
      for (const p of c.pins) {
        pins.push(pin(p.number, label(p), x, top - G * row, side === "left" ? 0 : 180));
        row++;
      }
      row++;
    }
  }
  const prop = (k: string, v: string, y: number, hide = false) => `(property "${k}" "${esc(v)}" (at 0 ${f(y)} 0) (effects (font (size 1.27 1.27))${hide ? " (hide yes)" : ""}))`;
  const lib = blockLibId(item).split(":")[1]!;
  return `(kicad_symbol_lib (version 20241209) (generator "zhinu")
(symbol "${esc(lib)}" (pin_names (offset 1.016)) (exclude_from_sim yes) (in_bom no) (on_board no)
${prop("Reference", blockPrefix(!!opts.cable), top + 1.27)}
${prop("Value", name, -top - 1.27)}
${prop("Footprint", "", 0, true)}
${prop("Datasheet", "", 0, true)}
${prop("Description", `${opts.cable ? "Cable" : "Board/assembly"} block drawn by Zhinü from ${item}`, 0, true)}
${prop(ITEM_FIELD, item, 0, true)}
${prop(INTERFACE_FIELD, iface.hash, 0, true)}
(symbol "${esc(lib)}_0_1" (rectangle (start ${f(-w / 2)} ${f(top)}) (end ${f(w / 2)} ${f(-top)}) (stroke (width 0.254) (type default)) (fill (type background))) ${texts.join(" ")})
(symbol "${esc(lib)}_1_1" ${pins.join(" ")})
))`;
}

/**
 * The block as a library entry (symbol + KiCad text) ready for symbol.place: one connector pin per connector, its
 * contacts as members (D0508; `contacts: true` gives the old one-pin-per-contact block, as KiCad export writes it).
 * A cable's box is filled with the bus colour, light (`CABLE_BLOCK_FILL`); change it with Fill in its symbol.
 */
export function blockSymbol(name: string, item: string, iface: BoardInterface, opts: { cable?: boolean; contacts?: boolean } = {}): LibraryEntry {
  const entry = [...parseSymbolLibrary(blockSymbolText(name, item, iface, opts), "Zhinu_Blocks").values()][0];
  if (!entry) throw new Error(`Couldn't build a block for ${item}`);
  if (opts.contacts) return entry;
  const symbol = collapseBlockSymbol(entry.symbol, { cable: !!opts.cable });
  return { symbol, kicad: libSymbolKicad(symbol, { inBom: false, onBoard: false, excludeFromSim: true }) };
}
