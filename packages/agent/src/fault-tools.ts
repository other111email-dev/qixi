/**
 * The fault library for agents (D0117, PLAN §5.19): generate it, read the
 * design-time reports (FMEA, coverage gaps, ambiguity, secondary damage),
 * look up what a part's faults would do, and add rows the generator can't
 * predict (method "reasoned", stamped with the agent's model id,
 * unverified until a person checks them, D0016).
 */
import { DiagnosisContext, Fault, FaultOrigin, faultRule, type FmeaKnowledgeLine, methodLabel, PartClass, Prediction, SecondaryDamage } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const expectText = (e: { value?: number; min?: number; max?: number; outcome?: string; unit?: string }) =>
  e.outcome ?? (e.value !== undefined ? `${e.value} ${e.unit ?? ""}`.trim() : `${e.min ?? ""}…${e.max ?? ""} ${e.unit ?? ""}`.trim());

const fmeaLine = (l: FmeaKnowledgeLine) =>
  `${l.row} [${l.ref}${l.stages.length ? `; ${l.stages.join(", ")}` : ""}] ${l.cause || l.mode}\n  effect${l.effectFrom === "judged" ? " (judged)" : l.effectFrom === "library" ? " (from the library's run)" : ""}: ${l.effect || "none recorded"}${l.run ? ` (shown by ${l.run})` : ""}\n  severity: ${l.severity ?? "none"}${l.severity !== undefined ? ` (${l.severityFrom})` : ""}; detect: ${l.detection || "nothing (gap)"}${l.note ? `; note: ${l.note}` : ""}\n  ${l.verification}${l.outOfDate.length ? `; OUT OF DATE: ${l.outOfDate.join("; ")}` : ""}`;

export const FAULT_TOOLS: ToolDef[] = [
  tool(
    "faults_generate",
    "Generate (or update) the open cell's fault library: for every part and failure mode (part, assembly and design faults), what a unit with that fault would show, from DC simulation and rules (power tree, clocks, resets). Only changed neighbourhoods are regenerated unless full is true. Plain code, takes seconds. Then writes the FMEA rows into the cell's knowledge (Q0039): rows of parts on a signal or power chain (write chains first, chain_write), every row with all. Rows whose run changed and that someone judged are marked out of date; judgement is never rewritten.",
    { full: z.boolean().optional(), all: z.boolean().optional().describe("FMEA rows for every part, not only parts on chains") },
    async ({ full, all }, ctx) => {
      const r = await ctx.call("faults.generate", { ...(full ? { full } : {}), ...(all ? { all } : {}) });
      const fm = r.fmea ? `\nFMEA rows in the cell's knowledge: ${r.fmea.rows} (${r.fmea.created} new${r.fmea.outOfDate ? `, ${r.fmea.outOfDate} out of date: their run changed, check them` : ""})${r.fmea.rows ? "" : ": no part is on a chain yet (chain_write), or ask with all"}.` : "";
      return `${r.rows} library rows (${r.stats.regenerated} regenerated, ${r.stats.kept} kept, ${r.stats.simulated} simulated) in ${r.stats.ms} ms; ${r.gaps} coverage gaps, ${r.groups} ambiguity groups.${r.warnings.length ? `\nWarnings: ${r.warnings.join("; ")}` : ""}${r.saved ? `\nSaved to ${r.saved}.` : "\nNot saved (no knowledge base folder): kept for this session."}${fm}`;
    },
  ),
  tool(
    "faults_report",
    "Design-time report from the fault library: highest-RPN FMEA rows, single points of failure, coverage gaps (faults no bring-up step catches), ambiguity groups with the test points that would split them, predicted secondary damage. Numbers are FITTED estimates, not verified.",
    { context: DiagnosisContext.optional().describe("Priors for: bringup (default), production or field") },
    async ({ context }, ctx) => (await ctx.call("faults.report", context ? { context } : {})).text,
  ),
  tool(
    "faults_for_part",
    "What each failure mode of a part would do according to the fault library: predictions (DC voltages, rail resistance, supply current, tests), effects, severity, which bring-up steps catch it.",
    { ref: z.string().describe("Designator, e.g. C7 or U3") },
    async ({ ref }, ctx) => {
      const { library, stale } = await ctx.call("faults.library", {});
      if (!library) return "No fault library yet: run faults_generate first.";
      const rows = library.rows.filter((r) => r.fault.refs.some((x) => x === ref || x.startsWith(`${ref}.`)));
      if (!rows.length) return `No rows for ${ref}.`;
      const out = rows.map((r) => {
        const preds = r.predictions.slice(0, 6).map((p) => `${p.state} ${p.observable.type}${"at" in p.observable && typeof p.observable.at === "object" ? ` ${"net" in p.observable.at ? p.observable.at.net : p.observable.at.pin}` : p.observable.type === "test" ? ` ${p.observable.id}` : p.observable.type === "supply_current" ? ` ${p.observable.rail}` : ""} = ${expectText(p.expect)}`);
        const isStale = stale?.staleRows.includes(r.id) ? " STALE" : "";
        const rules = (r.rules ?? []).map((id) => `${id}: ${faultRule(id)?.text ?? "?"}`);
        return `${r.id} [${methodLabel(r)}, severity ${r.severity}, by ${r.by}${isStale}]: ${r.effects.board ?? r.effects.local ?? ""}${preds.length ? `\n  predicts: ${preds.join("; ")}` : ""}${rules.length ? `\n  rules: ${rules.join(" | ")}` : ""}${r.circuit ? `\n  circuit: ${r.circuit.file} (section ${r.circuit.section}, line ${r.circuit.line}; faults_circuit reads and checks it)` : ""}\n  caught by: ${r.detection.by.join(", ") || "nothing (coverage gap)"}${r.secondary.length ? `\n  damages: ${r.secondary.map((s) => `${s.ref} (${s.reason})`).join("; ")}` : ""}`;
      });
      return out.join("\n");
    },
  ),
  tool(
    "faults_circuit",
    "The circuit a simulated fault row was solved in (D0182): its neighbourhood's ngspice deck under the cell's sims/faults/, which the person can open in the explorer and run with `ngspice -b`. With check, the row's sections are solved again and compared with the values written in the file. Use it to explain or audit a simulated row.",
    { row: z.string().describe("Row id, e.g. R5.open"), check: z.boolean().optional() },
    async ({ row, check }, ctx) => {
      const c = await ctx.call("faults.circuit", { row, ...(check ? { check } : {}) });
      const lines = c.text.split("\n");
      // The row's block: from its line to the next row (or the end).
      const from = (c.line ?? 1) - 1;
      let to = lines.findIndex((l, i) => i > from && /^\* ==== row /.test(l));
      if (to < 0) to = lines.findIndex((l, i) => i > from && l === ".control");
      const block = lines.slice(from, to < 0 ? undefined : to).join("\n");
      const checks = c.checks?.map((x) => `${x.section}: ${x.matches ? "matches" : "DIFFERS"} (${x.via ?? "not solved: needs ngspice"}, worst ${x.worst === null ? "n/a" : `${(x.worst * 100).toPrecision(2)} %`})`);
      return `${c.file}, row block from line ${c.line ?? "?"}:\n${block}${checks ? `\n\nSolved again: ${checks.join("; ")}` : ""}`;
    },
  ),
  tool(
    "faults_add_row",
    "Add a fault row the generator can't predict (e.g. an IC failure mode you reasoned out from the datasheet), or replace a generated row with better reasoning. It is saved as method 'reasoned' with your model id and stays unverified until a person checks it. Put your reasoning in evidence.",
    {
      id: z.string().describe('Row id, e.g. "U3.output_stuck_low" or an existing row id to replace it'),
      mode: z.string().describe('Catalogue mode id (e.g. "mcu.pin_stuck") or a short new one'),
      origin: FaultOrigin,
      partClass: PartClass.optional(),
      fault: Fault,
      predictions: z.array(Prediction).default([]),
      local: z.string().optional(),
      board: z.string().optional(),
      system: z.string().optional(),
      secondary: z.array(SecondaryDamage).default([]),
      severity: z.number().int().min(1).max(10).optional(),
      detectedBy: z.array(z.string()).optional().describe("Bring-up step or test ids that catch it: rail.<NET>, unpowered.<NET>, current.<NET>, clock.<REF>, reset.<NET>, inspect.visual, or a test id"),
      evidence: z.string().min(1).describe("Your reasoning or the datasheet section it comes from"),
    },
    async (a, ctx) => {
      const by = a.detectedBy ?? [];
      const r = await ctx.call("faults.addRow", {
        row: {
          id: a.id, mode: a.mode, origin: a.origin, ...(a.partClass ? { partClass: a.partClass } : {}), fault: a.fault, predictions: a.predictions,
          effects: { ...(a.local ? { local: a.local } : {}), ...(a.board ? { board: a.board } : {}), ...(a.system ? { system: a.system } : {}) },
          secondary: a.secondary, ...(a.severity ? { severity: a.severity } : {}),
          detection: { by, score: by.length ? 3 : 10 }, evidence: a.evidence,
        },
      });
      return `${r.replaced ? "Replaced" : "Added"} ${r.id} (reasoned, unverified). ${r.message}`;
    },
  ),
  tool(
    "faults_dispute",
    "Say a fault library row is wrong (e.g. its prediction contradicts a datasheet or a measurement), with the reason. Only people can verify rows; agents can dispute them.",
    { row: z.string(), why: z.string().min(1) },
    async ({ row, why }, ctx) => {
      await ctx.call("faults.verify", { row, level: "disputed", note: why });
      return `${row} marked disputed.`;
    },
  ),
  tool(
    "fmea_rows",
    "The FMEA rows in the cell's knowledge (layer 5, Q0039): for a part, a chain, or one chain stage (most likely first), or all. Each row: its mode and cause, its stages, the effect (a person's or agent's words, else read from the fault library's run, with the circuit that shows it), severity (judged or the generator's), how to detect it, who verified it, and whether it is out of date.",
    {
      ref: z.string().optional().describe("Designator, e.g. C7"),
      chain: z.string().optional().describe("Chain id or title"),
      stage: z.string().optional().describe("Stage id or name on that chain"),
      context: DiagnosisContext.optional(),
    },
    async (a, ctx) => {
      const r = await ctx.call("faults.fmea", a);
      if (!r.total) return `No FMEA rows in the cell's knowledge yet: ${r.generated ? "faults_generate writes them for parts on chains (or all with all)" : "run faults_generate (write chains first with chain_write)"}.`;
      if (!r.lines.length) return `None of the ${r.total} FMEA rows match.`;
      return `${r.lines.length} of ${r.total} FMEA rows:\n${r.lines.slice(0, 60).map(fmeaLine).join("\n")}${r.lines.length > 60 ? `\n… and ${r.lines.length - 60} more (narrow by ref, chain or stage)` : ""}`;
    },
  ),
  tool(
    "fmea_write",
    "Write an FMEA row by hand (a mode the generator can't see, a feature of a mechanical part: give about with feature:<id>), or add judgement to one: severity 1–10 (null clears it), the effect in your words, how to detect it, a note, its chain stages. Never put a number you didn't get from a run or a page: point to the run instead and leave values blank. Judgement clears the row's out-of-date mark. You can't change a person's judgement (suggest_knowledge instead).",
    {
      row: z.string().describe('Row id, e.g. "C7.crack_short" (an existing row) or a new one'),
      ref: z.string().optional().describe("The part it is about (designator), for a new row"),
      about: z.array(z.object({ subject: z.string(), alias: z.string().optional() })).optional().describe("Subjects instead of ref, e.g. feature:<id>"),
      mode: z.string().optional(),
      cause: z.string().optional(),
      stages: z.array(z.object({ chain: z.string(), stage: z.string(), name: z.string() })).optional(),
      severity: z.number().int().min(1).max(10).nullable().optional(),
      effectText: z.string().optional(),
      detect: z.string().optional(),
      note: z.string().optional(),
    },
    async (a, ctx) => {
      const r = await ctx.call("faults.fmeaWrite", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)) as never);
      return `${r.created ? "Wrote" : "Updated"} ${r.id} (unverified until someone checks it).`;
    },
  ),
  tool(
    "fmea_report",
    "Write the FMEA report (CSV, PDF or both) from the cell's FMEA rows and its fault library into the cell's knowledge/derived/fmea/ (a cache: rebuilt on request, safe to delete; not a controlled document).",
    { format: z.enum(["csv", "pdf", "both"]).optional(), context: DiagnosisContext.optional() },
    async (a, ctx) => {
      const r = await ctx.call("faults.fmeaReport", a);
      return r.files.length ? `${r.rows} rows written to ${r.files.join(" and ")}.` : `${r.rows} rows (the cell has no folder yet, so nothing was written):\n${r.csv}`;
    },
  ),
];
