/**
 * Bill of materials (D0047): the same CSV as KiCad 9.0.8's
 * `kicad-cli sch export bom --group-by Value,Footprint` (eeschema/fields_data_model.cpp,
 * FIELDS_EDITOR_GRID_DATA_MODEL: grouping, reference ranges, CSV export).
 * Reimplemented from reading the source and checked against kicad-cli
 * (tests/kicad-oracle); not copied.
 */
import { sheetInstances } from "./connectivity.ts";
import { strNumCmp } from "./erc.ts";
import type { Project } from "./model.ts";

export interface BomRow {
  /** Designators, sorted: ["C6", "C7"]. */
  refs: string[];
  value: string;
  footprint: string;
  qty: number;
  dnp: boolean;
  /**
   * Off the board (Qixi Q0023, b6): KiCad's "Exclude from board" (`(on_board no)`); still bought, so still on the BOM,
   * marked. Not a CSV column (the CSV stays kicad-cli's); grouping is unchanged, a row is off-board when every part is.
   */
  offBoard?: boolean;
}

export interface BomOptions {
  excludeDnp?: boolean;
  /** Parts built as a config of their own cell, by designator (`applyRow`'s `partConfigs`): in their Value, "screw · brass". */
  configs?: Readonly<Record<string, string>>;
}

/** A part's value and the config of its own cell it is built as. */
export const withOwnConfig = (value: string, config: string | undefined): string => (config ? `${value} · ${config}` : value);

/**
 * One row per Value + Footprint. Every copy of a reused sheet counts (R101,
 * R201); a multi-unit part counts once; power symbols and parts marked
 * "exclude from BOM" are left out.
 */
export function bomRows(project: Project, opts: BomOptions = {}): BomRow[] {
  const parts = new Map<string, { value: string; footprint: string; dnp: boolean; offBoard: boolean }>();
  for (const inst of sheetInstances(project)) {
    for (const s of project.sheets[inst.file]!.symbols) {
      const ref = s.annotations.find((a) => a.path === inst.path)?.reference;
      if (!ref || ref.startsWith("#") || !s.inBom || parts.has(ref)) continue;
      // `--exclude-dnp` (eeschema/fields_data_model.cpp FIELDS_EDITOR_GRID_DATA_MODEL::RebuildRows, m_excludeDNP):
      // a cell table row's BOM (Q0007) leaves its unfitted parts out.
      if (opts.excludeDnp && s.dnp) continue;
      parts.set(ref, { value: withOwnConfig(s.fields["Value"] ?? "", opts.configs?.[ref]), footprint: s.fields["Footprint"] ?? "", dnp: s.dnp, offBoard: !s.onBoard });
    }
  }
  const groups = new Map<string, BomRow>();
  for (const ref of [...parts.keys()].sort((a, b) => strNumCmp(a, b, true))) {
    const p = parts.get(ref)!;
    const key = `${p.value}\u0000${p.footprint}`;
    const g = groups.get(key) ?? { refs: [], value: p.value, footprint: p.footprint, qty: 0, dnp: false };
    g.refs.push(ref);
    g.qty++;
    g.dnp ||= p.dnp;
    g.offBoard = g.qty === 1 ? p.offBoard : !!g.offBoard && p.offBoard;
    groups.set(key, g);
  }
  // Rows by their first designator (FIELDS_EDITOR_GRID_DATA_MODEL::cmp).
  return [...groups.values()].map(({ offBoard, ...r }) => (offBoard ? { ...r, offBoard } : r)).sort((a, b) => strNumCmp(a.refs[0]!, b.refs[0]!, true));
}

/** "D2,D3,D4,D5,D11" → "D2-D5,D11": runs of three or more become ranges, as KiCad writes them. */
export function refRanges(refs: string[]): string {
  const out: string[] = [];
  const split = (r: string) => {
    const m = r.match(/^(.*?)(\d+)$/);
    return m ? { prefix: m[1]!, n: Number(m[2]) } : undefined;
  };
  for (let i = 0; i < refs.length; ) {
    const a = split(refs[i]!);
    let j = i;
    while (a && j + 1 < refs.length) {
      const b = split(refs[j + 1]!);
      if (!b || b.prefix !== a.prefix || b.n !== a.n + (j + 1 - i)) break;
      j++;
    }
    if (j - i >= 2) out.push(`${refs[i]}-${refs[j]}`);
    else for (let k = i; k <= j; k++) out.push(refs[k]!);
    i = j + 1;
  }
  return out.join(",");
}

const cell = (s: string) => `"${s.replace(/[\t\r\n]/g, "").replace(/"/g, '""')}"`;

/** The BOM as CSV (columns Refs, Value, Footprint, Qty, DNP). */
export function bomCsv(project: Project, opts: BomOptions = {}): string {
  const lines = [["Refs", "Value", "Footprint", "Qty", "DNP"].map(cell).join(",")];
  for (const r of bomRows(project, opts)) lines.push([refRanges(r.refs), r.value, r.footprint, String(r.qty), r.dnp ? "DNP" : ""].map(cell).join(","));
  return lines.join("\n") + "\n";
}
