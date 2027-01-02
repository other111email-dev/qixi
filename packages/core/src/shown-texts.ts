/**
 * Which of a part's texts the schematic shows (D0600): any field the part carries, its reference, value, footprint,
 * part numbers and the person's own. Stored as KiCad does, in each text's own `hidden`, so a KiCad export shows the
 * same texts. Portable (D0019).
 */
import { autoplaceFields } from "./autoplace.ts";
import type { LibSymbol, Project, SymbolInstance } from "./model.ts";

const PACKAGE = /(?<![A-Za-z0-9])(01005|0201|0402|0603|0805|1206|1210|1812|2010|2512|(?:HTSSOP|TSSOP|SSOP|MSOP|SOIC|SOP|SOT|SOD|SMA|SMB|SMC|VQFN|WQFN|UQFN|QFN|DFN|LQFP|TQFP|QFP|BGA|WLCSP|PDIP|DIP|TO)(?:-\d+[A-Z]?)*)(?![A-Za-z0-9])/;
/**
 * A field as the schematic writes it. A footprint shows its package ("0402", "SOIC-8") and not its whole library name,
 * which is long and in the part's Fields; every other field as it is.
 */
export function shownText(name: string, value: string): string {
  if (name !== "Footprint") return value;
  const own = value.slice(value.indexOf(":") + 1);
  return PACKAGE.exec(own.replaceAll("_", " "))?.[1] ?? own;
}

/** The fields a part can show, in the order they are offered: only those with something in them, never KiCad's own (`ki_…`). */
export function showable(s: Pick<SymbolInstance, "fields">): string[] {
  const has = Object.keys(s.fields).filter((n) => s.fields[n] && s.fields[n] !== "~" && !n.startsWith("ki_"));
  const first = ["Reference", "Value", "Footprint"].filter((n) => has.includes(n));
  return [...first, ...has.filter((n) => !first.includes(n))];
}
export const isShown = (s: Pick<SymbolInstance, "fields" | "fieldStyles">, name: string): boolean =>
  !!s.fields[name] && Object.hasOwn(s.fieldStyles, name) && !s.fieldStyles[name]!.style.hidden;

/** Parts of the same kind as `s`: the same library part, in the whole cell. Power symbols are no parts. */
export function alike(p: Pick<Project, "sheets">, s: SymbolInstance): SymbolInstance[] {
  const mpn = s.fields["MPN"];
  return Object.values(p.sheets).flatMap((d) => d.symbols.filter((x) => d.libSymbols[x.libId]?.power === "none" && x.libId === s.libId && x.fields["MPN"] === mpn));
}

/**
 * Show or hide texts of one part; returns whether anything changed. A part whose texts are placed automatically gets
 * them all placed again, so no gap stays; where a person placed them they stay, and only a text shown anew gets a place.
 */
export function showTexts(s: SymbolInstance, lib: LibSymbol | undefined, show: Readonly<Record<string, boolean>>): boolean {
  const fresh: string[] = [];
  let changed = false;
  for (const [name, on] of Object.entries(show)) {
    if (!Object.hasOwn(s.fields, name) || isShown(s, name) === on) continue;
    if (on && !s.fields[name]) continue;
    if (on) {
      if (!Object.hasOwn(s.fieldStyles, name)) s.fieldStyles[name] = { at: { ...s.at }, style: { size: 1.27, angle: 0, h: "left", v: "center", hidden: false, bold: false, italic: false } };
      s.fieldStyles[name]!.style.hidden = false;
      fresh.push(name);
    } else if (Object.hasOwn(s.fieldStyles, name)) s.fieldStyles[name]!.style.hidden = true;
    else continue;
    changed = true;
  }
  if (!changed || !lib) return changed;
  if (s.fieldsAutoplaced) s.fieldStyles = autoplaceFields(lib, s);
  else if (fresh.length) {
    const placed = autoplaceFields(lib, s);
    for (const n of fresh) s.fieldStyles[n] = placed[n]!;
  }
  return changed;
}
