/**
 * BOM & configs (Qixi Q0022, batch 32 g10): the bill of materials of one config, and how configs differ. Ben,
 * 2026-12-10: "i would lean bom merged into surviving config, and bom becomes export", and "i see BOM as a slice in the
 * multidim space". The window (apps/zhinu/web/src/table/sources/bom-configs.tsx) draws what this file computes:
 *
 * - `configParts`: every placed part as a config builds it (fitted or not, value, footprint, MPN, the cell it is, the
 *   part's own config), from `applyRow` (Q0021), so the BOM, the netlist and the layout agree;
 * - `configBomRows`: the BOM of a config, grouped as KiCad groups it (Value + Footprint, D0047) and by MPN and part,
 *   so a config that changes one of four screws splits their line; parts not fitted are lines of quantity 0;
 * - `changesFrom`: what a config changes from its base (or from the drawing), one line per change, the old value kept;
 * - `compareCell`: a compared config's value for a line, only where it differs;
 * - `configTree`: As drawn at the root, configs under their bases;
 * - `bomCsvOf`: Export BOM… CSV, the same file as today's BOM (`bomCsv`, unfitted parts out) for a Build config.
 */
import { bomCsv, refRanges } from "./bom.ts";
import { numberOf } from "./bought-as.ts";
import { applyRow, AS_DRAWN, type CellRowsTable, defaultRow, pickRow } from "./cell-table.ts";
import { sheetInstances } from "./connectivity.ts";
import { strNumCmp } from "./erc.ts";
import type { Project } from "./model.ts";
import { ITEM_FIELD } from "./system.ts";

/** One placed part as a config builds it. */
export interface ConfigPart {
  ref: string;
  uuid: string;
  /** The sheet copy it is on (selecting it on the schematic). */
  path: string;
  fitted: boolean;
  /** Left out entirely (an option or a replacement chose none). */
  none?: boolean;
  value: string;
  footprint: string;
  mpn: string;
  /** What it is: the cell it places (a block's `Zhinu_Item`), else its symbol's name ("R", "Screw"). */
  part: string;
  /** The part's own config (a config of its cell: "bracket: short"). */
  config?: string;
  inBom: boolean;
}

const libName = (libId: string) => libId.split(":").pop() ?? libId;

/** Is `name` the cell itself (no config)? */
export const isAsDrawn = (name: string | undefined) => !name || name === AS_DRAWN;

/** Every placed part (power symbols left out) as `config` builds it; As drawn (or no table): the drawing. */
export function configParts(p: Project, t: CellRowsTable | null | undefined, config?: string): Map<string, ConfigPart> {
  const drawn = partsOf(p);
  if (!t || !t.rows.length || isAsDrawn(config)) return drawn;
  const r = applyRow(p, t, config);
  const built = partsOf(r.project);
  const out = new Map<string, ConfigPart>();
  for (const [ref, d] of drawn) {
    const b = built.get(ref);
    if (!b) {
      out.set(ref, { ...d, fitted: false, none: true, value: "", footprint: "", mpn: "", part: "none" });
      continue;
    }
    const cfg = r.partConfigs[ref];
    out.set(ref, cfg ? { ...b, config: cfg } : b);
  }
  return out;
}

function partsOf(p: Project): Map<string, ConfigPart> {
  const out = new Map<string, ConfigPart>();
  for (const inst of sheetInstances(p)) {
    const doc = p.sheets[inst.file]!;
    for (const s of doc.symbols) {
      const ref = s.annotations.find((a) => a.path === inst.path)?.reference;
      if (!ref || ref.startsWith("#") || out.has(ref)) continue;
      const lib = doc.libSymbols[s.libId];
      if (lib?.power && lib.power !== "none") continue;
      out.set(ref, {
        ref,
        uuid: s.uuid,
        path: inst.path,
        fitted: !s.dnp,
        value: s.fields["Value"] ?? "",
        footprint: s.fields["Footprint"] ?? "",
        mpn: numberOf(s.fields, "mpn") ?? "",
        part: s.fields[ITEM_FIELD] || libName(s.libId),
        inBom: s.inBom,
      });
    }
  }
  return out;
}

/** A part's value as the BOM shows it: its value, and its own config ("long", "card-a · short"). */
export const valueWords = (x: ConfigPart | undefined): string => {
  if (!x || x.none) return "none";
  const v = x.value && x.value !== x.part ? x.value : x.part;
  return x.config ? `${v} · ${x.config}` : v;
};

/** One line of a config's BOM. */
export interface ConfigBomLine {
  /** The line's id: its first designator. */
  id: string;
  refs: string[];
  qty: number;
  part: string;
  value: string;
  footprint: string;
  mpn: string;
  config?: string;
  fitted: boolean;
  none?: boolean;
  /** "Changes from …": the line as the base had it (absent: the base had it the same, a line of All parts). */
  was?: { value: string; fitted: boolean; mpn: string; part: string; footprint: string; config?: string; none?: boolean };
  /** What changed, in words ("not fitted", "Value 10uF → 22uF"). */
  change?: string[];
}

const lineKey = (x: ConfigPart) => [x.part, x.value, x.footprint, x.mpn, x.config ?? "", x.fitted ? "1" : "0", x.none ? "n" : ""].join("\u0000");

/**
 * A config's BOM (All parts): one line per part, value, footprint, MPN and part config; parts left out of the BOM
 * (`inBom` off) aren't listed; not fitted parts are lines of quantity 0 (Export BOM… leaves them out, as today).
 */
export function configBomRows(parts: Map<string, ConfigPart>): ConfigBomLine[] {
  const groups = new Map<string, ConfigBomLine>();
  for (const ref of [...parts.keys()].sort((a, b) => strNumCmp(a, b, true))) {
    const x = parts.get(ref)!;
    if (!x.inBom) continue;
    const k = lineKey(x);
    const g = groups.get(k) ?? { id: ref, refs: [], qty: 0, part: x.part, value: x.value, footprint: x.footprint, mpn: x.mpn, ...(x.config ? { config: x.config } : {}), fitted: x.fitted, ...(x.none ? { none: true } : {}) };
    g.refs.push(ref);
    if (x.fitted && !x.none) g.qty++;
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => strNumCmp(a.refs[0]!, b.refs[0]!, true));
}

/** What differs between a part in the base and in the config, in words. */
export function partChange(was: ConfigPart | undefined, now: ConfigPart | undefined): string[] {
  if (!was || !now) return [];
  const out: string[] = [];
  if (was.none !== now.none) out.push(now.none ? "left out" : "put in");
  else if (was.fitted !== now.fitted) out.push(now.fitted ? "fitted" : "not fitted");
  if (!now.none && !was.none) {
    if (was.part !== now.part) out.push(`${was.part} → ${now.part}`);
    if (was.value !== now.value && !(was.part !== now.part && was.value === was.part && now.value === now.part)) out.push(`Value ${was.value || "—"} → ${now.value || "—"}`);
    if (was.footprint !== now.footprint) out.push(`Footprint ${was.footprint || "—"} → ${now.footprint || "—"}`);
    if (was.mpn !== now.mpn) out.push(`MPN ${was.mpn || "—"} → ${now.mpn || "—"}`);
    if ((was.config ?? "") !== (now.config ?? "")) out.push(`config ${was.config ?? "as drawn"} → ${now.config ?? "as drawn"}`);
  }
  return out;
}

/** "Changes from <base>": the parts a config changes from its base's parts, one line per identical change. */
export function changesFrom(base: Map<string, ConfigPart>, parts: Map<string, ConfigPart>): ConfigBomLine[] {
  const groups = new Map<string, ConfigBomLine>();
  for (const ref of [...parts.keys()].sort((a, b) => strNumCmp(a, b, true))) {
    const now = parts.get(ref)!;
    const was = base.get(ref);
    const change = partChange(was, now);
    if (!change.length || !was) continue;
    const k = `${lineKey(was)}\u0001${lineKey(now)}`;
    const g = groups.get(k) ?? {
      id: ref, refs: [], qty: 0, part: now.part, value: now.value, footprint: now.footprint, mpn: now.mpn, ...(now.config ? { config: now.config } : {}), fitted: now.fitted, ...(now.none ? { none: true } : {}),
      was: { value: was.value, fitted: was.fitted, mpn: was.mpn, part: was.part, footprint: was.footprint, ...(was.config ? { config: was.config } : {}), ...(was.none ? { none: true } : {}) },
      change,
    };
    g.refs.push(ref);
    if (now.fitted && !now.none) g.qty++;
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => strNumCmp(a.refs[0]!, b.refs[0]!, true));
}

/** How many parts a config changes from its base (the tree's "5 changes"). */
export const changeCount = (base: Map<string, ConfigPart>, parts: Map<string, ConfigPart>) => [...parts.keys()].filter((r) => partChange(base.get(r), parts.get(r)).length).length;

/** A compared config's words for a line: its value where any of the line's parts differs from the shown config, else "". */
export function compareCell(line: Pick<ConfigBomLine, "refs">, shown: Map<string, ConfigPart>, other: Map<string, ConfigPart>): string {
  const diff = line.refs.filter((r) => partChange(shown.get(r), other.get(r)).length);
  if (!diff.length) return "";
  const words = [...new Set(diff.map((r) => { const x = other.get(r); return !x || x.none ? "none" : !x.fitted ? "not fitted" : valueWords(x); }))];
  return words.join(", ");
}

/** The base a config is shown against: its own base, else As drawn. */
export const baseOf = (t: CellRowsTable | null | undefined, config: string | undefined): string => (isAsDrawn(config) || !t ? AS_DRAWN : (t.rows.find((r) => r.row === config)?.basedOn ?? AS_DRAWN));

/** A row of the config tree. */
export interface ConfigTreeRow {
  name: string;
  depth: number;
  kind: "build" | "simulation" | "drawn";
  isDefault?: boolean;
  partNumber?: string;
  title?: string;
  basedOn?: string;
}

/** As drawn at the root, then each config under its base (a config whose base is missing or a loop sits under As drawn). */
export function configTree(t: CellRowsTable | null | undefined): ConfigTreeRow[] {
  const out: ConfigTreeRow[] = [{ name: AS_DRAWN, depth: 0, kind: "drawn" }];
  if (!t?.rows.length) return out;
  const def = defaultRow(t);
  const names = new Set(t.rows.map((r) => r.row));
  const seen = new Set<string>();
  const walk = (base: string | undefined, depth: number) => {
    for (const r of t.rows) {
      const b = r.basedOn && names.has(r.basedOn) && r.basedOn !== r.row ? r.basedOn : undefined;
      if (b !== base || seen.has(r.row)) continue;
      seen.add(r.row);
      const kind = pickRow(t, r.row)?.kind === "simulation" ? "simulation" : "build";
      out.push({ name: r.row, depth, kind, ...(r.row === def ? { isDefault: true } : {}), ...(r.partNumber ? { partNumber: r.partNumber } : {}), ...(r.title ? { title: r.title } : {}), ...(r.basedOn ? { basedOn: r.basedOn } : {}) });
      walk(r.row, depth + 1);
    }
  };
  walk(undefined, 1);
  // Loops: whatever wasn't reached, under As drawn.
  for (const r of t.rows) if (!seen.has(r.row)) out.push({ name: r.row, depth: 1, kind: "build", ...(r.basedOn ? { basedOn: r.basedOn } : {}) });
  return out;
}

/** Whether a config is Simulation only (Export BOM… and the release check refuse it). */
export const isSimulationOnly = (t: CellRowsTable | null | undefined, config: string | undefined) => !!t && !isAsDrawn(config) && pickRow(t, config)?.kind === "simulation";

/** Export BOM… as CSV: the same file as today's BOM for a Build config (unfitted parts out, D0047's columns). Refuses a Simulation only config. */
export function bomCsvOf(p: Project, t: CellRowsTable | null | undefined, config?: string): string {
  if (isSimulationOnly(t, config)) throw new Error(`${config} is Simulation only: it has no BOM to export (Export BOM… and the release check refuse it)`);
  if (!t || !t.rows.length || isAsDrawn(config)) return bomCsv(p);
  const r = applyRow(p, t, config);
  return bomCsv(r.project, { excludeDnp: true, configs: r.partConfigs });
}

/** What to check before ordering a config: part numbers that may not be the config's part or were left out, and changes that reach more parts than it names. Empty for As drawn. */
export function configChecks(p: Project, t: CellRowsTable | null | undefined, config?: string): string[] {
  if (!t || !t.rows.length || isAsDrawn(config)) return [];
  return applyRow(p, t, config).checks;
}

/** What to check, short enough for one line of a window: the first few and how many more; nothing to check: empty. */
export const checksLine = (checks: readonly string[], most = 3): string => (checks.length ? `Check before ordering: ${checks.slice(0, most).join("; ")}${checks.length > most ? ` and ${checks.length - most} more` : ""}` : "");

/** The checks as a text file to go beside a BOM's CSV, which has no place for them; undefined when there is nothing to check. */
export function checksText(name: string, config: string, checks: readonly string[]): string | undefined {
  if (!checks.length) return undefined;
  return [`${name}, config ${config}: check before ordering`, "", ...checks.map((c) => `- ${c}`), ""].join("\n");
}

/** "R7", "H1-H4": a line's designators as KiCad writes them. */
export const lineRefs = (l: Pick<ConfigBomLine, "refs">) => refRanges(l.refs).replace(/-/g, "–");
