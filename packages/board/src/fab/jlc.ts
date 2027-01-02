/**
 * JLCPCB assembly files (D0180): the BOM and the pick-and-place ("CPL") file
 * in JLC's own layout, with its rotation corrections. Portable (D0019); the
 * Gerbers and drill files come from `kicad-cli pcb export` on a host
 * (packages/server/src/fab-package.ts).
 *
 * Format, from JLC's own published samples (read 2026-11-22):
 * - "Sample-BOM_JLCSMT.xlsx" (linked from jlcpcb.com/help/article/bill-of-materials-for-pcb-assembly):
 *   header `Comment, Designator, Footprint, JLCPCB Part #（optional）`, designators of one line joined with
 *   "," and no space ("R5,R6"), part numbers like "C22809".
 * - "Sample-CPL_JLCSMT.xlsx" (linked from …/pick-place-file-for-pcb-assembly): header
 *   `Designator, Mid X, Mid Y, Layer, Rotation`, coordinates as "95.0518mm", layer "T" / "B", rotation as a
 *   plain number. The page: "Required units: Metric(mm)", "Positive values are counter clockwise".
 * - …/advice-for-bom-and-cpl-files-preparation: designators match exactly between BOM and CPL, each appears
 *   once, at most 200 per BOM line, top and bottom in one CPL, "T and B (or Top and Bottom)".
 * We write CSV (JLC accepts .csv, .xls, .xlsx). The `JLCPCB Part #` header without "（optional）" is FITTED:
 * JLC's upload maps columns by name; the sample's full-width note is a hint, not part of the name.
 *
 * Which footprints, and their X/Y: as KiCad 9.0.8 writes its own position file
 * (pcbnew/exporters/place_file_exporter.cpp, PLACE_FILE_EXPORTER::GenPositionData: footprints with
 * FP_EXCLUDE_FROM_POS_FILES are skipped, DNP ones too when asked; Y is negated, no offset unless the aux
 * origin is used, bottom X not negated). Reimplemented, not copied (D0023). Two things KiCad doesn't do
 * and JLC needs, both FITTED (JLC doesn't publish them; the two open KiCad plugins for JLC agree,
 * Fabrication-Toolkit, Apache-2.0, and kicad-jlcpcb-tools, MIT, read 2026-11-22 for behaviour only):
 * - **Mid X/Y is the centre of the soldered pads' bounding box**, not the footprint anchor (the two are the
 *   same for most SMD footprints; for connectors and THT parts the anchor is usually pin 1).
 * - **Bottom rotation is 180 − r** (JLC reads rotation "as seen from above the part"), then the
 *   correction is added with the same sign on both sides.
 * Rotation corrections: KiCad's footprints follow IPC-7351 zero orientation (pin 1 top left), JLC's
 * placement data follows the tape orientation of the part on its reel; for some package families the two
 * differ by a fixed angle. The table below is our own short list of families, each FITTED; a part's own
 * field overrides it. Check every corrected part in JLC's placement preview before paying.
 */
import type { Board, Footprint } from "../model.ts";

export const JLC_FORMAT_VERSION = 1;

/** A package family whose JLC rotation differs from KiCad's by a fixed angle. All FITTED (see the file comment). */
export interface RotationRule {
  /** Matched against the footprint name (after the "lib:" prefix). */
  pattern: RegExp;
  /** Degrees counter-clockwise, added to KiCad's rotation. */
  degrees: number;
  /** Short reason shown in the report. */
  family: string;
}

/**
 * Families with a known fixed difference. FITTED: cross-checked with Fabrication-Toolkit's
 * transformations.csv (2026-11-22) where it has the family; not yet checked on a JLC order.
 * First match wins; more specific patterns come first. Every alternative must be how a KiCad name begins
 * (tested against KiCad's library): until 2027-01-01 `CP_EIA_` stood here, which is none, so no tantalum was turned.
 */
export const JLC_ROTATIONS: readonly RotationRule[] = [
  { pattern: /^SOP-(4|18)_/, degrees: 0, family: "SOP-4 / SOP-18 (optocouplers): same as KiCad" },
  { pattern: /^(D_)?SOT-23|^TSOT-23|^SOT-(143|353|363|89|223)|^SC-74/, degrees: 180, family: "SOT-23 / SOT-89 / SOT-223 family" },
  { pattern: /^(SOIC|SOP|SSOP|TSSOP|HTSSOP|MSOP|VSSOP)-/, degrees: 270, family: "SOIC / SOP / SSOP / TSSOP / MSOP" },
  { pattern: /^(LQFP|TQFP)-/, degrees: 270, family: "LQFP / TQFP" },
  { pattern: /^(DFN|UDFN|USON|VSON|TDSON)-/, degrees: 270, family: "DFN / SON" },
  { pattern: /^QFN-/i, degrees: 90, family: "QFN" },
  { pattern: /^(CP_Elec|C_Elec)_|^CP_EIA-/, degrees: 180, family: "SMD electrolytic / tantalum" },
];

/**
 * Diodes, LEDs, electrolytics and tantalums, by KiCad's footprint or the designator. Turned wrong they are destroyed, and
 * all that is known of JLC's turns is FITTED, "none" too, so each is pointed at. (C_Elec is KiCad's name for non-polar ones.)
 */
const polarised = (libId: string, refdes: string) =>
  /^(Diode_|LED_|Capacitor_Tantalum)[^:]*:|(^|:)(CP_|D_|LED_)/.test(libId) || /(^|\/)(D|LED|CR)\d+[^/]*$/i.test(refdes);

/** Fields read for the LCSC / JLC part number, best first (names used by JLC's sample, the KiCad JLC plugins and D0101's `LCSC`). */
export const LCSC_FIELDS = ["LCSC", "LCSC Part #", "LCSC Part", "LCSC PN", "LCSC P/N", "LCSC Part No.", "LCSC Part Number", "LCSC_PN", "JLCPCB Part #", "JLCPCB Part", "JLCPCB PN", "JLC", "JLCPCB", "lcsc#"];
/** A part's own rotation correction in degrees (overrides the table; 0 turns it off). */
export const ROTATION_FIELDS = ["JLC Rotation Offset", "JLCPCB Rotation Offset", "FT Rotation Offset", "Rotation Offset"];
/** A part's own position correction, "x,y" in mm (in the part's own frame, as Fabrication-Toolkit reads it). */
export const POSITION_FIELDS = ["JLC Position Offset", "JLCPCB Position Offset", "FT Position Offset", "Position Offset"];

const LCSC_RE = /^C\d{1,9}$/i;

/**
 * **The one place that decides whether JLC gets the parts marked "do not populate"** (batch 49 item 10): no, neither in
 * the parts list nor in the placement file, in every order, with a config or without; the answer names them. Ben,
 * 2026-12-25: "let's say yes for now. Might change once we do a real run through together later". Set to `true` to order
 * and place them unless a caller asks otherwise (`excludeDnp`). It is about the mark only: what a config leaves out is
 * never ordered.
 */
export const JLC_ORDERS_UNFITTED = false;

/**
 * What is said of a part: `fitted`; `marked` "do not populate"; left out by the chosen `config` (not fitted, or replaced
 * with none); or marked on the `board` only, while its schematic says it is fitted (the schematic decides: it is ordered).
 */
export type JlcFitting = "fitted" | "marked" | "config" | "board";
/** A part's: what is said of it, or of the cell it is in ("A1" for "A1/R1", D0541), else the board's own mark. */
export const fittingOf = (fp: Pick<Footprint, "refdes" | "dnp">, said: ReadonlyMap<string, JlcFitting> = new Map()): JlcFitting => {
  const path = fp.refdes.trim().split("/"), all = path.map((_, k) => said.get(path.slice(0, k + 1).join("/")));
  return (["config", "marked"] as const).find((f) => all.includes(f)) ?? all.at(-1) ?? (fp.dnp ? "marked" : "fitted");
};

export interface JlcOptions {
  /** Leave the parts marked "do not populate" out (default: `JLC_ORDERS_UNFITTED`'s rule). */
  excludeDnp?: boolean;
  /** What the schematics say, by designator; a part not in it goes by the board's own mark. */
  fittings?: ReadonlyMap<string, JlcFitting>;
  /**
   * For the footprints that are a part's own (`Qixi_Parts:…`, the maker's pads, D0556), by id: KiCad's footprint whose pads
   * stand as theirs do, so its turn holds for them, or why none is known (with KiCad's for the package, if there is one). One that isn't here is said as unknown.
   */
  turns?: ReadonlyMap<string, { kicad: string } | { why: string; kicad?: string }>;
  /** Use the board's aux (place / drill) origin instead of the absolute origin. Gerbers must match (default false). */
  auxOrigin?: { x: number; y: number };
}

export interface CplRow {
  designator: string;
  /** mm, y up (JLC / Gerber frame). */
  x: number;
  y: number;
  layer: "T" | "B";
  /** Degrees CCW in [0, 360). */
  rotation: number;
  /** KiCad's own rotation, for the report. */
  kicadRotation: number;
  /** The correction applied, and where it came from. */
  correction?: { degrees: number; from: string };
}

export interface BomLine {
  comment: string;
  designators: string[];
  footprint: string;
  lcsc: string;
}

export interface JlcAssembly {
  formatVersion: typeof JLC_FORMAT_VERSION;
  bom: BomLine[];
  cpl: CplRow[];
  bomCsv: string;
  cplCsv: string;
  /** Placed parts with no LCSC number: JLC can't place them until one is chosen. */
  noLcsc: string[];
  /** Parts marked "do not populate" that are left out of both files. */
  unfitted: string[];
  /** Parts the chosen config leaves out (not fitted, or replaced with none): in neither file. */
  notInConfig: string[];
  /** Parts marked on the board but not in the schematic: ordered. */
  markedOnBoardOnly: string[];
  /** Other parts left out, and why. */
  skipped: { refdes: string; why: string }[];
  /** Through-hole parts in the CPL (JLC places these by hand, at extra cost, if at all). */
  throughHole: string[];
  warnings: string[];
}

const fieldOf = (fp: Footprint, names: readonly string[]): string | undefined => {
  const f = fp.fields ?? {};
  const lower = new Map(Object.entries(f).map(([k, v]) => [k.toLowerCase(), v]));
  for (const n of names) {
    const v = (f[n] ?? lower.get(n.toLowerCase()))?.trim();
    if (v && v !== "~") return v;
  }
  return undefined;
};

/** The LCSC / JLC number on a footprint, if it has a valid one ("C25804"). */
export function lcscOf(fp: Footprint): string | undefined {
  // A name with something else in it ("JLC: Basic") doesn't hide the number under the next one.
  for (const n of LCSC_FIELDS) {
    const v = fieldOf(fp, [n]);
    if (v && LCSC_RE.test(v)) return v.toUpperCase();
  }
  return undefined;
}

const fpName = (fp: Footprint) => (fp.libId ?? "").replace(/^[^:]*:/, "");
const norm360 = (d: number) => {
  const r = ((d % 360) + 360) % 360;
  const k = Math.round(r * 1000) / 1000;
  return k === 360 ? 0 : k;
};

/** The rule for a footprint name, if any. */
export function rotationRule(name: string, rules: readonly RotationRule[] = JLC_ROTATIONS): RotationRule | undefined {
  return rules.find((r) => r.pattern.test(name));
}

/**
 * KiCad RotatePoint (libs/kimath/src/trigo.cpp) for the board's y-down frame: a footprint at orientation θ
 * maps its local (x, y) to (x cos θ + y sin θ, −x sin θ + y cos θ).
 */
const rot = (x: number, y: number, deg: number) => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return { x: x * c + y * s, y: -x * s + y * c };
};

/** Centre of the soldered pads' bounding box in board coordinates (y down); the anchor if it has none. FITTED (see top). */
export function padCentre(fp: Footprint): { x: number; y: number } {
  const pads = fp.pads.filter((p) => p.kind !== "npth" && p.layers.length);
  if (!pads.length) return fp.at;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pads) {
    const l = rot(p.at.x - fp.at.x, p.at.y - fp.at.y, -fp.rotation);
    const rel = norm360(p.rotation - fp.rotation);
    const [hw, hh] = rel % 180 === 0 ? [p.size.w / 2, p.size.h / 2] : rel % 90 === 0 ? [p.size.h / 2, p.size.w / 2] : [Math.max(p.size.w, p.size.h) / 2, Math.max(p.size.w, p.size.h) / 2];
    x0 = Math.min(x0, l.x - hw); x1 = Math.max(x1, l.x + hw);
    y0 = Math.min(y0, l.y - hh); y1 = Math.max(y1, l.y + hh);
  }
  const c = rot((x0 + x1) / 2, (y0 + y1) / 2, fp.rotation);
  return { x: fp.at.x + c.x, y: fp.at.y + c.y };
}

/** Natural sort of designators: R2 before R10 (KiCad's StrNumCmp, as GenPositionData sorts). */
export const compareRefdes = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });

const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const csvLine = (cells: string[]) => cells.map(csvCell).join(",");
const mm = (v: number) => `${(Math.round(v * 10000) / 10000).toFixed(4)}mm`;
const deg = (v: number) => String(Math.round(v * 100) / 100);

/** JLC allows at most 200 designators on one BOM line (advice-for-bom-and-cpl-files-preparation). */
export const MAX_DESIGNATORS_PER_LINE = 200;

/** The BOM and CPL for JLC assembly from a parsed board. */
export function jlcAssembly(board: Board, options: JlcOptions = {}): JlcAssembly {
  const excludeDnp = options.excludeDnp ?? !JLC_ORDERS_UNFITTED;
  const unfitted: string[] = [], notInConfig: string[] = [], markedOnBoardOnly: string[] = [];
  const origin = options.auxOrigin ?? { x: 0, y: 0 };
  const skipped: { refdes: string; why: string }[] = [];
  const warnings: string[] = [];
  const cpl: CplRow[] = [];
  const bomParts: Footprint[] = [];
  const seen = new Map<string, number>();
  /** Parts whose turn isn't known, by why. */
  const unturned = new Map<string, string[]>();
  const polar: string[] = [];
  const fps = [...board.footprints].sort((a, b) => compareRefdes(a.refdes, b.refdes));
  for (const fp of fps) {
    const ref = fp.refdes.trim();
    if (!ref) { skipped.push({ refdes: "(none)", why: "no reference designator" }); continue; }
    seen.set(ref.toUpperCase(), (seen.get(ref.toUpperCase()) ?? 0) + 1);
    const fitting = fittingOf(fp, options.fittings);
    if (fitting === "config") { notInConfig.push(ref); continue; }
    if (fitting === "marked" && excludeDnp) { unfitted.push(ref); continue; }
    const placeable = fp.pads.some((p) => p.kind !== "npth");
    // JLC matches BOM and CPL by designator, so a part is in both or in neither.
    if (fp.excludeFromPos) { skipped.push({ refdes: ref, why: "excluded from position files" }); continue; }
    if (!placeable) { skipped.push({ refdes: ref, why: "no pads to solder (mechanical)" }); continue; }
    if (fp.excludeFromBom) { skipped.push({ refdes: ref, why: "excluded from the BOM" }); continue; }
    bomParts.push(fp);
    if (fitting === "board") markedOnBoardOnly.push(ref);
    const c = padCentre(fp);
    let x = c.x - origin.x, y = c.y - origin.y;
    // Own position correction (part frame), "x,y" mm.
    const off = fieldOf(fp, POSITION_FIELDS)?.split(/[,;\s]+/).map(Number);
    if (off && off.length === 2 && off.every(Number.isFinite) && (off[0] || off[1])) {
      const o = rot(off[0]!, off[1]!, fp.rotation);
      x += o.x; y += o.y;
    }
    const bottom = fp.side === "bottom";
    const base = bottom ? 180 - fp.rotation : fp.rotation;
    let correction: CplRow["correction"];
    const own = fieldOf(fp, ROTATION_FIELDS);
    if (own !== undefined && Number.isFinite(Number(own))) {
      if (Number(own)) correction = { degrees: Number(own), from: "the part's own rotation offset field" };
    } else {
      const turn: { kicad: string } | { why: string; kicad?: string } | undefined = fp.libId?.startsWith("Qixi_Parts:") ? (options.turns?.get(fp.libId) ?? { why: "KiCad's footprint for the package isn't known here" }) : undefined;
      if (turn && "why" in turn) unturned.set(turn.why, [...(unturned.get(turn.why) ?? []), ref]);
      if (polarised((turn ? turn.kicad : fp.libId) ?? "", ref)) polar.push(ref);
      const rule = turn ? ("why" in turn ? undefined : rotationRule(turn.kicad.replace(/^[^:]*:/, ""))) : rotationRule(fpName(fp));
      if (rule?.degrees) correction = { degrees: rule.degrees, from: `${rule.family} (FITTED)` };
    }
    cpl.push({
      designator: ref, x, y: -y, layer: bottom ? "B" : "T",
      rotation: norm360(base + (correction?.degrees ?? 0)), kicadRotation: fp.rotation,
      ...(correction ? { correction } : {}),
    });
  }
  if (polar.length) warnings.push(`${polar.join(", ")}: polarised, and JLC doesn't publish which way round it takes them: a part turned wrong is destroyed. Check each one's polarity in JLC's placement preview before paying`);
  for (const [why, refs] of unturned) warnings.push(`${refs.join(", ")}: ${why}, so no turn is known for JLC: check how ${refs.length > 1 ? "they stand" : "it stands"} in JLC's placement preview`);
  for (const [ref, n] of seen) if (n > 1) warnings.push(`${ref} is used by ${n} footprints; JLC needs each designator once (letter case doesn't count)`);

  // BOM: one line per (value, footprint, LCSC number), designators in natural order, ≤ 200 per line.
  const groups = new Map<string, BomLine>();
  for (const fp of bomParts) {
    const lcsc = lcscOf(fp) ?? "";
    const line = { comment: fp.value, footprint: fpName(fp) || fp.libId || "", lcsc };
    const key = JSON.stringify([line.comment, line.footprint, lcsc]);
    const g = groups.get(key) ?? { ...line, designators: [] };
    g.designators.push(fp.refdes.trim());
    groups.set(key, g);
  }
  const bom: BomLine[] = [];
  for (const g of groups.values()) {
    for (let i = 0; i < g.designators.length; i += MAX_DESIGNATORS_PER_LINE) bom.push({ ...g, designators: g.designators.slice(i, i + MAX_DESIGNATORS_PER_LINE) });
  }
  bom.sort((a, b) => compareRefdes(a.designators[0]!, b.designators[0]!));

  const noLcsc = bomParts.filter((fp) => !lcscOf(fp)).map((fp) => fp.refdes.trim());
  for (const fp of bomParts) {
    const v = fieldOf(fp, LCSC_FIELDS);
    if (v && !LCSC_RE.test(v)) warnings.push(`${fp.refdes}: "${v}" isn't an LCSC number (C followed by digits); left out of the BOM's part number column`);
  }
  const throughHole = cpl.filter((r) => board.footprints.find((f) => f.refdes.trim() === r.designator)?.mount === "tht").map((r) => r.designator);

  const bomCsv = [csvLine(["Comment", "Designator", "Footprint", "JLCPCB Part #"]), ...bom.map((l) => csvLine([l.comment, l.designators.join(","), l.footprint, l.lcsc]))].join("\r\n") + "\r\n";
  const cplCsv = [csvLine(["Designator", "Mid X", "Mid Y", "Layer", "Rotation"]), ...cpl.map((r) => csvLine([r.designator, mm(r.x), mm(r.y), r.layer, deg(r.rotation)]))].join("\r\n") + "\r\n";
  return { formatVersion: JLC_FORMAT_VERSION, bom, cpl, bomCsv, cplCsv, noLcsc, unfitted, notInConfig, markedOnBoardOnly, skipped, throughHole, warnings };
}

/** A short plain-text report of what was written and what to check at JLC. */
export function jlcReportText(a: JlcAssembly): string {
  const lines: string[] = [];
  const parts = a.bom.reduce((n, l) => n + l.designators.length, 0);
  lines.push(`BOM: ${a.bom.length} lines, ${parts} parts. CPL: ${a.cpl.length} placements (${a.cpl.filter((r) => r.layer === "B").length} on the bottom).`);
  if (a.noLcsc.length) lines.push(`No LCSC number (JLC can't place these until you pick one): ${a.noLcsc.join(", ")}`);
  const corrected = a.cpl.filter((r) => r.correction);
  if (corrected.length) {
    lines.push("Rotation corrected (check these in JLC's placement preview):");
    for (const r of corrected) lines.push(`  ${r.designator}: KiCad ${deg(r.kicadRotation)}° → JLC ${deg(r.rotation)}° (${r.correction!.degrees > 0 ? "+" : ""}${r.correction!.degrees}°, ${r.correction!.from})`);
  }
  if (a.cpl.some((r) => r.layer === "B")) lines.push("Bottom-side parts: JLC rotation is 180° − KiCad's (FITTED); check them in the preview too.");
  if (a.throughHole.length) lines.push(`Through-hole parts in the CPL (hand-soldered at JLC, extra cost): ${a.throughHole.join(", ")}`);
  if (a.unfitted.length) lines.push(`Marked "do not populate", so neither ordered nor placed: ${a.unfitted.join(", ")}`);
  if (a.notInConfig.length) lines.push(`Left out by the config (not fitted in it, or replaced with none): ${a.notInConfig.join(", ")}`);
  if (a.markedOnBoardOnly.length) lines.push(`Marked "do not populate" on the board, not in the schematic: ordered: ${a.markedOnBoardOnly.join(", ")}`);
  if (a.skipped.length) lines.push(`Left out: ${a.skipped.map((s) => `${s.refdes} (${s.why})`).join(", ")}`);
  for (const w of a.warnings) lines.push(`warning: ${w}`);
  return lines.join("\n");
}
