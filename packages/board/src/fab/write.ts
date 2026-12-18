/**
 * Fab outputs from the layout database (D0236 step 6, D0275). One entry point for every technology,
 * chosen by layer role (D0236 §2): a PCB writes Gerber X2 per copper / mask / paste / silk / outline layer
 * plus Excellon drill files; an IC (or anything with GDS layer numbers) writes GDSII through the same
 * database (`writeGds`, D0249). A chiplet assembly (D0274) writes each cell in its own technology later.
 */
import type { Layout } from "../layout/model.ts";
import { boardFromLayout } from "../layout/board-view.ts";
import { writeGds } from "../layout/gds.ts";
import { writeGerbers, gerberLayerPlan, type GerberFile, type GerberWriteOptions } from "./write-gerber.ts";
import { writeExcellon, type DrillFileOut } from "./write-excellon.ts";

export interface FabFileOut {
  name: string;
  /** "gerber" | "drill" | "gds" */
  kind: "gerber" | "drill" | "gds";
  /** Layer id for Gerbers, "PTH"/"NPTH" for drill files, the top cell for GDS. */
  what: string;
  text?: string;
  bytes?: Uint8Array;
  /** One line about the file ("F.Cu: 88 flashes, 120 draws, 3 regions"). */
  summary: string;
}

export interface FabWriteResult {
  technology: "pcb" | "ic" | "package";
  files: FabFileOut[];
  warnings: string[];
  text: string;
}

/**
 * The note for placeholder outlines (`Zhinu_Starter:<name>`, kicad-io pcb-writer.ts: the footprint wasn't found when the
 * layout was made) that have no pads, so no copper in any fab file; undefined when there are none (batch 38 b1, Q0041).
 * Shared by the fab files and the JLC package (fixABV: the package wrote them without a word).
 */
export function padlessNote(board: { footprints: readonly { pads: readonly unknown[]; dnp?: boolean; libId?: string; refdes: string }[] }): string | undefined {
  const padless = board.footprints.filter((f) => f.pads.length === 0 && !f.dnp && f.libId?.startsWith("Zhinu_Starter:"));
  if (!padless.length) return undefined;
  return `${padless.length} part${padless.length === 1 ? " has" : "s have"} no pads, so no copper here: ${padless.slice(0, 12).map((f) => f.refdes).join(", ")}${padless.length > 12 ? ", …" : ""}. Their footprints weren't found when the layout was made (KiCad's footprint libraries aren't installed here, or don't have them): give them footprints that exist and update the layout before ordering.`;
}

export function writeFabFiles(db: Layout, opts: GerberWriteOptions = {}): FabWriteResult {
  const name = opts.name ?? db.top;
  const kind = db.technology.kind as FabWriteResult["technology"];
  if (kind === "ic") {
    const { bytes, warnings } = writeGds(db);
    const files: FabFileOut[] = [{ name: `${name}.gds`, kind: "gds", what: db.top, bytes, summary: `GDSII of cell ${db.top}, ${bytes.length} bytes` }];
    return { technology: kind, files, warnings, text: `Wrote ${name}.gds (GDSII, ${db.technology.name}): an IC writes GDS, not Gerbers.` };
  }
  const board = boardFromLayout(db);
  const g = writeGerbers(board, { ...opts, name });
  const d = writeExcellon(board, { ...(opts.date ? { date: opts.date } : {}), ...(opts.version ? { version: opts.version } : {}), name });
  const files: FabFileOut[] = [
    ...g.files.map((f: GerberFile): FabFileOut => ({
      name: f.name, kind: "gerber", what: f.layer, text: f.text,
      summary: `${f.layer} (${f.fileFunction.join(",")}): ${f.counts.flashes} flashes, ${f.counts.draws} draws, ${f.counts.regions} regions${f.texts ? `, ${f.texts} text${f.texts === 1 ? "" : "s"}` : ""}${f.textsSkipped ? `, ${f.textsSkipped} texts not written` : ""}`,
    })),
    ...d.files.map((f: DrillFileOut): FabFileOut => ({ name: f.name, kind: "drill", what: f.plated ? "PTH" : "NPTH", text: f.text, summary: `${f.plated ? "Plated" : "Non-plated"} holes: ${f.holes} (${f.slots} slots), ${f.tools} tools` })),
  ];
  const warnings = [...g.warnings, ...d.warnings];
  // A placeholder outline (`Zhinu_Starter:<name>`, kicad-io pcb-writer.ts: its footprint wasn't found when the layout was
  // made, e.g. KiCad's footprint libraries aren't installed) has no pads, so no copper in these files: say so, never a
  // quiet board with parts missing (batch 38 b1, Q0041).
  const padless = padlessNote(board);
  if (padless) warnings.unshift(padless);
  const text = [`Wrote ${files.length} fab files for ${name} (Gerber X2 + Excellon, from Zhinü's own writers):`, ...files.map((f) => `- ${f.name}: ${f.summary}`), ...(warnings.length ? ["Notes:", ...warnings.map((w) => `- ${w}`)] : [])].join("\n");
  return { technology: kind, files, warnings, text };
}

export { gerberLayerPlan };
