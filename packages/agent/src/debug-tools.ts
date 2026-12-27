/**
 * Agent tools for cached debug trees (D0068): look up a failing test's tree
 * and say where to probe next, record a technician's readings and what was
 * actually wrong, and build or extend trees (with fault simulation: ngspice
 * when installed, else the core's built-in linear DC solver; what neither can
 * simulate stays the agent's estimate, marked as such). The answers come from
 * plain code (core/debug.ts), so they are instant and need no model to be
 * right; the model only phrases them and handles what the tree doesn't cover.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  builtinSolver,
  type Circuit,
  Conclusion,
  type DebugRun,
  type DebugTree,
  debugNext,
  effectivePriors,
  Expectation,
  Fault,
  faultText,
  findDebugTree,
  Hypothesis,
  isTreeStale,
  MeasureNode,
  parseNgspiceOp,
  type Project,
  type ProbeRef,
  type Solver,
  simulateExpectations,
  spiceDeck,
  Symptom,
  When,
} from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const run = promisify(execFile);

// ---------- ngspice (PLAN Phase 5) ----------

/** The ngspice binary to use: $ZHINU_NGSPICE, else "ngspice" on the PATH. */
export const ngspiceBin = () => process.env["ZHINU_NGSPICE"] ?? "ngspice";

/** ngspice's version line if it runs, else undefined. */
export async function ngspiceVersion(bin = ngspiceBin()): Promise<string | undefined> {
  try {
    const { stdout } = await run(bin, ["--version"], { timeout: 10_000 });
    return stdout.split("\n").find((l) => /ngspice/i.test(l))?.trim() ?? "ngspice";
  } catch {
    return undefined;
  }
}

/** Operating point with the user's installed ngspice, run as a separate program (PLAN §9). */
export function ngspiceSolver(bin = ngspiceBin()): Solver {
  return async (c: Circuit) => {
    const dir = await mkdtemp(join(tmpdir(), "zhinu-ngspice-"));
    try {
      const file = join(dir, "op.cir");
      await writeFile(file, spiceDeck(c));
      const { stdout } = await run(bin, ["-b", file], { timeout: 30_000, maxBuffer: 16 << 20 });
      const v = parseNgspiceOp(stdout, c);
      return v.size > 1 ? v : undefined;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

// ---------- Helpers ----------

async function design(ctx: ToolContext): Promise<Project> {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first.");
  return p;
}

const trees = (p: Project) => Object.values(p.debug?.trees ?? {});

function treeById(p: Project, id: string): DebugTree {
  const t = p.debug?.trees[id] ?? findDebugTree(trees(p), id);
  if (!t) throw new Error(`No debug tree ${id}. Trees: ${trees(p).map((x) => `${x.symptom.testId ?? x.uuid} (${x.uuid})`).join(", ") || "none"}`);
  return t;
}

/** The tree's latest open run (the unit being debugged now). */
const openRun = (p: Project, tree: string, id?: string): DebugRun | undefined =>
  id ? p.debug?.runs[id] : Object.values(p.debug?.runs ?? {}).filter((r) => r.tree === tree && !r.closed).at(-1);

const verdict = (p: Project, uuid: string) => p.provenance[uuid]?.verification.level ?? "unverified";

/** Where the tree stands for this run, as text for the model (and for a person reading it as is). */
function report(p: Project, t: DebugTree, r: DebugRun | undefined): string {
  const step = debugNext(t, r?.readings ?? []);
  const L = [`Tree ${t.symptom.testId ?? t.uuid} (id ${t.uuid}; ${verdict(p, t.uuid)}${t.method ? `; ${t.method}` : ""})${r ? `, run ${r.uuid}${r.unit ? ` on unit ${r.unit}` : ""}` : ""}`];
  if (isTreeStale(p, t)) L.push("WARNING: the cell changed since this tree was built (stale): check steps and expected values before trusting them.");
  L.push(step.explanation);
  if (step.status === "measure" && step.node) {
    L.push(`Record the reading with debug_record_reading(tree "${t.uuid}", node "${step.node.id}", value). Show the probes to the person (red on ${probeLabel(step.node.probe.red)}, black on ${probeLabel(step.node.probe.black)}).`);
    const unverified = step.node.branches.filter((b) => verdict(p, b.id) === "unverified").length;
    if (unverified) L.push(`${unverified} of this step's ${step.node.branches.length} branches are unverified.`);
  }
  if (step.status === "off_tree" || step.status === "stuck") {
    L.push(`Reason it out live from the enriched netlist; when you know the next step, save the path with debug_build_tree({extend: {tree: "${t.uuid}", node: "${step.offTree?.node ?? step.path.at(-1)?.node ?? ""}", when: …, next or conclusion, nodes, …}}) (saved as unverified).`);
  }
  if (step.status === "concluded") L.push(`When the repair is done, record it with debug_record_finding(tree "${t.uuid}", fault, repaired).`);
  return L.join("\n");
}

const probeLabel = (p: ProbeRef) => ("pin" in p ? p.pin : p.net);

/** "R1.2" → a pin if R1 has a pin 2 in this cell, else a net name ("GND", "/VREF"). */
function probeRef(p: Project, ref: string | ProbeRef): ProbeRef {
  if (typeof ref !== "string") return ref;
  const m = ref.match(/^(.+)\.([^.]+)$/);
  if (m) {
    for (const doc of Object.values(p.sheets)) {
      for (const s of doc.symbols) {
        if (s.annotations.some((a) => a.reference === m[1]) && doc.libSymbols[s.libId]?.pins.some((x) => x.number === m[2])) return { pin: ref };
      }
    }
  }
  return { net: ref.replace(/^net[: ]\s*/i, "") };
}

/** Numbers stay numbers ("4.2" → 4.2); outcomes stay text. */
const readingValue = (v: string | number) => (typeof v === "number" ? v : v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : v.trim());

const Probe = z.union([z.string(), z.object({ pin: z.string() }), z.object({ net: z.string() })]).describe('A pin "R1.2" or a net name "GND"');
const NodeInput = MeasureNode.omit({ probe: true, branches: true }).extend({
  probe: z.object({ red: Probe, black: Probe }),
  branches: z
    .array(z.object({ when: When, next: z.union([z.string(), z.array(z.string())]).optional(), conclusion: z.string().optional(), note: z.string().optional() }))
    .default([])
    .describe("Where each outcome leads: next step id (or several: the runner picks by information gain) or a conclusion id"),
});
type NodeInput = z.infer<typeof NodeInput>;

const toNode = (p: Project, n: NodeInput) => ({ ...n, probe: { red: probeRef(p, n.probe.red), black: probeRef(p, n.probe.black) } });

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, runFn: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: runFn as ToolDef["run"],
});

// ---------- Tools ----------

export const DEBUG_TOOLS: ToolDef[] = [
  tool(
    "debug_lookup",
    "A test failed: find its cached debug tree (by test id, e.g. \"T-VREF\", or by describing the symptom) and get the next probe step, the most likely faults and a plain explanation, instantly. Use this first when a person reports a failing test; continue live only when there is no tree or the reading falls outside it.",
    {
      query: z.string().describe("Test id or a description of the symptom"),
      run: z.string().optional().describe("Debug run id (default: the unit being debugged now)"),
    },
    async ({ query, run: runId }, ctx) => {
      const p = await design(ctx);
      const t = findDebugTree(trees(p), query);
      if (!t) {
        const list = trees(p).map((x) => `${x.symptom.testId ?? "(no id)"}: ${x.symptom.description}`);
        return `No cached debug tree for "${query}". ${list.length ? `Trees: ${list.join("; ")}.` : "This cell has none."} Reason it out live from the enriched netlist; then save what you worked out with debug_build_tree so next time is instant.`;
      }
      return report(p, t, openRun(p, t.uuid, runId));
    },
  ),

  tool(
    "debug_record_reading",
    "Record a reading the person (e.g. the technician) took at a debug step, then get the next step. The reading is theirs: pass `by` when you know who measured. Numbers in the step's unit, or an outcome word for inspections (\"bridge\").",
    {
      tree: z.string().describe("Tree id or test id"),
      node: z.string().describe("Step id from debug_lookup"),
      value: z.union([z.number(), z.string()]),
      unit: z.string().optional(),
      by: z.string().optional().describe("Who measured (default: the person you act for)"),
      serial: z.string().optional().describe("Unit serial / traveler id, if known"),
      newRun: z.boolean().default(false).describe("Start a new run (a different unit)"),
    },
    async ({ tree, node, value, unit, by, serial, newRun }, ctx) => {
      const t = treeById(await design(ctx), tree);
      await ctx.call("dispatch", {
        commands: { type: "debug.reading.record", args: { tree: t.uuid, node, value: readingValue(value), newRun, ...(unit ? { unit } : {}), ...(by ? { by } : {}), ...(serial ? { serial } : {}) } },
        why: `reading at ${node}`,
      });
      await ctx.reload?.();
      const p = await design(ctx);
      return report(p, p.debug!.trees[t.uuid]!, openRun(p, t.uuid));
    },
  ),

  tool(
    "debug_record_finding",
    "Record what was actually wrong on the unit and whether repairing it fixed the test. Findings update the tree's priors, so later units are diagnosed faster; a fault the tree didn't have is added. Closes the run.",
    {
      tree: z.string().describe("Tree id or test id"),
      fault: Fault.describe('e.g. {kind: "solder_bridge", refs: ["C1.1", "GND"]} or {kind: "wrong_value", refs: ["R2"], detail: "1k"}'),
      repaired: z.boolean().describe("True if the repair made the test pass"),
      by: z.string().optional().describe("Who found it (default: the person you act for)"),
      note: z.string().optional(),
    },
    async ({ tree, fault, repaired, by, note }, ctx) => {
      const t = treeById(await design(ctx), tree);
      await ctx.call("dispatch", { commands: { type: "debug.finding.record", args: { tree: t.uuid, fault, repaired, ...(by ? { by } : {}), ...(note ? { note } : {}) } }, why: `finding: ${faultText(fault)}` });
      await ctx.reload?.();
      const after = (await design(ctx)).debug!.trees[t.uuid]!;
      const pr = effectivePriors(after);
      return [
        `Recorded: ${faultText(fault)} (${repaired ? "repair fixed it" : "repair did not fix it"}). ${after.findings.length} finding(s) on this tree.`,
        `Priors now: ${after.hypotheses.map((h) => `${faultText(h.fault)} ${Math.round((pr.get(h.id) ?? 0) * 100)} %`).join("; ")}`,
      ].join("\n");
    },
  ),

  tool(
    "debug_build_tree",
    "Create a cached debug tree for a symptom (a failing test), or extend one (extend: add a branch to a step, e.g. the path you just worked out live). Give hypotheses (faults with priors), measurement steps (probes as pins \"R1.2\" or nets \"GND\", instrument, power on/off, expected readings per hypothesis, branches) and conclusions. With `simulate`, each fault is simulated (ngspice if installed, else a built-in linear DC solver) and simulated readings replace your estimates for voltage and resistance steps. Everything you add is saved unverified until a person checks it.",
    {
      symptom: Symptom.optional(),
      hypotheses: z.array(Hypothesis).default([]),
      nodes: z.array(NodeInput).default([]),
      conclusions: z.array(Conclusion).default([]),
      root: z.union([z.string(), z.array(z.string())]).optional().describe("First step id (or alternatives); default: the first node"),
      simulate: z
        .object({
          supplies: z.record(z.string(), z.number()).describe('Supply nets when powered, volts above ground, e.g. {"+12V": 12}'),
          ground: z.string().optional(),
          solver: z.enum(["auto", "ngspice", "builtin"]).default("auto"),
        })
        .optional(),
      extend: z
        .object({
          tree: z.string(),
          node: z.string().describe("Step the new branch hangs off"),
          when: When,
          next: z.union([z.string(), z.array(z.string())]).optional(),
          conclusion: z.string().optional(),
          note: z.string().optional(),
          expected: z.record(z.string(), Expectation).default({}).describe("Expectations to add to that step, by hypothesis id"),
        })
        .optional(),
    },
    async (a, ctx) => {
      const p = await design(ctx);
      const nodes = a.nodes.map((n) => toNode(p, n));
      const notes: string[] = [];
      let method = "estimated by the agent (FITTED)";
      if (a.simulate && nodes.length) {
        const ver = a.simulate.solver === "builtin" || ctx.programs === false ? undefined : await ngspiceVersion();
        if (a.simulate.solver === "ngspice" && !ver) throw new Error(ctx.programs === false ? "This tool uses the built-in solver here: leave the solver out, or simulate the cell itself (simulate)" : `ngspice isn't installed (tried "${ngspiceBin()}"; set ZHINU_NGSPICE). Use solver "builtin" or estimate.`);
        const solver = ver ? ngspiceSolver() : builtinSolver;
        const hyps = a.hypotheses.length ? a.hypotheses : a.extend ? treeById(p, a.extend.tree).hypotheses : [];
        const sim = await simulateExpectations(p, hyps, nodes.map((n) => MeasureNode.parse({ ...n, branches: [] })), { supplies: a.simulate.supplies, ...(a.simulate.ground ? { ground: a.simulate.ground } : {}) }, solver);
        for (const n of nodes) {
          const per = sim.expected.get(n.id);
          if (!per) continue;
          n.expectedByHypothesis = { ...n.expectedByHypothesis, ...Object.fromEntries(per) };
          n.good = sim.good.get(n.id) ?? n.good;
        }
        method = `fault simulation (${ver ?? "built-in linear DC solver"})${sim.warnings.length ? "; the rest estimated (FITTED)" : ""}`;
        notes.push(...sim.warnings.map((w) => `sim: ${w}`));
      }
      if (a.extend) {
        const t = treeById(p, a.extend.tree);
        const { tree: _t, ...e } = a.extend;
        const r = await ctx.call("dispatch", {
          commands: { type: "debug.branch.add", args: { ...e, tree: t.uuid, nodes, conclusions: a.conclusions, hypotheses: a.hypotheses } },
          why: `extend debug tree ${t.symptom.testId ?? t.uuid} at ${a.extend.node}`,
        });
        await ctx.reload?.();
        return [`Added a branch to ${a.extend.node} (${r.created.length} new branch(es), unverified).`, ...notes, report(await design(ctx), (await design(ctx)).debug!.trees[t.uuid]!, undefined)].join("\n");
      }
      if (!a.symptom) throw new Error("A new tree needs a symptom (testId, description, limits)");
      if (!nodes.length || !a.hypotheses.length) throw new Error("A new tree needs at least one hypothesis and one step");
      const tree = { symptom: a.symptom, method, root: a.root ?? nodes[0]!.id, hypotheses: a.hypotheses, nodes, conclusions: a.conclusions };
      await ctx.call("dispatch", { commands: { type: "debug.tree.put", args: { tree } }, why: `debug tree for ${a.symptom.testId ?? a.symptom.description}` });
      await ctx.reload?.();
      const after = await design(ctx);
      const t = findDebugTree(trees(after), a.symptom.testId ?? a.symptom.description)!;
      return [`Saved debug tree ${t.symptom.testId ?? t.uuid} (id ${t.uuid}, unverified; ${method}).`, ...notes, report(after, t, undefined)].join("\n");
    },
  ),
];
