/**
 * Footprint assignment (D0176, D0177, D0178): the chooser's search and filters,
 * and the check that a part's footprint has a pad for every symbol pin.
 *
 * From KiCad 9.0.8, read and reimplemented, not copied (D0023):
 * - footprint filters: common/footprint_filter.cpp, FOOTPRINT_FILTER_IT::FootprintFilterMatch,
 *   and eeschema/erc/erc.cpp ERC_TESTER::TestFootprintFilters: the symbol's
 *   `ki_fp_filters` patterns, lowercased, any one matching passes; a pattern with
 *   ':' is matched against "library:name", else against the name alone.
 * - pin count: footprint_filter.cpp PinCountMatch (the footprint's unique pad
 *   count equals the symbol's) and pcbnew/footprint_chooser_frame.cpp, which
 *   counts the symbol's distinct pin numbers.
 * - the pad ↔ pin check: pcbnew/drc/drc_test_provider_schematic_parity.cpp
 *   testNetlist ("no pad found for pin" when FOOTPRINT::FindPadByNumber finds
 *   nothing for a symbol pin, exact string equality) and
 *   pcbnew/netlist_reader/board_netlist_updater.cpp updateComponentPadConnections
 *   (a numbered copper pad with no symbol pin gets "no net found" and stays
 *   unconnected). ERC's footprint link check (erc.cpp TestFootprintLinkIssues:
 *   bad library id, library missing, footprint missing from its library).
 * - search: FOOTPRINT_INFO::GetSearchTerms weights (name 8, library 4, full id
 *   16, each tag 4, description 1), every word must match. KiCad's
 *   EDA_COMBINED_MATCHER scoring wasn't read: the scores here are FITTED.
 *
 * Portable (D0019): the host supplies the library (an index and a pad lookup).
 */
import { sheetInstances } from "./connectivity.ts";
import type { LibSymbol, Project } from "./model.ts";

/** A library footprint, parsed for the preview and the check (kicad-io parseFootprint). */
export interface FootprintPad {
  number: string;
  /** smd, thru_hole, np_thru_hole, connect. */
  type: string;
  /** rect, roundrect, circle, oval, trapezoid, custom. */
  shape: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees, footprint frame. */
  angle: number;
  layers: string[];
  /** Drill diameter (thru-hole), else 0. */
  drill: number;
  /** On copper (`F.Cu`, `B.Cu`, `*.Cu`, an inner layer). */
  copper: boolean;
}

/** A line, rectangle, circle, arc or polygon on a footprint layer, for the preview. */
export type FootprintGraphic =
  | { kind: "line"; layer: string; width: number; a: { x: number; y: number }; b: { x: number; y: number } }
  | { kind: "rect"; layer: string; width: number; a: { x: number; y: number }; b: { x: number; y: number }; fill: boolean }
  | { kind: "circle"; layer: string; width: number; c: { x: number; y: number }; r: number; fill: boolean }
  | { kind: "arc"; layer: string; width: number; start: { x: number; y: number }; mid: { x: number; y: number }; end: { x: number; y: number } }
  | { kind: "poly"; layer: string; width: number; pts: { x: number; y: number }[]; fill: boolean };

/**
 * A footprint's 3D model reference, as the `.kicad_mod` states it (path not resolved, D0303).
 * KiCad 9.0.8 pcbnew/footprint.h, FP_3DMODEL: offset in mm, rotation in degrees, scale dimensionless;
 * all three in the 3D viewer's frame (x right, y up, z out of the board), not the footprint's y-down frame.
 */
export interface FootprintModel {
  /** As written, e.g. "${KICAD9_3DMODEL_DIR}/Resistor_THT.3dshapes/R_Axial….wrl". */
  path: string;
  offset: { x: number; y: number; z: number };
  scale: { x: number; y: number; z: number };
  rotate: { x: number; y: number; z: number };
}

export interface Footprint {
  name: string;
  description: string;
  tags: string;
  /** smd / through_hole / board_only … from `(attr …)`. */
  attr: string[];
  pads: FootprintPad[];
  graphics: FootprintGraphic[];
  /** Courtyard bounds (else every graphic and pad), footprint frame, mm. */
  bounds: { x0: number; y0: number; x1: number; y1: number };
  /** 3D models (hidden ones left out), D0303. Absent in footprints read before they were kept. */
  models?: FootprintModel[];
}

/** One footprint of a library, as the search sees it. */
export interface FootprintHit {
  /** "Library:Name". */
  libId: string;
  description: string;
  tags: string;
  /** Unique pad count (KiCad's pin-count filter). */
  padCount: number;
  /** Shape summary ("2 pads, staggered left/right, …"), when asked for (footprint.search `shapes`, D0307). */
  shape?: string;
}

/** What the check needs of a footprint: the numbers of the pads KiCad counts. */
export interface FootprintPadsInfo {
  padNumbers: string[];
}

/** By library id: the footprint's pads, `undefined` when it isn't in the library, `null` when the library itself isn't there. */
export type FootprintPadLookup = (libId: string) => FootprintPadsInfo | undefined | null;

/** KiCad's `*` / `?` wildcards, whole string (WildCompareString semantics: case already folded by the caller). */
function wildcard(pattern: string, text: string): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "s");
  return re.test(text);
}

/** The symbol's footprint filters (`ki_fp_filters`, space separated). */
export function footprintFilters(sym: LibSymbol | undefined): string[] {
  return (sym?.fields["ki_fp_filters"] ?? "").split(/\s+/).filter(Boolean);
}

/** Does a footprint id pass the filters? No filters passes everything (FootprintFilterMatch). */
export function matchesFootprintFilters(libId: string, filters: readonly string[]): boolean {
  if (!filters.length) return true;
  const id = libId.toLowerCase(), name = id.slice(id.indexOf(":") + 1);
  return filters.some((f) => {
    const p = f.toLowerCase();
    return wildcard(p, p.includes(":") ? id : name);
  });
}

/** Distinct pin numbers of a symbol, all units (footprint_chooser_frame.cpp: pins by number, deduplicated). */
export function symbolPinNumbers(sym: LibSymbol | undefined): string[] {
  const out = new Set<string>();
  for (const p of sym?.pins ?? []) if (p.number !== "" && p.bodyStyle <= 1) out.add(p.number);
  return [...out];
}

export interface FootprintSearchOptions {
  /** Only footprints whose unique pad count equals this. */
  pinCount?: number;
  /** Only footprints passing these `ki_fp_filters`. */
  filters?: readonly string[];
  /** Only this library (nickname, exact). */
  library?: string;
  limit?: number;
}

/**
 * Search footprints: every word must match the name, library, tags or
 * description; filters combine with AND (footprint_filter.cpp, as cvpcb and the
 * chooser apply them). Best matches first (FITTED weights after GetSearchTerms).
 */
export function searchFootprints(index: readonly FootprintHit[], query: string, opts: FootprintSearchOptions = {}): FootprintHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 100);
  const whole = words.map((w) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`));
  const scored: [number, FootprintHit][] = [];
  for (const h of index) {
    const i = h.libId.indexOf(":");
    const lib = h.libId.slice(0, i), name = h.libId.slice(i + 1);
    if (opts.pinCount !== undefined && h.padCount !== opts.pinCount) continue;
    if (opts.library && lib !== opts.library) continue;
    if (opts.filters?.length && !matchesFootprintFilters(h.libId, opts.filters)) continue;
    const lname = name.toLowerCase(), llib = lib.toLowerCase(), tags = h.tags.toLowerCase().split(/\s+/), descr = h.description.toLowerCase();
    let score = words.length ? 0 : 1;
    for (const [wi, w] of words.entries()) {
      let s = 0;
      if (lname === w) s += 100;
      else if (lname.startsWith(w)) s += 40;
      else if (lname.includes(w)) s += 16;
      // A whole part of the name ("0603" in C_0603_1608Metric, not in 9774060360).
      if (lname !== w && whole[wi]!.test(lname)) s += 30;
      if (llib.includes(w)) s += 4;
      if (tags.some((t) => t.includes(w))) s += 4;
      if (descr.includes(w)) s += 1;
      if (!s) {
        score = 0;
        break;
      }
      score += s;
    }
    if (score) scored.push([score - name.length * 0.01, h]);
  }
  scored.sort((a, b) => b[0] - a[0] || (a[1].libId < b[1].libId ? -1 : 1));
  return scored.slice(0, opts.limit ?? 100).map(([, h]) => h);
}

export type FootprintIssueKind =
  /** No Footprint field (a part that goes on the board). */
  | "no_footprint"
  /** The field isn't "Library:Name" (erc.cpp: identifier not valid). */
  | "bad_lib_id"
  /** The library or the footprint isn't installed (erc.cpp TestFootprintLinkIssues). */
  | "not_in_library"
  /** A symbol pin with no pad of that number (schematic parity: "no pad found for pin"). */
  | "pin_without_pad"
  /** A numbered copper pad with no symbol pin (netlist updater: "no net found"; the pad stays unconnected). */
  | "pad_without_pin"
  /** Doesn't match the symbol's footprint filters (erc.cpp TestFootprintFilters). */
  | "filter_mismatch";

export interface FootprintIssue {
  kind: FootprintIssueKind;
  severity: "error" | "warning";
  message: string;
  pins?: string[];
  pads?: string[];
}

export interface FootprintCheck {
  ref: string;
  /** The symbol (first unit). */
  uuid: string;
  symbol: string;
  value: string;
  footprint: string;
  pinCount: number;
  /** Unique pads, when the footprint was found. */
  padCount?: number;
  filters: string[];
  issues: FootprintIssue[];
}

/** Natural order for pin numbers (2 before 10). */
const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const list = (xs: string[], n = 12) => (xs.length > n ? `${xs.slice(0, n).join(", ")} … ${xs.length - n} more` : xs.join(", "));

/** Check one symbol against one footprint's pads (also used to show a candidate in the chooser before it's assigned). */
export function compareFootprintPads(sym: LibSymbol | undefined, footprint: string, pads: FootprintPadsInfo): FootprintIssue[] {
  const pins = symbolPinNumbers(sym), padSet = new Set(pads.padNumbers), pinSet = new Set(pins);
  const issues: FootprintIssue[] = [];
  const noPad = pins.filter((p) => !padSet.has(p)).sort(byNumber);
  const noPin = pads.padNumbers.filter((p) => !pinSet.has(p)).sort(byNumber);
  if (noPad.length) issues.push({ kind: "pin_without_pad", severity: "error", message: `${noPad.length === 1 ? "Pin" : "Pins"} ${list(noPad)} ${noPad.length === 1 ? "has" : "have"} no pad on ${footprint}`, pins: noPad });
  if (noPin.length) issues.push({ kind: "pad_without_pin", severity: "warning", message: `${noPin.length === 1 ? "Pad" : "Pads"} ${list(noPin)} of ${footprint} ${noPin.length === 1 ? "has" : "have"} no symbol pin and stay unconnected`, pads: noPin });
  const filters = footprintFilters(sym);
  if (!matchesFootprintFilters(footprint, filters)) issues.push({ kind: "filter_mismatch", severity: "warning", message: `${footprint} doesn't match the symbol's footprint filters (${filters.join(" ")})` });
  return issues;
}

/**
 * Every part that goes on the board (not power symbols, not "exclude from
 * board"), one row per designator (a multi-unit part once; each copy of a
 * reused sheet). `lookup` undefined = no library here: only the field itself is checked.
 */
export function checkFootprints(project: Project, lookup?: FootprintPadLookup, refs?: readonly string[]): FootprintCheck[] {
  const want = refs?.length ? new Set(refs) : undefined;
  const seen = new Map<string, FootprintCheck>();
  for (const inst of sheetInstances(project)) {
    const doc = project.sheets[inst.file]!;
    for (const s of doc.symbols) {
      const ref = s.annotations.find((a) => a.path === inst.path)?.reference ?? s.fields["Reference"] ?? "";
      if (!ref || ref.startsWith("#") || !s.onBoard || seen.has(ref) || (want && !want.has(ref))) continue;
      const sym = doc.libSymbols[s.libId];
      if (sym?.power && sym.power !== "none") continue;
      const footprint = (s.fields["Footprint"] ?? "").trim();
      const pins = symbolPinNumbers(sym);
      const row: FootprintCheck = { ref, uuid: s.uuid, symbol: s.libId, value: s.fields["Value"] ?? "", footprint, pinCount: pins.length, filters: footprintFilters(sym), issues: [] };
      seen.set(ref, row);
      if (!footprint) {
        row.issues.push({ kind: "no_footprint", severity: "warning", message: "No footprint assigned" });
        continue;
      }
      const i = footprint.indexOf(":");
      if (i <= 0 || i === footprint.length - 1) {
        row.issues.push({ kind: "bad_lib_id", severity: "error", message: `"${footprint}" isn't a footprint id (Library:Name)` });
        continue;
      }
      // One the design carries itself (D0556) is known without any library.
      const own = project.libraries?.footprints?.[footprint];
      const pads = own ? { padNumbers: [...new Set(own.pads.map((p) => p.number))] } : lookup?.(footprint);
      if (pads === undefined && lookup) {
        row.issues.push({ kind: "not_in_library", severity: "error", message: `${footprint} isn't in the footprint libraries` });
        continue;
      }
      if (!pads) continue;
      row.padCount = pads.padNumbers.length;
      row.issues.push(...compareFootprintPads(sym, footprint, pads));
    }
  }
  return [...seen.values()].sort((a, b) => byNumber(a.ref, b.ref));
}

/** One line per part with a problem, or a short all-clear. */
export function footprintReport(rows: readonly FootprintCheck[], libraryFound: boolean): string {
  const bad = rows.filter((r) => r.issues.length);
  const head = `${rows.length} parts: ${rows.filter((r) => r.footprint).length} with a footprint, ${rows.filter((r) => r.issues.some((x) => x.kind === "pin_without_pad" || x.kind === "pad_without_pin")).length} with a pad/pin mismatch${libraryFound ? "" : " (KiCad's footprint library isn't installed here, so pads weren't compared)"}.`;
  if (!bad.length) return `${head} No problems.`;
  return [head, ...bad.flatMap((r) => r.issues.map((x) => `- ${x.severity}: ${r.ref} (${r.value}${r.footprint ? `, ${r.footprint}` : ""}): ${x.message}`))].join("\n");
}

/** The library symbol of a designator (first unit found), for checking a candidate footprint. */
export function partSymbol(project: Project, ref: string): LibSymbol | undefined {
  for (const inst of sheetInstances(project)) {
    const doc = project.sheets[inst.file]!;
    for (const s of doc.symbols) {
      if ((s.annotations.find((a) => a.path === inst.path)?.reference ?? s.fields["Reference"]) === ref) return doc.libSymbols[s.libId];
    }
  }
  return undefined;
}

/** A designator's part numbers from its schematic fields (MPN, LCSC, Manufacturer Part Number…), for per-part 3D model choices (D0431). */
export function partNumbersOf(project: Project, ref: string): string[] {
  for (const inst of sheetInstances(project)) {
    const doc = project.sheets[inst.file]!;
    for (const s of doc.symbols) {
      if ((s.annotations.find((a) => a.path === inst.path)?.reference ?? s.fields["Reference"]) !== ref) continue;
      return Object.entries(s.fields).flatMap(([k, v]) => (/^(mpn|lcsc|lcsc.?part|manufacturer.?part.?(number|no)?|part.?(number|no))$/i.test(k.trim()) && v.trim() ? [v.trim()] : []));
    }
  }
  return [];
}

/** The library cell a placed part is bound to (D0214), by its designator. */
export function partCellOf(project: Project, ref: string): { library: string; cell: string } | undefined {
  for (const inst of sheetInstances(project))
    for (const s of project.sheets[inst.file]!.symbols) {
      if ((s.annotations.find((a) => a.path === inst.path)?.reference ?? s.fields["Reference"]) !== ref) continue;
      const b = project.libraries?.bindings[s.uuid];
      return b && { library: b.library, cell: b.cell };
    }
  return undefined;
}

/** KiCad's unique pad numbers of a parsed footprint (pcbnew/footprint.cpp GetUniquePadNumbers, NPTH excluded). */
export function footprintPadNumbers(pads: readonly Pick<FootprintPad, "number" | "type" | "copper">[]): string[] {
  const out = new Set<string>();
  for (const p of pads) if (p.copper && p.number !== "" && p.type !== "np_thru_hole") out.add(p.number);
  return [...out];
}
