/**
 * The session's sim.* methods (D0098), registered in session.ts: build the
 * SPICE netlist (portable core), run ngspice on this computer, and record the
 * run as knowledge through the command API (`sim.run.record`), so every
 * result carries its actor and provenance (D0016).
 */
import { type CopperInSimulation, copperInSimulation, type DeckNodes, type NetParasitics } from "@zhinu/board/parasitics";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize, posix, resolve as resolvePath, sep } from "node:path";
import { cameIn } from "../came-in.ts";
import { boxState, scriptsContained } from "./box.ts";
import { itemDir, placeOf, readProjectDir } from "../workspace.ts";
import type { ComputeAnswer, Element, LimitMode, LimitReport, PlotData, SetupBinding, WatchPart } from "@zhinu/core";
import { limitPoint } from "@zhinu/core";
import { applyRow, type ConfigUse, defaultRow, loadProject, parseCellTable, readSetup } from "@zhinu/core";
import { cellNameOf, cellOfDesignDir, relativePath } from "@zhinu/kb";
import { relKey, isInside, readCellTableText } from "@zhinu/kb-host";
import { cellRevision, newRunDir, simViewDir } from "./view.ts";
import { exportsDirOf } from "../cell-views.ts";
import { projectForRow } from "../cell-table-host.ts";

/** A sim deck's relative include, read from the sims folder (`../circuit.cir` is the design's circuit; Qixi Q0008 puts the two in different views). */
const simInclude = (dir: string, p: string) => resolvePath(placeOf(dir, posix.normalize(`${SIMS_DIR}/${p.replace(/\\/g, "/")}`)));
import {
  type Actor, railLevel, unsourcedRails, unsourcedText, quickStandIns, type StandInAssignment, DIGITAL_FILE, spiceLogicalLines, startsControl, actorLabel, AUTO_STAND_IN_NOTE, dcSourcesIn, genericModelEntries, autoStandIn, genericModelFiles, buildRunDeck, buildSpice, netlistRefusal, checksPass, CIRCUIT_FILE, describeAnalysis, type Engine, fnv1a64, isUsable, LIBRARY_MODEL_FIELD, type Methods, modelForPart, modelPinChecksFor, modelPinCheckText, modelStatus, newSimText, type Project, reviewLevel, runFromDeck, SCRATCH_SIM, DECK_FILE, LOG_FILE, RAW_FILE, RESULTS_FILE, RUN_FILE, resultLineText, type RunRecordV2, simPaths, SIM_RUNS_DIR, SIM_CIRCUIT_INCLUDE, SIM_SETUP_FILE, type PointSettings, ITEM_FIELD, setFormLines, SIM_KEEP_RAW_DEFAULT,
  plainRelativePath, includePathOf, SIMS_DIR, SimAnalysis, simFieldsOf, simFilePath, simFileRisks, simForm, type SimModelEntry, type SimModelInfo, SimModelWrite, type SimPartInfo, type SimRun, SimStep, simTextHash, type SpiceNetlist, STAND_IN_NOTE_FIELD, standInById, standInOfFields, standInParams, standIns as STAND_INS, suggestStandIns, type SymbolInstance,
} from "@zhinu/core";
import { cleanRuns, listRuns, outOfDate, removeRun, writeCircuit } from "./files.ts";
import { cellModelEntries, findOpenvaf, findModel, linkModel, loadModels, netlistModels, osdiFor, reviewModel, setDefault, validateModel, writeModel } from "./models.ts";
import { fitFromDatasheet, fitToWrite } from "./fit.ts";
import { watchParts, watchRun } from "./limits.ts";
import { setupHandlers } from "./setup-handlers.ts";
import { type TestToRun, runHandlers, type RunHost } from "./run-handlers.ts";
import { deviceSubckt as deviceSubckt0, resolveFill, type SlotFill, subcktName } from "./testbench.ts";
import { findDatasheet } from "../datasheet.ts";
import { asked } from "../access/limits.ts";
import { withJobSlot } from "./slots.ts";
import { defaultSymbolDir } from "../library.ts";
import { modelsFor } from "../shared-library/versions.ts";
import { FIRMWARE_TIMEOUT_MS, finishFirmware, firmwareDeckOptions, firmwareReads, readHex, refuseTooMany, speedLine, startFirmware } from "./firmware.ts";
import { shiftTime, stopWith, STRETCH, type Stretch, stretchCircuit } from "./stretch.ts";
import { firmwareHandlers, partFirmware } from "./firmware-handlers.ts";
import { clearVerilog, type CompiledVerilog, compileVerilog, findIcarus, findIvlng, type Icarus, problemText, readVerilogSources, startVerilog, VERILOG_MEMORY_KB, VERILOG_RESULT_BYTES, VERILOG_TIMEOUT_MS, verilogFinished, verilogLevels, verilogProblem, type VerilogSources, VerilogYes } from "./verilog.ts";
import { partVerilog, verilogHandlers } from "./verilog-handlers.ts";
import { dcSolveFailed, findNgspice, findXspice, noNgspice, pathWithoutSpaces, plainNode, probesCurrents, problems, runDeckIn, solveCircuit } from "./ngspice.ts";

/** A library model as the session reports it. */
export const modelInfo = (e: SimModelEntry): SimModelInfo => ({ ...e, status: modelStatus(e), checksPass: checksPass(e), usable: isUsable(e), verification: reviewLevel(e) });

type SimMethod = Extract<keyof Methods, `sim.${string}`>;
type Handlers = { [M in SimMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

export interface SimHost {
  engine(): Engine;
  /** The KiCad design's own folder (relative Sim.Library paths), if it has one. */
  sourceDir(): string | undefined;
  /** Where exports/spice/ goes (the design's workspace folder, or a temporary one). */
  exportDir(): string;
  /** Files of the design changed on disk. */
  filesChanged(): void;
  /** As the engine's host's (core): asked before a run's files are kept. */
  still?(): void;
  /** The workspace (knowledge base) folder: the model library lives in it (D0122). */
  workspace?(): string | undefined;
  /** The model library changed (clients reload it). */
  modelsChanged?(): void;
  /** The design's folder if it has one already (sim files, circuit.cir and runs live there, D0124). */
  designFolder?(): string | undefined;
  /** Runs per sim that keep out.raw for whoever runs (their `simKeepRaw` preference, D0158; default SIM_KEEP_RAW_DEFAULT, 0 = all). */
  keepRaw?(actor: Actor): number;
  /**
   * Whether the call being answered is the owner's word (batch 43 rs): someone signed in as an editor is a person, but
   * their simulations are held to an agent's rules here, since this is the owner's computer. Absent: yes.
   */
  ownersCall?(): boolean;
  /** Qixi's settings folder: a person's yes to a part's Verilog is kept there (D0527). Absent: no Verilog runs. */
  configDir?(): string;
  /** What is kept of the open cell's board copper (D0535); undefined when the add-on is off or there is no layout. */
  boardCopper?(): { result: NetParasitics; outOfDate: boolean }[] | undefined;
  /** The open cell's name (run labels, Q0016). */
  cellName?(): string | undefined;
  /** Run a Python expression on a plot (D0503's runner): a point's outputs (Q0016). */
  evaluate?(code: string, plot: PlotData, actor: Actor): Promise<ComputeAnswer>;
  /** Make a cell in a project of the knowledge base, not opened (testbench cells, Q0016). */
  /** `library` (+ `folder`, as given): made in that library instead of a project (a library part's bench beside it, D0514). */
  makeCell?(actor: Actor, opts: { project?: string; library?: string; folder?: string; name: string; /** Nobody chose the name: a number when it is taken (Qixi Q0101). */ ownName?: boolean; why: string }): Promise<{ cell: string; path: string; id: string }>;
}

const symbolById = (p: Project, id: string): SymbolInstance | undefined => {
  for (const d of Object.values(p.sheets)) for (const s of d.symbols) if (s.uuid === id) return s;
  return undefined;
};

/** Pins of a part (all units), for stand-in matching. */
function partPinCount(p: Project, symbolId: string): number {
  for (const d of Object.values(p.sheets)) {
    const s = d.symbols.find((x) => x.uuid === symbolId);
    if (s) return new Set((d.libSymbols[s.libId]?.pins ?? []).map((x) => x.number)).size;
  }
  return 0;
}

/** Who changed an object last (D0016). */
const lastBy = (p: Project, uuid: string) => p.provenance[uuid]?.modifiedBy ?? p.provenance[uuid]?.createdBy;

/**
 * Files outside the knowledge base, the cell's folders and KiCad's libraries
 * that the circuit reads (D0124), when an agent could get their lines back
 * (ngspice echoes a bad file into the log): `.include`/`.lib` in sheet text
 * when an agent runs the simulation (sheet text has no provenance of its
 * own), Sim.Library fields when an agent set them last or runs it.
 */
function agentWrittenFiles(p: Project, sourceDir: string | undefined, inside: (abs: string) => boolean, agentRuns: boolean): string[] {
  const out: string[] = [];
  for (const doc of Object.values(p.sheets)) {
    for (const n of doc.notes) {
      if (n.kind !== "text" || !agentRuns) continue;
      for (const line of n.text.split(/\r?\n/)) {
        const path = includePathOf(line);
        if (path === undefined) continue;
        const f = resolveLibrary(path, sourceDir);
        if (!f || !inside(f)) out.push(`The sheet text "${line.trim()}" reads ${path}`);
      }
    }
    for (const sym of doc.symbols) {
      const lib = sym.fields["Sim.Library"];
      if (!lib || (!agentRuns && lastBy(p, sym.uuid)?.kind !== "agent")) continue;
      if (genericModel(lib)) continue;
      const f = resolveLibrary(lib, sourceDir);
      if (!f || !inside(f)) out.push(`${sym.annotations[0]?.reference ?? sym.uuid}'s Sim.Library reads ${lib}`);
    }
  }
  return out;
}

/** Cells a design places (blocks whose Zhinu_Item names another cell's design, D0114; a testbench's device, Q0016), with their revisions. */
function placedCells(p: Project, kb: string | undefined): RunRecordV2["cells"] {
  const seen = new Set<string>();
  const out: RunRecordV2["cells"] = [];
  for (const d of Object.values(p.sheets))
    for (const s of d.symbols) {
      const item = s.fields[ITEM_FIELD];
      if (!item || seen.has(item)) continue;
      seen.add(item);
      const design = item.replace(/\\/g, "/").replace(/\/+$/, "");
      const cell = design.replace(/\/views\/schematic$/, "").replace(/\/hardware$/, "");
      out.push({ role: "placed", path: cell, ...(kb ? cellRevision(join(kb, cell)) : {}), source: "schematic" });
    }
  return out;
}

/** A SPICE node in words: its net and the pins on it ("Net-(P4-PM) (P4 pin 2, U1 pin 4)"). */
function explainNode(node: string, n: SpiceNetlist): string {
  const net = Object.entries(n.nodes).find(([, x]) => x.toLowerCase() === node.toLowerCase())?.[0];
  const pins = n.elements.flatMap((e) => e.pins.filter((p) => p.node.toLowerCase() === node.toLowerCase()).map((p) => `${e.ref}${e.unit ?? ""} pin ${p.pin || p.port}`));
  return `${net ?? node}${pins.length ? ` (${[...new Set(pins)].join(", ")})` : ""}`;
}

/** A failed run: what was simulated, no results. */
function runFromOutputEmpty(n: SpiceNetlist, rd: { analyses: { a?: SimRun["analysis"] }[]; step?: SimRun["step"] }, simulator: string): Omit<SimRun, "uuid" | "at" | "by"> {
  return {
    analysis: rd.analyses.find((x) => x.a)?.a ?? { kind: "op" },
    ...(rd.step ? { step: { ref: rd.step.ref, values: rd.step.values } } : {}),
    simulator,
    designHash: n.designHash,
    netlistHash: n.hash,
    models: n.elements.map((e) => ({ ref: e.unit ? `${e.ref}${e.unit}` : e.ref, name: e.name, source: e.source, model: e.model })),
    leftOut: [...n.missing.map((m) => ({ ref: m.ref, why: m.why })), ...n.disabled.map((ref) => ({ ref, why: "Sim.Enable is off" }))],
    plots: [],
    warnings: [...n.warnings],
  };
}

const trimLog = (log: string) => log.split("\n").filter((l) => l.trim() && !/^\*\*|^\*{6}/.test(l.trim())).slice(-60).join("\n");

/** A part's model for its info card (D0124). */
function partInfo(p: Project, symbol: string, n: SpiceNetlist, library: SimModelEntry[]): SimPartInfo {
  const sym = symbolById(p, symbol);
  if (!sym) throw new Error(`No part ${symbol}`);
  const ref = sym.annotations[0]?.reference ?? symbol;
  const els = n.elements.filter((e) => e.symbolId === symbol);
  const miss = n.missing.find((m) => m.symbolId === symbol);
  const value = sym.fields["Value"] ?? "";
  const pinCount = partPinCount(p, symbol);
  const suggested = suggestStandIns(ref, sym.libId, value, pinCount);
  const a = standInOfFields(sym);
  const s = a ? standInById(a.standIn) : undefined;
  const params = s ? standInParams(s, value, sym.fields, a!.params) : {};
  const sf = simFieldsOf(sym);
  const simFields = Object.fromEntries(Object.entries({ "Sim.Device": sf.device, "Sim.Type": sf.type, "Sim.Pins": sf.pins, "Sim.Params": sf.params, "Sim.Library": sf.library, "Sim.Name": sf.name, "Sim.Enable": sf.enable }).filter(([, v]) => v !== undefined)) as Record<string, string>;
  const def = modelForPart(library, sym.libId, value, sym.fields);
  const picked = sym.fields[LIBRARY_MODEL_FIELD];
  const names = [def?.doc.part.mpn, value, sym.libId.split(":").pop()].filter(Boolean).map((x) => x!.toUpperCase().replace(/[\s_-]+/g, ""));
  const lib = library.filter((m) => m.doc.id === picked || m === def || [m.doc.part.mpn, ...m.doc.part.aliases].some((x) => names.includes(x.toUpperCase().replace(/[\s_-]+/g, ""))));
  const source: SimPartInfo["source"] = els[0]?.source ?? (n.inert.includes(ref) ? "inert" : n.disabled.includes(ref) ? "disabled" : "none");
  return {
    ref, symbol, source,
    ...(els.length ? { model: els.map((e) => e.model).join("; ") } : {}),
    ...(miss ? { why: miss.why } : n.inert.includes(ref) ? { why: "no electrical role (fewer than two connected pins), so it's left out" } : {}),
    lines: els.flatMap((e) => e.lines),
    defs: [...new Set(els.flatMap((e) => e.defs ?? []))],
    ...(a && s ? { standIn: { id: s.id, label: s.label, description: s.description, params: s.params.map((x) => ({ name: x.name, value: params[x.name] ?? x.default, ...(x.unit ? { unit: x.unit } : {}), description: x.description })), ...(a.why ? { note: a.why } : {}), auto: a.why === AUTO_STAND_IN_NOTE } } : {}),
    simFields,
    options: {
      standIns: STAND_INS.map((x) => ({ id: x.id, label: x.label, suggested: suggested.includes(x.id) })).sort((x, y) => Number(y.suggested) - Number(x.suggested)),
      library: lib.map((m) => ({ id: m.doc.id, mpn: m.doc.part.mpn, status: modelStatus(m), usable: isUsable(m), picked: m.doc.id === picked })),
    },
  };
}

/** A caller's circuit for `sim.solve`: two-pin elements with plain names and numbers, nothing else becomes a line of a deck. */
const circuitElements = (list: Element[]): Element[] => {
  if (!Array.isArray(list) || list.length > 5000) throw new Error("sim.solve: give at most 5000 elements");
  const word = (x: unknown) => typeof x === "string" && /^[^\s"'`(){},;=$]{1,200}$/.test(x);
  for (const e of list) if (!/^[RCLDVI]$/.test(e?.kind) || !word(e.name) || e.nodes?.length !== 2 || !e.nodes.every(word) || typeof e.value !== "number") throw new Error("sim.solve: an element isn't a two-pin part with plain names and a value");
  return list;
};

/** KiCad's symbol folder, for ${KICAD9_SYMBOL_DIR} in Sim.Library (KiCad's simulation library, Simulation_SPICE.sp); an older KiCad's variable counts too. */
export function kicadSymbolDir(): string {
  const env = process.env;
  for (const v of ["KICAD9_SYMBOL_DIR", "KICAD8_SYMBOL_DIR", "KICAD7_SYMBOL_DIR", "KICAD_SYMBOL_DIR"]) if (env[v]) return env[v]!;
  return defaultSymbolDir();
}

/**
 * The generic library's subcircuit files (D0208), for ${ZHINU_GENERIC} in Sim.Library: written from the
 * library (generic-library.ts genericModelFiles) into the cache, so ngspice can .include them.
 */
export function genericModelDir(): string {
  const dir = process.env["ZHINU_CACHE_DIR"] ? join(process.env["ZHINU_CACHE_DIR"], "generic-models") : join(homedir(), ".cache", "zhinu", "generic-models");
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(genericModelFiles())) {
    const f = join(dir, name);
    if (!existsSync(f) || readFileSync(f, "utf8") !== text) writeFileSync(f, text);
  }
  return dir;
}

/** One of Qixi's own generic model files, named exactly: its text comes from this program, so an agent may read and run it. */
function genericModel(lib: string): boolean {
  const name = /^\$\{ZHINU_GENERIC\}\/([\w.-]+)$/.exec(lib)?.[1];
  return name !== undefined && Object.hasOwn(genericModelFiles(), name);
}

/** A Sim.Library path as a file on this computer: ${VAR} expanded (${ZHINU_GENERIC}: the generic library's models), relative to the design's folder. */
export function resolveLibrary(path: string, designDir: string | undefined): string | undefined {
  let p = path.replace(/\$\{(\w+)\}/g, (_m, v: string) => (v === "ZHINU_GENERIC" ? genericModelDir() : /^KICAD\d*_SYMBOL_DIR$/.test(v) ? kicadSymbolDir() : (process.env[v] ?? "")));
  if (p.startsWith("~")) p = join(homedir(), p.slice(1));
  if (!isAbsolute(p)) {
    if (!designDir) return undefined;
    p = join(designDir, p);
  }
  return normalize(p);
}

export function simHandlers(host: SimHost): Handlers {
  // The netlist of a design state, built once per state (the explorer and Simulate ask often; big designs take a while).
  // The model library and library files can change without the state changing: `fresh` (runs) and changed() rebuild it.
  let cache: { state: object; key?: string; netlist: SpiceNetlist } | undefined;
  /** A library model checked against the symbols of the open cell's parts that use it (g2). */
  // With no cell open there is nothing to check against: it says so (writing a model never fails on this).
  const pinCheckOf = (doc: SimModelEntry["doc"]) => {
    let project: Project | undefined;
    try {
      project = host.engine().state;
    } catch {
      project = undefined;
    }
    if (!project) return { refs: [], checks: [], text: "Pins: no cell is open, so its ports weren't checked against a symbol." };
    const r = modelPinChecksFor(project, doc);
    return { ...r, text: modelPinCheckText(r) };
  };
  /** The cell's configs and the one its simulation runs (Q0021): setup.json's `config`, absent: the default. Cheap: text only. */
  /** `override` (BOM & configs' Also run, Q0022): this run's config instead of the setup's. */
  const simConfig = (override?: string): { name?: string; table?: string } => {
    const d = host.designFolder?.();
    const kb = host.workspace?.();
    if (!d || !kb) return {};
    const cell = cellOfDesignDir(relKey(kb, d));
    const table = cell ? readCellTableText(kb, cell) : undefined;
    if (table === undefined) return {};
    let name: string | undefined = override;
    if (!name) try {
      name = readSetup(readFileSync(join(simViewDir(d), SIM_SETUP_FILE), "utf8")).config;
    } catch {
      // no setup: the default config
    }
    return { table, ...(name ? { name } : {}) };
  };
  /** The config's name a run records. */
  const runConfig = (override?: string): string | undefined => {
    const c = simConfig(override);
    if (c.table === undefined) return undefined;
    try {
      return c.name ?? defaultRow(parseCellTable(c.table));
    } catch {
      return c.name;
    }
  };
  /** A config's model choices (Q0021) as g8's per-part `entries` (designator → entry id): they win over a part's field. */
  const entriesOf = (uses: readonly ConfigUse[] | undefined) => Object.fromEntries((uses ?? []).filter((u) => u.entry).map((u) => [u.ref, u.entry!]));
  const netlistOf = (fresh = false, without: string[] = [], projectIn?: Project, entriesIn?: Record<string, string>, config?: string, dcSources?: Record<string, { volts: number; source: string }>, fill?: Pick<SlotFill, "entries" | "models">, /** Stand-ins for this netlist alone, by symbol (a stretch of a live run, D0530). */ standIns?: Record<string, StandInAssignment>, /** What to say of `projectIn`. */ said: readonly string[] = []): SpiceNetlist => {
    const live = host.engine().state;
    // The config (Q0021): unfitted parts out, changed values, and each part's model by the config's rule.
    const cfg = projectIn ? {} : simConfig(config);
    const key = `${cfg.name ?? ""}\n${cfg.table ?? ""}`;
    if (!projectIn && !fresh && !without.length && !dcSources && !fill && !standIns && cache?.state === live && cache.key === key) return cache.netlist;
    // The generic library's logic entries (D0510) live in code, beside the knowledge base's own; a bench's slot fill's (Q0045).
    const all = [...modelsFor(host.workspace?.(), projectIn ?? live), ...genericModelEntries(), ...(fill?.models ?? [])].filter((m) => !without.includes(m.doc.id));
    let project = projectIn ?? live;
    let entries = entriesIn, say = said;
    if (cfg.table !== undefined) {
      try {
        const r = applyRow(live, parseCellTable(cfg.table), cfg.name, { dropUnfitted: true, models: all });
        project = r.project;
        entries = entriesOf(r.uses);
        say = r.modelWarnings;
      } catch (e) {
        if (cfg.name) throw e; // a config named in the setup that isn't there (or doesn't read) stops the run; the default falls back to the drawing
      }
    }
    const dir = host.sourceDir();
    const made = buildSpice(project, {
      readLibrary: (p) => {
        const f = resolveLibrary(p, dir);
        return f && existsSync(f) ? readFileSync(f, "utf8") : undefined;
      },
      includePath: (p) => (resolveLibrary(p, dir) ?? p).replace(/\\/g, "/"),
      title: project.name,
      libraryModels: netlistModels(all),
      // A bench's slot (Q0045) wins over the config's choice for its designators.
      ...((e) => (Object.keys(e).length ? { entries: e } : {}))({ ...(entries ?? {}), ...(fill?.entries ?? {}) }),
      ...(dcSources ? { dcSources } : {}),
      ...(standIns ? { standIns } : {}),
      // Firmware (D0526): the open cell's own .hex files. A placed cell's schematic (projectIn) runs without.
      ...(projectIn ? {} : { readFirmware: (name: string) => ((d) => (d ? readHex(simViewDir(d), name) : undefined))(host.designFolder?.()) }),
      // Verilog (D0527): the same, with the hash a person's yes is for.
      ...(projectIn ? {} : { readVerilog: (name: string) => {
        const d = host.designFolder?.();
        const s = d ? readVerilogSources(simViewDir(d), name) : "this design has no folder";
        return typeof s === "string" ? s : { text: s.files[0]!.text, hash: s.hash };
      } }),
    });
    const netlist = say.length ? { ...made, warnings: [...say, ...made.warnings] } : made;
    if (!without.length && !projectIn && !dcSources && !fill && !standIns) cache = { state: live, key, netlist };
    return netlist;
  };
  const ws = () => host.workspace?.();
  const simDir = () => host.exportDir();
  const simDirIfAny = () => host.designFolder?.() ?? undefined;
  const changed = () => {
    cache = undefined;
    host.modelsChanged?.();
  };
  // ---- Running tests (shared by sim.run and the points runner, Q0016) ----
  /** The circuit's Verilog compiled and allowed to run (D0527), or an error that says why not. */
  const prepareVerilog = async (actor: Actor, netlist: SpiceNetlist, info: Awaited<ReturnType<typeof findNgspice>>, tests: TestToRun[]): Promise<{ compiled: CompiledVerilog; icarus: Icarus; link: { so: string; vpi: string }; reads: string[] }> => {
    const refs = netlist.verilog.map((v) => v.ref).join(", ");
    if (!(host.ownersCall?.() ?? true)) throw new Error(`${refs} ${netlist.verilog.length > 1 ? "run" : "runs"} Verilog, a program on the computer Qixi runs on: only the server admin can simulate it (D0527)`);
    const folder = host.designFolder?.();
    const config = host.configDir?.();
    if (!folder || !config) throw new Error(`${refs}: Verilog runs only for a cell with a folder`);
    const sources = new Map<string, VerilogSources>();
    const yes = new VerilogYes(config);
    for (const v of netlist.verilog) {
      const s = readVerilogSources(simViewDir(folder), v.file);
      if (typeof s === "string") throw new Error(`${v.ref}: ${s}`);
      if (s.hash !== v.hash) throw new Error(`${v.file} changed while the simulation was starting: run it again`);
      if (!yes.get(s.hash)) throw new Error(`${v.ref}'s Verilog (${s.files.map((f) => f.name).join(", ")}) hasn't been allowed to run on this computer yet, or changed since. Verilog is a program, so a person looks at it and says yes: ${actor.kind === "agent" ? "ask them to press Allow it to run" : "press Allow it to run"}, under Model on ${v.ref}'s card.`);
      sources.set(v.file, s);
    }
    const icarus = await findIcarus();
    if (!icarus.tool.available) throw new Error(`${refs}: ${icarus.tool.why}`);
    const link = findIvlng(info, icarus);
    if (typeof link === "string") throw new Error(`${refs}: ${link}`);
    // One run of the Verilog in one ngspice, from the start of a transient (core verilog.ts): anything else would show 0 V.
    for (const t of tests) {
      const form = simForm(t.text);
      const lines = spiceLogicalLines(t.text).map((l) => l.text);
      const one = `A circuit with Verilog (${refs}) runs one transient in a simulation`;
      if (lines.some((l) => startsControl(l))) throw new Error(`${one}, so a .control script of its own can't be used: write a .tran line instead`);
      if (form.step || lines.some((l) => /^\.step\b/i.test(l))) throw new Error(`${one}, so .step can't be used: sweep it in the simulation's setup, where each point runs by itself`);
      const kinds = [...lines, ...netlist.sheetAnalyses].map((l) => /^\.(op|dc|ac|tran|noise|tf|pz|sens|disto|sp|pss|four)\b/i.exec(l)?.[1]!.toLowerCase()).filter((k) => k && k !== "four");
      const own = lines.map((l) => /^\.(op|dc|ac|tran|noise|tf|pz|sens|disto|sp|pss)\b/i.exec(l)?.[1]!.toLowerCase()).filter(Boolean);
      const use = own.length ? own : kinds;
      if (use.length !== 1 || use[0] !== "tran") throw new Error(`${one} (.tran), and this one asks for ${use.length ? use.join(", ") : "none"}: anything else would show the Verilog's outputs as 0 V`);
      if ([...lines, ...netlist.sheetAnalyses].some((l) => /^\.tran\b.*\buic\b/i.test(l))) throw new Error(`${one} from its operating point: take uic out of the .tran line (ngspice would start the Verilog twice)`);
    }
    const compiled = await compileVerilog(icarus, netlist.verilog, sources);
    if ("problems" in compiled) throw new Error(`${refs}'s Verilog can't run: ${compiled.problems.slice(0, 8).map(problemText).join(" · ")}`);
    return { compiled, icarus, link, reads: [icarus.root, dirname(realpathSync(link.so))].filter((x): x is string => !!x) };
  };
  /** The nodes the circuit's parts are on, for the board's capacitance (D0535): one on any other node would leave it floating. */
  const deckNodes = (n: ReturnType<typeof netlistOf>): DeckNodes => ({ nodes: n.nodes, used: new Set(n.elements.flatMap((x) => x.pins.map((p) => p.node.toLowerCase()))), digital: new Set(n.digital.map((d) => d.node.toLowerCase())) });
  const addedText = (devices: string, copper: string[] | undefined) => [...(devices ? [devices] : []), ...(copper ? ["* The board's capacitance (Zhinü, D0535)", ...copper] : [])].join("\n");
  const withAdded = (circuit: string, extra: string) => (extra ? `${circuit.replace(/\n\.end\s*$/i, "").trimEnd()}\n${extra}\n.end\n` : circuit);
  /** The capacitors a run would add now; undefined when it would be refused. */
  const boardLinesNow = (n: ReturnType<typeof netlistOf>): string[] | undefined => {
    try {
      const kept = host.boardCopper?.();
      return kept && copperInSimulation(kept, deckNodes(n)).lines;
    } catch {
      return undefined;
    }
  };
  const setupCopper = (file: string): "drawn" | "board" => {
    try {
      return readSetup(readFileSync(file, "utf8")).options.copper;
    } catch {
      return "drawn";
    }
  };
  /**
   * Everything that can refuse a run, then the design's changes, then the netlist (D0124): each test's lines an agent
   * wrote that reach outside need the person's approval of the exact text; files an agent set that are outside the
   * knowledge base refuse it; ngspice must be there. Then `beforeChange` (a sim file's write), stand-ins for parts with
   * no model (one undoable edit), Verilog-A models compiled, circuit.cir written.
   */
  /**
   * On a server whose sandbox works (Q0095) the script a person wrote there runs when a person asks for it, without the
   * owner: it reaches nothing. Not in a cell that came from another Qixi, nor an agent's script: those wait as before.
   */
  const mayScript = (actor: Actor) => {
    const view = host.designFolder?.();
    return actor.kind === "human" && scriptsContained() && !(view && cameIn(itemDir(view)));
  };
  /** The person who wrote or last changed this sim file did so here (its `author` says "agent" for an editor's script: methods.ts). */
  const personsOwn = (name: string, text: string) => {
    const s = host.engine().state, f = s.sims?.[name], p = f && s.provenance[f.uuid];
    return !!p && f.text === text && ((p.modifiedBy ?? p.createdBy) as Actor).kind === "human";
  };
  const prepareRun = async (actor: Actor, tests: TestToRun[], opts: { standIns: boolean; beforeChange?: () => void; bindings?: SetupBinding[]; config?: string; fill?: SlotFill; boardCopper?: boolean; stretch?: Stretch }) => {
    const e = host.engine();
    const dir = simDir();
    const human = actor.kind === "human" && (host.ownersCall?.() ?? true);
    const roots = [ws(), host.designFolder?.(), host.sourceDir(), kicadSymbolDir()].filter((x): x is string => !!x && existsSync(x)).map((x) => realpathSync(x));
    const inside = (abs: string) => {
      let real: string;
      try {
        real = realpathSync(abs);
      } catch {
        real = resolvePath(abs);
      }
      return roots.some((r) => isInside(real, r, { orSame: true }));
    };
    const pathOk = (p: string) => plainRelativePath(p) && inside(simInclude(dir, p));
    for (const t of tests) {
      const risks = simFileRisks(t.text, { pathOk }).filter((r) => r.kind !== "script" || !(t.own && mayScript(actor)));
      if (risks.length && t.author === "agent" && !t.approved) {
        if (actor.kind === "human" && !human) throw new Error(`${t.name === SCRATCH_SIM ? "This deck" : `${t.name}.cir`} has lines that reach outside the simulation (${risks.map((r) => `line ${r.line + 1}: ${r.why}`).join("; ")}). Only the server admin can run them.`);
        throw new Error(`${t.name === SCRATCH_SIM ? "This deck" : `${t.name}.cir`} has lines that reach outside the simulation, which an agent wrote or which came from another Qixi (${risks.map((r) => `line ${r.line + 1}: ${r.why}`).join("; ")}). They run only after the person approves the exact text: ${t.name === SCRATCH_SIM ? "write it as a sim file (sim_file_write) and ask them to approve it in Simulate" : "ask them to approve it in Simulate"}.`);
      }
    }
    // In a cell from another Qixi nobody here chose the file it names (Qixi Q0063).
    const view = host.designFolder?.(), guest = !!view && cameIn(itemDir(view));
    const agentFiles = agentWrittenFiles(e.state, host.sourceDir(), inside, !human || guest);
    if (agentFiles.length) throw new Error(`${agentFiles.join("; ")}: outside the knowledge base, the cell's folders and KiCad's libraries. ${human ? "This cell came from another Qixi, so files elsewhere on this computer aren't read for it. Put the model beside the cell," : actor.kind === "human" ? "Only the server admin can simulate with that (ngspice would show the file's lines in the log);" : "An agent can't simulate with that (ngspice would show the file's lines in the log); the person can run it themselves,"} or move the file into the knowledge base.`);
    const info = await findNgspice();
    if (!info.available) throw new Error(noNgspice(info));
    opts.beforeChange?.();
    // The tests' own DC sources (D0510): a logic part's bridges read its supply from them when the design has none.
    const dcSources = Object.assign({}, ...tests.map((t) => dcSourcesIn(t.text))) as Record<string, { volts: number; source: string }>;
    const hasDc = Object.keys(dcSources).length > 0;
    let netlist = netlistOf(true, [], undefined, undefined, opts.config, hasDc ? dcSources : undefined, opts.fill);
    // XSPICE (D0510): digital parts need an ngspice with its code models; say so plainly when it hasn't.
    if (netlist.digital.length || netlist.bridges.length || netlist.firmware.length) {
      const xs = await findXspice();
      if (!xs.available && netlist.firmware.length) throw new Error(`${netlist.firmware.map((f) => f.ref).join(", ")} runs firmware, which needs ngspice's XSPICE code models, but ${info.version ?? "this ngspice"} can't run them: ${xs.why}`);
      if (!xs.available) throw new Error(`This circuit has digital (XSPICE) parts, but ${info.version ?? "this ngspice"} can't run them: ${xs.why}`);
    }
    // Verilog (D0527): everything that can refuse it, before anything changes; compiled here, run by runTest.
    const verilog = netlist.verilog.length ? await prepareVerilog(actor, netlist, info, tests) : undefined;
    // Verilog-A models (D0122, D0132): compiled on demand; one that can't be leaves its parts out (a stand-in may fill in).
    let va = await osdiFor(ws(), netlist.osdi);
    const vaWarnings: string[] = [];
    if (va.failed.length) {
      const refs = (id: string) => netlist.elements.filter((x) => x.library?.id === id).map((x) => x.ref).filter((r, i, a) => a.indexOf(r) === i);
      for (const f of va.failed) vaWarnings.push(`${refs(f.id).join(", ") || f.mpn}: the Verilog-A model for ${f.mpn} wasn't used. ${f.why}`);
      netlist = netlistOf(true, va.failed.map((f) => f.id), undefined, undefined, opts.config, hasDc ? dcSources : undefined, opts.fill);
      va = await osdiFor(ws(), netlist.osdi);
    }
    const added: { ref: string; standIn: string; summary: string }[] = [];
    if (opts.standIns) {
      const parts: { symbol: string; standIn: string; ref: string }[] = [];
      for (const m of netlist.missing) {
        const id = autoStandIn(m.ref, m.libId, m.value, partPinCount(e.state, m.symbolId));
        if (id) parts.push({ symbol: m.symbolId, standIn: id, ref: m.ref });
      }
      if (parts.length) {
        e.dispatch(actor, { type: "sim.standins.apply", args: { parts: parts.map(({ symbol, standIn }) => ({ symbol, standIn, params: {} })) } }, { why: `Add stand-in models for ${parts.map((p) => p.ref).join(", ")} (Zhinü's automatic choice when simulating; unverified)` });
        netlist = netlistOf(false, va.failed.map((f) => f.id), undefined, undefined, opts.config, hasDc ? dcSources : undefined, opts.fill);
        for (const p of parts) {
          const el = netlist.elements.find((x) => x.ref === p.ref && x.source === "stand-in");
          added.push({ ref: p.ref, standIn: p.standIn, summary: el?.model.replace(/^stand-in: /, "") ?? p.standIn });
        }
      }
    }
    // A stretch of a live run changes nothing on the schematic: the quick circuit's own stand-ins, for this run alone.
    const assumed = opts.stretch?.quick ? quickStandIns(netlist.missing, opts.stretch.quick) : undefined;
    if (assumed && Object.keys(assumed.standIns).length) netlist = netlistOf(true, va.failed.map((f) => f.id), undefined, undefined, opts.config, hasDc ? dcSources : undefined, opts.fill, assumed.standIns);
    opts.stretch?.notes?.push(...(assumed?.notes ?? []), ...netlist.missing.map((m) => `${m.ref} is left out: ${m.why}.`));
    // A testbench's devices (Q0016): each bound cell's schematic as a subcircuit after the testbench's own circuit, made
    // now so the run simulates the device as it is; written beside circuit.cir for people (derived/devices.cir).
    const bindings = opts.bindings ?? currentBindings();
    const devices = bindings.filter((b) => b.cell).map((b) => deviceSubckt(b.cell!));
    // The board's capacitance (D0535), when the setup asks for it: after the circuit, so circuit.cir stays the schematic's.
    let copper: CopperInSimulation | undefined;
    if (opts.boardCopper) {
      const kept = host.boardCopper?.();
      if (!kept) throw new Error("This setup runs with the board's capacitance, but the cell has no layout or the add-on Board parasitics is off. Choose Copper: as drawn, or turn it on.");
      copper = copperInSimulation(kept, deckNodes(netlist));
      vaWarnings.push(...copper.said);
    }
    const deviceText = devices.map((d) => d.text).join("\n"), extra = addedText(deviceText, copper?.lines);
    if (devices.length && !opts.fill?.saveIn) {
      const f = join(dirname(placeOf(dir, CIRCUIT_FILE)), "devices.cir");
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, `* The devices this testbench places, as subcircuits (made by Zhinü from their schematics, Q0016)\n${deviceText}`);
    }
    // The deck itself, checked like a sim file an agent wrote (D0124 review, batch 33): it never runs with a line that reaches outside.
    const refusal = netlistRefusal(netlist);
    if (refusal) throw new Error(refusal);
    if (!netlist.elements.length && !devices.length) throw new Error(`Nothing to simulate: no part has a model.${netlist.missing.length ? ` Without a model: ${netlist.missing.map((m) => m.ref).join(", ")}.` : ""}`);
    // circuit.cir is the setup's config's circuit (what the Files view and out-of-date checks read); an Also run of
    // another config (Qixi Q0022) runs its own circuit inline (buildRunDeck) and leaves the file alone.
    // A slot fill (Q0045) is this run's alone too: circuit.cir stays the bench as drawn.
    if (opts.fill) for (const r of opts.fill.refs) {
      const used = netlist.partModels.find((u) => u.ref.toUpperCase() === r.toUpperCase());
      if (!used || (used as { id?: string }).id !== opts.fill.record.model) throw new Error(`The slot's part ${r} didn't take ${opts.fill.record.cell}'s model (${used ? `it uses ${used.source}${used.why ? `: ${used.why}` : ""}` : "it isn't on the schematic"}). ${used?.source === "kicad-fields" ? "Its KiCad Sim.* fields win: remove them so the slot can take each part's model." : ""}`.trim());
    }
    const own = opts.config || opts.fill || opts.stretch ? { path: CIRCUIT_FILE, hash: fnv1a64(netlist.circuit), changed: false } : writeCircuit(dir, netlist.circuit);
    const circuitText = withAdded(netlist.circuit, extra);
    const circuit = extra ? { ...own, hash: fnv1a64(circuitText) } : own;
    /** Rails nothing feeds, and what this run's results said of each: only one that was dead in all of them is said. */
    const rails = unsourcedRails(e.state, netlist, [extra, ...tests.map((t) => t.text)]).map((r) => ({ ...r, dead: false, live: false }));
    const elementName = (ref: string) => netlist.elements.find((x) => x.ref.toUpperCase() === ref.toUpperCase() || x.name.toUpperCase() === ref.toUpperCase() || `${x.ref}${x.unit ?? ""}`.toUpperCase() === ref.toUpperCase())?.name;
    const standIns = netlist.elements.filter((x) => x.source === "stand-in" && (!x.unit || x.unit === "A")).map((x) => {
      const sym = symbolById(e.state, x.symbolId);
      return { ref: x.ref, standIn: x.standIn?.id ?? "", summary: x.model.replace(/^stand-in: /, ""), auto: (sym?.fields[STAND_IN_NOTE_FIELD] ?? "") === AUTO_STAND_IN_NOTE };
    });
    // The parts and their datasheet limits (D0599), read once however many points run.
    let watched: WatchPart[] | undefined;
    const limitParts = () => (watched ??= watchParts(ws(), netlist));
    return { dir, netlist, limitParts, rails, va, vaWarnings, info, added, circuit, circuitText, devices: bindings.filter((b) => b.cell), elementName, standIns, ...(verilog ? { verilog } : {}), simulator: `${info.version ?? "ngspice"} (${info.via})`, ...(opts.config ? { config: opts.config } : {}), ...(opts.fill ? { fill: opts.fill } : {}) };
  };
  type Prepared = Awaited<ReturnType<typeof prepareRun>>;
  /** The run's line for supplies that gave nothing (unsourced.ts), if any. */
  const deadRails = (prep: Prepared): string[] => ((nets) => (nets.length ? [unsourcedText(nets)] : []))(prep.rails.filter((r) => r.dead && !r.live).map((r) => r.net));

  /**
   * Run one test in a folder (deck.cir, out.raw, log.txt there): its deck built from the test file and the circuit, with a
   * point's settings (variables as `.param`, parts' values with `alter`, the temperature), as an ngspice job (D0251).
   * What came out, honestly (D0124): no DC solution means no numbers.
   */
  const runTest = async (prep: Prepared, actor: Actor, test: { name: string; text: string }, abs: string, opts: { saveAll?: boolean; point?: PointSettings; label: string; onStart?: (jobId: string) => void; stretch?: Stretch; limits?: LimitMode }) => {
    const { netlist, va, info } = prep;
    // pre_osdi can't take a path with a space (a knowledge base like "Zhinu Designs"): relative to the run folder, or a copy in it.
    const osdi = va.files.map((f, i) => pathWithoutSpaces(f, abs, i));
    // ngspice refuses `.probe alli` in a circuit with digital nodes ("not compatible", ngspice-43; D0510): device currents then come only from sources.
    const rd = buildRunDeck(test.text, prep.circuitText, { elementName: prep.elementName, osdi, probeCurrents: probesCurrents(info.version) && !netlist.digital.length && !netlist.firmware.length, ...(netlist.firmware.length ? { firmware: firmwareDeckOptions(netlist) } : {}), ...(opts.saveAll ? { saveAll: { devices: netlist.elements.map((x) => x.name) } } : {}), program: info.via === "program", includePath: (p) => (isAbsolute(p) ? p : simInclude(prep.dir, p)).replace(/\\/g, "/"), ...(opts.point ? { point: opts.point } : {}), ...(netlist.digital.length ? { digital: netlist.digital.map((d) => d.node) } : {}) });
    const t0 = Date.now();
    // Code models read their files (d_state, d_source, filesource) from the cell's folder, as KiCad points ngspice at the project's (D0510).
    // Only for XSPICE decks with Zhinü's own .control (ngspice-shared.py then loads the circuit as KiCad does), and only through the shared library.
    const cmPath = netlist.xspice && !rd.ownControl ? (host.sourceDir() ?? host.designFolder?.() ?? undefined) : undefined;
    if (netlist.firmware.length) refuseTooMany(netlist, rd);
    const view = host.designFolder?.();
    const fw = netlist.firmware.length ? startFirmware(netlist, rd, abs, (name) => (view ? readHex(simViewDir(view), name) : undefined), opts.stretch?.starts) : undefined;
    const vl = prep.verilog;
    const ready = vl ? startVerilog(vl.compiled, fw?.deck ?? rd.deck, abs, vl.icarus, vl.link) : (fw?.deck ?? rd.deck);
    const out = await runDeckIn(ready, abs, {
      own: [...va.files, ...(vl?.reads ?? []), ...(fw ? firmwareReads() : [])],
      ...(vl || fw ? { helpers: true } : {}),
      ...(vl ? { timeoutMs: VERILOG_TIMEOUT_MS, maxResultBytes: VERILOG_RESULT_BYTES, addressKb: VERILOG_MEMORY_KB } : {}),
      ...(fw ? { env: fw.env, timeoutMs: FIRMWARE_TIMEOUT_MS } : {}),
      job: { by: actor.kind === "human" ? actor.id : actor.model, label: opts.label },
      ...(opts.onStart ? { onStart: opts.onStart } : {}),
      ...(cmPath ? { cmPath } : {}),
    });
    if (opts.stretch) shiftTime(out.plots, opts.stretch.from, join(abs, RAW_FILE));
    writeFileSync(join(abs, LOG_FILE), out.log);
    if (vl) clearVerilog(abs);
    const nodes = Object.values(netlist.nodes);
    const plain = (msg: string) => msg.replace(/check node (\S+)/gi, (_m, n: string) => (/#branch$/i.test(n) ? `check the current through ${n.replace(/#branch$/i, "").toUpperCase()}` : `check node ${explainNode(plainNode(n, nodes), netlist)}`));
    let error: string | undefined;
    const firmware = fw ? await finishFirmware(netlist, abs, out.plots, (Date.now() - t0) / 1000) : undefined;
    const wantsOp = rd.analyses.some((x) => x.a?.kind === "op") || (rd.ownControl && out.plots.some((p) => /^operating point/i.test(p.plotname)));
    const dcFail = dcSolveFailed(out.log);
    if (out.stopped) error = `stopped: ${out.stopped}`;
    else if (out.timedOut) error = `ngspice took longer than ${out.log.match(/Zhinü: ngspice took longer than (\d+ s)/)?.[1] ?? "it may"} and was stopped`;
    else if (out.crashed) error = `${out.crashed}. ${plain(problems(out.log))}`.trim();
    else if (/error: circuit not parsed/i.test(out.log)) error = `ngspice couldn't read the circuit. ${plain(problems(out.log))}`.trim();
    else if (wantsOp && dcFail) error = `${dcFail}, so no values are shown. ${plain(problems(out.log))}`.trim();
    else if (!out.plots.length && netlist.loops.length) error = netlist.loops.map((l) => l.text).join(" ");
    else if (!out.plots.length) error = `ngspice didn't produce results. ${plain(problems(out.log)) || "No message from ngspice."}`;
    else if (!rd.ownControl && rd.commands.length && out.plots.length < rd.commands.length) error = `ngspice stopped early (${out.plots.length} of ${rd.commands.length} results). ${plain(problems(out.log))}`;
    // Firmware that didn't run as it should gives no plot to trust (D0526). An operating point alone never starts it.
    if (!error && firmware?.error && out.plots.some((p) => /^transient/i.test(p.plotname))) error = firmware.error;
    // Where the emulator itself ended the run, its reason is the one to read, whatever ngspice says of it.
    const ended = out.stopped || out.timedOut ? undefined : firmware?.parts.find((p) => p.error);
    if (ended && !out.plots.length) error = `${ended.ref}: ${ended.error}`;
    if (error && fw && /d_process/i.test(out.log) && /unable to find definition|unknown model/i.test(out.log)) error = `${prep.simulator} can't run firmware: it has no d_process code model. Use the ngspice that comes with Qixi, or a newer one.`;
    // Verilog (D0527): ngspice ends well with every output at 0 V when it didn't run. No numbers then, whatever the plot says.
    const levels = vl ? verilogLevels(netlist.verilog, netlist.bridges, ((f) => (existsSync(f) ? readFileSync(f, "utf8") : undefined))(join(abs, DIGITAL_FILE))) : undefined;
    if (vl && !out.stopped && !out.timedOut) {
      const failed = verilogProblem(out.log, vl.compiled.marker, out.printed) ?? levels?.error;
      if (failed) error = error ? `${failed}. ${error}` : failed;
    }
    // The limit watcher (D0599): every run is judged here. A detail of a live run goes on, since it is laid over that run.
    let limits: LimitReport | undefined;
    if (!error) {
      const noCurrents = netlist.digital.length || netlist.firmware.length ? "no currents in this run: ngspice doesn't give them beside digital parts or firmware" : undefined;
      const watched = watchRun(prep.limitParts(), rd, out.plots, { mode: opts.stretch ? "goOn" : (opts.limits ?? "stop"), raw: join(abs, RAW_FILE), ...(noCurrents ? { noCurrents } : {}), inside: prep.devices.map((d) => d.path), ...(out.unread?.length ? { partial: true } : {}) });
      limits = watched.report;
      out.plots = watched.plots;
      // ngspice measured the whole run before anything was cut.
      if (limits.stopped.length && (rd.ownControl || /^\s*\.meas/im.test(rd.deck))) limits.notChecked.push({ ref: ".meas", why: "measured by ngspice over the whole run, past the first limit too" });
    }
    let made: Omit<SimRun, "uuid" | "at" | "by">;
    if (error) made = { ...runFromOutputEmpty(netlist, rd, prep.simulator), error };
    else {
      made = runFromDeck(netlist, rd, out.plots, prep.simulator, trimLog(out.log), { saveAll: !!opts.saveAll });
      if (dcFail && made.op) delete made.op;
      for (const r of prep.rails) {
        const level = railLevel(out.plots, r.node);
        if (level) r[level] = true;
      }
    }
    if (limits) made.limits = limits;
    made = { ...made, warnings: [...(out.unread ?? []).map((u) => `Too much for one run: ${u}.`), ...prep.vaWarnings, ...(error ? [] : deadRails(prep)), ...made.warnings, ...rd.warnings, ...(firmware ? [...firmware.warnings, ...((l) => (l ? [`Firmware: ${l}.`] : []))(speedLine(firmware))] : []), ...(vl ? [...vl.compiled.warnings.slice(0, 8).map((p) => `Icarus: ${problemText(p)}`), ...(levels?.warnings ?? []), ...((l) => (l ? [l] : []))(verilogFinished(out.log))] : [])] };
    const analyses = rd.ownControl ? ["the file's own .control script"] : rd.analyses.map((x) => (x.a ? describeAnalysis(x.a, rd.step) : x.line));
    return { rd, out, error, made, analyses, ...(firmware?.parts.length ? { firmware } : {}), seconds: Math.round((Date.now() - t0) / 100) / 10 };
  };

  /** run.json's common fields (Q0016): who, when, the cells it used with their revisions, the netlist source, the circuit. */
  const baseRecord = (prep: Prepared, actor: Actor, at: string, o: { why?: string | undefined; name?: string; tests: string[]; points: number; mode: RunRecordV2["mode"]; kind: RunRecordV2["kind"]; jobs?: number; netlist?: RunRecordV2["netlist"] }): RunRecordV2 => ({
    runSchemaVersion: 2,
    kind: o.kind,
    at,
    by: actorLabel(actor),
    actor: actor as unknown as Record<string, unknown>,
    ...(o.why ? { why: o.why } : {}),
    ...(o.name ? { name: o.name } : {}),
    state: "running",
    mode: o.mode,
    tests: o.tests,
    points: o.points,
    pointsDone: 0,
    failed: 0,
    ...(o.jobs ? { jobs: o.jobs } : {}),
    simulator: prep.simulator,
    cells: runCells(prep.netlist.designHash),
    netlist: o.netlist ?? [{ path: "/", view: "schematic" }],
    ...((c) => (c ? { config: c } : {}))(runConfig(prep.config)),
    ...(prep.fill ? { slot: { ...prep.fill.record, ...((k) => (k ? cellRevision(join(k, prep.fill!.record.path)) : {}))(ws()) } } : {}),
    circuitHash: prep.circuit.hash,
    testHashes: {},
    nodes: prep.netlist.nodes,
    standIns: prep.standIns,
    ties: prep.netlist.ties as unknown as Record<string, unknown>[],
    leftOut: [...prep.netlist.missing.map((m) => ({ ref: m.ref, why: m.why })), ...prep.netlist.disabled.map((ref) => ({ ref, why: "Sim.Enable is off" }))],
    // Q0020: what each part used; a bound device's schematic (a Netlist binding, Q0016) is its structural entry.
    // D0510: the bridges Zhinü added between digital pins and analog nets, with the facts each used.
    ...(prep.netlist.bridges.length ? { bridges: prep.netlist.bridges as unknown as Record<string, unknown>[] } : {}),
    ...(prep.netlist.digital.length ? { digital: prep.netlist.digital } : {}),
    partModels: [...prep.netlist.partModels.map((u) => ({ ...u })), ...prep.devices.map((b) => ({ ref: b.path, source: "schematic" as const, ...(b.cell ? { cell: b.cell } : {}), entry: "schematic", level: "structural", why: "a Netlist binding: the cell's schematic as a subcircuit" }))],
    warnings: [...prep.vaWarnings, ...deadRails(prep)],
    pid: process.pid,
  });
  /** The current setup's Netlist bindings (Q0016), [] when there's no setup. */
  const currentBindings = (): SetupBinding[] => {
    const d = host.designFolder?.();
    if (!d) return [];
    try {
      return readSetup(readFileSync(join(simViewDir(d), SIM_SETUP_FILE), "utf8")).netlist;
    } catch {
      return [];
    }
  };
  /** The testbench cell (this design's) and every cell it places, with their revisions (history position, hash). */
  const runCells = (designHash: string): RunRecordV2["cells"] => {
    const d = host.designFolder?.();
    const kb = ws();
    if (!d) return [];
    const cell = itemDir(d);
    const rel = kb ? relKey(kb, cell) : cell;
    const placed = placedCells(host.engine().state, kb);
    for (const b of currentBindings()) if (b.cell && !placed.some((p) => p.path === b.cell)) placed.push({ role: "placed", path: b.cell, ...(kb ? cellRevision(join(kb, b.cell)) : {}), source: b.view === "extracted" ? "extracted" : "schematic", ...(b.layoutRev ? { layoutRev: b.layoutRev } : {}) });
    return [{ role: "testbench", path: rel, ...cellRevision(cell), hash: designHash, source: "schematic" }, ...placed];
  };
  const writeRunFile = (view: string, runRel: string, rec: RunRecordV2) => writeFileSync(join(view, runRel, RUN_FILE), `${JSON.stringify(rec, null, 2)}\n`);
  /** The setup and test files as they ran (Q0016: a run never depends on what was edited later). */
  const freezeInputs = (view: string, runRel: string, tests: Record<string, string>, setupText?: string) => {
    for (const [t, text] of Object.entries(tests)) writeFileSync(join(view, runRel, `${t}.cir`), text.endsWith("\n") ? text : `${text}\n`);
    const cur = setupText ?? (existsSync(join(view, SIM_SETUP_FILE)) ? readFileSync(join(view, SIM_SETUP_FILE), "utf8") : undefined);
    if (cur !== undefined) writeFileSync(join(view, runRel, SIM_SETUP_FILE), cur);
  };

  // The simulation view (Q0016): its setup and runs of it.
  /** A cell's schematic (knowledge-base-relative folder) as a subcircuit: a testbench's device (Q0016). */
  const deviceSubckt = (cellPath: string) => {
    const kb = ws();
    if (!kb) throw new Error("No knowledge base");
    // The binding comes from setup.json, which an agent may write: only a cell folder inside the knowledge base.
    const rel = cellPath.replace(/\\/g, "/");
    const abs = resolvePath(kb, rel);
    if (isAbsolute(rel) || rel.split("/").includes("..") || !isInside(abs, kb)) throw new Error(`${cellPath}: a Netlist binding's cell is a folder inside the knowledge base (e.g. projects/preamp/preamp)`);
    const files = readProjectDir(join(abs, "views", "schematic"));
    if (!files) throw new Error(`${cellPath} has no schematic`);
    const project = loadProject(files).project;
    const name = subcktName(cellNameOf(cellPath) || project.name);
    const n = netlistOf(true, [], project);
    const refusal = netlistRefusal(n);
    if (refusal) throw new Error(`${cellPath}: ${refusal}`);
    return { ...deviceSubckt0(n, name), name };
  };
  /** A run's slot fill (Qixi Q0045) for the open bench: its model per slot designator and where the run is saved. */
  const fillFor = (p: { fill: string; entry?: string; pins?: Record<string, string> }): SlotFill => {
    const kb = ws();
    const d = host.designFolder?.();
    if (!kb || !d) throw new Error("A slot is filled on a bench in the knowledge base: open the bench first");
    const bench = relKey(kb, itemDir(d));
    // No slot: in its README: the parts using a model entry of a cell the bench tests (as the netlist chose them).
    const slotByModel = (ids: string[]) => [...new Set(netlistOf().partModels.filter((u) => !!(u as { cell?: string }).cell && ids.includes((u as { cell?: string }).cell!)).map((u) => u.ref))].sort();
    return resolveFill(kb, bench, p, { models: netlistModels(loadModels(kb)), slotByModel, deviceSubckt, portsCount: (cell) => { try { return deviceSubckt(cell).ports.length; } catch { return undefined; } } });
  };
  const setupHost: RunHost = {
    // The folder sim.run writes to (a fixture's or a KiCad demo's copy in the knowledge base is made on first use).
    designFolder: () => host.designFolder?.() ?? (host.workspace?.() ? host.exportDir() : undefined),
    folderIfAny: () => host.designFolder?.() ?? undefined,
    testNames: () => Object.keys(host.engine().state.sims ?? {}),
    kbRoot: () => host.workspace?.(),
    cellName: () => host.cellName?.() ?? host.engine().state.name,
    filesChanged: () => host.filesChanged(),
    testFiles: () => Object.fromEntries(Object.values(host.engine().state.sims ?? {}).map((f) => [f.name, { text: f.text, author: f.author, ...(f.approved ? { approved: f.approved } : {}) }])),
    writeTestFile: (actor, name, text, why) => {
      host.engine().dispatch(actor, { type: "sim.file.write", args: { name, text, copied: true } }, { why });
    },
    deviceSubckt,
    ...(host.evaluate ? { evaluate: host.evaluate } : {}),
    ...(host.makeCell ? { makeCell: host.makeCell } : {}),
  };
  return {
    ...setupHandlers(setupHost),
    ...runHandlers(setupHost, { prepareRun, personsOwn, runTest, baseRecord, deadRails, writeRunFile, freezeInputs, netlistOf: () => netlistOf(), boardLinesNow: () => boardLinesNow(netlistOf()), keepRaw: (a: Actor) => host.keepRaw?.(a) ?? SIM_KEEP_RAW_DEFAULT, resolveFill: fillFor }),
    ...verilogHandlers({ engine: () => host.engine(), kb: ws, designFolder: () => host.designFolder?.() ?? undefined, makeDesignFolder: simDir, configDir: () => host.configDir?.(), ownersCall: () => host.ownersCall?.() ?? true, netlist: () => netlistOf(true), ngspice: () => findNgspice(), filesChanged: () => host.filesChanged(), changed }),
    ...firmwareHandlers({ engine: () => host.engine(), kb: ws, designFolder: () => host.designFolder?.() ?? undefined, makeDesignFolder: simDir, filesChanged: () => host.filesChanged(), changed }),
    "sim.solve": ({ elements }) => solveCircuit(elements && circuitElements(elements)),
    "sim.status": async ({ fresh }) => ({ ...(await findNgspice(!!fresh)), ...(process.platform === "linux" ? { box: await boxState() } : {}), openvaf: await findOpenvaf(!!fresh), xspice: await findXspice(!!fresh) }),
    "sim.netlist": ({ write, row }) => {
      // A config of the cell (Qixi Q0007, Q0021): the simulation leaves its unfitted parts out and takes each part's model by its rule.
      const r = row ? projectForRow(host.workspace?.(), host.designFolder?.() ?? undefined, host.engine().state, row, { dropUnfitted: true, models: modelsFor(host.workspace?.(), host.engine().state) }) : undefined;
      const n = r ? netlistOf(true, [], r.project, entriesOf(r.uses), undefined, undefined, undefined, undefined, r.by?.modelWarnings) : netlistOf();
      let file: string | undefined;
      if (write) {
        const dir = exportsDirOf(host.exportDir(), "spice"); // derived/exports/spice in a v6 cell (Qixi Q0008)
        mkdirSync(dir, { recursive: true });
        file = placeOf(dir, `${host.engine().state.rootFile.replace(/\.kicad_sch$/, "")}.cir`);
        // A snapshot for another simulator (D0140): said in the file, since simulations here use circuit.cir, not this.
        const [title, ...rest] = n.text.split("\n");
        writeFileSync(file, [title, `* Snapshot exported ${new Date().toISOString()}: not used by Zhinü's simulations, which include circuit.cir (always current).`, ...rest].join("\n"));
        host.filesChanged();
      }
      return {
        text: n.text,
        hash: n.hash,
        designHash: n.designHash,
        ...(file ? { file } : {}),
        elements: n.elements.map((e) => ({ ref: e.ref, ...(e.unit ? { unit: e.unit } : {}), name: e.name, source: e.source, model: e.model, symbolId: e.symbolId, pins: e.pins, ...(e.library ? { library: e.library } : {}) })),
        missing: n.missing,
        disabled: n.disabled,
        warnings: n.warnings,
        sheetAnalyses: n.sheetAnalyses,
        inert: n.inert,
        ties: n.ties,
        loops: n.loops,
        pinChecks: n.pinChecks,
        partModels: n.partModels,
        ...(n.bridges.length ? { bridges: n.bridges } : {}),
        ...(n.digital.length ? { digital: n.digital } : {}),
      };
    },
    "sim.run": async (params, client) => {
      const { record, facts, overlays, why, saveAll } = params;
      const stretch = (params as { [STRETCH]?: Stretch })[STRETCH];
      const ended = asked()?.startSimulation(); // one of the person's (Q0059): refused before anything changes
      try {
      const e = host.engine();
      const dir = simDir();
      const human = client.actor.kind === "human" && (host.ownersCall?.() ?? true);
      // Everything that can refuse the run comes first, so a refused or impossible run doesn't change the design (D0124).
      // 1. The sim file to run: as it is, with the form's lines set (written below), or a scratch deck.
      let name: string;
      let text: string;
      let author: "human" | "agent";
      let approved = false, own = false;
      let write: { text: string; why: string } | undefined;
      if (params.text !== undefined) {
        name = SCRATCH_SIM;
        // Lines added after the circuit; a whole file (with its title line) only when it includes circuit.cir itself.
        text = /circuit\.cir/i.test(params.text) ? params.text : `Quick check (not saved as a simulation)\n.include ${SIM_CIRCUIT_INCLUDE}\n${params.text}`;
        author = human ? "human" : "agent";
        own = client.actor.kind === "human";
      } else {
        let f = params.sim ? e.state.sims?.[params.sim] : undefined;
        if (params.analysis) {
          const a = SimAnalysis.safeParse(params.analysis);
          if (!a.success) throw new Error(`sim.run: analysis: ${a.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
          const st = params.step === undefined ? undefined : SimStep.safeParse(params.step);
          if (st && !st.success) throw new Error(`sim.run: step: ${st.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
          name = params.sim ?? a.data.kind;
          f = e.state.sims?.[name];
          const change = { analysis: a.data, step: st?.data ?? null };
          text = f ? setFormLines(f.text, change) : newSimText(describeAnalysis(a.data), change);
          if (!f || text !== f.text) write = { text, why: why ?? `simulation ${name}: ${describeAnalysis(a.data, st?.data)}` };
        } else {
          if (!params.sim) throw new Error("sim.run: give `sim` (a sim file), `analysis` or `text`");
          name = params.sim;
          if (!f) throw new Error(`No simulation ${name} (there are: ${Object.keys(e.state.sims ?? {}).join(", ") || "none"})`);
          text = f.text;
        }
        // Who the file counts as written by after this run's write (sim.file.write's rule: a person's edit keeps an agent's unapproved risky lines agent-written).
        author = f?.author ?? (human ? "human" : "agent");
        if (write && !human) author = "agent";
        if (write && human && !(f?.author === "agent" && f.approved?.hash !== simTextHash(f.text) && simFileRisks(text).some((r) => simFileRisks(f!.text).some((o) => o.text.trim() === r.text.trim())))) author = "human";
        own = !f || personsOwn(name, f.text);
        approved = !!f?.approved && f.approved.hash === simTextHash(text);
      }
      // 2.–4. Safety, ngspice, then the design's changes (the file's lines, stand-ins) and the netlist.
      const prep = await prepareRun(client.actor, [{ name, text, author, approved, own }], {
        standIns: record !== false,
        ...(stretch ? { stretch } : {}),
        beforeChange: () => {
          if (write) e.dispatch(client.actor, { type: "sim.file.write", args: { name, text: write.text, ...(human ? {} : { copied: true }) } }, { why: write.why });
        },
      });
      // Only the setup's own runs have the board's copper (D0535): said, not left to be noticed.
      if (setupCopper(join(simViewDir(dir), SIM_SETUP_FILE)) === "board") {
        const said = "As drawn: the setup asks for the board's capacitance, which only a run of the setup itself adds (Run in the Simulation window, sim_setup_run). It isn't in this run.";
        prep.vaWarnings.push(said);
        stretch?.notes?.push(said);
      }
      const put = stretch ? stretchCircuit(prep.netlist, stretch) : undefined;
      const at = new Date().toISOString();
      // Q0016: one run shape. A sim file's run is a one-point run (runs/<time>/points/1/<sim>/); a scratch deck's is scratch/<time>/.
      const view = simViewDir(dir);
      const scratch = name === SCRATCH_SIM;
      const runRel = newRunDir(view, at, scratch ? "scratch" : "runs");
      const pointRel = scratch ? runRel : simPaths.point(runRel.slice(SIM_RUNS_DIR.length + 1), 1, 1, name);
      mkdirSync(join(view, pointRel), { recursive: true });
      let r: Awaited<ReturnType<typeof runTest>>;
      try {
        const run = () => (stretch?.signal?.throwIfAborted(), stretch?.check?.(), runTest(prep, client.actor, { name, text: [text, ...(put?.lines ?? [])].join("\n") }, join(view, pointRel), { ...(saveAll ? { saveAll } : {}), ...(params.limits ? { limits: params.limits } : {}), ...(stretch && put ? { stretch, point: { params: [], alters: put.alters }, onStart: (id: string) => stopWith(stretch.signal, id) } : {}), label: stretch ? "simulate a stretch of the live run in detail" : `simulate ${name}` }));
        r = await (ended ? withJobSlot(run) : run());
        host.still?.(); // an answer in a shared room that was stopped meanwhile keeps nothing
      } catch (err) {
        rmSync(join(view, runRel), { recursive: true, force: true });
        throw err;
      }
      if (r.out.stopped) {
        // Stopped by someone: no run is recorded and its folder goes; the caller gets the error.
        rmSync(join(view, runRel), { recursive: true, force: true });
        throw new Error(`The simulation was stopped: ${r.out.stopped}.`);
      }
      const { rd, error } = r;
      let made: Omit<SimRun, "uuid" | "at" | "by"> = { ...r.made, sim: name, dir: `${SIMS_DIR}/${pointRel}`, circuitHash: prep.circuit.hash, simHash: simTextHash(text) };

      // 6. Record: facts and overlays (op), the run in memory; run.json and results.jsonl in its folder.
      let run: SimRun = { ...made, uuid: "", at, by: actorLabel(client.actor) };
      let recorded = false;
      if (record !== false && !error) {
        const rr = e.dispatch(client.actor, { type: "sim.run.record", args: { run: made, ...(facts !== undefined ? { facts } : {}), ...(overlays !== undefined ? { overlays } : {}) } }, { why: why ?? `simulated: ${name}` });
        run = e.state.simulation!.runs[rr.created[0]!]!;
        recorded = true;
      }
      made = run;
      const folder = runRel.split("/")[1]!;
      const files = [DECK_FILE, LOG_FILE, ...(r.out.plots.length ? [RAW_FILE] : [])];
      const rec: RunRecordV2 & Record<string, unknown> = {
        ...baseRecord(prep, client.actor, at, { why, tests: scratch ? [SCRATCH_SIM] : [name], points: 1, mode: scratch ? "scratch" : "single", kind: scratch ? "scratch" : "run" }),
        state: error ? "failed" : "done",
        pointsDone: 1,
        failed: error ? 1 : 0,
        finishedAt: new Date().toISOString(),
        testHashes: { [scratch ? SCRATCH_SIM : name]: simTextHash(text) },
        ...(error ? { error } : {}),
        // Format 1's fields the session rebuilds a run in memory from (files.ts runFromFolder).
        uuid: run.uuid || fnv1a64(runRel),
        analysis: made.analysis,
        ...(made.step ? { step: made.step } : {}),
        models: made.models,
        netlistHash: made.netlistHash,
        designHash: prep.netlist.designHash,
        analyses: r.analyses,
        ...(made.op ? { op: made.op } : {}),
        ...(made.limits ? { limitMode: made.limits.mode, limits: made.limits } : {}),
        recorded,
        ...(saveAll ? { saveAll: true } : {}),
      };
      writeRunFile(view, runRel, rec);
      if (!scratch) {
        writeFileSync(join(view, runRel, RESULTS_FILE), resultLineText({ point: 1, dir: "1", values: {}, tests: { [name]: { state: error ? "failed" : "done", ...(error ? { error } : {}), analyses: r.analyses, warnings: [], files, ...(made.op ? { op: made.op } : {}), ...(made.limits ? { limits: limitPoint(made.limits) } : {}) } }, outputs: {}, ...(error ? { pass: false } : {}), at }));
        freezeInputs(view, runRel, { [name]: text });
      }
      void folder;
      // Old raw results go only when the person set `simKeepRaw` (D0158; Q0016: by default every run keeps its out.raw).
      const keep = host.keepRaw?.(client.actor) ?? SIM_KEEP_RAW_DEFAULT;
      if (keep > 0) cleanRuns(dir, keep);
      host.filesChanged();
      return { run, recorded, added: prep.added, standIns: rec.standIns.map((x) => ({ ref: x.ref, standIn: x.standIn, summary: x.summary, auto: x.auto })), ...(r.firmware ? { firmware: { parts: r.firmware.parts, warnings: r.firmware.warnings, seconds: r.firmware.seconds, firmwareSchemaVersion: 1 as const } } : {}), noModel: prep.netlist.missing.map((m) => ({ ref: m.ref, why: m.why })), log: r.out.log };
      } finally {
        ended?.();
      }
    },

    "sim.files": (_p, client) => {
      const e = host.engine();
      const dir = simDirIfAny();
      const runs = dir ? listRuns(dir) : [];
      const netlist = netlistOf();
      const circuitHash = fnv1a64(netlist.circuit);
      const sims = Object.values(e.state.sims ?? {}).sort((a, b) => a.name.localeCompare(b.name));
      const hashes = new Map(sims.map((f) => [f.name, simTextHash(f.text)]));
      // A run with the board's capacitance (D0535) is compared with the circuit as it would be now with it.
      const withBoard = new Map<string, boolean>();
      let boardHash: string | undefined;
      const hashFor = (r: (typeof runs)[number]) => {
        if (!dir || r.record.circuitHash === circuitHash) return circuitHash;
        let b = withBoard.get(r.runDir);
        if (b === undefined) withBoard.set(r.runDir, (b = setupCopper(join(simViewDir(dir), r.runDir.slice(SIMS_DIR.length + 1), SIM_SETUP_FILE)) === "board"));
        if (!b) return circuitHash;
        if (boardHash === undefined) {
          const lines = boardLinesNow(netlist);
          boardHash = lines ? fnv1a64(withAdded(netlist.circuit, addedText(currentBindings().filter((x) => x.cell).map((x) => deviceSubckt(x.cell!).text).join("\n"), lines))) : "";
        }
        return boardHash;
      };
      const info = (r: (typeof runs)[number]) => ({
        sim: r.sim, dir: r.dir, at: r.record.at, by: r.record.by, analyses: r.record.analyses,
        ...(r.record.error ? { error: r.record.error } : {}),
        outOfDate: outOfDate(r.record, hashFor(r), r.sim === SCRATCH_SIM ? undefined : hashes.get(r.sim)),
        files: r.files, standIns: r.record.standIns, ties: r.record.ties,
        ...(r.record.migrated ? { migrated: true } : {}),
      });
      return {
        sims: sims.map((f) => {
          const risks = simFileRisks(f.text);
          const latest = runs.find((r) => r.sim === f.name);
          return {
            name: f.name, path: simFilePath(f.name), text: f.text, hash: hashes.get(f.name)!, form: simForm(f.text), author: f.author, risks,
            needsApproval: risks.some((r) => r.kind !== "script" || !(client.actor && mayScript(client.actor) && personsOwn(f.name, f.text))) && f.author === "agent" && f.approved?.hash !== hashes.get(f.name),
            ...(latest ? { latest: info(latest) } : {}),
          };
        }),
        runs: runs.map(info),
        circuit: dir && existsSync(placeOf(dir, CIRCUIT_FILE)) ? { path: CIRCUIT_FILE, hash: circuitHash } : null,
        dir: dir ?? null,
      };
    },
    "sim.circuit": () => {
      const dir = simDirIfAny();
      const n = netlistOf();
      // A deck that would reach outside isn't written either (a sim file includes circuit.cir, D0124 review).
      return dir && !n.risks.length ? writeCircuit(dir, n.circuit) : null;
    },
    "sim.runs.remove": ({ dir: rel }, client) => {
      const dir = simDirIfAny();
      if (!dir) throw new Error("This design has no folder, so it has no runs");
      // Accepts the run folder or any folder inside it (a point's test folder, as sim.files lists it): the whole run goes.
      const runRel = removeRun(dir, rel.startsWith(`${SIMS_DIR}/`) ? rel : `${SIMS_DIR}/${rel}`);
      const e = host.engine();
      for (const mem of Object.values(e.state.simulation?.runs ?? {}).filter((r) => r.dir === runRel || r.dir?.startsWith(`${runRel}/`))) e.dispatch(client.actor, { type: "sim.run.remove", args: { run: mem.uuid } }, { why: `removed run ${runRel}` });
      host.filesChanged();
      return { removed: rel };
    },
    "sim.runs.clean": ({ keep }) => {
      const dir = simDirIfAny();
      if (!dir) return { removed: [], freed: 0 };
      const r = cleanRuns(dir, Math.max(0, Math.floor(keep)));
      host.filesChanged();
      return r;
    },
    "sim.part": async ({ symbol }) => {
      const firmware = partFirmware(host.engine().state, symbol, host.designFolder?.() ?? undefined);
      const verilog = await partVerilog(host.engine().state, symbol, host.designFolder?.() ?? undefined, host.configDir?.(), () => findNgspice());
      return { ...partInfo(host.engine().state, symbol, netlistOf(!!verilog?.file), netlistModels(modelsFor(ws(), host.engine().state))), ...(firmware ? { firmware } : {}), ...(verilog ? { verilog } : {}) };
    },

    // The model library (D0122).
    "sim.model.list": async ({ part, cell }) => {
      let all = loadModels(ws()).map(modelInfo);
      if (cell) {
        const dir = cellModelEntries(ws(), cell).dir;
        all = all.filter((m) => m.cellDir === dir);
      } else all = all.filter((m) => m.doc.form !== "kicad"); // a library cell's KiCad fields: listed per cell (`cell`), not in the whole library
      const k = part?.trim().toLowerCase();
      const models = k ? all.filter((m) => [m.doc.part.mpn, ...m.doc.part.aliases].some((a) => a.toLowerCase() === k) || m.doc.id.toLowerCase() === k || (m.doc.formerIds ?? []).some((f) => f.toLowerCase() === k)) : all;
      return { models, openvaf: await findOpenvaf() };
    },
    "sim.model.entries": ({ cell }) => cellModelEntries(ws(), cell),
    "sim.model.link": async (p, client) => {
      const e = await linkModel(ws(), p, client.actor);
      changed();
      return { model: modelInfo(e), message: `${e.doc.id} links to ${e.doc.link?.cell}:${e.doc.link?.entry} (a link, not a copy). ${e.linked ? "" : "The linked entry wasn't found, so it isn't used. "}Not the default until it is made one (sim_model_validate).` };
    },
    "sim.model.write": async (params, client) => {
      const p = SimModelWrite.safeParse(params);
      if (!p.success) throw new Error(`sim.model.write: ${p.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
      const { entry, message, lint, madeCell } = await writeModel(ws(), p.data, client.actor);
      changed();
      if (madeCell) host.filesChanged();
      const pinCheck = pinCheckOf(entry.doc);
      const wantValidate = params.validate ?? true;
      if (!wantValidate || !entry.doc.checks.length) return { model: modelInfo(entry), message, lint, pinCheck };
      if (!(await findNgspice()).available) return { model: modelInfo(entry), message, lint, pinCheck, validateError: "ngspice isn't installed, so the checks didn't run" };
      try {
        const v = await validateModel(ws(), entry.doc.id, client.actor);
        changed();
        return { model: modelInfo(v.entry), message, lint, pinCheck, validation: v.validation };
      } catch (e) {
        return { model: modelInfo(findModel(ws(), entry.doc.id) ?? entry), message, lint, pinCheck, validateError: (e as Error).message };
      }
    },
    "sim.model.validate": async ({ id, makeDefault }, client) => {
      const v = await validateModel(ws(), id, client.actor, makeDefault === undefined ? {} : { makeDefault });
      changed();
      return { model: modelInfo(v.entry), validation: v.validation, pinCheck: pinCheckOf(v.entry.doc) };
    },
    "sim.model.review": async ({ id, level, note }, client) => {
      const e = await reviewModel(ws(), id, client.actor, level, note);
      changed();
      return { model: modelInfo(e) };
    },
    "sim.model.default": async ({ id, on }, client) => {
      const e = await setDefault(ws(), id, client.actor, on);
      changed();
      return { model: modelInfo(e) };
    },
    // Fitted to a datasheet reading (D0136): the class's template, its parameters fitted to the reading's points, then written and validated like any model.
    "sim.model.fit": async ({ mpn, form, maxIterations, write, cell, entry }, client) => {
      const d = findDatasheet(ws(), mpn);
      if (!d) throw new Error(`No reading of ${mpn}: read its datasheet first (datasheet.read)`);
      const fit = await fitFromDatasheet(d.doc, { ...(form ? { form } : {}), ...(maxIterations ? { maxIterations } : {}) });
      const pts = fit.results.flatMap((c) => c.points);
      const said = `${fit.pass ? "Every point passes" : `${pts.filter((p) => !p.pass).length} of ${pts.length} points still fail`} after ${fit.evaluations} ngspice evaluations (${fit.seconds} s, ${fit.stopped}).`;
      if (write === false) return { fit, message: `${said} Not written (write: false).` };
      const w = await writeModel(ws(), SimModelWrite.parse({ ...fitToWrite(d.doc, fit, client.actor), ...(cell ? { cell } : {}), ...(entry ? { entry } : {}) }), client.actor);
      changed();
      const v = await validateModel(ws(), w.entry.doc.id, client.actor);
      changed();
      return { fit, model: modelInfo(v.entry), validation: v.validation, message: `${said} Written to ${w.entry.file} (entry ${w.entry.doc.entry} of ${w.entry.doc.cell}); ${v.validation.pass ? (v.entry.doc.default ? "its checks pass, so it is the part's default model" : "its checks pass, but another entry of the cell is the default (sim_model_validate make_default true takes over)") : "its checks don't all pass, so it isn't used yet"}. Unverified until a person verifies it.` };
    },
  };
}
