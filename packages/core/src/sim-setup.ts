/**
 * The simulation view (Qixi Q0016, batch 31 f7): `views/simulation/` of a cell (was `views/spice/`, kbSchemaVersion 8),
 * its current setup (`setup.json`), and the one shape of every Run press.
 *
 *   <cell>/views/simulation/
 *     setup.json                  the current setup (SimSetup below): tests, variables, parameters, corners, netlist,
 *                                 outputs with specs, run options; changed only through the sim.setup.* methods
 *     sims.json                   who wrote each test file, what the person approved (D0124)
 *     <test>.cir                  the current test files (D0124's simulation files)
 *     history/YYYY-MM.jsonl       edits to the setup and test files (who, when, why)
 *     runs/<time>/                one Run press (any mode: one test, a sweep, corners)
 *       run.json                  RunRecordV2: who, when, why, name, state, revisions and netlist source of every cell
 *       setup.json  <test>.cir    the setup and test files as they ran (frozen)
 *       results.jsonl             one line per point (ResultLine): its values, corner, outputs, pass / fail
 *       points/<n>/<test>/        deck.cir  out.raw  log.txt  plot-view.json
 *     scratch/<time>/             the agent's one-off decks (sim.run with `text`): deck.cir out.raw log.txt run.json
 *
 * A run with one test and no sweep is a run with one point (`points/1/<test>/`). A `.step` line in a test file still
 * runs inside one point (one out.raw with the family). Point folders are numbered from 1, zero-padded to the width
 * of the point count (`01` … `18`), so they sort.
 *
 * What's known about the tests and runs (subjects `test:<name>`, `run:<folder>`, Q0012) lives in the cell's own
 * `knowledge/` folder, not in the view (one knowledge home per cell since kbSchemaVersion 19, Q0037; one file per kind,
 * Q0042).
 *
 * **Every reader and writer names these paths through the helpers below** (U, P and the server), so the shape lives in
 * one place. Inside a design's file map the view is keyed `sims/…` (designFilePlace maps `sims/` → `views/simulation/`).
 *
 * Portable (D0019).
 */
import { z } from "zod";
import { spiceToNumber } from "./sim.ts";
import { spiceNumber } from "./spice.ts";
import { LimitMode, LimitPoint, LimitReport } from "./limit-report.ts";

// ---------------------------------------------------------------------------------------------------------------------
// Names and paths

/** The view's folder name in a cell (Q0016; `spice` before kbSchemaVersion 8). */
export const SIM_VIEW = "simulation";
/** The view's old name (kbSchemaVersion ≤ 7): read only by the migration and the old-path fallbacks. */
export const OLD_SIM_VIEW = "spice";
export const SIM_SETUP_FILE = "setup.json";
export const SIM_RUNS_DIR = "runs";
export const SIM_SCRATCH_DIR = "scratch";
export const SIM_POINTS_DIR = "points";
export const RUN_FILE = "run.json";
export const RESULTS_FILE = "results.jsonl";
export const RAW_FILE = "out.raw";
export const DECK_FILE = "deck.cir";
export const LOG_FILE = "log.txt";
export const PLOT_VIEW_FILE = "plot-view.json";
/** The circuit a test file includes, from the simulation view (the cell's own schematic's derived circuit, Q0008). */
export const SIM_CIRCUIT_INCLUDE = "../schematic/derived/circuit.cir";
/** Names a test can't take: they are the view's own folders and files. */
export const RESERVED_SIM_NAMES = ["sims", "setup", SIM_RUNS_DIR, SIM_SCRATCH_DIR, "knowledge", "history", "derived", SIM_POINTS_DIR];

/** A run folder name from a time: "2026-12-09_04-12-03" (UTC; no ":" so it works on every file system). */
export const runFolderOf = (iso: string) => iso.slice(0, 19).replace("T", "_").replace(/:/g, "-");
/** A run folder name, maybe with a "-2" made unique within a second. */
export const RUN_FOLDER_RE = /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d(-\d+)?$/;
/** The time a run folder names (ISO, UTC), or undefined. */
export function runFolderTime(folder: string): string | undefined {
  const m = folder.match(/^(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)-(\d\d)/);
  return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}Z` : undefined;
}

/** A point's folder name: 1-based, zero-padded to the width of the point count ("1" of 1, "07" of 18). */
export const pointFolder = (n: number, total: number) => String(n).padStart(String(Math.max(1, total)).length, "0");

/** Paths relative to the simulation view folder. */
export const simPaths = {
  setup: SIM_SETUP_FILE,
  test: (name: string) => `${name}.cir`,
  run: (folder: string) => `${SIM_RUNS_DIR}/${folder}`,
  runFile: (folder: string) => `${SIM_RUNS_DIR}/${folder}/${RUN_FILE}`,
  results: (folder: string) => `${SIM_RUNS_DIR}/${folder}/${RESULTS_FILE}`,
  frozenSetup: (folder: string) => `${SIM_RUNS_DIR}/${folder}/${SIM_SETUP_FILE}`,
  frozenTest: (folder: string, test: string) => `${SIM_RUNS_DIR}/${folder}/${test}.cir`,
  /** `points/<n>/<test>` of a run (n 1-based; total = the run's point count). */
  point: (folder: string, n: number, total: number, test: string) => `${SIM_RUNS_DIR}/${folder}/${SIM_POINTS_DIR}/${pointFolder(n, total)}/${test}`,
  raw: (folder: string, n: number, total: number, test: string) => `${SIM_RUNS_DIR}/${folder}/${SIM_POINTS_DIR}/${pointFolder(n, total)}/${test}/${RAW_FILE}`,
  scratch: (folder: string) => `${SIM_SCRATCH_DIR}/${folder}`,
};

/** A cell folder's simulation view (relative to the knowledge base, or absolute: joined with "/"). */
export const simViewOf = (cellDir: string) => `${cellDir.replace(/\\/g, "/").replace(/\/+$/, "")}/views/${SIM_VIEW}`;

/** What a path inside a simulation view is: a run, a point's test folder or file, a scratch run. */
export interface SimPathInfo {
  /** The cell folder (the path's text before `/views/simulation`; "" when the path starts at the view). */
  cell: string;
  kind: "setup" | "test" | "run" | "point" | "scratch";
  /** The run folder name (runs/<folder> or scratch/<folder>). */
  run?: string;
  /** The point number (1-based) and its folder name as written. */
  point?: number;
  pointDir?: string;
  test?: string;
  /** The file inside (out.raw, deck.cir, …), when the path names one. */
  file?: string;
  /** The run folder, relative to the simulation view ("runs/<t>" or "scratch/<t>"). */
  runRel?: string;
  /** The path named the old place (`views/spice/<sim>/runs/<t>/…`, kbSchemaVersion ≤ 7). */
  old?: boolean;
}

/**
 * Read a path (absolute, knowledge-base-relative, or relative to the simulation view) as a simulation view path.
 * Undefined when it isn't one. Old paths (`views/spice/<sim>/runs/<time>/<file>`) are read as the one-point run the
 * migration makes of them (`old: true`), so a link written before kbSchemaVersion 8 still finds its run.
 */
export function parseSimPath(path: string): SimPathInfo | undefined {
  const p = path.replace(/\\/g, "/");
  const oldM = p.match(/^(.*?)(?:^|\/)views\/spice\/(.*)$/);
  if (oldM) {
    const cell = oldM[1]!.replace(/\/$/, "");
    const rest = oldM[2]!;
    const sc = rest.match(/^scratch\/runs\/([^/]+)(?:\/(.+))?$/);
    if (sc) return { cell, kind: "scratch", run: sc[1]!, runRel: `${SIM_SCRATCH_DIR}/${sc[1]}`, ...(sc[2] ? { file: sc[2] } : {}), old: true };
    const r = rest.match(/^([^/]+)\/runs\/([^/]+)(?:\/(.+))?$/);
    if (r) return { cell, kind: "point", run: r[2]!, runRel: `${SIM_RUNS_DIR}/${r[2]}`, point: 1, pointDir: "1", test: r[1]!, ...(r[3] ? { file: r[3] } : {}), old: true };
    if (/^[^/]+\.cir$/.test(rest)) return { cell, kind: "test", test: rest.slice(0, -4), old: true };
    return undefined;
  }
  const m = p.match(/^(?:(.*?)\/)?views\/simulation\/(.*)$/) ?? (/^(runs|scratch)\//.test(p) || p === SIM_SETUP_FILE ? [p, "", p] as const : undefined);
  if (!m) return undefined;
  const cell = (m[1] ?? "").replace(/\/$/, "");
  const rest = m[2]!;
  if (rest === SIM_SETUP_FILE) return { cell, kind: "setup" };
  if (/^[^/]+\.cir$/.test(rest)) return { cell, kind: "test", test: rest.slice(0, -4) };
  const sc = rest.match(/^scratch\/([^/]+)(?:\/(.+))?$/);
  if (sc) return { cell, kind: "scratch", run: sc[1]!, runRel: `${SIM_SCRATCH_DIR}/${sc[1]}`, ...(sc[2] ? { file: sc[2] } : {}) };
  const pt = rest.match(/^runs\/([^/]+)\/points\/(\d+)\/([^/]+)(?:\/(.+))?$/);
  if (pt) return { cell, kind: "point", run: pt[1]!, runRel: `${SIM_RUNS_DIR}/${pt[1]}`, point: Number(pt[2]), pointDir: pt[2]!, test: pt[3]!, ...(pt[4] ? { file: pt[4] } : {}) };
  const run = rest.match(/^runs\/([^/]+)(?:\/(.+))?$/);
  if (run) return { cell, kind: "run", run: run[1]!, runRel: `${SIM_RUNS_DIR}/${run[1]}`, ...(run[2] && !run[2].startsWith(`${SIM_POINTS_DIR}/`) ? { file: run[2] } : {}) };
  return undefined;
}

/** A test name: letters, digits, "-", "_", "."; not one of the view's own names. */
export const testNameOk = (n: string) => /^[A-Za-z0-9][\w.-]{0,59}$/.test(n) && !/\.(cir|json|jsonl)$/i.test(n) && !RESERVED_SIM_NAMES.includes(n);

// ---------------------------------------------------------------------------------------------------------------------
// setup.json

/** 3 (D0535, batch 46): `options.copper`; 1 and 2 read as "drawn". 2 (Qixi Q0021, batch 32 g9): `config`, the config of the cell the setup runs (its Netlist bindings are overrides on it). 1: Q0016. */
export const SETUP_SCHEMA_VERSION = 3;

const Str = z.union([z.string(), z.number()]).transform(String);

/**
 * A value that goes into a deck (batch 31 review fix 1): one SPICE number with an optional scale or unit (`10k`,
 * `4.7u`, `1Meg`, `-20`, `2.5e-3`) or a brace expression of names, numbers and operators (`{2*VDD}`). Nothing that
 * could start another line or command (no line breaks, `;`, quotes, backquotes): setup.json may be agent-written,
 * and its values land in `.param` lines and the `.control` block.
 */
export const SPICE_VALUE_RE = /^(?:[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?[a-zA-Zµ]{0,6}|\{[\w\s.+\-*/()^,<>=!?:]{1,200}\})$/i;
export const spiceValueOk = (v: string) => SPICE_VALUE_RE.test(v.trim()) && !/[\r\n;`'"]/.test(v);
/** A name that goes into a deck: a variable (`VDD`, `r_load`) or a part's designator (`R2`, `XU1.R3`). */
export const SPICE_NAME_RE = /^[A-Za-z_][\w.]{0,59}$/;
const SpiceValue = Str.refine(spiceValueOk, { message: "must be one SPICE value: a number with an optional scale (10k, 4.7u) or a {expression}" });
const SpiceName = z.string().regex(SPICE_NAME_RE, "must be a name: letters, digits, _ and . (starting with a letter)");

/** A test: one test file (`<name>.cir`) run by an engine. */
export const SetupTest = z.object({
  name: z.string().min(1),
  enabled: z.boolean().default(true),
  /** The simulator (ngspice now; an FEA solver for Niulang later). */
  engine: z.string().default("ngspice"),
});
/** A design variable: `.param <name> = <value>` added to every point's deck (the circuit uses `{name}`). */
export const SetupVariable = z.object({ name: SpiceName, value: SpiceValue, enabled: z.boolean().default(true) });
/** A range of values: `from` to `to` in `steps` steps (so steps + 1 values; 0 steps: `from` only), linear or by decade. */
export const SetupRange = z.object({ from: SpiceValue, to: SpiceValue, steps: z.number().int().min(0).max(1000), scale: z.enum(["lin", "log"]).default("lin") });
/**
 * A swept parameter: a variable (by its name) or a part's value (by designator, `R2`, set with ngspice's `alter`),
 * over a list of values or a range.
 */
export const SetupParameter = z.object({
  name: SpiceName,
  values: z.array(SpiceValue).optional(),
  range: SetupRange.optional(),
  enabled: z.boolean().default(true),
});
/** A corner: a temperature, variable values and a model section, applied together. */
export const SetupCorner = z.object({
  name: z.string().min(1),
  enabled: z.boolean().default(true),
  /** °C; absent: the simulator's default (27). */
  temp: Str.refine((t) => /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t.trim()), { message: "must be a number of °C" }).optional(),
  /** Variable values in this corner (override the variables'). */
  vars: z.record(SpiceName, SpiceValue).default({}),
  /** A model section ("typ", "ff") for `.lib <file> <section>` lines that say `{corner}`; shown, recorded. */
  models: z.string().regex(/^[\w.-]{1,40}$/, "must be a section name").optional(),
});
/**
 * Which view each placed cell is netlisted from (Q0016; the shape a config view would have, later.md S):
 * `{ path, view }`, `path` a part path (`X1`, `/amp/X1`) or "/" for the testbench itself. Only `schematic` for now;
 * `extracted` (post-layout, later.md L) is recorded when it exists.
 */
export const SetupBinding = z.object({
  path: z.string().min(1),
  view: z.enum(["schematic", "extracted"]).default("schematic"),
  layoutRev: z.string().optional(),
  /** The cell placed there (knowledge-base-relative folder), for a testbench's device: Zhinü makes its subcircuit from this view every run. */
  cell: z.string().refine((c) => !/^([/\\~]|[A-Za-z]:)/.test(c) && !c.split(/[/\\]/).includes(".."), "a cell folder relative to the knowledge base, without ..").optional(),
});
/** A spec on an output: pass when min ≤ value ≤ max (either may be absent). SPICE numbers ("100k") are read. */
export const SetupSpec = z.object({ min: Str.optional(), max: Str.optional() });
/**
 * An output: a signal to save and plot (`kind: "signal"`, `expr` is its name, `/OUT`), or a Python expression on the
 * point's signals (`kind: "expression"`, the same helpers as computed traces, D0503) whose value is checked against
 * its spec. An expression may use earlier outputs of the same test by name.
 */
export const SetupOutput = z.object({
  test: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(["signal", "expression"]).default("expression"),
  expr: z.string().min(1),
  plot: z.boolean().default(false),
  save: z.boolean().default(true),
  spec: SetupSpec.optional(),
  unit: z.string().optional(),
});
export const SetupOptions = z.object({
  /** single: each enabled test once (variables' values, no sweep, no corners); sweeps: parameters × corners; montecarlo: later. */
  mode: z.enum(["single", "sweeps", "montecarlo"]).default("single"),
  /** Points run at once (separate ngspice jobs); absent: min(cores − 1, 3). */
  jobs: z.number().int().min(1).max(64).optional(),
  /** Which points keep out.raw: all, only failed ones, none (outputs are always kept). */
  keepWaveforms: z.enum(["all", "failed", "none"]).default("all"),
  /** Save every node and device current (D0123). */
  saveAll: z.boolean().default(false),
  /** "board": the capacitance of the layout's copper is added to the circuit (D0535, add-on parasitics); "drawn": the schematic as drawn. */
  copper: z.enum(["drawn", "board"]).default("drawn"),
});
/** The Data View sections' enable ticks (a section off is left out of a run, its rows kept). */
export const SetupSections = z.object({ variables: z.boolean().default(true), parameters: z.boolean().default(true), corners: z.boolean().default(true) });

export const SimSetup = z.object({
  // v1 reads with no config named (the cell's default config, Q0021), v1 and v2 with the copper as drawn (D0535); written as v3, which an older Zhinü refuses instead of running without the copper.
  setupSchemaVersion: z.union([z.literal(1), z.literal(2), z.literal(SETUP_SCHEMA_VERSION)]).transform((): typeof SETUP_SCHEMA_VERSION => SETUP_SCHEMA_VERSION),
  /** The cell's config this setup runs (Q0021: its view of the config view); absent: the default config. The `netlist` bindings are overrides on it. */
  config: z.string().min(1).max(80).optional(),
  tests: z.array(SetupTest).default([]),
  variables: z.array(SetupVariable).default([]),
  parameters: z.array(SetupParameter).default([]),
  corners: z.array(SetupCorner).default([]),
  netlist: z.array(SetupBinding).default([{ path: "/", view: "schematic" }]),
  outputs: z.array(SetupOutput).default([]),
  options: SetupOptions.default({ mode: "single", keepWaveforms: "all", saveAll: false, copper: "drawn" }),
  sections: SetupSections.default({ variables: true, parameters: true, corners: true }),
});
export type SimSetup = z.output<typeof SimSetup>;
export type SimSetupInput = z.input<typeof SimSetup>;
export type SetupTest = z.output<typeof SetupTest>;
export type SetupVariable = z.output<typeof SetupVariable>;
export type SetupParameter = z.output<typeof SetupParameter>;
export type SetupCorner = z.output<typeof SetupCorner>;
export type SetupOutput = z.output<typeof SetupOutput>;
export type SetupBinding = z.output<typeof SetupBinding>;
export type SetupSpec = z.output<typeof SetupSpec>;

/** An empty setup, or one listing these tests (each enabled). */
export const emptySetup = (tests: string[] = []): SimSetup => SimSetup.parse({ setupSchemaVersion: SETUP_SCHEMA_VERSION, tests: tests.map((name) => ({ name })) });

/** Read setup.json text (throws with the reason when it isn't one). */
export function readSetup(text: string): SimSetup {
  const raw = JSON.parse(text) as unknown;
  const r = SimSetup.safeParse(raw);
  if (!r.success) throw new Error(`setup.json: ${r.error.issues.map((i) => `${i.path.join(".") || "(top)"} ${i.message}`).join("; ")}`);
  return r.data;
}

/** setup.json text: stable key order, defaults kept (people read it). */
export const setupText = (s: SimSetup) => `${JSON.stringify(SimSetup.parse(s), null, 2)}\n`;

/** Problems a setup has that a run would trip on (names that repeat, outputs of tests that aren't there…), in words. */
export function setupProblems(s: SimSetup, testFiles?: readonly string[]): string[] {
  const out: string[] = [];
  const dup = (what: string, names: string[]) => {
    const seen = new Set<string>();
    for (const n of names) {
      if (seen.has(n)) out.push(`${what} ${n} is there twice`);
      seen.add(n);
    }
  };
  dup("Test", s.tests.map((t) => t.name));
  dup("Variable", s.variables.map((v) => v.name));
  dup("Parameter", s.parameters.map((p) => p.name));
  dup("Corner", s.corners.map((c) => c.name));
  dup("Output", s.outputs.map((o) => `${o.test}/${o.name}`));
  for (const t of s.tests) {
    if (!testNameOk(t.name)) out.push(`"${t.name}" can't be a test name`);
    if (testFiles && !testFiles.includes(t.name)) out.push(`Test ${t.name} has no file ${t.name}.cir`);
  }
  for (const o of s.outputs) if (!s.tests.some((t) => t.name === o.test)) out.push(`Output ${o.name} is for test ${o.test}, which isn't in the setup`);
  for (const p of s.parameters) {
    if (!p.values?.length && !p.range) out.push(`Parameter ${p.name} has no values`);
    else {
      try {
        parameterValues(p);
      } catch (e) {
        out.push((e as Error).message);
      }
    }
  }
  for (const o of s.outputs) for (const k of ["min", "max"] as const) if (o.spec?.[k] !== undefined && !Number.isFinite(spiceToNumber(o.spec[k]!))) out.push(`Output ${o.name}: its spec's ${k} "${o.spec[k]}" isn't a number`);
  if (s.options.mode === "montecarlo") out.push("Monte Carlo isn't built yet: use Single run or Sweeps and corners");
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Editing the setup (sim.setup.edit's operations, pure)

export type SetupOp =
  | { op: "test.set"; test: z.input<typeof SetupTest> }
  | { op: "test.remove"; name: string }
  | { op: "variable.set"; variable: z.input<typeof SetupVariable> }
  | { op: "variable.remove"; name: string }
  | { op: "parameter.set"; parameter: z.input<typeof SetupParameter> }
  | { op: "parameter.remove"; name: string }
  | { op: "corner.set"; corner: z.input<typeof SetupCorner> }
  | { op: "corner.remove"; name: string }
  | { op: "output.set"; output: z.input<typeof SetupOutput> }
  | { op: "output.remove"; test: string; name: string }
  | { op: "config.set"; config: string | null }
  | { op: "binding.set"; binding: z.input<typeof SetupBinding> }
  | { op: "binding.remove"; path: string }
  | { op: "options.set"; options: Partial<z.input<typeof SetupOptions>> }
  | { op: "sections.set"; sections: Partial<z.input<typeof SetupSections>> }
  /** Move a row of a list up or down (the person's order is the table's). */
  | { op: "move"; list: "tests" | "variables" | "parameters" | "corners" | "outputs"; from: number; to: number };

const upsert = <T>(list: T[], item: T, same: (x: T) => boolean): T[] => {
  const i = list.findIndex(same);
  if (i < 0) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
};

/** Apply operations to a setup (a new setup; throws on an operation it can't do, naming it). */
export function applySetupOps(setup: SimSetup, ops: readonly SetupOp[]): SimSetup {
  let s: SimSetup = SimSetup.parse(setup);
  for (const o of ops) {
    switch (o.op) {
      case "test.set": {
        const t = SetupTest.parse(o.test);
        if (!testNameOk(t.name)) throw new Error(`"${t.name}" can't be a test name: letters, digits, - _ . (not ${RESERVED_SIM_NAMES.join(", ")})`);
        s = { ...s, tests: upsert(s.tests, t, (x) => x.name === t.name) };
        break;
      }
      case "test.remove":
        s = { ...s, tests: s.tests.filter((x) => x.name !== o.name), outputs: s.outputs.filter((x) => x.test !== o.name) };
        break;
      case "variable.set": {
        const v = SetupVariable.parse(o.variable);
        s = { ...s, variables: upsert(s.variables, v, (x) => x.name === v.name) };
        break;
      }
      case "variable.remove":
        s = { ...s, variables: s.variables.filter((x) => x.name !== o.name) };
        break;
      case "parameter.set": {
        const p = SetupParameter.parse(o.parameter);
        parameterValues(p);
        s = { ...s, parameters: upsert(s.parameters, p, (x) => x.name === p.name) };
        break;
      }
      case "parameter.remove":
        s = { ...s, parameters: s.parameters.filter((x) => x.name !== o.name) };
        break;
      case "corner.set": {
        const c = SetupCorner.parse(o.corner);
        s = { ...s, corners: upsert(s.corners, c, (x) => x.name === c.name) };
        break;
      }
      case "corner.remove":
        s = { ...s, corners: s.corners.filter((x) => x.name !== o.name) };
        break;
      case "output.set": {
        const out = SetupOutput.parse(o.output);
        s = { ...s, outputs: upsert(s.outputs, out, (x) => x.test === out.test && x.name === out.name) };
        break;
      }
      case "output.remove":
        s = { ...s, outputs: s.outputs.filter((x) => !(x.test === o.test && x.name === o.name)) };
        break;
      case "config.set": {
        const { config: _c, ...rest } = s;
        s = o.config?.trim() ? { ...rest, config: o.config.trim().slice(0, 80) } : rest;
        break;
      }
      case "binding.set": {
        const b = SetupBinding.parse(o.binding);
        if (b.view !== "schematic") throw new Error(`${b.path}: only the schematic can be netlisted for now (extracting from the layout isn't built yet)`);
        s = { ...s, netlist: upsert(s.netlist, b, (x) => x.path === b.path) };
        break;
      }
      case "binding.remove":
        s = { ...s, netlist: s.netlist.filter((x) => x.path !== o.path) };
        break;
      case "options.set":
        s = { ...s, options: SetupOptions.parse({ ...s.options, ...o.options }) };
        break;
      case "sections.set":
        s = { ...s, sections: SetupSections.parse({ ...s.sections, ...o.sections }) };
        break;
      case "move": {
        const list = (s[o.list] as unknown[]).slice();
        if (o.from < 0 || o.from >= list.length || o.to < 0 || o.to >= list.length) throw new Error(`move: no row ${o.from} or ${o.to} in ${o.list}`);
        const [x] = list.splice(o.from, 1);
        list.splice(o.to, 0, x);
        s = { ...s, [o.list]: list } as SimSetup;
        break;
      }
      default:
        throw new Error(`Unknown setup operation ${(o as { op: string }).op}`);
    }
  }
  return SimSetup.parse(s);
}

/** A setup change in words, for history lines ("RL: 10k, 100k, 1M"; "corner Hot removed"). */
export function describeSetupOps(ops: readonly SetupOp[]): string {
  return ops.map((o) => {
    switch (o.op) {
      case "test.set": return `test ${o.test.name}${o.test.enabled === false ? " (off)" : ""}`;
      case "test.remove": return `test ${o.name} removed`;
      case "variable.set": return `${o.variable.name} = ${o.variable.value}`;
      case "variable.remove": return `variable ${o.name} removed`;
      case "parameter.set": return `${o.parameter.name}: ${o.parameter.values?.join(", ") ?? (o.parameter.range ? `${o.parameter.range.from} to ${o.parameter.range.to}, ${o.parameter.range.steps} steps` : "")}`;
      case "parameter.remove": return `parameter ${o.name} removed`;
      case "corner.set": return `corner ${o.corner.name}`;
      case "corner.remove": return `corner ${o.name} removed`;
      case "output.set": return `output ${o.output.test}/${o.output.name}`;
      case "output.remove": return `output ${o.test}/${o.name} removed`;
      case "config.set": return o.config?.trim() ? `config ${o.config.trim()}` : "the default config";
      case "binding.set": return `${o.binding.path} from ${o.binding.view ?? "schematic"}`;
      case "binding.remove": return `binding ${o.path} removed`;
      case "options.set": return `options ${Object.entries(o.options).map(([k, v]) => `${k} ${String(v)}`).join(", ")}`;
      case "sections.set": return `sections ${Object.entries(o.sections).map(([k, v]) => `${k} ${v ? "on" : "off"}`).join(", ")}`;
      case "move": return `${o.list} reordered`;
    }
    return "setup changed";
  }).join("; ");
}

// ---------------------------------------------------------------------------------------------------------------------
// Points

/** A parameter's values as written (a list, or a range expanded; at most 1000). */
export function parameterValues(p: Pick<SetupParameter, "name" | "values" | "range">): string[] {
  if (p.values?.length) return p.values.map(String);
  const r = p.range;
  if (!r) throw new Error(`Parameter ${p.name} has no values`);
  const a = spiceToNumber(String(r.from)), b = spiceToNumber(String(r.to));
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error(`Parameter ${p.name}: ${r.from} to ${r.to} isn't a range of numbers`);
  if (r.steps === 0) return [String(r.from)];
  const scale = r.scale ?? "lin";
  if (scale === "log" && (a <= 0 || b <= 0)) throw new Error(`Parameter ${p.name}: a log range needs positive ends`);
  const out: string[] = [];
  for (let i = 0; i <= r.steps; i++) {
    const t = i / r.steps;
    const v = scale === "log" ? a * (b / a) ** t : a + (b - a) * t;
    out.push(spiceNumber(Number(v.toPrecision(6))));
  }
  return out;
}

/** One point of a run: the values it sets and its corner. */
export interface SimPoint {
  /** 1-based. */
  n: number;
  /** Parameter values (by parameter name) and the variables' values after the corner's. */
  values: Record<string, string>;
  /** The corner's name, when corners are on. */
  corner?: string;
  temp?: string;
  models?: string;
}

/**
 * The points a setup runs, in order: the sweep's values (every combination, the first parameter slowest) within each
 * corner. Single run mode: one point (the variables' values). Throws on Monte Carlo (not built) or a run of more than
 * `max` points (default 10 000).
 */
export function setupPoints(s: SimSetup, max = 10_000): SimPoint[] {
  if (s.options.mode === "montecarlo") throw new Error("Monte Carlo isn't built yet: use Single run or Sweeps and corners");
  const vars: Record<string, string> = {};
  if (s.sections.variables) for (const v of s.variables) if (v.enabled) vars[v.name] = String(v.value);
  if (s.options.mode === "single") return [{ n: 1, values: { ...vars } }];
  const params = s.sections.parameters ? s.parameters.filter((p) => p.enabled) : [];
  const corners = s.sections.corners ? s.corners.filter((c) => c.enabled) : [];
  let combos: Record<string, string>[] = [{}];
  for (const p of params) {
    const vals = parameterValues(p);
    combos = combos.flatMap((c) => vals.map((v) => ({ ...c, [p.name]: v })));
    if (combos.length * Math.max(1, corners.length) > max) throw new Error(`That's more than ${max} points: fewer values, or fewer corners`);
  }
  const out: SimPoint[] = [];
  for (const c of corners.length ? corners : [undefined]) {
    for (const combo of combos) {
      out.push({
        n: out.length + 1,
        values: { ...vars, ...(c ? Object.fromEntries(Object.entries(c.vars).map(([k, v]) => [k, String(v)])) : {}), ...combo },
        ...(c ? { corner: c.name } : {}),
        ...(c?.temp !== undefined ? { temp: String(c.temp) } : {}),
        ...(c?.models ? { models: c.models } : {}),
      });
    }
  }
  return out;
}

/** "3 RL × 2 C3 × 3 corners = 18 points" (the Data View's line). */
export function describePoints(s: SimSetup): string {
  try {
    const pts = setupPoints(s);
    if (s.options.mode === "single") return "One point: the variables' values, no sweep";
    const parts = (s.sections.parameters ? s.parameters.filter((p) => p.enabled) : []).map((p) => `${parameterValues(p).length} ${p.name}`);
    const nc = s.sections.corners ? s.corners.filter((c) => c.enabled).length : 0;
    if (nc) parts.push(`${nc} corner${nc === 1 ? "" : "s"}`);
    const tests = s.tests.filter((t) => t.enabled).length;
    return `${parts.join(" × ") || "1"} = ${pts.length} point${pts.length === 1 ? "" : "s"}${tests > 1 ? `, ${tests} tests each` : ""}`;
  } catch (e) {
    return (e as Error).message;
  }
}

/**
 * Which point values are variables (`.param`) and which are parts' values (`alter`): a setup variable's name is a
 * variable; otherwise a name the circuit has as a part (`isPart`, from the netlist; default: a designator shape like
 * R2) is a part; anything else is a `.param`.
 */
export function pointSettings(point: SimPoint, s: SimSetup, isPart: (name: string) => boolean = (n) => /^[A-Za-z]+\d/.test(n)): { params: [string, string][]; alters: [string, string][] } {
  const varNames = new Set(s.variables.map((v) => v.name));
  const params: [string, string][] = [], alters: [string, string][] = [];
  for (const [k, v] of Object.entries(point.values)) {
    if (!varNames.has(k) && isPart(k)) alters.push([k, v]);
    else params.push([k, v]);
  }
  return { params, alters };
}

// ---------------------------------------------------------------------------------------------------------------------
// run.json v2 and results.jsonl

export const RUN_V2_SCHEMA_VERSION = 2;

/** A cell a run used, as it was: its folder, id and history position (what "what changed since" compares with). */
export const RunCell = z.object({
  /** testbench: the cell whose simulation view ran; placed: a cell it places (the device under test). */
  role: z.enum(["testbench", "placed"]),
  /** Knowledge-base-relative folder. */
  path: z.string(),
  id: z.string().optional(),
  /** The last history entry's time when it ran (the cell's revision), and the schematic's hash. */
  historyAt: z.string().optional(),
  hash: z.string().optional(),
  /** Where its netlist came from: schematic, or extracted from a layout revision (later.md L). */
  source: z.enum(["schematic", "extracted"]).default("schematic"),
  layoutRev: z.string().optional(),
});
export type RunCell = z.output<typeof RunCell>;

export const RunState = z.enum(["running", "done", "stopped", "failed", "interrupted"]);
export type RunState = z.output<typeof RunState>;

/** run.json of a run folder (format 2, Q0016). Format 1 (D0124) was one test's record; the migration makes 2 of it. */
export const RunRecordV2 = z.looseObject({
  runSchemaVersion: z.literal(RUN_V2_SCHEMA_VERSION),
  kind: z.enum(["run", "scratch"]).default("run"),
  at: z.string(),
  by: z.string(),
  actor: z.record(z.string(), z.unknown()).optional(),
  why: z.string().optional(),
  /** The person's name for it ("open loop"), shown in the History picker and the Plot's Open… list. */
  name: z.string().optional(),
  state: RunState,
  mode: z.enum(["single", "sweeps", "montecarlo", "scratch"]).default("single"),
  tests: z.array(z.string()),
  points: z.number().int().min(0),
  pointsDone: z.number().int().min(0).default(0),
  /** Points with a failed test or a failed spec. */
  failed: z.number().int().min(0).default(0),
  jobs: z.number().int().min(1).optional(),
  simulator: z.string().optional(),
  finishedAt: z.string().optional(),
  /** Every cell it used: revision and netlist source. */
  cells: z.array(RunCell).default([]),
  netlist: z.array(SetupBinding).default([]),
  /** The cell's config it ran (Q0021; absent: As drawn, or a run from before configs). */
  config: z.string().optional(),
  /** Runs started together by the Simulation window's Also run (BOM & configs, Qixi Q0022): one per config, side by side in Results. Additive. */
  group: z.string().optional(),
  /**
   * What filled the bench's slot (Qixi Q0045, batch 38 b10): the slot's designators, the part's cell (id, folder,
   * revision), how it may fill it (named in `tests:` or matching `fits:`), and the model it ran with (an entry of the
   * part, or its schematic as a subcircuit). Absent: the bench as drawn. Additive (runs before kbSchemaVersion 21 have none).
   */
  slot: z.looseObject({
    refs: z.array(z.string()),
    cell: z.string(),
    path: z.string(),
    how: z.enum(["tests", "fits", "asked"]),
    model: z.string(),
    historyAt: z.string().optional(),
    hash: z.string().optional(),
    /** The bench (when the run is saved in a project, away from a library bench: Ben, "the run is saved in the project"). */
    bench: z.object({ id: z.string(), path: z.string() }).optional(),
  }).optional(),
  /** The limit watcher (D0599, additive): how it ran, and its report over all points so far. */
  limitMode: LimitMode.optional(),
  limits: LimitReport.optional(),
  /** fnv1a64 of circuit.cir as it ran, and of setup.json and each test file (out of date when one changed). */
  circuitHash: z.string().optional(),
  setupHash: z.string().optional(),
  testHashes: z.record(z.string(), z.string()).default({}),
  /** Net → SPICE node, to name the vectors of each point's out.raw. */
  nodes: z.record(z.string(), z.string()).default({}),
  standIns: z.array(z.object({ ref: z.string(), standIn: z.string(), summary: z.string(), auto: z.boolean().default(false) })).default([]),
  ties: z.array(z.record(z.string(), z.unknown())).default([]),
  leftOut: z.array(z.object({ ref: z.string(), why: z.string() })).default([]),
  /**
   * What every part used (Qixi Q0020, model-entries.ts `PartModelUse`): its model entry (cell, entry id, hash), its
   * KiCad fields, a stand-in (a fallback, and why), or why it was left out. Optional: runs before batch 32 have none.
   */
  partModels: z.array(z.looseObject({ ref: z.string(), source: z.string() })).optional(),
  /** D0510: the bridges Zhinü put between digital pins and analog nets (xspice.ts `BridgeUse`, with the facts each used). Optional, additive. */
  bridges: z.array(z.record(z.string(), z.unknown())).optional(),
  /** D0510: the deck's digital nodes and their names (written to digital.vcd after a transient). Optional, additive. */
  digital: z.array(z.object({ node: z.string(), name: z.string() })).optional(),
  warnings: z.array(z.string()).default([]),
  /** Set when the whole run couldn't start or went wrong (a point's error is in its results line). */
  error: z.string().optional(),
  /** The process running it (resume knows a crashed run by its pid being gone). */
  pid: z.number().optional(),
  /** Re-evaluate with the current outputs (not the run's own): when, and the outputs used (the frozen setup.json stays as it ran). */
  reevaluated: z.object({ at: z.string(), outputs: z.array(SetupOutput) }).optional(),
  /** Made by the kbSchemaVersion 8 migration from a format-1 run (its old run.json kept beside the point as run-v1.json). */
  migrated: z.string().optional(),
});
export type RunRecordV2 = z.output<typeof RunRecordV2>;

/** One test of one point, as it ran. */
export const PointTest = z.object({
  state: z.enum(["done", "failed", "stopped"]),
  error: z.string().optional(),
  analyses: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
  /** Files in the point's test folder. */
  files: z.array(z.string()).default([]),
  /** The operating point, when the test had one: net → V, element → A. */
  op: z.object({ voltages: z.record(z.string(), z.number()), currents: z.record(z.string(), z.number()) }).optional(),
  /** Seconds the job took. */
  seconds: z.number().optional(),
  /** Datasheet limits this point went over, and where its results stop because of one (D0599). Additive; run.json has what was checked. */
  limits: LimitPoint.optional(),
});
export type PointTest = z.output<typeof PointTest>;

/** An output's value at a point: a number (or null: no value), or the reason it has none; pass against its spec. */
export const OutputValue = z.object({ value: z.number().nullable().optional(), error: z.string().optional(), pass: z.boolean().optional() });
export type OutputValue = z.output<typeof OutputValue>;

/** A line of results.jsonl: one point. */
export const ResultLine = z.looseObject({
  point: z.number().int().min(1),
  /** Its folder under points/ ("07"). */
  dir: z.string(),
  values: z.record(z.string(), z.string()).default({}),
  corner: z.string().optional(),
  temp: z.string().optional(),
  tests: z.record(z.string(), PointTest).default({}),
  /** By `<test>/<name>`. */
  outputs: z.record(z.string(), OutputValue).default({}),
  /** Every test done and every spec met (absent: no spec to meet). */
  pass: z.boolean().optional(),
  at: z.string(),
  /** When Re-evaluate last recomputed its outputs. */
  evaluatedAt: z.string().optional(),
});
export type ResultLine = z.output<typeof ResultLine>;

/** results.jsonl text → its lines, by point (a later line for a point replaces an earlier one; bad lines skipped). */
export function readResults(text: string): ResultLine[] {
  const by = new Map<number, ResultLine>();
  for (const l of text.split("\n")) {
    if (!l.trim()) continue;
    try {
      const r = ResultLine.safeParse(JSON.parse(l));
      if (r.success) by.set(r.data.point, r.data);
    } catch {
      /* a line cut short by a crash: that point runs again */
    }
  }
  return [...by.values()].sort((a, b) => a.point - b.point);
}
export const resultLineText = (r: ResultLine) => `${JSON.stringify(r)}\n`;
export const resultsText = (rs: readonly ResultLine[]) => rs.map(resultLineText).join("");

/** Read run.json text: format 2 as it is, or undefined (format 1 is the migration's to read). */
export function readRunRecord(text: string): RunRecordV2 | undefined {
  try {
    const r = RunRecordV2.safeParse(JSON.parse(text));
    return r.success ? r.data : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a value meets a spec (undefined: no spec, or no value to check). */
export function specPass(spec: SetupSpec | undefined, value: number | null | undefined): boolean | undefined {
  if (!spec || (spec.min === undefined && spec.max === undefined)) return undefined;
  if (value === null || value === undefined || !Number.isFinite(value)) return false;
  const lo = spec.min === undefined ? -Infinity : spiceToNumber(String(spec.min));
  const hi = spec.max === undefined ? Infinity : spiceToNumber(String(spec.max));
  return value >= lo && value <= hi;
}

/** A spec in words: "19.5 to 20.5", "> 100k", "< 1". */
export function describeSpec(spec: SetupSpec | undefined): string {
  if (!spec) return "";
  if (spec.min !== undefined && spec.max !== undefined) return `${spec.min} to ${spec.max}`;
  if (spec.min !== undefined) return `> ${spec.min}`;
  if (spec.max !== undefined) return `< ${spec.max}`;
  return "";
}

/** A point's pass: every test done and every output with a spec passing (undefined when nothing was checked and nothing failed). */
export function pointPass(r: Pick<ResultLine, "tests" | "outputs">): boolean | undefined {
  if (Object.values(r.tests).some((t) => t.state !== "done")) return false;
  const checked = Object.values(r.outputs).filter((o) => o.pass !== undefined);
  if (!checked.length) return undefined;
  return checked.every((o) => o.pass);
}

/** The Results table: per output, per corner (or "all" without corners), the worst, min and max over the points. */
export interface ResultsCell {
  /** The point whose value is the worst (fails, or is nearest a spec limit; without a spec, the last). */
  worst?: { point: number; value: number | null | undefined; pass?: boolean };
  min?: number;
  max?: number;
  points: number;
  failed: number;
}
export interface ResultsTable {
  corners: string[];
  rows: { output: string; test: string; name: string; spec: string; unit?: string; cells: Record<string, ResultsCell>; min?: number; max?: number; failed: number }[];
  points: number;
  pass: number;
  fail: number;
}

/** Build the Results table from a run's setup (as it ran) and its results lines. */
export function resultsTable(setup: SimSetup, lines: readonly ResultLine[]): ResultsTable {
  const corners = [...new Set(lines.map((l) => l.corner ?? ""))];
  const rows: ResultsTable["rows"] = [];
  for (const o of setup.outputs.filter((x) => x.kind === "expression")) {
    const key = `${o.test}/${o.name}`;
    const cells: Record<string, ResultsCell> = {};
    let rmin: number | undefined, rmax: number | undefined, rfail = 0;
    for (const c of corners) {
      const cell: ResultsCell = { points: 0, failed: 0 };
      let bestMargin = Infinity;
      for (const l of lines.filter((x) => (x.corner ?? "") === c)) {
        const v = l.outputs[key];
        if (!v) continue;
        cell.points++;
        if (v.pass === false) cell.failed++;
        const val = v.value;
        if (typeof val === "number" && Number.isFinite(val)) {
          cell.min = cell.min === undefined ? val : Math.min(cell.min, val);
          cell.max = cell.max === undefined ? val : Math.max(cell.max, val);
        }
        const lo = o.spec?.min !== undefined ? spiceToNumber(String(o.spec.min)) : undefined;
        const hi = o.spec?.max !== undefined ? spiceToNumber(String(o.spec.max)) : undefined;
        const margin = typeof val !== "number" || !Number.isFinite(val) ? -Infinity : Math.min(lo === undefined ? Infinity : val - lo, hi === undefined ? Infinity : hi - val);
        if (margin <= bestMargin) {
          bestMargin = margin;
          cell.worst = { point: l.point, value: val, ...(v.pass !== undefined ? { pass: v.pass } : {}) };
        }
      }
      cells[c] = cell;
      if (cell.min !== undefined) rmin = rmin === undefined ? cell.min : Math.min(rmin, cell.min);
      if (cell.max !== undefined) rmax = rmax === undefined ? cell.max : Math.max(rmax, cell.max);
      rfail += cell.failed;
    }
    rows.push({ output: key, test: o.test, name: o.name, spec: describeSpec(o.spec), ...(o.unit ? { unit: o.unit } : {}), cells, ...(rmin !== undefined ? { min: rmin } : {}), ...(rmax !== undefined ? { max: rmax } : {}), failed: rfail });
  }
  const pass = lines.filter((l) => l.pass !== false).length;
  return { corners, rows, points: lines.length, pass, fail: lines.length - pass };
}

/** A run in words, as the History picker and the Plot's Open… list show it: "ac + tran · 01:40 · 18 points", with its name first. */
export function describeRun(r: Pick<RunRecordV2, "tests" | "at" | "points" | "name" | "state" | "kind">, cellName?: string): string {
  const time = r.at.slice(11, 16);
  const bits = [r.kind === "scratch" ? "scratch" : r.tests.join(" + ") || "run", time, r.points > 1 ? `${r.points} points` : cellName ?? ""].filter(Boolean);
  if (r.points > 1 && cellName) bits.push(cellName);
  const s = bits.join(" · ");
  const state = r.state === "done" ? "" : ` (${r.state})`;
  return `${r.name ? `${r.name} · ` : ""}${s}${state}`;
}

/** The default "Jobs at once": min(cores − 1, 3), at least 1. */
export const defaultJobs = (cores: number) => Math.max(1, Math.min(cores - 1, 3));

// ---------------------------------------------------------------------------------------------------------------------
// The simulation view's history (history/YYYY-MM.jsonl): edits to the setup and the test files.

export interface SimHistoryLine {
  at: string;
  by: string;
  /** "setup" (sim.setup.*), "test" (a test file written, renamed, removed), "restore" (a run's setup put back). */
  what: "setup" | "test" | "restore";
  why?: string;
  /** In words ("RL: 10k, 100k, 1M"). */
  change: string;
  /** The setup.json text before (setup and restore lines), for sim.setup.undo. */
  before?: string;
  /** The hash of setup.json after. */
  after?: string;
  /** The run a restore came from. */
  run?: string;
}
export const simHistoryFile = (at: string) => `history/${at.slice(0, 7)}.jsonl`;
