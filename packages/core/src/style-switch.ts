/**
 * Switching a design's symbol style in one step (batch 14 item 19, D0331): the engine's
 * `libraries.setStyle` runs this on the draft.
 *
 * - Parts bound to a generic cell that has styles (or placed from one: a `Zhinu_Generic:` libId) are
 *   redrawn in the style the design asks for. Pins don't move (a style keeps the cell's pins), so wires
 *   stay on them.
 * - With `adopt`, KiCad parts whose pins match a generic cell exactly (same numbers, same places) become
 *   that cell: KiCad's `Device:R` (an IEC box) turns into the generic resistor in the chosen style, and
 *   `power:+5V` / `power:-12V` / `power:GND` into the generic rails. Their fields are kept; the binding is
 *   marked inferred in its `why` (D0016). A part whose pins don't match is left as it is.
 * - Every power symbol is set upright: rotation 0, no mirror (its pin is its origin, so nothing moves),
 *   a negative or ground net on a downward symbol, and its net name shown.
 *
 * Portable (D0019).
 */
import { autoplaceFields } from "./autoplace.ts";
import { genericLibrary, parametricCell } from "./generic-library.ts";
import { GENERIC_KICAD_LIB, type LibraryCell } from "./library.ts";
import { GENERIC_LIBRARY } from "./library-stack.ts";
import type { LibSymbol, Project, SheetDoc, SymbolInstance } from "./model.ts";
import { isGroundRail, isPowerFlag, railPointsDown } from "./power-nets.ts";
import { type SymbolStyle, styledSymbol, styleFor } from "./symbol-style.ts";

/**
 * KiCad's own symbols that have a generic cell with the same pins (checked pin by pin before adopting), and
 * the inputs that make it that one (batch 33 g1, D0511: KiCad 9.0.8's Simulation_SPICE sources and E / G
 * sources, Device:Battery, Switch:SW_SPST / SW_SPDT / SW_Push; their Sim fields stay on the part and win).
 */
const KICAD_TO_GENERIC: Record<string, string | { cell: string; parameters: Record<string, string> }> = {
  "Device:R": "R", "Device:R_US": "R", "Device:C": "C", "Device:L": "L", "Device:C_Polarized": "C_Polarized", "Device:C_Polarized_US": "C_Polarized",
  "Device:R_Potentiometer": "R_Pot", "Device:R_Potentiometer_US": "R_Pot", "Device:Fuse": "Fuse",
  "power:GND": "GND", "power:Earth": "Earth", "power:Earth_Protective": "Earth", "power:GNDREF": "GND",
  ...Object.fromEntries(([["VDC", "dc"], ["VSIN", "sine"], ["VPULSE", "pulse"], ["VPWL", "pwl"], ["VEXP", "exp"]] as const).map(([k, w]) => [`Simulation_SPICE:${k}`, { cell: "V", parameters: { waveform: w } }])),
  ...Object.fromEntries(([["IDC", "dc"], ["ISIN", "sine"], ["IPULSE", "pulse"], ["IPWL", "pwl"], ["IEXP", "exp"]] as const).map(([k, w]) => [`Simulation_SPICE:${k}`, { cell: "I", parameters: { waveform: w } }])),
  "Simulation_SPICE:ESOURCE": { cell: "Controlled", parameters: { type: "E" } }, "Simulation_SPICE:GSOURCE": { cell: "Controlled", parameters: { type: "G" } },
  "Device:Battery": { cell: "Battery", parameters: { cells: "several" } },
  "Switch:SW_SPST": { cell: "Switch", parameters: { poles: "1", throws: "1", form: "toggle" } },
  "Switch:SW_SPDT": { cell: "Switch", parameters: { poles: "1", throws: "2", form: "toggle" } },
  "Switch:SW_Push": { cell: "Switch", parameters: { poles: "1", throws: "1", form: "push-no" } },
};

/** The generic cell a placed symbol is (or can become), if any: drawn for its inputs (D0511), and the inputs adopting sets. */
function cellOf(d: Project, doc: SheetDoc, s: SymbolInstance, adopt: boolean): { cell: LibraryCell; adopted: boolean; parameters?: Record<string, string> } | undefined {
  const lib = genericLibrary();
  const b = d.libraries?.bindings[s.uuid];
  if (b) return b.library === GENERIC_LIBRARY && lib.cells[b.cell] ? { cell: parametricCell(lib.cells[b.cell]!, b.parameters), adopted: false } : undefined;
  if (s.libId.startsWith(`${GENERIC_KICAD_LIB}:`)) {
    const base = s.libId.slice(GENERIC_KICAD_LIB.length + 1).replace(/_(IEC|Bar)$/, "");
    const c = lib.cells[base];
    return c ? { cell: c, adopted: false } : undefined;
  }
  if (!adopt) return undefined;
  const sym = doc.libSymbols[s.libId];
  if (!sym || isPowerFlag(sym)) return undefined;
  const to = KICAD_TO_GENERIC[s.libId];
  let name = typeof to === "string" ? to : to?.cell;
  if (!name && sym.power !== "none" && s.libId.startsWith("power:")) name = isGroundRail(s.fields["Value"] ?? "") ? "GND" : "VCC";
  const parameters = typeof to === "object" ? to.parameters : undefined;
  const c = name && lib.cells[name] ? parametricCell(lib.cells[name]!, parameters) : undefined;
  return c && samePins(sym, c.symbol) ? { cell: c, adopted: true, ...(parameters ? { parameters } : {}) } : undefined;
}

/** Every pin of `a` is a pin of `b` with the same number in the same place (and they have as many). */
function samePins(a: LibSymbol, b: LibSymbol): boolean {
  if (a.pins.length !== b.pins.length) return false;
  return a.pins.every((p) => b.pins.some((q) => q.number === p.number && Math.abs(q.at.x - p.at.x) < 1e-6 && Math.abs(q.at.y - p.at.y) < 1e-6));
}

export interface ApplyStyleOptions {
  adopt: boolean;
  by: string;
  at: string;
}

/** Redraw the design's parts in `style` (see the file comment). Returns the uuids it changed. */
export function applyStyle(d: Project, style: SymbolStyle, o: ApplyStyleOptions): string[] {
  const touched: string[] = [];
  const cells = genericLibrary().cells;
  for (const doc of Object.values(d.sheets)) {
    const left = new Set<string>();
    for (const s of doc.symbols) {
      const old = doc.libSymbols[s.libId];
      if (!old) continue;
      const found = cellOf(d, doc, s, o.adopt);
      let changed = false;
      if (found) {
        let cell = found.cell;
        // A rail: the positive or the negative cell by its net (ground keeps its own drawing).
        if (cell.kind === "power" && (cell.name === "VCC" || cell.name === "VEE")) cell = cells[railPointsDown(s.fields["Value"] ?? "") ? "VEE" : "VCC"]!;
        // Only cells drawn the same for every package (styles, rails): connector and n-port variants keep theirs.
        const target = cell.kind === "connector" || cell.kind === "nport" ? undefined : styledSymbol(cell, styleFor(cell, style));
        if (target && target.libId !== s.libId && samePins(old, target)) {
          doc.libSymbols[target.libId] ??= target;
          left.add(s.libId);
          s.libId = target.libId;
          changed = true;
        }
        if (found.adopted) {
          d.libraries!.bindings[s.uuid] = {
            library: GENERIC_LIBRARY, cell: cell.name, parameters: { ...(found.parameters ?? {}), ...(s.fields["Value"] ? { value: s.fields["Value"] } : {}) },
            why: `Inferred: was KiCad's ${old.libId}, whose pins match the generic ${cell.name} (libraries.setStyle adopt)`, by: o.by, at: o.at,
          };
          changed = true;
        }
      }
      const lib = doc.libSymbols[s.libId]!;
      if (lib.power !== "none" && !isPowerFlag(lib)) {
        const value = s.fieldStyles["Value"];
        const ref = s.fieldStyles["Reference"];
        if (s.rotation !== 0 || s.mirror !== null || (value && value.style.hidden) || (ref && !ref.style.hidden)) {
          s.rotation = 0;
          s.mirror = null;
          if (value) value.style.hidden = false;
          else s.fieldStyles["Value"] = { at: { ...s.at }, style: { size: 1.27, angle: 0, h: "center", v: "center", hidden: false, bold: false, italic: false } };
          if (ref) ref.style.hidden = true;
          changed = true;
        }
      }
      if (changed) {
        s.fieldStyles = autoplaceFields(doc.libSymbols[s.libId]!, s);
        s.fieldsAutoplaced = true;
        touched.push(s.uuid);
      }
    }
    // Symbols switched away from that no part uses any more go (KiCad text too), so exports don't carry them.
    const used = new Set(doc.symbols.map((s) => s.libId));
    for (const id of left) if (!used.has(id)) (delete doc.libSymbols[id], doc.kicad && delete doc.kicad.libSymbols[id]);
  }
  return touched;
}
