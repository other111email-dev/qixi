/** Fab package tools (D0180, add-on "fab"): write the JLCPCB Gerber zip, BOM and CPL from the cell's routed board. */
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

export const FAB_TOOLS: ToolDef[] = [
  tool(
    "write_jlc_fab_package",
    "Write the JLCPCB fab package from the cell's layout (its own layout database, else its routed .kicad_pcb) into the cell's exports/jlc folder (refused when a pour's copper is older than the layout or missing: refill_pours first): a Gerber + drill zip (plotted by Zhinü's own writers by default, or by kicad-cli with writer \"kicad\"; read back by Zhinü as a check; texts drawn in Zhinü's stroke font, no stroke thinner than the fab's silk minimum), the assembly BOM and the pick-and-place (CPL) file in JLC's layout with rotation corrections, and a README. Reports parts marked \"do not populate\" (in neither file, with a config or without), parts without an LCSC number, rotation-corrected parts to check in JLC's preview, and basic / extended counts when a JLC parts list is imported. Writes files only; ordering stays with the person.",
    {
      excludeDnp: z.boolean().optional().describe("Leave parts marked \"do not populate\" out of the BOM and CPL. Leave this away: Zhinü's rule applies (they are left out of both, and the answer names them). false only when the person asks for them to be ordered"),
      writer: z.enum(["zhinu", "kicad"]).default("zhinu").describe("Who plots the Gerbers and drill files: Zhinü's own writers (no KiCad needed) or kicad-cli (needs KiCad 9 and a .kicad_pcb)"),
      config: z.string().optional().describe("A config of the cell (cell_configs): its parts and values, in a folder of its own. Left away: as drawn"),
      place_as_drawn: z.boolean().optional().describe("Only after a refusal because the board has another cell's layout in a block's place, and only when the person wants the files all the same: they are asked in the chat, and it is written on their yes"),
    },
    async ({ excludeDnp, writer, config, place_as_drawn }, ctx) => {
      const r = await ctx.call("fab.jlc", { ...(excludeDnp !== undefined ? { excludeDnp } : {}), writer, ...(config ? { row: config } : {}), ...(place_as_drawn ? { placeAsDrawn: true } : {}) });
      return `${r.ok ? "Written" : "Written, but the check found problems"}: ${r.files.join(", ")} in ${r.dir}${r.notes ? `\nNotes for the fab (notes.txt; Q0026, picked with notes_for_export target fab): ${r.notes}.` : ""}\n\n${r.text}`;
    },
  ),
];
