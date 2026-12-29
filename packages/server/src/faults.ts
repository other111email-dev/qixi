/**
 * The session's faults.* methods (D0117, PLAN §5.19): generate the open
 * design's fault library (built-in DC solver, plus the user's ngspice when
 * installed), keep it as knowledge next to the design, report on it, and let
 * agents and people add reasoned rows and check rows.
 *
 * Two files in the design's knowledge folder (`knowledge/faults/`, the item's
 * knowledge folder in the D0108 layout):
 *  - `library.json`: the generated library, derived data written by the host
 *    (like the enriched netlist), not by saveProject, so it isn't on the undo
 *    stack and a design save leaves it alone (`isManaged` in workspace.ts). It
 *    also carries the reasoned rows and verifications merged in, so readers
 *    (the diagnosis engine) need only this file.
 *  - `reasoned.jsonl`: reasoned rows and verifications, append-only, written
 *    through the knowledge base engine (kind "fault", D0111) so each line is
 *    checked and carries its writer (D0016). It is the source of truth for
 *    them: they survive any regeneration and win over generated rows with the
 *    same id. Only a human may set acknowledged or verified.
 *
 * And the circuits its simulated rows were solved in (D0182): one ngspice
 * deck per neighbourhood under the design's `sims/faults/`, written with the
 * library, so a person can open, check and run them (`faults.circuit`).
 * Only files that start with Zhinü's mark are ever removed there.
 *
 * Parsed libraries, staleness and reports are cached, so the panel asking
 * after every edit costs little on a big board.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  checkFaultDeck, FAULT_CIRCUITS_DIR, FAULT_DECK_MARK, type FaultCircuitFileOut,
  type Actor, designKey, emptyFaultLog, type FaultLog, type FaultLogLine, mergeFaultLog, parseFaultLog, type DiagnosisContext, type Engine, FAULT_LIBRARY_FILE, FAULT_LOG_FILE, faultLogFromNodes, OLD_FAULT_LIBRARY_FILE, type FaultReport, faultLibraryStale, FaultLibrary, faultReport, faultReportText,
  FaultRow, type FaultStaleness, fmeaCsv, fmeaAtStage, fmeaKnowledgeCsv, fmeaKnowledgeTable, fmeaNodes, FMEA_REPORT_DIR, fmeaRowsToWrite, isFmeaNode, resolveChains, generateFaultLibrary, type Methods, type PadLookup, pageTable, reasonedRow, type RowVerification, type Solver,
} from "@zhinu/core";
import { writeNode } from "@zhinu/kb-host";
import { fmeaPdf } from "./fmea-pdf.ts";
import { writerOf } from "./units.ts";
import { isKb, placeOf } from "./workspace.ts";

type FaultsMethod = Extract<keyof Methods, `faults.${string}`>;
type Handlers = { [M in FaultsMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

/** The fault libraries (and logs, and circuit files) of designs without a folder, by design id: for the session only. */
export class FaultsKept {
  readonly library = new Map<string, FaultLibrary>();
  readonly log = new Map<string, FaultLog>();
  /** Design id → path → text. */
  readonly circuits = new Map<string, Map<string, string>>();
  /** A KiCad file became a cell at its first save (Qixi Q0084): what was kept for it goes on, and into its folder when next read. */
  rename(from: string, to: string): void {
    for (const m of [this.library, this.log, this.circuits] as Map<string, unknown>[]) if (m.has(from)) m.set(to, m.get(from)).delete(from);
  }
}

export interface FaultsHost {
  /** What is kept in memory (the session's, so that it can follow a cell's new id). */
  kept: FaultsKept;
  engine(): Engine;
  /** The workspace (knowledge base root), if this server has one. */
  workspace(): string | undefined;
  /** The open design's folder (absolute), when it has one in the workspace. */
  dir(): string | undefined;
  /** The design's id (to keep a library in memory when there is no folder). */
  designId(): string | undefined;
  /** The workspace-relative item folder, for `FaultLibrary.item`. */
  item(): string | undefined;
  /** The user's ngspice as a solver, when installed. */
  ngspice(): Promise<{ solve: Solver; name: string } | undefined>;
  /** The parts' pads (D0198): the design's board when it has one, else the footprint library; for neighbouring pins. */
  pads?(): PadLookup | undefined | Promise<PadLookup | undefined>;
  changed(): void;
  /** Files in the design's folder changed (the explorer lists them again). */
  filesChanged?(): void;
}

/** A fault circuit's path in the design's folder: only `sims/faults/<name>.cir`. */
const CIRCUIT_PATH = /^sims\/faults\/[A-Za-z0-9][\w.-]*\.cir$/;

/**
 * Write the regenerated neighbourhoods' circuit files and remove Zhinü's own
 * files there that no row links to any more (removed or rules-only
 * neighbourhoods). Files without Zhinü's mark are a person's, and stay.
 */
export function writeCircuits(dir: string, circuits: readonly FaultCircuitFileOut[], lib: FaultLibrary): { written: string[]; removed: string[] } {
  const root = placeOf(dir, FAULT_CIRCUITS_DIR);
  const written: string[] = [];
  const removed: string[] = [];
  for (const c of circuits) {
    if (!CIRCUIT_PATH.test(c.file)) continue;
    const f = placeOf(dir, c.file);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(`${f}.tmp`, c.text);
    renameSync(`${f}.tmp`, f);
    written.push(c.file);
  }
  const linked = new Set(lib.rows.flatMap((r) => (r.circuit ? [r.circuit.file] : [])));
  if (existsSync(root)) {
    for (const name of readdirSync(root)) {
      const rel = `${FAULT_CIRCUITS_DIR}/${name}`;
      if (!name.endsWith(".cir") || linked.has(rel)) continue;
      const f = join(root, name);
      if (!readFileSync(f, "utf8").startsWith(FAULT_DECK_MARK)) continue;
      rmSync(f);
      removed.push(rel);
    }
  }
  return { written, removed };
}

const who = (a: Actor) => (a.kind === "agent" ? a.model : a.id);

export const libraryPath = (dir: string) => placeOf(dir, FAULT_LIBRARY_FILE);
export const logPath = (dir: string) => placeOf(dir, FAULT_LOG_FILE);

/** Before e19 the library was in the view's knowledge/ (generated: it moved to derived/, Qixi Q0012). */
const oldLibraryPath = (dir: string) => placeOf(dir, OLD_FAULT_LIBRARY_FILE);

export function readLibrary(dir: string): FaultLibrary | undefined {
  const f = existsSync(libraryPath(dir)) ? libraryPath(dir) : oldLibraryPath(dir);
  if (!existsSync(f)) return undefined;
  return FaultLibrary.parse(JSON.parse(readFileSync(f, "utf8")));
}

export function writeLibrary(dir: string, lib: FaultLibrary): string {
  const f = libraryPath(dir);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(`${f}.tmp`, `${JSON.stringify(lib)}\n`);
  renameSync(`${f}.tmp`, f);
  // The old place (before e19): the new file replaces it.
  if (existsSync(oldLibraryPath(dir))) rmSync(oldLibraryPath(dir));
  return f;
}

/** The old log file (before e19), still read; new notes are `fault-note` nodes in the design's knowledge (Q0012). */
export const readLog = (dir: string): FaultLog => (existsSync(logPath(dir)) ? parseFaultLog(readFileSync(logPath(dir), "utf8")) : emptyFaultLog());
/** The log: the design's fault-notes (e19) over the old log file's lines. */
export const faultLogOf = (project: { knowledgeNodes?: Record<string, Record<string, unknown>> }, dir: string | undefined): FaultLog =>
  faultLogFromNodes(Object.values(project.knowledgeNodes ?? {}), dir ? readLog(dir) : undefined);
const mergeLog = mergeFaultLog;
type LogLine = FaultLogLine;

export function faultsHandlers(host: FaultsHost): Handlers {
  const { library: memory, log: memoryLog, circuits: memoryCircuits } = host.kept;
  /** Parsed and merged library per file version. */
  let cache: { key: string; notes: unknown; lib: FaultLibrary } | undefined;
  let staleCache: { state: unknown; lib: FaultLibrary; pads: unknown; stale: FaultStaleness } | undefined;
  let reportCache: { lib: FaultLibrary; context: DiagnosisContext; report: FaultReport } | undefined;

  const fileKey = (f: string) => (existsSync(f) ? `${statSync(f).mtimeMs}:${statSync(f).size}` : "-");
  const logOf = (): FaultLog => {
    const dir = host.dir();
    const id = host.designId();
    const base = faultLogOf(host.engine().state, dir);
    const ml = !dir && id ? memoryLog.get(id) : undefined;
    if (ml) for (const [k, v] of ml.rows) base.rows.set(k, v);
    if (ml) for (const [k, v] of ml.checks) base.checks.set(k, v);
    return base;
  };
  const load = (): FaultLibrary | undefined => {
    const dir = host.dir();
    const id = host.designId();
    const kept = id ? memory.get(id) : undefined;
    if (!dir) return kept ? mergeLog(kept, logOf()) : undefined;
    // Generated before the design had a folder (a KiCad design gets one on its first change): move it there.
    if (!existsSync(libraryPath(dir)) && kept && id) {
      writeLibrary(dir, kept);
      writeCircuits(dir, [...(memoryCircuits.get(id) ?? [])].map(([file, text]) => ({ key: file, basis: "", file, text })), kept);
      memoryCircuits.delete(id);
      memory.delete(id);
      const ml = memoryLog.get(id);
      if (ml) for (const r of ml.rows.values()) appendLine(dir, { id: lineId(r.id, 0), kind: "fault", title: r.id, at: new Date().toISOString(), row: r });
      memoryLog.delete(id);
    }
    const notes = host.engine().state.knowledgeNodes;
    const key = `${dir}|${fileKey(libraryPath(dir))}|${fileKey(oldLibraryPath(dir))}|${fileKey(logPath(dir))}`;
    if (cache?.key === key && cache.notes === notes) return cache.lib;
    const stored = readLibrary(dir);
    if (!stored) return undefined;
    const lib = mergeLog(stored, logOf());
    cache = { key, notes, lib };
    return lib;
  };
  const save = (lib: FaultLibrary): string | undefined => {
    const dir = host.dir();
    host.changed();
    if (dir) return writeLibrary(dir, lib);
    const id = host.designId();
    if (id) memory.set(id, lib);
    return undefined;
  };
  // With the same pads as generating, so attaching a board makes pin-pair rows stale (batch-6 C).
  const stale = async (lib: FaultLibrary): Promise<FaultStaleness> => {
    const pads = await host.pads?.();
    const state = host.engine().state;
    if (staleCache && staleCache.state === state && staleCache.lib === lib && staleCache.pads === pads) return staleCache.stale;
    staleCache = { state, lib, pads, stale: faultLibraryStale(state, lib, pads) };
    return staleCache.stale;
  };
  const report = (lib: FaultLibrary, context: DiagnosisContext): FaultReport => {
    if (reportCache && reportCache.lib === lib && reportCache.context === context) return reportCache.report;
    reportCache = { lib, context, report: faultReport(lib, context) };
    return reportCache.report;
  };

  const lineId = (row: string, n: number) => `fault.${(host.item() ?? host.designId() ?? "design").replace(/[\s/#"'<>]+/g, "_")}.${row.replace(/[\s/#"'<>]+/g, "_")}.${n}`;
  function appendLine(dir: string, line: LogLine) {
    const f = logPath(dir);
    mkdirSync(dirname(f), { recursive: true });
    appendFileSync(f, `${JSON.stringify(line)}\n`);
  }
  /** Append through the knowledge base engine (checked, writer recorded); a workspace that isn't a knowledge base gets the line directly. */
  const record = async (line: Omit<LogLine, "id" | "kind" | "at">, rowId: string, actor: Actor): Promise<string> => {
    const dir = host.dir();
    const at = new Date().toISOString();
    if (!dir) {
      const id = host.designId();
      if (!id) throw new Error("No cell open");
      const ml = memoryLog.get(id) ?? emptyFaultLog();
      if (line.row) ml.rows.set(line.row.id, line.row);
      if (line.verify) ml.checks.set(line.verify.row, { basis: line.verify.basis, verification: line.verify.verification });
      ml.lines++;
      memoryLog.set(id, ml);
      return "Kept for this session (the design has no folder yet).";
    }
    // A fault-note in the design's knowledge (e19, Qixi Q0012): saved with the cell, its writer on the line.
    void at;
    host.engine().dispatch(actor, { type: "knowledge.faultNote", args: { row: rowId, ...(line.row ? { reasoned: line.row as unknown as Record<string, unknown> } : {}), ...(line.verify ? { check: { basis: line.verify.basis, verification: line.verify.verification as unknown as Record<string, unknown> } } : {}) } });
    host.changed();
    return `Recorded as a fault-note on ${rowId} in the cell's knowledge.`;
  };

  return {
    "faults.generate": async ({ full, ngspice, all, fmea }, client) => {
      const e = host.engine();
      const spice = ngspice === false ? undefined : await host.ngspice();
      const previous = load();
      const log = logOf();
      const item = host.item();
      const pads = await host.pads?.();
      const r = await generateFaultLibrary(e.state, { ...(previous ? { previous } : {}), ...(full ? { full } : {}), ...(pads ? { pads } : {}), reasoned: [...log.rows.values()], ...(spice ? { solve: spice.solve, solverName: spice.name } : {}), ...(item ? { item } : {}) });
      const lib = mergeLog(r.library, log);
      const saved = save(lib);
      const dir = host.dir();
      if (dir) {
        writeCircuits(dir, r.circuits, lib);
        host.filesChanged?.();
      } else if (host.designId()) {
        const id = host.designId()!;
        const m = full ? new Map<string, string>() : (memoryCircuits.get(id) ?? new Map<string, string>());
        for (const c of r.circuits) m.set(c.file, c.text);
        memoryCircuits.set(id, m);
      }
      // The FMEA rows in the cell's knowledge (batch 37 H3, Qixi Q0039): parts on chains first, all when asked.
      let fm: { rows: number; created: number; outOfDate: number } | undefined;
      if (fmea !== false) {
        const before = new Set(fmeaNodes(e.state, { retired: true }).map((n) => n.id));
        const rows = fmeaRowsToWrite(e.state, lib, all ? { all } : {});
        if (rows.length || before.size) {
          e.dispatch(client.actor, { type: "fmea.sync", args: { rows, present: lib.rows.map((x) => x.id) } });
          host.changed();
        }
        const now = fmeaNodes(e.state);
        fm = { rows: now.length, created: now.filter((n) => !before.has(n.id)).length, outOfDate: now.filter((n) => n.outOfDate?.length).length };
      }
      return { stats: r.stats, warnings: r.warnings, ...(saved ? { saved } : {}), rows: lib.rows.length, gaps: lib.rows.filter((x) => !x.detection.by.length).length, groups: lib.ambiguityGroups.length, ...(fm ? { fmea: fm } : {}) };
    },
    "faults.fmea": async ({ ref, chain, stage, context }) => {
      const state = host.engine().state;
      const lib = load();
      const ctx = context ?? "bringup";
      const total = fmeaNodes(state).length;
      let lines = fmeaKnowledgeTable(state, lib, ctx);
      if (chain) {
        const c = resolveChains(state).find((x) => x.id === chain || x.title.toLowerCase() === chain.toLowerCase());
        if (!c) throw new Error(`No chain ${chain}`);
        if (stage) {
          const st = c.stages.find((s) => s.id === stage || s.name.toLowerCase() === stage.toLowerCase());
          if (!st) throw new Error(`No stage "${stage}" on chain "${c.title}" (stages: ${c.stages.map((s) => s.name).join(", ")})`);
          lines = fmeaAtStage(state, c, st.id, lib, ctx);
        } else {
          const ids = new Set(fmeaNodes(state).filter((n) => (n.stages ?? []).some((s) => s.chain === c.id)).map((n) => n.id));
          lines = lines.filter((l) => ids.has(l.id));
        }
      } else if (stage) throw new Error("Say which chain the stage is on");
      if (ref) lines = lines.filter((l) => l.ref === ref);
      return { lines, total, generated: !!lib };
    },
    "faults.fmeaWrite": async ({ ref, ...a }, client) => {
      const e = host.engine();
      let about = a.about;
      if (ref && !about) {
        let uuid: string | undefined;
        for (const doc of Object.values(e.state.sheets)) for (const s of doc.symbols) if (!uuid && s.annotations[0]?.reference === ref) uuid = s.uuid;
        if (!uuid) throw new Error(`No part ${ref}`);
        about = [{ subject: `part:${uuid}`, alias: ref }];
      }
      const had = isFmeaNode(e.state.knowledgeNodes?.[`fmea:${a.row}`]);
      e.dispatch(client.actor, { type: "fmea.write", args: { ...a, ...(about ? { about } : {}) } });
      host.changed();
      return { id: `fmea:${a.row}`, created: !had };
    },
    "faults.fmeaReport": async ({ format, context }) => {
      const state = host.engine().state;
      const lines = fmeaKnowledgeTable(state, load(), context ?? "bringup");
      const csv = fmeaKnowledgeCsv(lines);
      const dir = host.dir();
      const files: string[] = [];
      if (dir) {
        const fmt = format ?? "both";
        const put = (name: string, bytes: string | Uint8Array) => {
          const f = placeOf(dir, `${FMEA_REPORT_DIR}/${name}`);
          mkdirSync(dirname(f), { recursive: true });
          writeFileSync(`${f}.tmp`, bytes);
          renameSync(`${f}.tmp`, f);
          files.push(f);
        };
        if (fmt !== "pdf") put("fmea.csv", csv);
        if (fmt !== "csv") put("fmea.pdf", await fmeaPdf(lines, host.item() ?? host.designId() ?? "cell", new Date().toISOString()));
        host.filesChanged?.();
      }
      return { files, rows: lines.length, csv };
    },
    "faults.library": async () => {
      const library = load();
      return library ? { library, stale: await stale(library) } : {};
    },
    "faults.report": async ({ context, csv, table, stale: withStale }) => {
      const lib = load();
      if (!lib) return { text: "No fault library yet: generate one (faults.generate, or Generate in the Faults window: Workspace → Faults)." };
      const ctx = context ?? "bringup";
      const full = report(lib, ctx);
      const st = withStale === false ? undefined : await stale(lib);
      const note = st?.staleRows.length ? `\n\n${st.staleRows.length} row(s) are stale (their neighbourhood changed): generate again.` : "";
      const page = table ? pageTable(full, table) : undefined;
      return {
        // A page for the panel: the table page, and the lists it shows (capped); the summary keeps the counts.
        report: page ? { ...full, table: page.table, gaps: [], ambiguity: full.ambiguity.slice(0, 100), secondary: full.secondary.slice(0, 200), singlePoints: full.singlePoints.slice(0, 20) } : full,
        text: faultReportText(full) + note,
        ...(st ? { stale: st } : {}),
        ...(page ? { tableTotal: page.total } : {}),
        ...(csv ? { csv: fmeaCsv(lib, ctx) } : {}),
      };
    },
    "faults.circuit": async ({ row, file, check }) => {
      const lib = load();
      const r = row ? lib?.rows.find((x) => x.id === row) : undefined;
      if (row && !r) throw new Error(`No row ${row} in the fault library`);
      const path = file ?? r?.circuit?.file;
      if (!path) throw new Error(r ? `${r.id} has no circuit file: ${r.method === "simulated" ? "it was generated before circuits were kept (generate again)" : `it comes from rules (${r.rules?.join(", ") || r.method}), not a solved circuit`}` : "Say which row or file");
      if (!CIRCUIT_PATH.test(path)) throw new Error(`${path} isn't a fault circuit (sims/faults/<name>.cir)`);
      const dir = host.dir();
      const text = dir ? (existsSync(placeOf(dir, path)) ? readFileSync(placeOf(dir, path), "utf8") : undefined) : memoryCircuits.get(host.designId() ?? "")?.get(path);
      if (text === undefined) throw new Error(`No file ${path}: generate the fault library again`);
      const spice = check ? await host.ngspice() : undefined;
      const checks = check ? (await checkFaultDeck(text, { ...(spice ? { solve: spice.solve } : {}), ...(r ? { rows: [r.id] } : {}) })).map((c) => ({ ...c, worst: Number.isFinite(c.worst) ? c.worst : null })) : undefined;
      return { file: path, saved: !!dir, text, ...(r?.circuit ? { section: r.circuit.section, line: r.circuit.line } : {}), ...(checks ? { checks } : {}) };
    },
    "faults.stale": async () => {
      const lib = load();
      return lib ? { generated: true, stale: await stale(lib) } : { generated: false };
    },
    "faults.addRow": async ({ row }, client) => {
      const lib = load();
      if (!lib) throw new Error("No fault library yet: generate one first (faults.generate)");
      // Nobody checks their own work: a row arrives unverified whatever it says.
      const { verification: _v, ...input } = row as typeof row & { verification?: unknown };
      const pads = await host.pads?.();
      const stamped = FaultRow.parse(reasonedRow(host.engine().state, input, who(client.actor), pads));
      const replaced = lib.rows.some((r) => r.id === stamped.id);
      const message = await record({ title: `${stamped.id}: ${stamped.effects.board ?? stamped.effects.local ?? stamped.mode}`, row: stamped }, stamped.id, client.actor);
      save(mergeLog(lib, { rows: new Map([[stamped.id, stamped]]), checks: new Map(), lines: 1 }));
      return { id: stamped.id, replaced, message };
    },
    "faults.verify": async ({ row, level, note }, client) => {
      const lib = load();
      const r = lib?.rows.find((x) => x.id === row);
      if (!lib || !r) throw new Error(`No row ${row} in the fault library`);
      if ((level === "verified" || level === "acknowledged") && client.actor.kind !== "human") throw new Error(`Only a person can mark a row ${level} (D0016); an agent may dispute it with a reason`);
      if (level === "disputed" && !note?.trim()) throw new Error("Say why the row is disputed (note)");
      const verification: RowVerification = { level, by: who(client.actor), date: new Date().toISOString().slice(0, 10), ...(note ? { note } : {}) };
      await record({ title: `${row} ${level}`, verify: { row, basis: r.basis, verification } }, row, client.actor);
      save(mergeLog(lib, { rows: new Map(), checks: new Map([[row, { basis: r.basis, verification }]]), lines: 1 }));
      return { row, level };
    },
    // e19 (Qixi Q0012): a person's (or agent's) severity or note on a row: a fault-note, kept through regeneration.
    "faults.note": async ({ row, severity, note }, client) => {
      const lib = load();
      if (!lib?.rows.some((x) => x.id === row)) throw new Error(`No row ${row} in the fault library`);
      if (severity === undefined && !note?.trim()) throw new Error("Give a severity (1–10) or a note");
      host.engine().dispatch(client.actor, { type: "knowledge.faultNote", args: { row, ...(severity !== undefined ? { severity } : {}), ...(note ? { text: note } : {}) } });
      host.changed();
      return { row, ...(severity !== undefined ? { severity } : {}) };
    },
  };
}
