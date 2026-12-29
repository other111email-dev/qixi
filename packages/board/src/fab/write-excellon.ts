/**
 * Excellon drill writer (D0236 step 6, D0275): plated (PTH) and non-plated (NPTH) holes of a board in the
 * layout database, round holes and slots, with Ucamco's X2 attributes as comments (`; #@! TF.…`,
 * `; #@! TA.AperFunction,…`, Gerber spec §5.8).
 *
 * The file layout follows what KiCad 9.0.8 writes (read, not copied, D0023):
 * pcbnew/exporters/gendrill_Excellon_writer.cpp `EXCELLON_WRITER::createDrillFile` (header M48, FMAT,2,
 * METRIC, one tool per diameter / plating / function with its attribute, `%`, G90, G05, round holes, then
 * slots), `writeHoleAttribute` (Plated,PTH,ViaDrill / Plated,PTH,ComponentDrill / NonPlated,NPTH,ComponentDrill);
 * pcbnew/exporters/gendrill_file_writer_base.cpp `buildHolesList` (holes sorted by diameter, then x, y).
 * Slots are routed (`G00` start, `M15`, `G01` end, `M16`, `G05`: KiCad's "alternate" oval format, what
 * JLC asks for), the slot's ends along its long side, rotated with the pad (RotatePoint).
 *
 * Coordinates: mm with decimals (absolute, y negated: Excellon y up like Gerber); tool diameters to 1 µm.
 */
import type { Board } from "../model.ts";
import { rotateExact } from "../layout/geometry.ts";

export interface DrillFileOut {
  name: string;
  plated: boolean;
  text: string;
  holes: number;
  slots: number;
  tools: number;
}

export interface ExcellonWriteOptions {
  name?: string;
  date?: string;
  version?: string;
}

type Fn = "ViaDrill" | "ComponentDrill";
interface Hole {
  x: number;
  y: number;
  /** nm */
  d: number;
  plated: boolean;
  fn: Fn;
  /** Slots: the ends (nm, y down). */
  ends?: [{ x: number; y: number }, { x: number; y: number }];
}

const NM = (mm: number) => {
  const v = mm * 1e6;
  return (v < 0 ? -Math.round(-v) : Math.round(v)) + 0;
};
/** nm → mm text, trailing zeros dropped (decimal format, as KiCad's "decimal" zeros format). */
const mm = (nm: number) => {
  let s = (nm / 1e6).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
  if (s === "-0") s = "0";
  // Keep a decimal point: without one a reader takes the digits in its zero-suppression format.
  return s.includes(".") ? s : `${s}.0`;
};
const xy = (p: { x: number; y: number }) => `X${mm(p.x)}Y${mm(-p.y + 0)}`;

/** Every hole of a board: pad holes and vias. */
export function boardHoles(board: Board): Hole[] {
  const holes: Hole[] = [];
  for (const fp of board.footprints) {
    for (const pad of fp.pads) {
      if (!pad.drill || (pad.kind !== "tht" && pad.kind !== "npth")) continue;
      const w = NM(pad.drill.w), h = NM(pad.drill.h);
      if (w <= 0 && h <= 0) continue;
      const c = { x: NM(pad.at.x), y: NM(pad.at.y) };
      const plated = pad.kind === "tht";
      const hole: Hole = { ...c, d: Math.min(w, h) || Math.max(w, h), plated, fn: "ComponentDrill" };
      if (w !== h && w > 0 && h > 0) {
        const delta = Math.abs(w - h) / 2;
        const a = w > h ? { x: -delta, y: 0 } : { x: 0, y: -delta };
        const b = w > h ? { x: delta, y: 0 } : { x: 0, y: delta };
        const ra = rotateExact(a, pad.rotation ?? 0), rb = rotateExact(b, pad.rotation ?? 0);
        hole.ends = [
          { x: Math.round(c.x + ra.x), y: Math.round(c.y + ra.y) },
          { x: Math.round(c.x + rb.x), y: Math.round(c.y + rb.y) },
        ];
      }
      holes.push(hole);
    }
  }
  for (const v of board.vias) {
    const d = NM(v.drill);
    if (d > 0) holes.push({ x: NM(v.at.x), y: NM(v.at.y), d, plated: true, fn: "ViaDrill" });
  }
  return holes;
}

/** PTH and NPTH drill files (a file is written only when it has holes). */
export function writeExcellon(board: Board, opts: ExcellonWriteOptions = {}): { files: DrillFileOut[]; warnings: string[] } {
  const base = opts.name ?? "board";
  const all = boardHoles(board);
  const copper = board.layers.filter((l) => l.kind === "copper").length || 2;
  const warnings: string[] = [];
  const files: DrillFileOut[] = [];
  for (const plated of [true, false]) {
    const holes = all.filter((h) => h.plated === plated);
    if (!holes.length) continue;
    // Tools: one per (diameter, function), sorted by diameter (buildHolesList / cmpHoleSorting).
    holes.sort((a, b) => a.d - b.d || (a.fn === b.fn ? 0 : a.fn === "ViaDrill" ? -1 : 1) || (a.ends ? 1 : 0) - (b.ends ? 1 : 0) || a.x - b.x || a.y - b.y);
    const tools: { d: number; fn: Fn }[] = [];
    const toolOf = new Map<string, number>();
    for (const h of holes) {
      const k = `${h.d}|${h.fn}`;
      if (!toolOf.has(k)) {
        tools.push({ d: h.d, fn: h.fn });
        toolOf.set(k, tools.length);
      }
    }
    const out = [
      "M48",
      `; DRILL file {Zhinu ${opts.version ?? "dev"}}${opts.date ? ` date ${opts.date}` : ""}`,
      "; FORMAT={-:-/ absolute / metric / decimal}",
      ...(opts.date ? [`; #@! TF.CreationDate,${opts.date}`] : []),
      `; #@! TF.GenerationSoftware,Zhinu,Zhinu,${opts.version ?? "dev"}`,
      `; #@! TF.FileFunction,${plated ? `Plated,1,${copper},PTH` : `NonPlated,1,${copper},NPTH`}`,
      "FMAT,2",
      "METRIC",
    ];
    tools.forEach((t, i) => {
      out.push(`; #@! TA.AperFunction,${plated ? `Plated,PTH,${t.fn}` : "NonPlated,NPTH,ComponentDrill"}`);
      out.push(`T${i + 1}C${(t.d / 1e6).toFixed(3)}`);
    });
    out.push("%", "G90", "G05");
    let tool = -1;
    let slots = 0;
    // Round holes first, then slots (createDrillFile).
    for (const pass of [false, true]) {
      tool = -1;
      for (const h of holes) {
        if (!!h.ends !== pass) continue;
        const t = toolOf.get(`${h.d}|${h.fn}`)!;
        if (t !== tool) {
          out.push(`T${t}`);
          tool = t;
        }
        if (h.ends) {
          out.push(`G00${xy(h.ends[0])}`, "M15", `G01${xy(h.ends[1])}`, "M16", "G05");
          slots++;
        } else out.push(xy(h));
      }
    }
    out.push("M30");
    if (tools.some((t) => Math.abs(t.d - Math.round(t.d / 1000) * 1000) > 0)) warnings.push(`${plated ? "PTH" : "NPTH"}: tool diameters are written to 1 µm`);
    files.push({ name: `${base}-${plated ? "PTH" : "NPTH"}.drl`, plated, text: `${out.join("\n")}\n`, holes: holes.length, slots, tools: tools.length });
  }
  return { files, warnings };
}
