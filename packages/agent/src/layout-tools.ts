/**
 * Agent tools for PCB layout (D0093–D0095): the layout rules Zhinü derives
 * from knowledge, the board settings they use, placement proposals from the
 * board sketch, and the review of a routed board. All plain code (D0009): the
 * agent explains and asks, it doesn't compute the rules. Registered in
 * tools.ts with one line.
 */
import { deriveLayoutRules, describeLayoutRules, describePlacement, LayoutSettings, type LayoutFinding, type Project } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";
import { decideOnOwnBoard, describeOwnBoard, LAYOUT_EDIT_TOOLS, ownBoard, proposeOnOwnBoard } from "./layout-edit-tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

async function design(ctx: ToolContext) {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first (or ask the user to open one in Zhinü).");
  return p;
}

/** The cell's placement proposals as text. */
export function describePlacements(p: Project, which?: string): string {
  const all = Object.values(p.layout?.placements ?? {});
  if (!all.length) return "No placement proposal yet. propose_placement places parts from the board sketch's regions and the knowledge groups (decoupling caps by their IC, crystals by their chip, connectors on their Board Edge).";
  const pick = which ? all.filter((x) => x.sketch === which || p.sketches[x.sketch]?.name.toLowerCase() === which.toLowerCase()) : all;
  return pick.map((pl) => {
    const counts = ["pending", "accepted", "rejected"].map((st) => `${pl.parts.filter((x) => x.status === st).length} ${st}`).join(", ");
    return `Placement for board sketch "${p.sketches[pl.sketch]?.name ?? pl.sketch}" (${counts}); mm from the outline's top-left corner, y down:\n${describePlacement(pl)}`;
  }).join("\n\n");
}

export const LAYOUT_TOOLS: ToolDef[] = [
  tool(
    "get_layout_rules",
    "The PCB layout rules Zhinü derives from the cell's knowledge (plain code, IPC-2221/2141): track widths from current facts, clearances from voltage facts, differential pairs from 'differential pair' groups with an impedance fact, maximum lengths from length facts. Each rule names the facts it came from, their provenance, and how it was worked out. The KiCad export writes them as net classes (.kicad_pro) and custom rules (.kicad_dru). To change a rule, change the knowledge (add_knowledge with kind 'probe', e.g. quantity 'current', unit 'A', max 2 with method 'datasheet'; a value of your own isn't stored (Qixi Q0042): ask the person for it) or the board settings (set_layout_settings).",
    {},
    async (_a, ctx) => {
      const p = await design(ctx);
      return describeLayoutRules(deriveLayoutRules(p), p);
    },
  ),
  tool(
    "set_layout_settings",
    "Set the board facts the layout rules use: copper weight (oz), allowed temperature rise (°C), dielectric thickness to the reference plane (mm) and its εr, whether the board is coated, the smallest track and clearance. The copper layer count isn't set here: it is the board's technology (set_layout_technology, e.g. layers: 4), and the dielectric and inner copper follow it too. Only set what the user told you or confirmed (e.g. their fab's stackup); say what you changed.",
    {
      copperOz: z.number().positive().optional(),
      innerCopperOz: z.number().positive().optional(),
      tempRise: z.number().positive().optional(),
      dielectric: z.number().positive().optional().describe("mm, outer copper to its reference plane"),
      er: z.number().positive().optional(),
      coated: z.boolean().optional(),
      minTrack: z.number().positive().optional(),
      minClearance: z.number().positive().optional(),
      why: z.string().describe("Why (e.g. the user's words, or the fab's stackup page)"),
    },
    async ({ why, ...args }, ctx) => {
      const set = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
      if (!Object.keys(set).length) return "Nothing to set.";
      LayoutSettings.partial().strict().parse(set);
      await ctx.call("dispatch", { commands: [{ type: "layout.settings.set", args: set }] as never, why });
      const p = await design(ctx);
      return `Set ${Object.entries(set).map(([k, v]) => `${k} = ${String(v)}`).join(", ")}.\n\n${describeLayoutRules(deriveLayoutRules(p), p)}`;
    },
  ),
  tool(
    "propose_placement",
    "Place parts by plain code: kept at once when the person's Agent changes setting is Auto (D0407), else proposed for them to keep or drop part by part. On the cell's own layout (Zhinü's layout editor, D0260): the placement rule set (D0261): connectors to the board edge (their Board Edge field, else the nearest), decoupling caps within their distance of their IC's power pin (knowledge groups of kind 'decoupling' and a distance fact where there is one; else a FITTED 5 mm), the rest near what they connect to (short ratsnest); or give your own `positions` (mm, with a why each). The parts show as ghosts with rows in the layout view (Ctrl+Enter keeps all, Ctrl+⌫ drops all). Without its own layout: places from the board sketch's regions and knowledge groups for the KiCad hand-off (D0094). Replaces earlier pending ghosts of the same parts. To place better, add knowledge first (create_knowledge_group, a distance fact).",
    {
      sketch: z.string().optional().describe("Board sketch name or id (KiCad hand-off only; default: the scaled one)"),
      parts: z.array(z.string()).optional().describe("Own layout: only these parts (default: every unlocked part)"),
      positions: z.array(z.object({ part: z.string(), x: z.number(), y: z.number(), rotation: z.number().optional(), side: z.enum(["top", "bottom"]).optional(), why: z.string() })).optional().describe("Own layout: your own positions instead of the rule set"),
      why: z.string().optional(),
    },
    async ({ sketch, parts, positions, why }, ctx) => {
      const mine = await proposeOnOwnBoard(ctx, { ...(parts ? { parts } : {}), ...(positions ? { positions } : {}), ...(why ? { why } : {}) });
      if (mine !== undefined) return mine;
      const r = await ctx.call("layout.placement.plan", sketch ? { sketch } : {});
      return `Proposed ${r.placed} part${r.placed === 1 ? "" : "s"}${r.unplaced ? `, ${r.unplaced} not placed` : ""}${why ? ` (${why})` : ""}. They're pending until the person decides in the layout view.\n${r.text}`;
    },
  ),
  tool(
    "get_placement",
    "Where each part is and why. On the cell's own layout: every part's position (mm, y down), rotation, side, lock, the ratsnest, and pending proposals with their reasons. Else the board sketch's placement proposals (mm from the outline's top-left), with whether the person kept, dropped or moved each.",
    { sketch: z.string().optional() },
    async ({ sketch }, ctx) => {
      const o = await ownBoard(ctx);
      if (o && !sketch) return describeOwnBoard(o.layout, o.proposals, undefined, o.pours);
      return describePlacements(await design(ctx), sketch);
    },
  ),
  tool(
    "decide_placement",
    "Record the person's decision on proposed parts: only when they told you in this chat, with their exact words as quote. Agents never decide on their own.",
    {
      sketch: z.string().optional(), refs: z.union([z.literal("all"), z.array(z.string()).min(1)]), decision: z.enum(["accepted", "rejected"]), quote: z.string().min(1).describe("The person's words"),
      replace: z.boolean().optional().describe("Own layout: the person said to replace the existing route of those nets (after the keep asked)"),
      stack: z.boolean().optional().describe("Own layout: the person said to keep both routes"),
    },
    async ({ sketch, refs, decision, quote, replace, stack }, ctx) => {
      if (!sketch) {
        const mine = await decideOnOwnBoard(ctx, { refs, decision, quote, ...(replace ? { replace } : {}), ...(stack ? { stack } : {}) });
        if (mine !== undefined) return mine;
      }
      const p = await design(ctx);
      const pl = Object.values(p.layout?.placements ?? {}).find((x) => !sketch || x.sketch === sketch || p.sketches[x.sketch]?.name.toLowerCase() === sketch.toLowerCase());
      if (!pl) return "No placement proposal to decide on.";
      await ctx.call("dispatch", { commands: [{ type: "layout.placement.decide", args: { sketch: pl.sketch, refs, decision, quote } }] as never });
      return `Recorded: ${decision} ${refs === "all" ? "all pending parts" : refs.join(", ")} ("${quote}").`;
    },
  ),
  tool(
    "review_layout",
    "Review the cell's routed board (its .kicad_pcb) against the knowledge, by plain code: decoupling caps' distance to their IC's power pin, track widths against current facts, length limits, switching loop area (groups of kind buck/boost/switcher/hot loop), ground copper under fast nets (differential pairs, impedance or frequency facts). And whether a person can read the board (\"Reading the board\"): names that stand closer to another part than to their own, lie under a part or over a hole, run off the board or in many directions, parts with no name, rows almost in line or almost even; each with the distances and a free place (place_parts: move_text, or place_texts with only_unclear for all). Run it at the end of a layout and fix those before you say you are done. Shows each finding against the knowledge on the layout and the schematic as overlays (attributed to you; those about reading only as text) and lists them; use explain_layout_finding for the reasoning behind one. KiCad's own DRC (with the rules the export wrote) is the check for clearances.",
    { show: z.boolean().default(true).describe("Put the findings on the layout and schematic (replaces the earlier review's overlays)") },
    async ({ show }, ctx) => {
      const r = await ctx.call("layout.review", { show, reading: true });
      return `${r.text}${r.overlays ? `\n(${r.overlays} overlays on the layout and schematic, group "layout-review")` : ""}`;
    },
  ),
  tool(
    "explain_layout_finding",
    "Explain one layout review finding (id from review_layout, e.g. 'decoupling:C3'): what was measured and how, the threshold and where it comes from (cited or FITTED), the knowledge it rests on with provenance, and what to do. Doesn't change anything.",
    { id: z.string() },
    async ({ id }, ctx) => {
      const p = await design(ctx);
      const r = await ctx.call("layout.review", { show: false });
      const f = r.review.findings.find((x: LayoutFinding) => x.id === id) ?? r.review.findings.find((x: LayoutFinding) => x.id.toLowerCase().includes(id.toLowerCase()));
      if (!f) return `No finding "${id}". Findings: ${r.review.findings.map((x: LayoutFinding) => x.id).join(", ") || "none"}`;
      const from = f.from.map((u) => {
        const fact = p.knowledge[u], g = p.groups[u], prov = p.provenance[u];
        const who = prov ? `${prov.origin === "ai" ? "AI" : prov.origin}, ${prov.createdBy.kind === "human" ? prov.createdBy.id : prov.createdBy.model}, ${prov.verification.level}` : "?";
        return fact ? `fact "${fact.text}" (${who})` : g ? `group "${g.name}" (${g.kind}; ${g.members.length} members; ${who})` : u;
      });
      return [`[${f.severity}] ${f.title}`, f.explain, f.measured !== undefined ? `Measured ${f.measured}${f.unit ? ` ${f.unit}` : ""}${f.limit !== undefined ? `, limit ${f.limit}${f.unit ? ` ${f.unit}` : ""}` : ""}.` : "", from.length ? `Rests on: ${from.join("; ")}.` : "", `On the board: ${"pad" in f.board ? `pad ${f.board.pad}` : `(${f.board.at.x}, ${f.board.at.y}) mm, ${f.board.side}`}.`].filter(Boolean).join("\n");
    },
  ),
  ...LAYOUT_EDIT_TOOLS,
];
