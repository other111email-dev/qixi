/**
 * Agent tools for probe overlays (D0067): tell the person where to put the
 * red and black probes, drawn on the schematic and on the board viewer.
 * Registered in tools.ts with one line.
 */
import { linkBoard } from "@zhinu/board";
import { computeNetlist, ProbeExpected, ProbeInstrument, type Project } from "@zhinu/core";
import { z } from "zod";
import { clearReport } from "./overlay-report.ts";
import { showProbeStep } from "./step-tools.ts";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

async function design(ctx: ToolContext): Promise<Project> {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first (or ask the user to open one in Zhinü).");
  return p;
}

const PadKey = z.string().regex(/^.+\.[^.]+$/, "a board pad as refdes.pad, e.g. U3.7");

export const PROBE_TOOLS: ToolDef[] = [
  tool(
    "show_probe",
    "Show the person ONE place to measure: a red probe and (usually) a black one, drawn on the schematic and on the board, with the expected reading, as a one-step card in the chat (Where to probe). For \"it doesn't work\" questions or several readings in turn, use make_steps instead (one pair a step). Replaces your earlier probes. Write the explanation, not the probe places: the card shows them. Targets are pins (U3.7), test points (TP3) or nets (GND). For a net, the layout viewer picks the most convenient spot (test point, via, large pad) unless you give a pad.",
    {
      red: z.string().describe("Where the red probe goes: pin, test point or net"),
      black: z.string().optional().describe("Where the black probe goes, usually the ground/reference net (e.g. GND); omit for a single probe (e.g. scope with ground spring)"),
      instrument: ProbeInstrument.describe("What the meter is set to"),
      expected: ProbeExpected.optional().describe("Reading on a good unit: value with tolerance (fraction, 0.05 = ±5 %) or min/max, and unit"),
      conditions: z.array(z.string()).default([]).describe('When it holds, e.g. "powered", "J1 unplugged"'),
      note: z.string().optional(),
      red_pad: PadKey.optional().describe("Board pad for the red probe, when it should differ from the pin or be fixed for a net"),
      black_pad: PadKey.optional(),
      why: z.string().optional(),
      view: z.enum(["2d", "3d"]).optional().describe("Layout view to bring up with the probes (default: keep the person's)"),
    },
    async ({ red, black, instrument, expected, conditions, note, red_pad, black_pad, why, view }, ctx) => {
      await design(ctx);
      // A one-step card (e12, D0494): the same card as make_steps, so the person gets Where to probe.
      const text = await showProbeStep(ctx, { red, black, instrument, expected, conditions, note, red_pad, black_pad, why });
      if (view) {
        const anchor = (await ctx.call("query.resolve", { target: red })).anchors[0];
        if (anchor) await ctx.call("view.show", { anchor, sections: [], board: view }).catch(() => undefined);
      }
      return text;
    },
  ),

  tool(
    "get_layout",
    "The layout that goes with the open cell: where it came from (attached in Zhinü, or the KiCad project's .kicad_pcb), its parts, and how it matches the schematic (parts or pins on one side only, nets split or merged: a sign of another revision). Probes show on this board.",
    {},
    async (_a, ctx) => {
      const project = await design(ctx);
      const b = await ctx.call("layout.file", {});
      if (!b) return "This cell has no layout. The person can attach one (Open a board file… in the Layout window: .kicad_pcb, a fab package, or board JSON); KiCad imports use their project's .kicad_pcb automatically.";
      const link = linkBoard(b.board, computeNetlist(project).nets);
      const issues = link.issues.slice(0, 12).map((i) => JSON.stringify(i));
      return [
        `Board: ${b.files.join(", ")} (${b.from === "attached" ? "attached to this cell" : "the KiCad project's board"}), ${b.board.footprints.length} parts, ${b.step ? `3D model ${b.step}` : "no STEP"}.`,
        link.issues.length ? `Mismatches with the schematic (${link.issues.length}): ${issues.join("; ")}${link.issues.length > 12 ? " …" : ""}` : "It matches the schematic: same parts and connections.",
      ].join("\n");
    },
  ),

  tool(
    "clear_probes",
    "Remove the probes this chat showed (yours and earlier turns' in this chat, on the schematic and the layout). Says how many it removed and what is still showing and why. The person's own probes stay unless they asked to clear them too: then person=true with their words in quote.",
    {
      person: z.boolean().default(false).describe("Also the probes the person put up themselves, because they asked (\"clear everything\")"),
      quote: z.string().optional().describe("The person's words asking for it (needed with person=true)"),
    },
    async ({ person, quote }, ctx) => {
      const before = await design(ctx);
      if (person && !quote?.trim()) return "Not cleared: clearing the person's own probes needs their words (quote).";
      await ctx.call("dispatch", { commands: [{ type: "probe.clear", args: { ...(person ? { person: true, quote } : {}) } }] as never, why: person ? `clear probes, the person's too: "${quote}"` : "clear probes" });
      const after = (await ctx.project()) ?? before;
      const r = clearReport(before, after, ["probe"]);
      // Find pills the person added are kept in their page, not here: say so, so "cleared" never hides one (e10).
      return `${r.text}${person ? "" : " The person's own probes go too if they ask: person=true with their words."} Find pills the person added themselves aren't touched by this: they close one with its × in the Find bar.`;
    },
  ),
];
