/**
 * A cell's configs and moving cells, for agents (Qixi Q0007, batch 27 e10; the config view since Q0021, batch 32
 * g9): the options, SKUs and variants of a cell (`<cell>/views/config/config.jsonl`, shown as "BOM & configs"), and
 * `move_cell`. Core tools (D0127): any cell may have configs. Since BOM & configs (Qixi Q0022, batch 32 g10) they are
 * config tools (`cell_configs`, `set_config`, `remove_config`); the old names (`cell_table`, `set_cell_row`,
 * `remove_cell_row`) still answer for one version (core/renames.ts TOOL_ALIASES).
 */
import { cellTableSummary as tableText } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const RowChange = z.object({
  fields: z.record(z.string(), z.string()).optional().describe('Fields set for this config, e.g. {"Value": "22uF"}'),
  part: z.object({ library: z.string(), cell: z.string(), package: z.string().optional(), parameters: z.record(z.string(), z.string()).default({}) }).optional().describe("Another library point for the part in this config"),
  replace: z.string().nullable().optional().describe("Another cell in its place (a cell id), or null for none"),
  fitted: z.boolean().optional().describe("true: fitted again although the base config leaves it off"),
  config: z.string().optional().describe('The part\'s own config (a config of its cell, e.g. "short")'),
  uses: z.string().optional().describe('Which model it uses: an entry id, a level ("electrical", "functional") or "schematic"'),
});

export const CELL_TABLE_TOOLS: ToolDef[] = [
  tool(
    "cell_configs",
    "A cell's configs (BOM & configs, the window where the person sees and edits them; Q0007, Q0021): its options (parts whose replacement is limited to a list, e.g. a slot filled by one of several cells, or none), and its configs: the SKUs and variants it is built or simulated as. Each config is Build (may have a part number) or Simulation only, may be based on another (it keeps only its differences; no base = As drawn, the cell as drawn), and says per placed part what differs (not fitted, changed fields, a replacement, the part's own config, which model it uses) plus a models rule (which entry level each part uses, first match wins). Notes say why a config exists. The BOM, netlist, simulation, KiCad export, release check, units and the system netlist take a config (`row` on those tools); the default is used otherwise. cell: a cell id (default: the open cell).",
    { cell: z.string().optional() },
    async ({ cell }, ctx) => {
      const r = await ctx.call("cell.table", cell ? { cell } : {});
      const problems = r.findings.map((f) => `${f.level === "error" ? "✗" : "!"} ${f.message}`);
      const notes = (r.notes ?? []).map((n) => `Note on ${n.config} [${n.id}]${n.by ? ` by ${n.by}` : ""}: ${n.text}`);
      return [tableText(r.cell, r.table), ...notes, ...problems].join("\n");
    },
  ),
  tool(
    "set_config",
    'Add or replace one config of a cell (by its name `row`; BOM & configs): the same board built two ways is one cell with two configs ("full", "low-cost"), not two cells; a different topology is a different cell. basedOn: the config it follows (it stores only its differences). kind: "build" (default) or "simulation" (Simulation only: no BOM export, no release). notFitted: designators left off (they stay on the layout, marked DNP); changes: per designator, fields (Value…), another library part, replace (a cell id or null), fitted (true to fit again), config (the part\'s own config), uses (its model: entry id or level); choices: for each option, the cell that fills it (a cell id) or null for none. models: { rule: ordered entry levels or ids, e.g. ["schematic","electrical","functional"], mustRunIn: "ngspice" }. note: why this config exists (kept in the config view\'s knowledge). makeDefault: make it the default. options (optional): replace the options (id, title, part = the designator, choices = cell ids or null). Checked before it is written. Only do this when the person asked for the config.',
    {
      cell: z.string().optional(),
      row: z.string(),
      partNumber: z.string().optional(),
      title: z.string().optional(),
      kind: z.enum(["build", "simulation"]).optional(),
      basedOn: z.string().optional(),
      models: z.object({ rule: z.array(z.string()), mustRunIn: z.string().optional() }).optional(),
      params: z.record(z.string(), z.string()).optional().describe("The cell's own parameter values (a mechanical part's configuration)"),
      notFitted: z.array(z.string()).optional(),
      changes: z.record(z.string(), RowChange).optional(),
      choices: z.record(z.string(), z.string().nullable()).optional(),
      options: z.array(z.object({ id: z.string(), title: z.string().optional(), part: z.string().optional(), choices: z.array(z.string().nullable()) })).optional(),
      note: z.string().optional(),
      makeDefault: z.boolean().optional(),
      numbersChecked: z.array(z.string()).optional().describe("Designators whose part numbers in this config you checked against a datasheet or a shop's page: they are right for the part as it is now. Only after such a check. It is kept as checked by you, and the lists say so until a person has looked: a person's own yes is given in BOM & configs, on the part's card"),
    },
    async ({ numbersChecked, cell, row, partNumber, title, kind, basedOn, models, params, notFitted, changes, choices, options, note, makeDefault }, ctx) => {
      const r = await ctx.call("cell.setRow", {
        ...(cell ? { cell } : {}),
        row: { row, ...(partNumber ? { partNumber } : {}), ...(title ? { title } : {}), ...(kind && kind !== "build" ? { kind } : {}), ...(basedOn ? { basedOn } : {}), ...(models ? { models } : {}), ...(params ? { params } : {}), ...(notFitted?.length ? { notFitted } : {}), ...(changes ? { changes } : {}), ...(choices ? { choices } : {}) },
        ...(options ? { options } : {}),
        ...(note ? { note } : {}),
        ...(makeDefault ? { default: true } : {}),
        ...(numbersChecked?.length ? { confirm: numbersChecked } : {}),
      });
      return `Config ${row} written to ${r.dir}/views/config/config.jsonl${note ? " (with its note)" : ""}.${r.checks ? `\nCheck before ordering (tell the person): ${r.checks.join("; ")}.` : ""}\n${tableText(r.cell, r.table)}`;
    },
  ),
  tool(
    "remove_config",
    "Remove one config from a cell (the person asked for it). A config another is based on can't go until that one's base changes.",
    { cell: z.string().optional(), row: z.string() },
    async ({ cell, row }, ctx) => {
      const r = await ctx.call("cell.removeRow", { ...(cell ? { cell } : {}), row });
      return `Config ${row} removed.\n${tableText(r.cell, r.table)}`;
    },
  ),
  tool(
    "move_cell",
    "Move a cell into another project (Q0007): a project is where cells are developed together; every cell lives in exactly one, and other projects link to it by id. Its folder moves, its id stays, so links keep working; files still naming its old folder are rewritten. A project that doesn't exist yet is made. Or into a library (D0514): `library` instead of `project`. A testbench goes only into libraries/testbenches/ (library \"testbenches\", Qixi Q0045; never beside its part), with `folder` to rename it by what it tests and `testbench_for` the library part's id (its first tests: entry); a bench there moves out into a project with `project`. dryRun: say what would change without moving. Only when the person asked.",
    {
      cell: z.string().describe("The cell's id (or folder)"),
      project: z.string().optional().describe("The project folder to move it into"),
      library: z.string().optional().describe("Or: the knowledge base library to move it into (libraries/<library>/)"),
      folder: z.string().optional().describe('Into a library: its new folder name, e.g. "ldr-r-vs-lux" (default: as it is)'),
      testbench_for: z.string().optional().describe("Into testbenches: the library part (cell id) it tests; written in its README as tests:"),
      dryRun: z.boolean().optional(),
    },
    async ({ cell, project, library, folder, testbench_for, dryRun }, ctx) => {
      if (!project === !library) throw new Error("Give project or library (one of them)");
      const r = await ctx.call("cell.move", { cell, ...(project ? { project } : {}), ...(library ? { library } : {}), ...(folder ? { folder } : {}), ...(testbench_for ? { testbenchFor: testbench_for } : {}), ...(dryRun ? { dryRun } : {}) });
      return [`${dryRun ? "Would move" : "Moved"} ${r.id}: ${r.from} → ${r.to}.`, r.rewritten.length ? `${dryRun ? "Would rewrite" : "Rewrote"} the old path in: ${r.rewritten.join(", ")}.` : "", ...r.notes].filter(Boolean).join("\n");
    },
  ),
];
