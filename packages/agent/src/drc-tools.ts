/**
 * Agent tools for DRC and LVS (D0266–D0268): everything the board view's Check panel does, in words and
 * numbers an agent can check (AI first: the panel is for people reviewing what the agent found or did).
 * All plain code (D0009); registered in tools.ts under the "layout" add-on.
 */
import type { DrcRunResult } from "@zhinu/core";

type DrcFinding = DrcRunResult["report"]["findings"][number];
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const len = (r: DrcRunResult, v: number) => (r.unit === "mm" ? `${+(v / 1e6).toFixed(4)} mm` : `${+(v / 1000).toFixed(4)} µm`);
const where = (r: DrcRunResult, f: DrcFinding) => (r.unit === "mm" ? `(${+(f.at.x / 1e6).toFixed(3)}, ${+(f.at.y / 1e6).toFixed(3)}) mm` : `(${+(f.at.x / 1000).toFixed(3)}, ${+(f.at.y / 1000).toFixed(3)}) µm`);

function line(r: DrcRunResult, f: DrcFinding, i?: number): string {
  const w = f.waived ? ` [waived by ${f.waived.by}${f.waived.status === "proposed" ? " (proposed, not kept yet)" : ""}: ${f.waived.reason}]` : "";
  return `${i !== undefined ? `${i + 1}. ` : ""}[${f.severity}] ${f.check}: ${f.message} at ${where(r, f)}${w}. id=${f.id}`;
}

async function lastRun(ctx: ToolContext): Promise<DrcRunResult> {
  const r = await ctx.call("layout.drc.get", {});
  if (!r) throw new Error("No check has run on this cell yet: call run_drc first.");
  return r;
}

const CHECKS = "clearance, shorting_items, track_width, annular_width, drill_out_of_range, via_diameter, hole_clearance, hole_to_hole, copper_edge_clearance, silk_edge_clearance, courtyards_overlap, silk_over_copper, unconnected_items, track_dangling, via_dangling, length_out_of_range, copper_sliver; where tracks meet their net (Zhinü's own): acid_trap, track_end_off_pad, track_pad_overlap; IC/general: width, spacing, enclosure, area; LVS: lvs_open, lvs_short, missing_footprint, extra_footprint, net_conflict";

export const DRC_TOOLS: ToolDef[] = [
  tool(
    "run_drc",
    `Run Zhinü's own design rule check and LVS on the open cell's layout (its layout database, else its .kicad_pcb, else its board), by plain code, no KiCad needed. Rules come from the layout's technology (a fab's or a PDK's limits), the KiCad project (.kicad_pro board setup and net classes, .kicad_dru custom rules) and the cell's knowledge (current, voltage, length facts); every finding names its rule and where the rule came from. LVS compares the copper (what actually touches) with the schematic: open nets, shorts, missing or extra parts. Checks: ${CHECKS}. The result shows in the layout view's Check panel for the person, and stays as the cell's last check. sample "gf180" checks a GF180MCU IC cell made to break each rule (to see the IC side).`,
    {
      checks: z.array(z.string()).optional().describe("Only these checks (names above); default all"),
      lvs: z.boolean().default(true).describe("Also compare with the schematic (PCB)"),
      sample: z.enum(["gf180"]).optional(),
      max: z.number().int().positive().default(30).describe("Findings to list"),
    },
    async ({ checks, lvs, sample, max }, ctx) => {
      const r = await ctx.call("layout.drc.run", { ...(checks ? { checks } : {}), lvs, ...(sample ? { sample } : {}) });
      const open = r.report.findings.filter((f) => !f.waived || f.waived.status !== "kept");
      return [
        `Checked ${r.from === "sample" ? "the GF180 sample cell" : `the cell's ${r.from === "layout" ? "layout" : r.from === "kicad_pcb" ? ".kicad_pcb" : "board"}`} (${r.files.join(", ")}) in ${r.report.ms} ms: ${r.report.errors} errors, ${r.report.warnings} warnings${r.report.waived ? `, ${r.report.waived} waived` : ""}.`,
        Object.keys(r.report.counts).length ? `By check: ${Object.entries(r.report.counts).map(([k, v]) => `${k} ${v}`).join(", ")}.` : "Nothing found.",
        r.lvs ? `LVS: ${r.lvs.summary}` : "",
        ...open.slice(0, max).map((f, i) => line(r, f, i)),
        open.length > max ? `… ${open.length - max} more: get_drc_findings with check or near to narrow.` : "",
        ...(r.report.floating ?? []).map((f) => `Floating: ${f}`),
        `Not checked yet: ${r.report.notChecked.join("; ")}.`,
        r.report.ruleWarnings.length ? `Rule warnings: ${r.report.ruleWarnings.join("; ")}` : "",
        "explain_drc_finding <id> gives the numbers and the rule's source; waive_drc_finding proposes a waiver with a reason for the person to keep.",
      ].filter(Boolean).join("\n");
    },
  ),
  tool(
    "get_drc_findings",
    "List findings from the cell's last check (run_drc), filtered: by check name, by an item (designator, pad 'R1.2', net name), or near a point (mm for boards, µm for IC cells). Waived ones are listed only when asked.",
    {
      check: z.string().optional(),
      item: z.string().optional().describe("Designator, pad (R1.2) or net name that must be involved"),
      near: z.object({ x: z.number(), y: z.number(), within: z.number().default(2) }).optional(),
      waived: z.boolean().default(false),
      max: z.number().int().positive().default(40),
    },
    async ({ check, item, near, waived, max }, ctx) => {
      const r = await lastRun(ctx);
      const k = r.unit === "mm" ? 1e6 : 1e3;
      const hit = r.report.findings.filter((f) => (waived || !f.waived || f.waived.status !== "kept")
        && (!check || f.check === check)
        && (!item || f.items.some((i) => i.label.includes(item) || i.id.includes(item) || i.net === item) || f.message.includes(item))
        && (!near || Math.hypot(f.at.x / k - near.x, f.at.y / k - near.y) <= near.within));
      if (!hit.length) return `No findings${check ? ` of ${check}` : ""}${item ? ` with ${item}` : ""}${near ? ` near (${near.x}, ${near.y})` : ""} in the last check (${r.ranAt}, by ${r.by}).`;
      return [`${hit.length} finding${hit.length === 1 ? "" : "s"} (last check ${r.ranAt}, by ${r.by}):`, ...hit.slice(0, max).map((f, i) => line(r, f, i))].join("\n");
    },
  ),
  tool(
    "explain_drc_finding",
    "Explain one finding of the last check: what was measured and the number it had to meet, which rule set that number and where the rule came from (technology file, .kicad_pro, .kicad_dru, knowledge fact with its provenance, or a KiCad default), the items involved and where, and any waiver. Doesn't change anything.",
    { id: z.string() },
    async ({ id }, ctx) => {
      const r = await lastRun(ctx);
      const f = r.report.findings.find((x) => x.id === id) ?? r.report.findings.find((x) => x.id.includes(id));
      if (!f) return `No finding "${id}" in the last check. Ids: ${r.report.findings.slice(0, 10).map((x) => x.id).join(", ")}${r.report.findings.length > 10 ? " …" : ""}`;
      return [
        line(r, f),
        f.actual !== undefined || f.required !== undefined ? `Measured ${f.actual !== undefined ? (f.check === "area" ? `${f.actual} nm²` : len(r, f.actual)) : "—"}; needs ${f.required !== undefined ? (f.check === "area" ? `${f.required} nm²` : len(r, f.required)) : "—"}.` : "",
        f.rule ? `Rule ${f.rule.id} "${f.rule.name}": ${f.rule.why}. From: ${f.rule.source}.` : "",
        f.rule?.facts?.length ? `Knowledge it rests on: ${f.rule.facts.map((x) => x.text).join("; ")}.` : "",
        `Items: ${f.items.map((i) => `${i.label}${i.net ? ` [${i.net}]` : ""}`).join("; ")}.`,
        `Box: ${len(r, f.box.x0)}, ${len(r, f.box.y0)} to ${len(r, f.box.x1)}, ${len(r, f.box.y1)}${f.layer ? ` on ${f.layer}` : ""}.`,
        f.waived ? `Waived by ${f.waived.by} (${f.waived.origin}, ${f.waived.status}) at ${f.waived.at}: ${f.waived.reason}` : "",
      ].filter(Boolean).join("\n");
    },
  ),
  tool(
    "get_drc_rules",
    "The rules the check uses for the open cell, one per line, each with its value, the layers / nets / condition it applies to, why, and where it came from; custom rules Zhinü can't read yet are listed as NOT APPLIED with the reason. To change a knowledge rule change the knowledge (get_layout_rules, add_knowledge); KiCad project rules change in the project.",
    { sample: z.enum(["gf180"]).optional() },
    async ({ sample }, ctx) => (await ctx.call("layout.drc.rules", sample ? { sample } : {})).text,
  ),
  tool(
    "waive_drc_finding",
    "Propose waiving one finding of the last check, with the reason it is fine (e.g. 'net tie by design', 'courtyards overlap on purpose: shield over the module'). Your waiver is a proposal: the finding stays counted until the person keeps it in the Check panel (or tells you to and you say so). Only waive what the person agreed is intended, or what you can justify from the cell's knowledge; say which.",
    { id: z.string(), reason: z.string().min(3) },
    async ({ id, reason }, ctx) => {
      const { waiver } = await ctx.call("layout.drc.waive", { finding: id, reason });
      return `Waiver ${waiver.status} for ${waiver.finding}: "${waiver.reason}" (${waiver.by}). ${waiver.status === "proposed" ? "The person keeps or drops it in the layout view's Check panel." : ""}`;
    },
  ),
  tool(
    "unwaive_drc_finding",
    "Take back a waiver (yours, or one the person asked you to remove); the finding counts again.",
    { id: z.string() },
    async ({ id }, ctx) => ((await ctx.call("layout.drc.unwaive", { finding: id })).removed ? `Waiver on ${id} removed.` : `No waiver on ${id}.`),
  ),
];
