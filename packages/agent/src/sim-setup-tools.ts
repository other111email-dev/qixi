/**
 * Agent tools for the simulation view (Qixi Q0016, batch 31 f7): the setup the Simulation window shows (tests,
 * variables, parameters, corners, the Netlist, outputs with specs, run options), runs of it (points as separate
 * ngspice jobs, a results table), frozen runs (what changed since, as it ran, restore, names) and testbench cells.
 * Everything goes through the sim.setup.* / sim.runs.* / sim.testbench.* methods the window uses too (D0004), so
 * the agent's setup and the person's are the same thing.
 */
import { simulationsOff, limitLines, describeSpec, formatSi, type ResultsTable, type SetupOp, type SimSetup, type SimRunSummary } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

/** Where knowledge about simulations goes (Q0016), said to the agent with the setup. */
export const SIM_KNOWLEDGE_GUIDE =
  "Knowledge at each level (Q0016): the device cell's knowledge for what it is for, its specs (\"gain 20 dB ± 0.5\") and facts kept from a run (link the run); the simulation view's knowledge (add_knowledge in this cell's simulation view, about `test:<name>` or `run:<folder>`) for what a test checks and why, its stimulus and load assumptions, and a run's verdict; nothing inside a run folder. When the same testbench is edited back and forth (open loop, then closed loop), suggest a variable or a second testbench cell instead.";

/** The setup in words (what the Simulation window's Data View and Outputs show). */
export function setupText(s: SimSetup, points: string, problems: string[]): string {
  const on = (x: { enabled: boolean }) => (x.enabled ? "" : " (off)");
  const L = [`Mode: ${s.options.mode}; Jobs at once: ${s.options.jobs ?? "default (cores − 1, at most 3)"}; Keep waveforms: ${s.options.keepWaveforms}.`, points ? `Points: ${points}.` : ""];
  L.push(s.tests.length ? `Tests: ${s.tests.map((t) => `${t.name}${on(t)}`).join(", ")}` : "Tests: none (add one with sim_setup_edit test.set; its file is <name>.cir, written with sim_file_write).");
  if (s.variables.length) L.push(`Variables${s.sections.variables ? "" : " (section off)"}: ${s.variables.map((v) => `${v.name} = ${v.value}${on(v)}`).join(", ")}`);
  if (s.parameters.length) L.push(`Parameters${s.sections.parameters ? "" : " (section off)"}: ${s.parameters.map((p) => `${p.name}: ${p.values?.join(", ") ?? (p.range ? `${p.range.from} to ${p.range.to}, ${p.range.steps} steps${p.range.scale === "log" ? " (log)" : ""}` : "")}${on(p)}`).join("; ")}`);
  if (s.corners.length) L.push(`Corners${s.sections.corners ? "" : " (section off)"}: ${s.corners.map((c) => `${c.name}${c.temp !== undefined ? ` ${c.temp} °C` : ""}${Object.keys(c.vars).length ? ` ${Object.entries(c.vars).map(([k, v]) => `${k} = ${v}`).join(", ")}` : ""}${c.models ? ` models ${c.models}` : ""}${on(c)}`).join("; ")}`);
  L.push(`Config: ${s.config ?? "the cell's default (or As drawn when it has no configs)"}`);
  L.push(`Netlist${s.netlist.length ? " (overrides on the config)" : ""}: ${s.netlist.map((b) => `${b.path} from its ${b.view}${b.cell ? ` (${b.cell})` : ""}`).join(", ")}`);
  if (s.outputs.length) L.push(`Outputs:\n${s.outputs.map((o) => `  ${o.test}/${o.name} [${o.kind}] ${o.expr}${o.spec ? `  spec ${describeSpec(o.spec)}` : ""}${o.unit ? ` ${o.unit}` : ""}`).join("\n")}`);
  if (problems.length) L.push(`Problems: ${problems.join("; ")}`);
  return L.filter(Boolean).join("\n");
}

const num = (v: number | null | undefined, unit?: string) => (typeof v === "number" && Number.isFinite(v) ? formatSi(v, unit ?? "") : "—");

/** The Results table in words. */
export function tableText(t: ResultsTable): string {
  if (!t.rows.length) return `${t.points} point(s); no expression outputs, so nothing to check.`;
  const L = [`${t.points} point(s): ${t.pass} pass, ${t.fail} fail.`];
  for (const r of t.rows) {
    const cells = t.corners.map((c) => {
      const x = r.cells[c];
      if (!x?.worst) return `${c || "all"}: —`;
      return `${c || "all"}: ${num(x.worst.value, r.unit)}${x.worst.pass === false ? " FAIL" : ""} (point ${x.worst.point}${x.failed ? `, ${x.failed} failed` : ""})`;
    });
    L.push(`${r.output}${r.spec ? ` (spec ${r.spec})` : ""}: ${cells.join("; ")}${r.min !== undefined ? `; min ${num(r.min, r.unit)}, max ${num(r.max, r.unit)}` : ""}`);
  }
  return L.join("\n");
}

const runLine = (r: SimRunSummary) => `${r.dir}: ${r.label}${r.record.state !== "done" ? ` [${r.record.state}]` : ""}${r.fail ? `, ${r.fail} point(s) failed` : ""}${r.outOfDate ? ", out of date" : ""}`;

const OpSchema = z.object({ op: z.string() }).passthrough();

/** The setup tools work on the open cell: with none open, say so as `simulate` does (batch 39 trial: a TypeError came back instead). */
async function needCell(ctx: { project(): Promise<unknown> }): Promise<void> {
  if (!(await ctx.project())) throw new Error("No cell is open. Use list_cells and open_cell first.");
}

export const SIM_SETUP_TOOLS: ToolDef[] = [
  tool(
    "sim_setup",
    `The open cell's simulation setup (views/simulation/setup.json, what the Simulation window shows): its tests, variables, swept parameters, corners, the Netlist (which view each placed cell is netlisted from), outputs with their specs, run options, and how many points a run makes; plus its runs (each Run press is a folder runs/<time>/, kept until a person deletes it). ${SIM_KNOWLEDGE_GUIDE}`,
    {},
    async (_a, ctx) => {
      await needCell(ctx);
      const g = await ctx.call("sim.setup.get", {});
      const runs = await ctx.call("sim.runs.list", {});
      return [g.exists ? "The setup:" : "No setup.json yet (this is the empty one; sim_setup_edit makes it).", setupText(g.setup, g.points, g.problems), runs.runs.length ? `Runs, newest first:\n${runs.runs.slice(0, 12).map(runLine).join("\n")}` : "No runs yet."].join("\n");
    },
  ),
  tool(
    "sim_setup_edit",
    'Change the open cell\'s simulation setup, as the person would in the Simulation window (one history line, undoable with sim_setup_edit undo). Operations, in order: {op:"test.set", test:{name, enabled?}} (the test file <name>.cir is written with sim_file_write); {op:"test.remove", name}; {op:"variable.set", variable:{name, value, enabled?}} (a .param the circuit uses as {name}); {op:"parameter.set", parameter:{name, values:["10k","100k"]} or range:{from, to, steps, scale:"lin"|"log"}} (a variable, or a part\'s value by designator: R2); {op:"corner.set", corner:{name, temp?, vars?:{VDD:"8"}, models?}}; {op:"output.set", output:{test, name, kind:"expression"|"signal", expr, spec?:{min?, max?}, unit?, plot?, save?}} (an expression is a Python line on the point\'s signals with the computed-trace helpers: max(V("/OUT")), at(db20(V("/OUT")/V("/IN")), 1e3); earlier outputs of the same test are variables); {op:"options.set", options:{mode:"single"|"sweeps", jobs?, keepWaveforms?:"all"|"failed"|"none", saveAll?, copper?:"drawn"|"board"}} (copper "board": the capacitance of the layout, worked out before with board_parasitics, is added; the warnings of the run say what is left out); {op:"sections.set", sections:{variables?, parameters?, corners?}}; {op:"config.set", config:"<name>"|null} (which config of the cell it runs, BOM & configs, Q0021; null: the default; the Netlist bindings are overrides on it); {op:"binding.set", binding:{path, view:"schematic"}}; and the *.remove ones. Set undo: true (and no ops) to undo the last setup change.',
    {
      ops: z.array(OpSchema).optional().describe("Setup operations (see the description)"),
      undo: z.boolean().optional(),
      why: z.string().optional().describe("Why, for the history"),
    },
    async (a, ctx) => {
      await needCell(ctx);
      if (a.undo) {
        const u = await ctx.call("sim.setup.undo", {});
        return `Undid: ${u.undid}.`;
      }
      if (!a.ops?.length) throw new Error("Give ops, or undo: true");
      const r = await ctx.call("sim.setup.edit", { ops: a.ops as unknown as SetupOp[], ...(a.why ? { why: a.why } : {}) });
      const g = await ctx.call("sim.setup.get", {});
      return `Setup changed.\n${setupText(r.setup, g.points, r.problems)}`;
    },
  ),
  tool(
    "sim_setup_run",
    "Run the open cell's simulation setup (the Simulation window's Run): one run folder runs/<time>/ with the setup and test files frozen in it, a point per parameter value × corner, each point × test its own ngspice job (Jobs at once at a time), outputs evaluated in Python as each point ends and checked against their specs. Returns the Results table when it finishes (wait, the default), or the run folder at once (wait: false; sim_runs shows it later). `name` labels the run (\"open loop\") in the History picker. Prefer this over sim_run_deck for anything with sweeps, corners or specs.",
    {
      why: z.string().optional(),
      name: z.string().optional(),
      mode: z.enum(["single", "sweeps"]).optional().describe("Override the setup's mode for this run"),
      jobs: z.number().int().min(1).max(8).optional(),
      wait: z.boolean().default(true),
      past_limits: z.boolean().optional().describe("Every run is compared with the absolute maximum ratings in each part's datasheet record, and its results stop at the first limit passed. true: keep the whole run, to see what else would be hit (what comes after the first is marked)"),
      fill: z.string().optional().describe("On a testbench (Qixi Q0045): the part that fills its slot for this run, a cell id or folder (a library part, or a project cell; it must be in the bench's tests: or match its fits:). Each run records it, so one bench keeps results for many parts side by side (library_view lists them under the part's Benches). A library bench run with a project cell is saved in that cell, never in the library"),
      entry: z.string().optional().describe("With fill: which of the part's model entries (default: its usable one)"),
      pins: z.record(z.string(), z.string()).optional().describe("With fill, a project cell drawn as a schematic: the slot's pin (number or name) → the cell's port (net name), when names differ"),
    },
    async (a, ctx) => {
      await needCell(ctx);
      const st = await ctx.call("sim.status", {});
      if (!st.available) return simulationsOff(st);
      const r = await ctx.call("sim.setup.run", { ...(a.why ? { why: a.why } : {}), ...(a.name ? { name: a.name } : {}), ...(a.mode ? { mode: a.mode } : {}), ...(a.jobs ? { jobs: a.jobs } : {}), wait: a.wait, ...(a.past_limits ? { limits: "goOn" as const } : {}), ...(a.fill ? { fill: a.fill } : {}), ...(a.entry ? { entry: a.entry } : {}), ...(a.pins ? { pins: a.pins } : {}) });
      const slot = r.record.slot ? ` with ${r.record.slot.cell} in the slot (${r.record.slot.refs.join(", ")}, model ${r.record.slot.model})` : "";
      // Saved in a project cell (a library bench with a project's cell in its slot): not the open bench's run folder.
      if (r.path) return `Ran${slot}: ${r.points} point(s), saved in the project at ${r.path} [${r.record.state}${r.record.failed ? `, ${r.record.failed} failed` : ""}]; the library bench is untouched. Open it in Files or the Plot (Open…).`;
      if (!a.wait) return `Started ${r.dir}${slot}: ${r.points} point(s). sim_runs with dir "${r.dir}" shows it.`;
      const g = await ctx.call("sim.runs.get", { dir: r.dir });
      const failedTests = g.results.flatMap((l) => Object.entries(l.tests).filter(([, t]) => t.state !== "done").map(([n, t]) => `point ${l.point} ${n}: ${t.error ?? t.state}`)).slice(0, 8);
      const outErrors = [...new Set(g.results.flatMap((l) => Object.entries(l.outputs).filter(([, o]) => o.error).map(([k, o]) => `${k}: ${o.error}`)))].slice(0, 6);
      return [`${r.dir}: ${g.summary.label} [${g.summary.record.state}]`, ...(g.summary.record.limits ? limitLines(g.summary.record.limits) : []), g.table ? tableText(g.table) : "", failedTests.length ? `Failed:\n${failedTests.join("\n")}` : "", outErrors.length ? `Outputs without a value:\n${outErrors.join("\n")}` : "", `Waveforms: ${g.summary.raws.length} out.raw file(s), e.g. ${g.summary.raws[0]?.path ?? "none"}.`].filter(Boolean).join("\n");
    },
  ),
  tool(
    "sim_runs",
    "The open cell's simulation runs (newest first), or one run (`dir`, e.g. runs/2026-12-09_04-12-03): its points with their values and corners, the Results table (each output per corner, worst over the points, against its spec), and its waveform files.",
    { dir: z.string().optional(), scratch: z.boolean().optional().describe("Also the agent's scratch runs") },
    async (a, ctx) => {
      if (!a.dir) {
        const l = await ctx.call("sim.runs.list", a.scratch === false ? { scratch: false } : {});
        return l.runs.length ? l.runs.map(runLine).join("\n") : "No runs yet.";
      }
      const g = await ctx.call("sim.runs.get", { dir: a.dir });
      const pts = g.results.slice(0, 30).map((l) => `point ${l.point}${l.corner ? ` ${l.corner}` : ""} ${Object.entries(l.values).map(([k, v]) => `${k}=${v}`).join(" ")}: ${l.pass === false ? "FAIL" : l.pass ? "pass" : "—"} ${Object.entries(l.outputs).map(([k, o]) => `${k}=${o.value ?? o.error ?? "—"}`).join(" ")}`);
      return [runLine(g.summary), ...(g.summary.record.limits ? limitLines(g.summary.record.limits) : []), g.summary.record.why ? `Why: ${g.summary.record.why}` : "", g.table ? tableText(g.table) : "", pts.join("\n"), g.results.length > 30 ? `… ${g.results.length - 30} more points` : ""].filter(Boolean).join("\n");
    },
  ),
  tool(
    "sim_run_manage",
    "Act on one simulation run (`dir`): \"changes\" says what changed since it ran (the testbench's and the device's edits from their history, the setup, the test files) and whether it is out of date; \"as_ran\" shows its frozen setup, test files and a point's deck; \"restore\" puts its setup and test files back as the current ones (ask the person first); \"name\" labels it; \"resume\" runs the points an interrupted or stopped run didn't finish; \"stop\" stops a running one; \"reevaluate\" recomputes every point's outputs and specs from its saved waveforms with the current outputs, without simulating.",
    {
      dir: z.string(),
      action: z.enum(["changes", "as_ran", "restore", "name", "resume", "stop", "reevaluate"]),
      name: z.string().optional(),
      point: z.number().int().optional(),
      why: z.string().optional(),
    },
    async (a, ctx) => {
      switch (a.action) {
        case "changes": {
          const r = await ctx.call("sim.runs.changes", { dir: a.dir });
          return r.changes.length ? `Changed since ${a.dir}:\n${r.changes.map((c) => `${c.at?.slice(0, 16).replace("T", " ") ?? ""} ${c.by ?? ""} ${c.cell ? `${c.cell}: ` : ""}${c.change}`.trim()).join("\n")}` : `Nothing changed since ${a.dir}.`;
        }
        case "as_ran": {
          const r = await ctx.call("sim.runs.asRan", { dir: a.dir, ...(a.point ? { point: a.point } : {}) });
          return [`Cells: ${r.cells.map((c) => `${c.role} ${c.path}${c.historyAt ? ` at ${c.historyAt}` : ""} from its ${c.source}`).join("; ")}`, ...Object.entries(r.tests).map(([n, t]) => `${n}.cir as it ran:\n${t}`), ...Object.entries(r.decks).map(([n, d]) => `deck of ${n}${a.point ? ` (point ${a.point})` : ""}:\n${d.split("\n").slice(0, 60).join("\n")}`)].join("\n\n");
        }
        case "restore": {
          const r = await ctx.call("sim.runs.restore", { dir: a.dir, ...(a.why ? { why: a.why } : {}) });
          return `Restored the setup of ${a.dir}${r.tests.length ? ` and ${r.tests.map((t) => `${t}.cir`).join(", ")}` : ""}.`;
        }
        case "name": {
          await ctx.call("sim.runs.name", { dir: a.dir, name: a.name ?? "" });
          return a.name ? `Named ${a.dir} "${a.name}".` : `Removed ${a.dir}'s name.`;
        }
        case "resume": {
          const r = await ctx.call("sim.runs.resume", { dir: a.dir, wait: true });
          return `Resumed ${a.dir}: ran ${r.left} point(s); now ${r.record.state}.`;
        }
        case "stop": {
          const r = await ctx.call("sim.runs.stop", { dir: a.dir });
          return `Stopping ${a.dir} (${r.stopped} job(s) stopped); points not run stay to resume.`;
        }
        case "reevaluate": {
          const r = await ctx.call("sim.runs.reevaluate", { dir: a.dir });
          return `Re-evaluated ${r.points} point(s).${r.table ? `\n${tableText(r.table)}` : ""}`;
        }
      }
    },
  ),
  tool(
    "make_testbench",
    "Make a testbench cell (as in IC design: the device's schematic stays clean of stimulus). For a library part (Qixi Q0045): the bench goes into libraries/testbenches/ (one reserved folder for the whole knowledge base, never placeable), named by what it tests (\"ldr-r-vs-lux\"), its README saying tests: (library parts), fits: (what may fill its slot, e.g. \"2-pin resistor\": one bench can test every resistor) and slot: (the designator of the part under test). For a project cell: a new cell in its project (or `project`), its setup's Netlist binding the device as X1 from its schematic (Zhinü makes the device a subcircuit from its schematic on every run). Then: open the bench (open_cell), place the part (a library part: place_library_part; its designator is the slot) or draw sources and loads on nets named as the device's ports, a test file (sim_file_write), sim_setup_edit test.set, then sim_setup_run, with fill to run it with another part in the slot. Offer this when a simulation needs more than a few lines of stimulus. Ask the person first.",
    {
      dut: z.string().optional().describe("The device or part: its id or folder (a library part, e.g. parts-gl55-gl56, makes a bench in libraries/testbenches/). Omit for a bench for whatever fits (give fits)"),
      name: z.string().optional().describe('Default "<device> testbench"'),
      test: z.string().optional().describe('What the bench tests ("r-vs-lux"); a library bench\'s folder is <kind>-<test>. Default from name, else "bench"'),
      tests: z.array(z.string()).optional().describe("More parts it tests (cell ids; in libraries/testbenches/ only library parts)"),
      fits: z.string().optional().describe('What may fill its slot, in words: kind, pins, family ("2-pin resistor", "3-pin npn family BC54x"); a project cell may match it'),
      slot: z.array(z.string()).optional().describe("The designator(s) of the part under test on its schematic (once placed); default: the parts using a model of a part it tests"),
      project: z.string().optional().describe("Make the bench in this project instead (a project may hold benches among its cells)"),
      why: z.string().optional(),
    },
    async (a, ctx) => {
      const r = await ctx.call("sim.testbench.create", { ...(a.dut ? { dut: a.dut } : {}), ...(a.name ? { name: a.name } : {}), ...(a.test ? { test: a.test } : {}), ...(a.tests?.length ? { tests: a.tests } : {}), ...(a.fits ? { fits: a.fits } : {}), ...(a.slot?.length ? { slot: a.slot } : {}), ...(a.project ? { project: a.project } : {}), ...(a.why ? { why: a.why } : {}) });
      if (r.path.startsWith("libraries/") && !r.line) return `Made the bench ${r.path} (id ${r.id}, cell ${r.cell}) in libraries/testbenches/: never offered or placed as a part; the Library view lists it under the Benches of every part it tests or that fits it.${r.part ? ` Next: open it (open_cell ${r.id}), place the part with place_library_part (library ${r.part.library}, cell ${r.part.cell}); its designator is the slot` : " Next: open it (open_cell " + r.id + "), place a part that fits (its designator is the slot)"}, draw its sources and loads, name the nets, then a test file (sim_file_write), sim_setup_edit test.set, sim_setup_run (fill: another part to test it in the slot).`;
      if (!r.line) return `Made the bench ${r.path} (id ${r.id}, cell ${r.cell}). Open it (open_cell ${r.id}), place the part under test (its designator is the slot), draw sources and loads, a test file, then sim_setup_run.`;
      return `Made the testbench ${r.path} (id ${r.id}, cell ${r.cell}) for ${r.dut}. The device's ports: ${r.ports.join(", ") || "none named (name its nets with labels)"}. Place it in a test file with:\n${r.line}`;
    },
  ),
];
