/**
 * Agent tools for the workbench tabs (PLAN §5.9 "Any tab can be opened by an
 * agent with view.openTab", D0088): open a PDF, the browser, a table or a
 * plot in the person's view.
 */
import { datasheetTarget, findWhiteboard, freeWhiteboardName, type Methods, PLOT_SCHEMA_VERSION, SETTINGS_SECTIONS, kbRootOf } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const delivered = (r: { delivered: number }, what: string) => (r.delivered ? `Opened ${what} in the person's view.` : "Nobody is viewing Zhinü right now, so nothing was opened.");

/** open_tab "whiteboard" (D0161): find or make it, put a picture on it if asked, and bring it forward for the person. */
async function openWhiteboard(a: { whiteboard?: string | undefined; image?: string | undefined; file?: string | undefined }, ctx: ToolContext): Promise<string> {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open.");
  const name = a.whiteboard?.trim() || "Ideas";
  let wb = findWhiteboard(p.sketches, name);
  let made = "";
  if (!wb) {
    const fresh = freeWhiteboardName(p.sketches, name, false);
    const r = await ctx.call("dispatch", { commands: [{ type: "sketch.create", args: { name: fresh } }] as never, why: `whiteboard "${fresh}"` });
    wb = { id: r.created[0]!, name: fresh } as NonNullable<typeof wb>;
    made = ` (a new whiteboard "${fresh}")`;
  }
  const r = await ctx.call("view.openTab", { tab: "whiteboard", whiteboard: wb.id });
  const said = [delivered(r, `whiteboard "${wb.name}"${made}`)];
  if (a.image || a.file) {
    const pic = await ctx.call("sketch.image", { sketch: wb.id, ...(a.image ? { image: a.image } : { file: a.file! }) });
    said.push(`Put ${a.image ?? a.file} on it (${pic.id}): box at (${pic.box.x.toFixed(1)}, ${pic.box.y.toFixed(1)}) mm, ${pic.box.w.toFixed(1)} × ${pic.box.h.toFixed(1)} mm (${pic.px.w} × ${pic.px.h} px). To mark on it: sketch, place "whiteboard", whiteboard "${wb.name}", shapes with picture: true and fractions of the picture.`);
  }
  return said.join(" ");
}

export const WORKBENCH_TOOLS: ToolDef[] = [
  tool(
    "open_tab",
    `Open a workbench tab in the person's Zhinü view, as its own window: "pdf" (a datasheet or any PDF: file in the cell folder or a url; page and find optional), "browser" (a web page, e.g. a Digi-Key, Mouser or LCSC search or product page or a forum post; only the desktop app has a browser tile, where it opens inside Zhinü (with tabs, and the person can draw on the page); in the web app and on phones there is no browser tile: a product page opens the Parts panel with its part bar, a PDF the PDF tab, any other page a note with a link to open in the person's own browser; on a product page the person gets a button to add its part number to the selected part), "table" (every table opens as a tab of the one table viewer: table "bom" or "parts" (editing a table cell edits the open cell, undoable), "nets" (the Netlist window: each net and its pins, read-only; the person can group it by connector or part and, on a system, look one layer up), "search" (part search at the distributors, with query), "interconnect" (the same Netlist window, grouped by connector across the system: the old interconnect table), "fmea", "readings" (lab readings), "datasheet-pins" / "datasheet-chars" (with mpn), "op" (the latest operating point), or a .csv file read-only, or your own table as rows: {title, columns: ["Net", "V"], rows: [["VIN", 5]]}), "plot" (waveforms or XY data: a .csv/.json file in the cell folder, or data inline as {schemaVersion: ${PLOT_SCHEMA_VERSION}, x: {name, unit, values}, traces: [{name, unit, y}]}), "settings" (the person's Settings window, at section: "addons" to turn add-ons on or off, "agents-ask", "chat" (chat model, image model, voice), "parts-policy", "hotkeys", "display", "companion", "kb" (the knowledge base: its folder, who you are), "usage"; "features", the old name, opens it at add-ons), or "whiteboard" (whiteboard: its name, a new name makes one; image: a picture sent in the chat by its id, or file: a picture in the cell folder, put on it like one the person pasted; then draw over it with sketch, place "whiteboard", shapes with picture: true). Nothing is downloaded until the person's view opens it.`,
    {
      tab: z.enum(["pdf", "browser", "table", "plot", "whiteboard", "settings", "features", "3d"]),
      cell: z.string().optional().describe('tab "3d": the id of the part or assembly to show in 3D'),
      section: z.enum(SETTINGS_SECTIONS).optional().describe('tab "settings": which section to show'),
      whiteboard: z.string().optional().describe('tab "whiteboard": its name (a new name makes one; default "Ideas")'),
      image: z.string().max(40).optional().describe('tab "whiteboard": a picture sent in the chat to put on it, by its id (e.g. img-3k2f)'),
      file: z.string().optional().describe("Path inside the cell's folder, e.g. datasheets/opa1612.pdf, exports/bom.csv, sim/tran.json"),
      url: z.string().optional().describe("http(s) address (pdf or browser)"),
      table: z.enum(["bom", "parts", "nets", "search", "interconnect", "fmea", "readings", "datasheet-pins", "datasheet-chars", "op"]).optional(),
      query: z.string().optional().describe('table "search": what to search for; table "readings": a unit serial'),
      mpn: z.string().optional().describe("datasheet tables: the part number of the reading"),
      rows: z
        .object({ title: z.string().optional(), columns: z.array(z.string()).min(1).max(60), rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))).max(5000) })
        .optional()
        .describe("Your own table, read-only for the person: column names and rows of cells"),
      data: z
        .object({
          title: z.string().optional(),
          x: z.object({ name: z.string(), unit: z.string().optional(), values: z.array(z.number()), log: z.boolean().optional() }),
          traces: z.array(z.object({ name: z.string(), unit: z.string().optional(), y: z.array(z.number()), x: z.array(z.number()).optional() })).min(1),
        })
        .optional()
        .describe("Plot data inline"),
      page: z.number().int().min(1).optional(),
      find: z.string().optional().describe("PDF: text to find and highlight, e.g. a pin name"),
      title: z.string().optional(),
    },
    async (args, ctx) => {
      if (args.tab === "whiteboard") return openWhiteboard(args, ctx);
      const req = { ...args, ...(args.data ? { data: { schemaVersion: PLOT_SCHEMA_VERSION, ...args.data } } : {}) } as Methods["view.openTab"]["params"];
      const r = await ctx.call("view.openTab", req);
      if (args.tab === "3d") return delivered(r, `${args.cell} in 3D`);
      const said = delivered(r, `the ${args.tab} tab${args.file ? ` (${args.file})` : args.url ? ` (${args.url})` : args.table ? ` (${args.table})` : ""}`);
      // A file with nothing to plot still opens (the window says why); the agent hears why too (D0497), judged on the server from its first 64 kB.
      if (args.tab === "plot" && args.file && !/\.raw$/i.test(args.file)) {
        const why = await ctx.call("plot.why", { fileId: `disk:design:${args.file}` }).then((x) => x.why, () => undefined);
        if (why) return `${said} It has nothing to plot: ${why}. The Plot window says so; plot a capture, a run's out.raw or a CSV of numbers instead.`;
      }
      return said;
    },
  ),

  tool(
    "open_file",
    "Open a text file (a .cir sim file, .json, .md, a KiCad file, a log…) in the person's file viewer, scrolled to a line with lines highlighted (D0142). Paths are inside the cell's folder (e.g. sims/tran.cir), or the knowledge base with root \"kb\". To mark lines too, use sketch with place \"file\" (it opens the file as well).",
    {
      file: z.string().describe("Path, e.g. sims/tran-5ms.cir"),
      root: z.enum(["design", "kb", "workspace"]).optional().describe('"design" (default): the cell\'s folder; "kb": the knowledge base ("workspace", its old name, works too)'),
      line: z.number().int().min(1).optional().describe("Line to scroll to (1-based)"),
      lines: z.tuple([z.number().int().min(1), z.number().int().min(1)]).optional().describe("Lines to highlight, [first, last] (1-based)"),
    },
    async (args, ctx) => {
      const { root, ...rest } = args;
      const r = await ctx.call("view.openFile", { ...rest, ...(root ? { root: kbRootOf(root) } : {}) });
      const at = args.lines ? ` at lines ${args.lines[0]}–${args.lines[1]}` : args.line ? ` at line ${args.line}` : "";
      return delivered(r, `${args.file}${at}`);
    },
  ),

  tool(
    "open_datasheet",
    "Open a part's datasheet (its Datasheet field) in the person's PDF tab, with the part's pins listed beside it: a file in the cell folder or a web address (downloaded when the tab opens), the same as when the person clicks Datasheet. Optionally find text (e.g. a pin name) in it. If the address is a web page rather than a PDF, or the site refuses the download, the tab says so and offers Open in browser.",
    { ref: z.string().describe("Part designator, e.g. U1"), find: z.string().optional() },
    async ({ ref, find }, ctx) => {
      const p = await ctx.project();
      if (!p) throw new Error("No cell is open.");
      const { anchors } = await ctx.call("query.resolve", { target: ref });
      const a = anchors[0];
      if (a?.type !== "symbol") throw new Error(`${ref} isn't a part`);
      const sym = Object.values(p.sheets).flatMap((s) => s.symbols).find((s) => s.uuid === a.id);
      const ds = sym?.fields["Datasheet"] ?? "";
      const target = datasheetTarget(ds);
      if (!target) return `${ref} has no datasheet link (Datasheet field: "${ds || "empty"}"). Set one with set_field, or open a search with open_tab browser.`;
      const r = await ctx.call("view.openTab", { ...target, part: ref, ...(find && target.tab === "pdf" ? { find } : {}), title: `${ref} datasheet` });
      return delivered(r, `${ref}'s datasheet (${ds})`);
    },
  ),

  tool(
    "explode_sheet",
    'Explode sub-sheets in the person\'s schematic view (D0081, D0187): draw a sub-sheet box\'s contents inside the box, every level below it, so they can follow a signal across a hierarchy without opening each sheet. It stays exploded when they descend into it. "sheet" is the box\'s name (as on the schematic) or its path; leave it out to do every sub-sheet on the sheet they are looking at. Leave "levels" out (or any number above 0, or "all") to explode; 0 collapses. It only changes what the view draws, not the cell (they can do the same by right-clicking a sub-sheet box → Explode / Collapse).',
    {
      sheet: z.string().optional().describe('Sub-sheet box name, e.g. "Power"; omit for every sub-sheet on the sheet shown'),
      levels: z.union([z.number().int().min(0), z.literal("all")]).optional().describe('0 = collapse; omitted, above 0 or "all" = explode, always every level'),
    },
    async ({ sheet, levels }, ctx) => {
      const r = await ctx.call("view.explode", { levels: levels === 0 ? 0 : "all", ...(sheet ? { sheet } : {}) });
      const what = `${sheet ? `sub-sheet ${sheet}` : "every sub-sheet on the sheet shown"} ${levels === 0 ? "collapsed" : "exploded to all levels"}`;
      return r.delivered ? `In the person's view: ${what}.` : "Nobody is viewing Zhinü right now, so nothing was changed.";
    },
  ),
];
