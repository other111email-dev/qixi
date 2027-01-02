/**
 * Session methods for simulation (D0098), merged into protocol.ts `Methods`.
 * The server host runs ngspice; the netlist is built in portable code.
 */
import type { LimitMode } from "./limit-report.ts";
import type { Element } from "./debug-sim.ts";
import type { SimRisk } from "./sim-files.ts";
import type { FirmwareChip, FirmwareRun } from "./firmware.ts";
import type { VerilogPinMatch } from "./verilog.ts";
import type { SimAnalysisInput, SimRun } from "./sim.ts";
import type { RunRecord, SimForm } from "./sim-files.ts";
import type { ResultLine, ResultsTable, RunRecordV2, SetupOp, SimHistoryLine, SimSetup, SimSetupInput } from "./sim-setup.ts";
import type { SimModelDoc, SimModelWrite, SimValidation } from "./sim-models.ts";
import type { MissingModel, SpiceElement, SpiceNetlist } from "./spice.ts";
import type { ModelEntrySummary } from "./model-entries.ts";

/** Is OpenVAF there (Verilog-A models, D0122), and how to install it if not. */
export interface OpenvafStatus {
  available: boolean;
  version?: string;
  path?: string;
  install?: string;
}

/** A model in the library (D0122), as the session reports it. */
export interface SimModelInfo {
  doc: SimModelDoc;
  text: string;
  /** Sidecar and model file, relative to the workspace. */
  path: string;
  file: string;
  /** Q0020: the cell's folder of an entry of a cell's model view; a link's linked sidecar. */
  cellDir?: string;
  linked?: string;
  /** In words: "checks pass, default, unverified". */
  status: string;
  checksPass: boolean;
  /** The part's default and its checks pass: designs use it for parts with no Sim.* fields. */
  usable: boolean;
  verification: "unverified" | "acknowledged" | "verified" | "disputed";
}

/** Is ngspice there, and how to install it if not. */
export interface SimStatus {
  available: boolean;
  version?: string;
  via?: "program" | "shared library";
  path?: string;
  install?: string;
  /** OpenVAF, for Verilog-A models (D0122). */
  openvaf?: OpenvafStatus;
  /** Linux: whether simulations run in the sandbox (Q0095); `why` when they don't. `needed`: a server, which then runs none. */
  box?: { works: boolean; needed: boolean; why?: string };
}

/** Why nothing can be simulated here: ngspice isn't there, or a server's sandbox doesn't work (Q0095). */
export const simulationsOff = (s: SimStatus): string => (s.box?.needed && !s.box.works ? (s.install ?? "Simulations are off on this server") : `ngspice isn't installed on this computer. ${s.install ?? ""}`.trim());

/** A model checked against the symbols of the open cell's parts that use it (g2). */
export interface SimModelPinCheck {
  /** The parts that would use it (by part number, alias or pick). */
  refs: string[];
  checks: SpiceNetlist["pinChecks"];
  /** In words: what was checked and what was found. */
  text: string;
}

export interface SimNetlistInfo {
  text: string;
  hash: string;
  designHash: string;
  /** Where it was written (exports/spice/), when asked to write it. */
  file?: string;
  elements: Pick<SpiceElement, "ref" | "unit" | "name" | "source" | "model" | "symbolId" | "library" | "pins">[];
  missing: MissingModel[];
  disabled: string[];
  warnings: string[];
  /** Analyses written on the sheets (".tran 1u 10m"). */
  sheetAnalyses: string[];
  /** Parts with no electrical role, left out quietly (D0124). */
  inert: string[];
  /** Nodes with no DC path to ground that Zhinü ties for the simulation (D0124). */
  ties: SpiceNetlist["ties"];
  /** Voltage-source loops ngspice can't solve, in words (D0124). */
  loops: SpiceNetlist["loops"];
  /** Per part: model ports with no pin, wired pins no port uses, ports matched only by position (g2; their text is in `warnings` too). Additive. */
  pinChecks?: SpiceNetlist["pinChecks"];
  /** What every part uses (Qixi Q0020): its model entry, KiCad fields, a stand-in, or why it is left out. Additive. */
  partModels?: SpiceNetlist["partModels"];
  /** D0510: bridges between digital pins and analog nets, and the digital nodes. Additive. */
  bridges?: SpiceNetlist["bridges"];
  digital?: SpiceNetlist["digital"];
}

/** A run folder (D0124), as the session lists it. */
export interface SimRunInfo {
  sim: string;
  /** sims/<sim>/runs/<time>, relative to the design folder. */
  dir: string;
  at: string;
  by: string;
  analyses: string[];
  error?: string;
  /** The circuit or the sim file changed since. */
  outOfDate: boolean;
  files: string[];
  standIns: RunRecord["standIns"];
  ties: RunRecord["ties"];
  migrated?: boolean;
}

/** A sim file (D0124), as the session lists it. */
export interface SimFileInfo {
  name: string;
  /** sims/<name>.cir, relative to the design folder. */
  path: string;
  text: string;
  hash: string;
  form: SimForm;
  author: "human" | "agent";
  /** .control lines that reach outside the run (shell, other files). */
  risks: SimRisk[];
  /** An agent wrote risky lines and no person approved this text. On a server whose sandbox works, scripts a person wrote there don't need it (Q0095). */
  needsApproval: boolean;
  latest?: SimRunInfo;
}

/** Firmware on a part (D0526), for its card. */
export interface SimPartFirmware {
  chip?: FirmwareChip;
  /** "Arduino Uno (ATmega328P, 16 MHz)". */
  label: string;
  file?: string;
  hash?: string;
  /** Bytes of flash it fills. */
  bytes?: number;
  /** Why the file set can't run. */
  error?: string;
  /** The cell's .hex files. */
  files: string[];
  /** What the simulation leaves out, in words. */
  limits: string[];
  /** Longest simulation with firmware, ms. */
  maxMs: number;
}

/** Whether Verilog can run on this computer (D0527). */
export interface VerilogTool {
  available: boolean;
  /** "Icarus Verilog 13.0". */
  version?: string;
  /** Why not, with what to do. */
  why?: string;
  /** The simulation can write only in its run's folder and has no network. */
  contained?: boolean;
}
/** Something wrong in a part's Verilog; with `file` and `line` when it is about a place in it. */
export interface VerilogProblem {
  file?: string;
  line?: number;
  text: string;
  warning?: boolean;
}
/** A part's Verilog (D0527), for its card and the tools. */
export interface SimPartVerilog {
  /** The part's file, absent when it has none. */
  file?: string;
  module?: string;
  /** Every module of the file. */
  modules?: string[];
  /** What a person's yes is for: a hash of these files, all that the part's Verilog is made of. */
  hash?: string;
  sources?: { name: string; text: string; /** Of the file as it is, for `baseHashes`. */ hash?: string }[];
  /** A person's yes to this content on this computer. */
  approved?: { by: string; at: string };
  /** Each bit of the module's ports and its pin. */
  ports?: VerilogPinMatch[];
  /** The part's pins, to choose from. */
  pins?: { number: string; name: string }[];
  /** Why it can't be used as it is. */
  error?: string;
  /** The cell's Verilog files. */
  files: string[];
  tool: VerilogTool;
  limits: string[];
}

/** A part's simulation model (D0124), for its info card. */
export interface SimPartInfo {
  ref: string;
  symbol: string;
  /** "stand-in", "library", "fields", "inferred", or "none" (left out), "inert" (no electrical role), "disabled". */
  source: SpiceElement["source"] | "none" | "inert" | "disabled";
  model?: string;
  why?: string;
  /** The exact SPICE it contributes: element lines and the definitions they need. */
  lines: string[];
  defs: string[];
  standIn?: { id: string; label: string; description: string; params: { name: string; value: string; unit?: string; description: string }[]; note?: string; auto: boolean };
  /** An Arduino Uno or ATmega328P (D0526): the .hex it runs, and what it could. */
  firmware?: SimPartFirmware;
  /** Its Verilog (D0527): given when the part has some, or the cell does. */
  verilog?: SimPartVerilog;
  /** KiCad's own Sim.* fields on the part. */
  simFields: Record<string, string>;
  options: { standIns: { id: string; label: string; suggested: boolean }[]; library: { id: string; mpn: string; status: string; usable: boolean; picked: boolean }[] };
}

/** A run folder of the simulation view (Q0016), as the session lists it (the History picker, the Plot's Open… list). */
export interface SimRunSummary {
  /** runs/<time> or scratch/<time>, relative to the simulation view. */
  dir: string;
  /** Knowledge-base-relative folder of the run (for Files and the Plot), when the cell is in the knowledge base. */
  path?: string;
  /** In words: "open loop · ac + tran · 01:40 · 18 points". */
  label: string;
  record: RunRecordV2;
  /** Point folders' out.raw files, relative to the simulation view, in point order (each test's). */
  raws: { point: number; test: string; path: string }[];
  /** A cell it used changed since (its revision, the setup or a test file). */
  outOfDate: boolean;
  /** Points done / passed / failed so far. */
  pass: number;
  fail: number;
}

/** A change to a cell since a run, in words, from the cell's history (Q0016 "what changed since"). */
export interface SimRunChange {
  cell: string;
  role: "testbench" | "placed" | "setup" | "test";
  at?: string;
  by?: string;
  /** "C3 10p → 22p", "R5 removed", "setup: RL: 10k, 100k, 1M". */
  change: string;
}

/** A bench that fits a cell (Qixi Q0045): how (named in `tests:` or matching `fits:`), its slot, and that cell's runs on it. */
export interface TestbenchListing {
  id: string;
  path: string;
  title?: string;
  how?: "tests" | "fits";
  slot?: string[];
  tests?: string[];
  fits?: string;
  /** Runs of this bench with the cell in its slot (also those saved in projects), newest first. */
  results?: { path: string; at: string; name?: string; state: string; points: number; failed: number; model?: string }[];
}

/** Session methods of the simulation view (Q0016, batch 31 f7): the current setup, runs of it, testbenches. */
export interface SimSetupMethods {
  /** The open cell's current setup (views/simulation/setup.json; an empty one listing its test files when there is none), its problems and the last history lines. */
  "sim.setup.get": { params: Record<string, never>; result: { setup: SimSetup; exists: boolean; hash: string; problems: string[]; points: string; tests: string[]; history: SimHistoryLine[]; dir: string | null; /** The view folder relative to the knowledge base (batch 31 U: the Simulation window opens its own cell's files by it). */ path?: string } };
  /** Replace the whole setup (validated); one history line. */
  "sim.setup.write": { params: { setup: SimSetupInput; why?: string }; result: { setup: SimSetup; hash: string; problems: string[] } };
  /** Change the setup by operations (add a variable, a corner, an output, set Jobs at once…); one history line. */
  "sim.setup.edit": { params: { ops: SetupOp[]; why?: string }; result: { setup: SimSetup; hash: string; problems: string[] } };
  /** Undo the last setup change (from the history's `before`); one history line. */
  "sim.setup.undo": { params: Record<string, never>; result: { setup: SimSetup; hash: string; undid: string } };
  /**
   * Run the setup: one run folder (runs/<time>/) with the setup and test files frozen, a point per sweep value × corner,
   * each point × test a separate ngspice job (at most `jobs` at once), outputs evaluated in Python as each point ends.
   * Returns when the run has started (`wait`: when it has finished). `mode` overrides the setup's for this run.
   */
  "sim.setup.run": { params: { why?: string; name?: string; mode?: "single" | "sweeps"; jobs?: number; wait?: boolean; /** As in sim.run (D0599). */ limits?: LimitMode; /** Run this config instead of the setup's (Also run, Qixi Q0022); the run records it. */ config?: string; /** Runs started together (Also run): shown side by side in Results. */ group?: string;
    /** A testbench's slot (Qixi Q0045; additive): the part (cell id or folder) that fills it for this run; `entry` its model entry (default: its usable one); `pins` the slot's pin (number or name) → the part's port, when names don't match. A run of a library bench with a project's cell in the slot is saved in that cell (views/simulation/benches/<bench id>/runs/), never in the library. */
    fill?: string; entry?: string; pins?: Record<string, string> }; result: { dir: string; points: number; record: RunRecordV2; /** Where the run is when it isn't the open cell's (a project cell's bench runs), relative to the knowledge base. */ path?: string } };
  /** The open cell's runs (runs/ and scratch/), newest first. */
  "sim.runs.list": { params: { scratch?: boolean }; result: { runs: SimRunSummary[]; dir: string | null } };
  /** One run: its record, results lines, Results table and frozen setup. */
  "sim.runs.get": { params: { dir: string }; result: { summary: SimRunSummary; results: ResultLine[]; table: ResultsTable | null; setup: SimSetup | null; tests: Record<string, string> } };
  /** Run the points of an interrupted run (a crash, a stop) that have no results line yet. */
  "sim.runs.resume": { params: { dir: string; jobs?: number; wait?: boolean }; result: { dir: string; left: number; record: RunRecordV2 } };
  /** Stop a running run: its jobs end, points not run stay to resume. */
  "sim.runs.stop": { params: { dir: string }; result: { dir: string; stopped: number } };
  /** Recompute every point's outputs and specs from its saved out.raw, with the current setup's outputs (`frozen`: the run's own), without simulating. */
  "sim.runs.reevaluate": { params: { dir: string; frozen?: boolean }; result: { dir: string; points: number; table: ResultsTable | null } };
  /** Name a run ("open loop"); "" removes the name. */
  "sim.runs.name": { params: { dir: string; name: string }; result: { dir: string; record: RunRecordV2 } };
  /** What changed since a run: edits to the testbench and the cells it places (from their history), the setup and test files. */
  "sim.runs.changes": { params: { dir: string }; result: { dir: string; changes: SimRunChange[]; outOfDate: boolean } };
  /** The testbench as it ran (read-only): its frozen setup and test files, the deck of each point's test, and the cells' revisions. */
  "sim.runs.asRan": { params: { dir: string; point?: number }; result: { dir: string; setup: SimSetup | null; tests: Record<string, string>; decks: Record<string, string>; cells: RunRecordV2["cells"] } };
  /** Put a run's setup and test files back as the current ones (one setup history line; the test files through sim.file.write, undoable). */
  "sim.runs.restore": { params: { dir: string; why?: string }; result: { dir: string; setup: SimSetup; tests: string[] } };
  /**
   * Make a testbench cell for a cell (Q0016): a new cell in the same project whose schematic places the device as a
   * part (X1), with `testbench_for` in its README and a first test; the device's README lists it.
   */
  /**
   * A library part's bench (Qixi Q0023, b17; Zhinü D0514; additive): made beside the part in its library as
   * `<part>-tb-<test>` (`test`, default from `name`, else "bench"), never placeable; `part` says which library cell to
   * place on its schematic (the part has no schematic to bind as X1, so `line` is empty).
   */
  /**
   * Qixi Q0045 (additive): a library part's bench is made in `libraries/testbenches/` (never beside the part), its README
   * saying `tests:` (the part, then `tests`), `fits:` and `slot:`; `project` makes it in that project instead. `dut` may
   * be omitted when `fits` is given (a bench for every part that fits, e.g. "2-pin resistor").
   */
  "sim.testbench.create": { params: { dut?: string; name?: string; test?: string; why?: string; tests?: string[]; fits?: string | { kind?: string; pins?: number; family?: string }; slot?: string | string[]; project?: string }; result: { cell: string; path: string; id: string; dut: string; /** The device's subcircuit name, its ports (nodes), and the SPICE line that places it in a test file. */ subckt: string; ports: string[]; line: string; part?: { library: string; cell: string } } };
  /** The testbenches of a cell (cells whose README says `testbench_for` it), and the cell a testbench is for. */
  "sim.testbench.list": { params: { cell?: string }; result: { testbenches: TestbenchListing[]; testbenchFor?: string; /** The open bench's own fields (Q0045), when the cell is a testbench. */ bench?: { tests: string[]; fits?: string; slot: string[] } } };
}

export interface SimMethods extends SimSetupMethods {
  /** Is ngspice installed (`fresh`: look again)? Never downloads anything. */
  "sim.status": { params: { fresh?: boolean }; result: SimStatus };
  /**
   * Node voltages of a small circuit of Qixi's own (a debug tree's fault simulation), from the ngspice program on this
   * computer; without `elements`: only its name. No `name`: it isn't there, use the built-in solver.
   */
  "sim.solve": { params: { elements?: Element[] }; result: { name?: string; volts?: [string, number][] } };
  /** The open design's SPICE netlist, with what has no model; `write`: also save it as exports/spice/<name>.cir. */
  "sim.netlist": { params: { write?: boolean; /** A row of the cell's table (Q0007): unfitted parts out. */ row?: string }; result: SimNetlistInfo };
  /**
   * Simulate the open design with ngspice: an analysis, optionally stepped
   * over a part's values. `record` (default true) saves the run as knowledge
   * with sim.run.record (facts and overlays for the operating point unless
   * `facts` / `overlays` are false).
   */
  "sim.run": {
    params: {
      /** Run this sim file (sims/<name>.cir, D0124). With `analysis`: the file to write it into (default: the analysis kind, "op", "tran"…). */
      sim?: string;
      /** Set the sim file's analysis line (and .step) first, then run it; creates the file if needed. */
      analysis?: SimAnalysisInput;
      step?: { ref: string; values: (string | number)[] };
      /** Run these lines (sources, analyses, .meas, .control…) against circuit.cir without saving a sim file (an agent's quick check); its run goes to sims/scratch/runs/. */
      text?: string;
      record?: boolean;
      facts?: boolean;
      overlays?: boolean;
      why?: string;
      /** Keep every node voltage (sub-circuits' insides too) and every device and pin current, for browsing big runs afterwards (D0123). */
      saveAll?: boolean;
      /** At the first datasheet limit passed: keep the results up to there ("stop", the default), or all of them, marked ("goOn", D0599). */
      limits?: LimitMode;
    };
    result: {
      run: SimRun;
      recorded: boolean;
      /** Stand-ins Zhinü added to the design for this run (one undoable edit), by designator. */
      added: { ref: string; standIn: string; summary: string }[];
      /** Every stand-in the run used. */
      standIns: { ref: string; standIn: string; summary: string; auto: boolean }[];
      /** Parts left out with no stand-in that fits (and an electrical role). */
      noModel: { ref: string; why: string }[];
      /** Parts that ran firmware (D0526): their serial text with times, pin warnings, how long it took. */
      firmware?: FirmwareRun;
      /** The full ngspice log (log.txt). */
      log: string;
      /** The sim's last run folder this run replaced: same circuit.cir and sim file (D0158). */
      replaced?: string;
    };
  };
  /** The design's sim files, circuit.cir and run folders (D0124). */
  "sim.files": { params: Record<string, never>; result: { sims: SimFileInfo[]; runs: SimRunInfo[]; circuit: { path: string; hash: string } | null; dir: string | null } };
  /** Write circuit.cir now (it is also written on every save and run). */
  "sim.circuit": { params: Record<string, never>; result: { path: string; hash: string; changed: boolean } | null };
  /** Remove a run (its folder). */
  "sim.runs.remove": { params: { dir: string }; result: { removed: string } };
  /** Delete the raw results of older runs, keeping the newest `keep` per sim (deck.cir, log.txt and run.json always stay). */
  "sim.runs.clean": { params: { keep: number }; result: { removed: string[]; freed: number } };
  /** A part's simulation model (D0124): what it contributes to circuit.cir and what it could use instead. */
  "sim.part": { params: { symbol: string }; result: SimPartInfo };
  /**
   * The firmware a part runs in simulations (D0526): keeps the `.hex` in the cell (`text`, or `path` of one in the
   * knowledge base) and sets the part's field (`file`: its name, default the part's designator; alone: a file already in
   * the cell); `remove` clears the field. Additive.
   */
  "sim.firmware.set": { params: { symbol: string; file?: string; text?: string; path?: string; remove?: boolean; why?: string }; result: { ref: string; firmware?: SimPartFirmware } };
  /** What a run's firmware sent over serial (D0526): `dir` a run (with `point`, `test`) or a point's test folder; null when it ran none. */
  "sim.firmware.serial": { params: { dir: string; point?: number; test?: string }; result: { firmware: FirmwareRun | null; /** Every line with its time. */ text: string; /** How slow it was. */ speed?: string } };
  /**
   * The Verilog a part is in simulations (D0527): keeps the files in the cell (`text` or `path` of one in the knowledge
   * base for `file`, `also` for those it includes or reads) and sets the part's fields. `module`: which one of the file;
   * `pins`: ports put on pins by hand ("clk", "d[3]" → a pin number, "-" for none, "" for by name again); `remove` clears
   * them. Runs nothing. Additive.
   */
  "sim.verilog.set": { params: { symbol: string; file?: string; text?: string; path?: string; also?: { name: string; text: string }[]; module?: string; pins?: Record<string, string>; /** Name → the hash a file that is there was read at (`files.text`, or `sources`): needed to write other text over it (D0534). */ baseHashes?: Record<string, string>; remove?: boolean; why?: string; /** The person picked `text` and `also` from their own files just now: that is their yes to running them (D0527). Nothing from an agent. */ chosen?: boolean }; result: { ref: string; verilog?: SimPartVerilog } };
  /** Compile a part's Verilog and check it, without running it: problems with their file and line, none when it is fine. */
  "sim.verilog.check": { params: { symbol: string }; result: { ref: string; ok: boolean; problems: VerilogProblem[] } };
  /** A person's yes to running this content (`hash`, as shown) on this computer, or taking it back. The owner only, never an agent. */
  "sim.verilog.approve": { params: { symbol: string; hash: string; remove?: boolean }; result: { ref: string; verilog?: SimPartVerilog } };
  /**
   * The model library (D0122): models per part number in the knowledge base
   * (`common/sim-models/`), with datasheet checks. `part`: only models for
   * that part number or alias.
   */
  "sim.model.list": { params: { part?: string; cell?: string }; result: { models: SimModelInfo[]; openvaf: OpenvafStatus } };
  /** A cell's model view (Qixi Q0020): its entries with their metadata, and its schematic as the structural entry. Core (reading). */
  "sim.model.entries": { params: { cell: string }; result: { cell: string; dir: string; entries: ModelEntrySummary[] } };
  /** Link a cell's entry to another cell's (Q0007: never a copy), with the cell's own pin map (add-on sim-models). */
  "sim.model.link": { params: { cell: string; to: string; entry?: string; pins?: Record<string, string>; title?: string }; result: { model: SimModelInfo; message: string } };
  /**
   * Write (or replace) a part's model with its checks. Never the default
   * until validated; `validate` (default true when ngspice is there) runs the
   * checks straight away.
   */
  "sim.model.write": { params: SimModelWrite & { validate?: boolean; why?: string }; result: { model: SimModelInfo; message: string; madeCell?: string; lint: string[]; validation?: SimValidation; validateError?: string; pinCheck?: SimModelPinCheck } };
  /** Run a model's checks in ngspice; it becomes the default when they pass (unless makeDefault is false). */
  "sim.model.validate": { params: { id: string; makeDefault?: boolean }; result: { model: SimModelInfo; validation: SimValidation; pinCheck?: SimModelPinCheck } };
  /** A person verifies or acknowledges a model (D0016); anyone may dispute one, with a note. */
  "sim.model.review": { params: { id: string; level: "acknowledged" | "verified" | "disputed"; note?: string }; result: { model: SimModelInfo } };
  /** Make a model its part's default (its checks must pass) or stop using it. */
  "sim.model.default": { params: { id: string; on: boolean }; result: { model: SimModelInfo } };
}
