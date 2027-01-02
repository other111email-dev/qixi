/**
 * What a cell can be exported as (batch 28 e5, D0489): one list, read by the Export… form (the layout window's row,
 * the cell menu) and checked against the agent's export tools, so the form and the agent can't drift (a test in
 * packages/agent compares them). Ordered by what the files are for: **to make it** (a fab package) or **for another
 * tool**. Only formats Zhinü can write are listed; a row for an IC foundry's GDS goes in once its writer exists (K).
 *
 * Ben, 2026-12-07: "better to have export button that perhaps opens up form, but that's more of backup manual gui,
 * since ideal workflow is ai agent first, and human would just ask agent to export to whatever file format".
 */
export type ExportSection = "make" | "tool";

export interface ExportFormat {
  id: string;
  section: ExportSection;
  /** The row's name ("JLCPCB", "KiCad project"). */
  title: string;
  /** What it writes, in words. */
  writes: string;
  /** Where, relative to the cell (its `exports/` folders). */
  where: string;
  /** The agent tool that writes the same thing (D0004: the same session method underneath). */
  tool: string;
  /** The session method the form calls. */
  method: "fab.jlc" | "layout.fab.write" | "cell.export" | "cell.exportPdf" | "layout.exportKicad" | "layout.exportStep" | "cell.exportNetlist" | "layout.route.exportDsn" | "sim.netlist";
  /** The netlist format, for `cell.exportNetlist`. */
  netlist?: "orcadpcb2" | "pads" | "cadstar" | "cdl" | "protel" | "allegro" | "edif";
  /** What it needs: the cell's schematic, or a layout (its own or a board file). */
  needs: "schematic" | "layout";
  /** The add-on it belongs to (D0127); core when unset. */
  module?: string;
  /** PCB only (not an IC layout). */
  pcbOnly?: boolean;
}

export const EXPORT_SECTIONS: Record<ExportSection, string> = { make: "To make it", tool: "For another tool" };

export const EXPORT_FORMATS: readonly ExportFormat[] = [
  { id: "jlc", section: "make", title: "JLCPCB", writes: "Gerber + drill zip, BOM and pick-and-place (CPL) in JLC's layout with LCSC numbers and rotation corrections, and the check", where: "exports/jlc/", tool: "write_jlc_fab_package", method: "fab.jlc", needs: "layout", module: "fab", pcbOnly: true },
  { id: "fab", section: "make", title: "Any board house (PCBWay and others)", writes: "Gerber X2 per copper, mask, paste, silkscreen and outline layer and Excellon drill files, from Zhinü's own writers (no KiCad needed); an IC cell writes GDS. The BOM (exports/bom.csv) is written with every save", where: "exports/fab/", tool: "write_fab_files", method: "layout.fab.write", needs: "layout", module: "layout" },
  { id: "kicad", section: "tool", title: "KiCad project (schematic)", writes: "the whole schematic as a KiCad project, checked by kicad-cli when it's installed", where: "exports/kicad/", tool: "export_kicad", method: "cell.export", needs: "schematic" },
  { id: "pdf", section: "tool", title: "PDF (schematic)", writes: "each page of the schematic as a PDF, with the notes picked for it", where: "exports/pdf/", tool: "export_pdf", method: "cell.exportPdf", needs: "schematic" },
  { id: "kicad-pcb", section: "tool", title: "KiCad board (layout)", writes: "the cell's layout as a .kicad_pcb, with KiCad's DRC when kicad-cli is installed", where: "exports/layout/", tool: "export_layout_kicad", method: "layout.exportKicad", needs: "layout", module: "layout", pcbOnly: true },
  { id: "step", section: "tool", title: "STEP (board in 3D)", writes: "the board and its parts' 3D shapes as one STEP assembly, for mechanical CAD", where: "exports/layout/", tool: "export_layout_kicad", method: "layout.exportStep", needs: "layout", module: "layout", pcbOnly: true },
  { id: "protel", section: "tool", title: "Altium (Protel netlist)", writes: "a netlist for Altium's PCB (recent Altium also imports the KiCad project)", where: "exports/", tool: "export_netlist", method: "cell.exportNetlist", netlist: "protel", needs: "schematic" },
  { id: "orcadpcb2", section: "tool", title: "OrCAD PCB II netlist", writes: "a netlist for OrCAD's PCB", where: "exports/", tool: "export_netlist", method: "cell.exportNetlist", netlist: "orcadpcb2", needs: "schematic" },
  { id: "allegro", section: "tool", title: "Allegro netlist", writes: "a netlist for Allegro", where: "exports/", tool: "export_netlist", method: "cell.exportNetlist", netlist: "allegro", needs: "schematic" },
  { id: "pads", section: "tool", title: "PADS-PCB ASCII", writes: "a netlist for PADS Layout", where: "exports/", tool: "export_netlist", method: "cell.exportNetlist", netlist: "pads", needs: "schematic" },
  { id: "cadstar", section: "tool", title: "CADSTAR netlist", writes: "a netlist for CADSTAR", where: "exports/", tool: "export_netlist", method: "cell.exportNetlist", netlist: "cadstar", needs: "schematic" },
  { id: "cdl", section: "tool", title: "CDL netlist (Cadence Virtuoso)", writes: "a CDL netlist (Virtuoso's Import » CDL, or for LVS)", where: "exports/", tool: "export_netlist", method: "cell.exportNetlist", netlist: "cdl", needs: "schematic" },
  { id: "edif", section: "tool", title: "EDIF netlist", writes: "an EDIF 2 0 0 netlist (OrCAD Capture, Virtuoso, Altium…)", where: "exports/", tool: "export_netlist", method: "cell.exportNetlist", netlist: "edif", needs: "schematic" },
  { id: "dsn", section: "tool", title: "Specctra DSN", writes: "the board for an autorouter (Freerouting)", where: "exports/", tool: "export_specctra_dsn", method: "layout.route.exportDsn", needs: "layout", module: "layout", pcbOnly: true },
  { id: "spice", section: "tool", title: "SPICE netlist", writes: "a snapshot of the cell's SPICE netlist for another simulator", where: "exports/spice/", tool: "export_spice", method: "sim.netlist", needs: "schematic" },
];

/** The agent tools behind the list (each one at least once). */
export const EXPORT_TOOLS: readonly string[] = [...new Set(EXPORT_FORMATS.map((f) => f.tool))];
