/**
 * Agent tool for fab files (D0275): Zhinü's own Gerber X2 + Excellon writers from the cell's layout, what
 * the board view's Fab files section shows (AI first: the agent writes them, a person reviews the list).
 * Plain code (D0009); registered in tools.ts under the "layout" add-on.
 */
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

export const LAYOUT_FAB_TOOLS: ToolDef[] = [
  tool(
    "write_fab_files",
    "Write the cell's fab files with Zhinü's own writers (no KiCad needed): Gerber X2 per copper, solder mask, paste, silkscreen and outline layer, and Excellon drill files (plated and non-plated, slots routed), from the cell's layout (its own layout database, else its .kicad_pcb, else its board), into <design>/exports/fab/ or `dir`. Refused when a pour's copper is older than the layout or missing: refill_pours first. An IC cell writes GDS instead (sample \"gf180\" writes the GF180MCU sample cell). Lists each file with its flash / draw / region / hole counts. Texts (reference designators and other texts) are drawn in Zhinü's own stroke font (D0417). Writes files only.",
    {
      dir: z.string().optional().describe("Folder to write into (default the cell's exports/fab/)"),
      layers: z.array(z.string()).optional().describe('Only these layers (ids or names, e.g. ["F.Cu","B.Cu","Edge.Cuts"]); default all fab layers'),
      sample: z.enum(["gf180"]).optional().describe("Write the GF180MCU sample cell (GDS) instead of the cell's layout"),
    },
    async ({ dir, layers, sample }, ctx) => {
      const r = await ctx.call("layout.fab.write", { ...(dir ? { dir } : {}), ...(layers ? { layers } : {}), ...(sample ? { sample } : {}) });
      return `${r.text}\n(from the cell's ${r.from === "layout" ? "layout database" : r.from === "kicad_pcb" ? ".kicad_pcb" : r.from === "sample" ? "sample cell" : "board"}; ${r.technology})`;
    },
  ),
];
