/**
 * The session's bringup.* and diagnosis.* methods (D0121): bring-up runs and
 * differential diagnoses on units (D0115), stored in the knowledge base under
 * `units/<serial>/bringup/` and `units/<serial>/diagnoses/` through the
 * engine (checked, with the writer's provenance, D0111/D0016), each linked
 * from the unit's log. Instruments are read through the lab bench (D0116);
 * an agent's bench action waits in the lab approval queue first.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
  supplyBlockers,
  type Actor, type BenchAction, type BringupPlan, bringupPlan, BringupRun, bringupRunPath, type BringupRunView, type BringupStep, canonicalValue, checkSupplyRequest, computeNetlist,
  type ConfirmedCause, designHash, Diagnosis, diagnosisPath, type DiagnosisView, expectationText, FAULT_LIBRARY_PATH, FaultLibrary, FAULTS_SCHEMA_VERSION, mergeFaultLog, judgeStep, knowledgeDirFor, latestResults,
  type LabDmmFunction, type LabPending, type Methods, nextStep, type Observable, observableAliases, Observation, type ObservationInput, observableText, type OperatingState, parsePlot, planChecks, type PlotData,
  type Project, type ProbeInstrument, rankCandidates, runObservations, type StepResult, waveFeatures,
} from "@zhinu/core";
import { UNITS_DIR } from "@zhinu/kb";
import { inTurn, relKey, writeNode } from "@zhinu/kb-host";
import { loadInstruments, NOISE_CODES } from "@zhinu/lab";
import { loadUnits, logUnitEvent } from "@zhinu/kb-zhinu";
import { faultLogOf, libraryPath, readLibrary } from "./faults.ts";
import { loadItem } from "./system.ts";
import { writerOf } from "./units.ts";
import { resolveUnitPath } from "@zhinu/kb-host";
import { resolveDesignDir } from "@zhinu/kb-zhinu";

type DxMethod = Extract<keyof Methods, `bringup.${string}` | `diagnosis.${string}`>;
type Client = { actor: Actor };
type Handlers = { [M in DxMethod]: (params: Methods[M]["params"], client: Client) => Promise<Methods[M]["result"]> | Methods[M]["result"] };
const plainNet = (n: string) => n.replace(/^\//, "");
type LabH = { [M in "lab.read" | "lab.capture" | "lab.supply.set" | "lab.supply.output"]: (params: Methods[M]["params"], client: Client) => Promise<Methods[M]["result"]> };

export interface DiagnosisHost {
  workspace(): string | undefined;
  open(): { project: Project; dir?: string } | undefined;
  flush(): void;
  /** The lab bench's read and capture (D0116) and supply writes (D0118). */
  lab: LabH;
  /** Ask a person to approve an agent's hardware action (the D0116 queue); resolves when approved, throws when refused. */
  approve(actor: Actor, instrument: string, action: LabPending["action"], summary: string): Promise<void>;
  /** Show probes on the schematic and board (D0067) through the session's dispatch. */
  showProbe(red: string, black: string | undefined, instrument: ProbeInstrument, expected: { value?: number; min?: number; max?: number; unit: string } | undefined, conditions: string[], note: string, client: Client): Promise<void>;
  changed(serial: string, id: string, kind: "run" | "diagnosis"): void;
}

/** Who an observation is by: the person (an agent records for the person it acts for). */
const personOf = (a: Actor) => (a.kind === "human" ? a.id : a.onBehalfOf ?? a.model);
const recorderOf = (a: Actor) => (a.kind === "agent" ? { recordedBy: a.model } : {});

export function diagnosisHandlers(host: DiagnosisHost): Handlers {
  const ws = () => {
    const w = host.workspace();
    if (!w) throw new Error("Bring-up and diagnosis need a knowledge base; this server has none");
    return w;
  };
  const openItem = () => {
    const o = host.open();
    return o?.dir ? relKey(ws(), o.dir) : undefined;
  };
  const unitRecord = (serial: string) => {
    const r = loadUnits(ws()).records.get(serial);
    if (!r) throw new Error(`No unit ${serial}; create its record first (/unit new ${serial} in the chat, or units.create)`);
    return r;
  };
  const designOf = (itemIn: string | undefined): { project: Project; item?: string } => {
    // An old design folder (`…/hardware`, before kbSchemaVersion 6) is followed to where it is now (Qixi Q0008).
    const item = itemIn === undefined ? undefined : resolveDesignDir(ws(), itemIn);
    if (!item || item === openItem()) {
      const o = host.open();
      if (!o) throw new Error(item ? `No cell at ${item}` : "No cell is open, and no unit or cell folder was given");
      return { project: o.project, ...(item ? { item } : {}) };
    }
    const p = loadItem(ws(), item);
    if (!p) throw new Error(`No cell at ${item} in the knowledge base`);
    return { project: p, item };
  };
  const planFor = (item: string | undefined) => {
    const { project } = designOf(item);
    return bringupPlan(project);
  };
  const libraryFor = (item: string | undefined): { lib: FaultLibrary; path?: string } | undefined => {
    if (!item) return undefined;
    const root = ws();
    const dir = knowledgeDirFor(item, (p) => existsSync(join(root, p)));
    const main = `${dir}/${FAULT_LIBRARY_PATH}`;
    const tryRead = (p: string) => {
      try {
        const r = FaultLibrary.safeParse(JSON.parse(readFileSync(join(root, p), "utf8")));
        return r.success ? r.data : undefined;
      } catch {
        return undefined;
      }
    };
    // The generator's library (D0117), with its reasoned rows and verifications merged in.
    const abs = join(root, item);
    try {
      // derived/faults/ since e19 (Qixi Q0012; readLibrary still finds it in knowledge/faults/), with the fault-notes.
      const stored = readLibrary(abs);
      if (stored) {
        let project: Parameters<typeof faultLogOf>[0] = {};
        try {
          project = designOf(item).project;
        } catch {
          // no design to read notes from: the old log only
        }
        return { lib: mergeFaultLog(stored, faultLogOf(project, abs)), path: relKey(root, existsSync(libraryPath(abs)) ? libraryPath(abs) : join(abs, "knowledge/faults/library.json")) };
      }
    } catch {
      // unreadable: fall through to the folder scan
    }
    if (existsSync(join(root, main))) {
      const lib = tryRead(main);
      if (lib) return { lib, path: main };
    }
    const fdir = join(root, dir, "faults");
    if (existsSync(fdir)) for (const f of readdirSync(fdir).filter((x) => x.endsWith(".json")).sort()) {
      const lib = tryRead(`${dir}/faults/${f}`);
      if (lib) return { lib, path: `${dir}/faults/${f}` };
    }
    return undefined;
  };

  // ---------- Storage ----------

  // A unit's files by serial (`production/units/<serial>/…`) are in its cell's folder (Qixi Q0008).
  const at = (path: string) => join(ws(), resolveUnitPath(ws(), path));
  const readJson = (path: string): unknown => JSON.parse(readFileSync(at(path), "utf8"));
  const write = async (path: string, node: Record<string, unknown>, client: Client) => {
    const r = await writeNode(ws(), { path, node }, writerOf(client.actor));
    if (!r.written) throw new Error(r.message);
  };
  const listIds = (serial: string, sub: "bringup" | "diagnoses") => {
    const d = at(`${UNITS_DIR}/${serial}/${sub}`);
    return existsSync(d) ? readdirSync(d).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort() : [];
  };
  /**
   * A unit's runs are changed one at a time, read and written in one turn, so two results sent at once are both kept.
   * Turns are always taken in this order, never the other way (that waits for itself): a unit's runs, its diagnoses, its
   * log, the write. No turn is held while a person is asked or an instrument reads.
   */
  const runTurn = <T>(serial: string, f: () => Promise<T>) => inTurn(`bringup:${resolve(ws())}:${serial}`, f);
  /** The same for a unit's diagnoses. */
  const dxTurn = <T>(serial: string, f: () => Promise<T>) => inTurn(`diagnosis:${resolve(ws())}:${serial}`, f);
  const loadRun = (serial: string, id?: string): BringupRun => {
    const rid = id ?? listIds(serial, "bringup").at(-1);
    if (!rid) throw new Error(`${serial} has no bring-up run; start one (bringup.run.start)`);
    const p = bringupRunPath(serial, rid);
    if (!existsSync(at(p))) throw new Error(`No bring-up run ${rid} on ${serial}`);
    const raw = readJson(p) as Record<string, unknown>;
    return BringupRun.parse({ ...raw, id: raw.runId ?? raw.id });
  };
  const saveRun = async (run: BringupRun, client: Client) => {
    const failed = run.results.filter((r) => r.status === "fail").map((r) => r.step);
    await write(bringupRunPath(run.unit, run.id), { ...run, runId: run.id, id: `bringup-${run.unit}-${run.id}`, kind: "bring-up-result", title: `Bring-up ${run.id} of ${run.unit}${failed.length ? ` (failed: ${failed.join(", ")})` : ""}`, at: run.at, about: [{ unit: run.unit }] }, client);
    host.changed(run.unit, run.id, "run");
  };
  const loadDx = (serial: string, id: string): Diagnosis & { run?: string; library?: FaultLibrary; libraryPath?: string } => {
    const p = diagnosisPath(serial, id);
    if (!existsSync(at(p))) throw new Error(`No diagnosis ${id} on ${serial}`);
    const raw = readJson(p) as Record<string, unknown>;
    const d = Diagnosis.parse({ ...raw, id: raw.dxId ?? raw.id });
    const lib = raw.library ? FaultLibrary.safeParse(raw.library) : undefined;
    return { ...d, ...(typeof raw.run === "string" ? { run: raw.run } : {}), ...(lib?.success ? { library: lib.data } : {}), ...(typeof raw.libraryPath === "string" ? { libraryPath: raw.libraryPath } : {}) };
  };
  const saveDx = async (d: Diagnosis & { run?: string; library?: FaultLibrary; libraryPath?: string }, client: Client, title: string) => {
    await write(diagnosisPath(d.unit!, d.id), { ...d, dxId: d.id, id: `diagnosis-${d.unit}-${d.id}`, kind: "diagnosis", title, at: d.observations[0]?.at ?? new Date().toISOString(), about: [{ unit: d.unit }] }, client);
    if (d.item) confirmedCache.delete(d.item);
    host.changed(d.unit!, d.id, "diagnosis");
  };
  const nextId = (serial: string, sub: "bringup" | "diagnoses", prefix: string) => {
    const taken = new Set(listIds(serial, sub));
    for (let n = 1; ; n++) {
      const id = `${prefix}${String(n).padStart(3, "0")}`;
      if (!taken.has(id)) return id;
    }
  };

  // ---------- Views ----------

  const runView = (run: BringupRun): BringupRunView => {
    const plan = run.plan as unknown as BringupPlan;
    const n = nextStep({ ...run, plan });
    const res = latestResults(run);
    const passed = [...res.values()].filter((r) => r.status === "pass").length;
    const failed = [...res.values()].filter((r) => r.status === "fail");
    const L = [`Bring-up ${run.id} of ${run.unit} (${plan.design}): ${passed} of ${plan.steps.length} steps passed${failed.length ? `, failed: ${failed.map((f) => f.step).join(", ")}` : ""}.`];
    if (n.step) L.push(stepText(n.step));
    else if (!n.blocked.length) L.push("All steps done.");
    if (n.blocked.length) L.push(`Waiting on a failed step: ${n.blocked.map((b) => `${b.step} (after ${b.by.join(", ")})`).join("; ")}`);
    for (const d of run.diagnoses) L.push(`Diagnosis ${d.id} opened from ${d.step}.`);
    return { run, ...(n.step ? { next: n.step } : {}), blocked: n.blocked, results: Object.fromEntries(res), text: L.join("\n") };
  };
  /**
   * Root causes people confirmed on the design's units, for learning priors
   * (D0121: other units only, so a diagnosis never learns from itself or its
   * own unit). Cached per design: cleared when this session writes a
   * diagnosis, and after 30 s for writes from elsewhere (the CLI).
   */
  const confirmedCache = new Map<string, { at: number; list: { serial: string; cause: ConfirmedCause }[] }>();
  const confirmedFor = (item: string | undefined, exceptUnit?: string): ConfirmedCause[] => {
    if (!item) return [];
    let c = confirmedCache.get(item);
    if (!c || Date.now() - c.at > 30_000) {
      const data = loadUnits(ws());
      const list: { serial: string; cause: ConfirmedCause }[] = [];
      for (const [serial, rec] of data.records) {
        if (rec.item !== item) continue;
        for (const id of listIds(serial, "diagnoses")) {
          try {
            const d = loadDx(serial, id);
            if (d.confirmed) list.push({ serial, cause: { ...(d.confirmed.row ? { row: d.confirmed.row } : {}), ...(d.confirmed.fault ? { fault: d.confirmed.fault } : {}), context: d.context, repaired: d.confirmed.repaired } });
          } catch {
            // a broken file is reported by `zhinu kb check`
          }
        }
      }
      c = { at: Date.now(), list };
      confirmedCache.set(item, c);
    }
    return c.list.filter((x) => x.serial !== exceptUnit).map((x) => x.cause);
  };
  const dxView = (d: ReturnType<typeof loadDx>, opts: { pairs?: boolean } = {}): DiagnosisView => {
    const item = d.item;
    const found = d.library ? { lib: d.library, ...(d.libraryPath ? { path: d.libraryPath } : {}) } : libraryFor(item);
    if (!found) throw new Error(`No fault library for ${item ?? "this cell"} (looked for ${FAULT_LIBRARY_PATH} in its knowledge folder). Generate one first (Workspace → Faults, then Generate), or pass one to diagnosis.start.`);
    const lib = found.lib;
    let good: ReturnType<typeof planChecks> = [];
    let aliases: Record<string, string> = {};
    let current: string | undefined;
    try {
      const { project } = designOf(item);
      const plan = bringupPlan(project);
      good = planChecks(plan);
      aliases = observableAliases(project, plan);
      current = designHash(project, computeNetlist(project));
    } catch {
      // the design isn't loadable: rank without good values
    }
    const result = rankCandidates(lib, d, { good, aliases, confirmed: confirmedFor(item, d.unit), ...(opts.pairs !== undefined ? { pairs: opts.pairs } : {}) });
    const stale = current !== undefined && current !== lib.designHash;
    const L = [`Diagnosis ${d.id} on ${d.unit} (${d.context}), ${lib.rows.length} faults in the library${stale ? " (the cell changed since the library was made: regenerate it)" : ""}.`, result.explanation];
    if (d.confirmed) L.push(`Confirmed by ${d.confirmed.by}: ${d.confirmed.row ?? JSON.stringify(d.confirmed.fault)}${d.confirmed.repaired ? ", repaired" : ", not (yet) repaired"}${d.confirmed.note ? ` (${d.confirmed.note})` : ""}.`);
    const { library: _l, libraryPath: _p, run, ...diagnosis } = d;
    return {
      diagnosis: diagnosis as Diagnosis, result,
      library: { design: lib.design, designHash: lib.designHash, rows: lib.rows.length, method: lib.method, generatedAt: lib.generatedAt, stale, ...(found.path ? { path: found.path } : {}) },
      ...(run ? { run } : {}), text: L.join("\n"),
    };
  };
  /** A closed diagnosis (root cause confirmed and repaired) takes no more observations; open a new one. */
  const openOnly = (d: { id: string; closed: boolean }) => {
    if (d.closed) throw new Error(`Diagnosis ${d.id} is closed (root cause confirmed and repaired); start a new one`);
  };
  const toObs = (o: ObservationInput, client: Client): Observation =>
    Observation.parse({ ...o, by: personOf(client.actor), ...recorderOf(client.actor), at: new Date().toISOString() });

  const titleOf = (v: DiagnosisView) => {
    const top = v.result.candidates[0];
    return `Diagnosis ${v.diagnosis.id} of ${v.diagnosis.unit}${v.diagnosis.confirmed ? `: ${v.diagnosis.confirmed.row ?? "confirmed"}` : top ? `: ${top.title} ${Math.round(top.probability * 100)} %` : ""}`;
  };
  const updateDx = async (d: ReturnType<typeof loadDx>, client: Client, opts: { pairs?: boolean } = {}) => {
    const v = dxView(d, opts);
    await saveDx(d, client, titleOf(v));
    return v;
  };

  /** Within the unit's `dxTurn`: it finds the next number and writes it. */
  const startDx = async (serial: string, p: { context?: Diagnosis["context"]; library?: FaultLibrary; observations: Observation[]; run?: string; open?: string }, client: Client): Promise<DiagnosisView> => {
    const rec = unitRecord(serial);
    const item = rec.item ?? p.open;
    const found = p.library ? { lib: FaultLibrary.parse(p.library) } : libraryFor(item);
    if (!found) throw new Error(`No fault library for ${rec.item ?? "the open cell"} (looked for ${FAULT_LIBRARY_PATH} in its knowledge folder). Generate one first, or pass one.`);
    const id = nextId(serial, "diagnoses", "dx-");
    const d = {
      faultsSchemaVersion: FAULTS_SCHEMA_VERSION, id, unit: serial, ...(item ? { item } : {}), context: p.context ?? "bringup", libraryHash: found.lib.designHash,
      observations: p.observations, ruledOut: [], closed: false,
      ...(p.run ? { run: p.run } : {}), ...(p.library ? { library: found.lib } : {}), ...("path" in found && found.path ? { libraryPath: found.path } : {}),
    } as ReturnType<typeof loadDx>;
    const v = dxView(d);
    await saveDx(d, client, titleOf(v));
    await logUnitEvent(ws(), serial, { kind: "link", rel: "diagnosis", to: diagnosisPath(serial, id), text: `diagnosis ${id}${p.run ? ` from bring-up ${p.run}` : ""}` }, writerOf(client.actor));
    return v;
  };

  /** Read a diagnosis, change it and write it, in one turn. */
  const changeDx = (serial: string, id: string, client: Client, change: (d: ReturnType<typeof loadDx>) => void) => dxTurn(serial, () => {
    const d = loadDx(serial, id);
    change(d);
    return updateDx(d, client);
  });

  // ---------- Recording step values ----------

  /** Within the unit's `runTurn`: it reads the run and writes it. `open`: the cell that was open when it was asked for. */
  const recordOne = async (open: string | undefined, serial: string, id: string, stepId: string, p: { values?: { check: number; value: number | string; unit?: string; source?: string; via?: string }[]; status?: "pass" | "fail" | "skipped"; note?: string; diagnose?: boolean }, client: Client) => {
    const run = loadRun(serial, id);
    const plan = run.plan as unknown as BringupPlan;
    const step = plan.steps.find((s) => s.id === stepId);
    if (!step) throw new Error(`No step ${stepId} in bring-up ${id}; steps: ${plan.steps.map((s) => s.id).join(", ")}`);
    const now = new Date().toISOString();
    const by = personOf(client.actor);
    const values: StepResult["values"] = [];
    for (const v of p.values ?? []) {
      const c = step.checks[v.check];
      if (!c) throw new Error(`${stepId} has ${step.checks.length} check(s); no check ${v.check}`);
      let source = v.source;
      // Numbers go on the unit's log as readings (D0115), so the unit's history has them; the run links to the event.
      if (typeof v.value === "number" && !source) {
        const target = c.observable.type === "dc_voltage" || c.observable.type === "resistance" || c.observable.type === "waveform" ? ("pin" in c.observable.at ? c.observable.at.pin : c.observable.at.net) : c.observable.type === "supply_current" ? c.observable.rail : stepId;
        const w = await logUnitEvent(ws(), serial, { kind: "reading", target, value: v.value, unit: v.unit ?? c.expect.unit ?? "", quantity: `${stepId}: ${observableText(c.observable)}`, text: `bring-up ${id}` }, writerOf(client.actor));
        source = w.event?.id;
      }
      values.push({ check: v.check, value: v.value, ...(v.unit ?? c.expect.unit ? { unit: v.unit ?? c.expect.unit! } : {}), by, ...recorderOf(client.actor), at: now, ...(source ? { source } : {}), ...(v.via ? { via: v.via } : {}) });
    }
    const prev = latestResults(run).get(stepId);
    // Values so far: the step's earlier result or partial values, a new value for a check replacing the old one.
    const earlier = [...(prev?.values ?? []), ...(run.partial[stepId] ?? [])].filter((v) => !values.some((x) => x.check === v.check));
    const allValues = [...earlier, ...values];
    const judged = judgeStep(step, allValues);
    // A status the values contradict: refused from an agent; a person may override, with why (recorded).
    const contradicts = p.status && judged && p.status !== "skipped" && p.status !== judged;
    if (contradicts && client.actor.kind !== "human") throw new Error(`Not recorded: the values say ${judged} for ${stepId}, not ${p.status}; a person can override with a note`);
    if (contradicts && !p.note?.trim()) throw new Error(`The values say ${judged} for ${stepId}; to record ${p.status} anyway, add a note saying why`);
    const status = p.status ?? judged;
    const result: StepResult = { step: stepId, status: status ?? "fail", values: allValues, ...(p.note ? { note: p.note } : {}), by, at: now, ...(contradicts ? { override: { judged: judged!, by, note: p.note!.trim() } } : {}) };
    let dx: DiagnosisView | undefined;
    if (status) {
      delete run.partial[stepId];
      run.results.push(result);
      if (status === "fail" && p.diagnose !== false) {
        const last = run.diagnoses.at(-1);
        try {
          dx = await dxTurn(serial, async () => {
            if (last) {
              const d = loadDx(serial, last.id);
              if (!d.closed) {
                d.observations.push(...runObservations({ results: [result], plan }));
                return updateDx(d, client);
              }
            }
            const v = await startDx(serial, { context: "bringup", observations: runObservations({ ...run, plan }), run: id, ...(open ? { open } : {}), ...(run.library ? { library: run.library } : {}) }, client);
            run.diagnoses.push({ step: stepId, id: v.diagnosis.id });
            return v;
          });
        } catch (e) {
          // No library yet: the run is still recorded; say why there's no ranking.
          result.note = [result.note, `No diagnosis: ${(e as Error).message}`].filter(Boolean).join(" ");
        }
      }
    } else if (values.length) {
      run.partial[stepId] = allValues;
    }
    await saveRun(run, client);
    return { ...runView(run), ...(status ? { status } : {}), ...(dx ? { diagnosis: dx } : {}) };
  };

  const record = (serial: string, id: string, stepId: string, p: Parameters<typeof recordOne>[4], client: Client) => {
    const open = openItem();
    return runTurn(serial, () => recordOne(open, serial, id, stepId, p, client));
  };

  const dmmFunction = (o: Observable): LabDmmFunction => {
    switch (o.type) {
      case "dc_voltage": return "vdc";
      case "resistance": return "res";
      case "supply_current": return "idc";
      default: throw new Error(`A DMM can't measure ${observableText(o)}; use a scope or enter it by hand`);
    }
  };
  const targetOf = (o: Observable) => (o.type === "dc_voltage" || o.type === "resistance" || o.type === "waveform" ? ("pin" in o.at ? o.at.pin : o.at.net) : o.type === "supply_current" ? o.rail : o.type === "test" ? o.id : o.at ?? "board");
  const refOf = (o: Observable) => (o.type === "dc_voltage" || o.type === "resistance" ? (o.ref ? ("pin" in o.ref ? o.ref.pin : o.ref.net) : "GND") : o.type === "waveform" ? "GND" : undefined);
  const stateWords = (s: OperatingState) => (s === "unpowered" ? "power off" : s === "powered_idle" ? "powered" : "running");

  /**
   * Take one measurement with an instrument: the agent's action is shown and
   * approved first (D0116 queue). Returns the value (a scope: the feature
   * asked for, with every feature and the plot).
   */
  const measure = async (serial: string, instrument: string, o: Observable, state: OperatingState, client: Client, opts: { function?: LabDmmFunction; channel?: number } = {}) => {
    const kind: BenchAction["kind"] = o.type === "waveform" ? "scope" : "dmm";
    const summary = kind === "scope"
      ? `capture ${targetOf(o)} on ${serial} with ${instrument} CH${opts.channel ?? 1} (${stateWords(state)}; probe tip on ${targetOf(o)}, ground on GND) for its ${o.type === "waveform" ? o.feature : ""}`
      : `read ${instrument} (${opts.function ?? dmmFunction(o)}) for ${observableText(o)} on ${serial} (${stateWords(state)}; red on ${targetOf(o)}, black on ${refOf(o)})`;
    const action: BenchAction = { instrument, kind, summary };
    await host.approve(client.actor, instrument, "measure", summary);
    if (kind === "dmm") {
      const r = await host.lab["lab.read"]({ id: instrument, function: opts.function ?? dmmFunction(o), target: targetOf(o), serial }, client);
      const ev = loadUnits(ws()).logs.get(serial)?.at(-1);
      return { value: r.value as number | string, unit: r.unit, action, ...(ev ? { source: ev.id } : {}) };
    }
    const net = targetOf(o);
    const cap = await host.lab["lab.capture"]({ id: instrument, channels: [{ channel: opts.channel ?? 1, net }], serial, overlaySim: true }, client);
    const f = featuresOf(cap.path, net, opts.channel);
    const feature = o.type === "waveform" ? o.feature : "present";
    return { value: f[feature] ?? "absent", unit: feature === "frequency" ? "Hz" : feature === "rise_time" ? "s" : feature === "duty" ? "" : "V", action, source: cap.path, features: f, plot: cap.plot as PlotData };
  };
  const featuresOf = (path: string, net: string, channel?: number): Record<string, number | string> => {
    const plot = parsePlot(readFileSync(at(path), "utf8"));
    const tr = plot.traces.find((t) => (channel !== undefined && t.name.startsWith(`CH${channel}`)) || t.name.split(/\s+/).includes(net) || t.name.includes(net)) ?? plot.traces[0];
    if (!tr) throw new Error(`${path} has no traces`);
    // A trace cut off at the scope's range has no height, and its gaps aren't edges.
    if (tr.warning) throw new Error(`${tr.name} can't be judged: ${tr.warning}`);
    // The scope's own noise isn't a signal: at least 50 mV, and several of its codes (the capture's sidecar has them).
    const steps = existsSync(at(`${path}.json`)) ? ((JSON.parse(readFileSync(at(`${path}.json`), "utf8")) as { channels?: { channel: number; step?: number }[] }).channels ?? []) : [];
    const step = steps.find((c) => c.channel === channel)?.step ?? steps[0]?.step ?? 0;
    const f = waveFeatures(tr.x ?? plot.x.values, tr.y, { minAmplitude: Math.max(0.05, NOISE_CODES * step) });
    return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as Record<string, number | string>;
  };

  return {
    "bringup.plan": ({ serial, item }) => {
      const it = serial ? unitRecord(serial).item : item;
      const plan = planFor(it);
      return { ...plan, text: planText(plan) };
    },
    "bringup.run.start": async ({ serial, library }, client) => {
      const rec = unitRecord(serial);
      // No flush: the plan comes from the design in memory when it's open (a save would also prune files it didn't write, D0121).
      const plan = planFor(rec.item ?? openItem());
      const { notes: _n, ...p } = plan;
      const run = await runTurn(serial, async () => {
        const id = nextId(serial, "bringup", "run-");
        const r = BringupRun.parse({ bringupRunSchemaVersion: 1, id, unit: serial, ...(rec.item ? { item: rec.item } : {}), plan: p, ...(library ? { library: FaultLibrary.parse(library) } : {}), results: [], diagnoses: [], startedBy: personOf(client.actor), at: new Date().toISOString() });
        await saveRun(r, client);
        return r;
      });
      await logUnitEvent(ws(), serial, { kind: "link", rel: "bringup", to: bringupRunPath(serial, run.id), text: `bring-up ${run.id} started (${plan.steps.length} steps)` }, writerOf(client.actor));
      return runView(run);
    },
    "bringup.run.get": ({ serial, id }) => runView(loadRun(serial, id)),
    "bringup.run.list": ({ serial }) => listIds(serial, "bringup").map((id) => {
      const r = loadRun(serial, id);
      const res = [...latestResults(r).values()];
      return { id, at: r.at, passed: res.filter((x) => x.status === "pass").length, failed: res.filter((x) => x.status === "fail").length, steps: (r.plan.steps as unknown[]).length, closed: r.closed };
    }),
    "bringup.run.record": ({ serial, id, step, values, status, note, diagnose }, client) => record(serial, id, step, { ...(values ? { values } : {}), ...(status ? { status } : {}), ...(note ? { note } : {}), ...(diagnose !== undefined ? { diagnose } : {}) }, client),
    "bringup.run.read": async ({ serial, id, step, check, instrument, channel }, client) => {
      const run = loadRun(serial, id);
      const s = (run.plan.steps as BringupStep[]).find((x) => x.id === step);
      const c = s?.checks[check];
      if (!s || !c) throw new Error(`No check ${check} in step ${step}`);
      const m = await measure(serial, instrument, c.observable, c.state, client, channel !== undefined ? { channel } : {});
      const r = await record(serial, id, step, { values: [{ check, value: m.value, ...(m.unit ? { unit: m.unit } : {}), ...(m.source ? { source: m.source } : {}), via: `instrument ${instrument}` }] }, client);
      return { ...r, value: m.value, ...(m.plot ? { plot: m.plot } : {}) };
    },
    "bringup.supply": async ({ serial, id, rail, volts, currentLimit, instrument, channel, output, override }, client) => {
      const run = loadRun(serial, id);
      const plan = run.plan as unknown as BringupPlan;
      const on = output !== false;
      if (on) {
        const why = checkSupplyRequest(plan, { rail, volts, currentLimit });
        if (why) throw new Error(`Not set: ${why}`);
      }
      // Powering up before the unpowered checks passed can burn a shorted board: refused, unless a person overrides with a reason.
      const blockers = on ? supplyBlockers(plan, latestResults(run), rail) : [];
      if (blockers.length && !override?.trim()) throw new Error(`Not set: ${blockers.join(", ")} must pass before ${rail} is powered${client.actor.kind === "human" ? " (or override, with why)" : ""}`);
      if (blockers.length && client.actor.kind !== "human") throw new Error(`Not set: only a person can power ${rail} before ${blockers.join(", ")} pass`);
      const card = loadInstruments(ws()).find((c) => c.id === instrument);
      if (!card) throw new Error(`No instrument ${instrument} (lab.instruments lists them)`);
      if (card.kind !== "supply") throw new Error(`${instrument} isn't a supply`);
      // The channel: given, or the one the card says powers this rail, or the only one.
      const byRail = Object.entries(card.supply?.limits ?? {}).find(([, l]) => l.rail && plainNet(l.rail) === plainNet(rail));
      const ch = channel ?? (byRail ? Number(byRail[0]) : card.supply?.channels === 1 ? 1 : undefined);
      if (ch === undefined) throw new Error(`Which channel of ${instrument} powers ${rail}? Pass channel, or set the rail on the card's channel limits`);
      // A person's override is logged on the unit before anything is switched (who, when, why).
      if (blockers.length) await logUnitEvent(ws(), serial, { kind: "note", text: `Bring-up ${id}: powered ${rail} before ${blockers.join(", ")} passed. Why: ${override!.trim()}` }, writerOf(client.actor));
      // D0118's supply path: checked against the supply's range, the card's and the rail's limits, read back, and from an agent ONE approval.
      const r = on
        ? await host.lab["lab.supply.set"]({ id: instrument, serial, channel: ch, volts, currentLimit, output: true }, client)
        : await host.lab["lab.supply.output"]({ id: instrument, channel: ch, on: false, serial }, client);
      host.changed(serial, id, "run");
      return { message: `${r.text}${blockers.length ? ` Override logged: ${blockers.join(", ")} not passed.` : ""}`, channel: r.channel };
    },

    "diagnosis.start": ({ serial, context, library, observations, run }, client) => {
      const open = openItem();
      return dxTurn(serial, () => startDx(serial, { ...(open ? { open } : {}), ...(context ? { context } : {}), ...(library ? { library } : {}), observations: (observations ?? []).map((o) => toObs(o, client)), ...(run ? { run } : {}) }, client));
    },
    "diagnosis.get": ({ serial, id }) => dxView(loadDx(serial, id)),
    "diagnosis.list": ({ serial, item }) => {
      const data = loadUnits(ws());
      const serials = serial ? [serial] : [...data.records.keys()].filter((s) => !item || data.records.get(s)?.item === item);
      return serials.flatMap((s) => listIds(s, "diagnoses").map((id) => {
        const d = loadDx(s, id);
        let top: { row: string; title: string; probability: number } | undefined;
        try {
          const c = dxView(d).result.candidates[0];
          if (c) top = { row: c.row, title: c.title, probability: c.probability };
        } catch {
          // no library: no ranking
        }
        return { id, unit: s, context: d.context, observations: d.observations.length, ...(top ? { top } : {}), ...(d.confirmed ? { confirmed: d.confirmed } : {}), closed: d.closed, at: d.observations[0]?.at ?? "" };
      }));
    },
    "diagnosis.observe": ({ serial, id, observations }, client) => changeDx(serial, id, client, (d) => {
      openOnly(d);
      d.observations.push(...observations.map((o) => toObs(o, client)));
    }),
    "diagnosis.observeCapture": async ({ serial, id, path, net, channel, state }, client) => {
      let f: Record<string, number | string> = {};
      const v = await changeDx(serial, id, client, (d) => {
        openOnly(d);
        f = featuresOf(path, net, channel);
        const st = state ?? "running";
        d.observations.push(...Object.entries(f).map(([feature, value]) => toObs({ observable: { type: "waveform", at: { net }, feature: feature as "present" }, state: st, value, source: path }, client)));
      });
      return { ...v, features: f };
    },
    "diagnosis.rank": ({ serial, id, pairs }) => dxView(loadDx(serial, id), pairs !== undefined ? { pairs } : {}),
    "diagnosis.next": async ({ serial, id, show }, client) => {
      const v = dxView(loadDx(serial, id));
      const n = v.result.next;
      if (!n) return { shown: false, text: "Nothing left in the library tells the candidates apart." };
      const lines = [`Next: ${n.why}`, ...(n.good ? [`A good unit: ${expectationText(n.good)}`] : []), ...n.predictions.slice(0, 4).map((p) => `If ${p.row}: ${expectationText(p.expect)}`)];
      let shown = false;
      const o = n.observable;
      if (show !== false && (o.type === "dc_voltage" || o.type === "resistance" || o.type === "waveform" || o.type === "supply_current")) {
        const inst: ProbeInstrument = o.type === "resistance" ? "ohms" : o.type === "waveform" ? "scope" : o.type === "supply_current" ? "current" : "dc_volts";
        const g = n.good;
        const expected = g && g.unit ? { ...(g.value !== undefined ? { value: g.value } : {}), ...(g.min !== undefined ? { min: g.min } : {}), ...(g.max !== undefined ? { max: g.max } : {}), unit: g.unit } : undefined;
        try {
          await host.showProbe(targetOf(o), refOf(o), inst, expected, [stateWords(n.state)], `diagnosis ${id}: ${observableText(o)}`, client);
          shown = true;
        } catch (e) {
          lines.push(`(Couldn't show the probes: ${(e as Error).message})`);
        }
      }
      return { next: n, shown, text: lines.join("\n") };
    },
    "diagnosis.ruleOut": ({ serial, id, row, why }, client) => changeDx(serial, id, client, (d) => {
      openOnly(d);
      d.ruledOut.push({ row, by: personOf(client.actor), why: client.actor.kind === "agent" ? `${why} (recorded by ${client.actor.model})` : why });
    }),
    "diagnosis.confirm": async ({ serial, id, row, fault, repaired, note }, client) => {
      if (client.actor.kind !== "human") throw new Error("Only a person confirms a root cause (D0016); tell the person what you found and let them confirm it");
      if (!row && !fault) throw new Error("Confirm a row of the library, or describe the fault");
      const at = new Date().toISOString();
      const v = await changeDx(serial, id, client, (d) => {
        d.confirmed = { ...(row ? { row } : {}), ...(fault ? { fault } : {}), by: client.actor.id, at, repaired, ...(note ? { note } : {}) };
        d.closed = repaired;
      });
      const what = row ?? `${fault!.kind} ${fault!.refs.join(", ")}`;
      await logUnitEvent(ws(), serial, repaired ? { kind: "repair", text: `root cause ${what} (diagnosis ${id})${note ? `: ${note}` : ""}`, ...(fault?.refs[0] || row ? { ref: (fault?.refs[0] ?? row!.split(".")[0])! } : {}) } : { kind: "note", text: `root cause ${what} confirmed (diagnosis ${id}), not repaired yet${note ? `: ${note}` : ""}` }, writerOf(client.actor));
      return v;
    },
    "diagnosis.measure": async ({ serial, id, instrument, observable, state, function: fn, channel }, client) => {
      const d = loadDx(serial, id);
      openOnly(d);
      const target = observable ? { observable, state: state ?? "powered_idle" } : (() => {
        const n = dxView(d).result.next;
        if (!n) throw new Error("Nothing to measure next; give an observable");
        return { observable: n.observable, state: n.state };
      })();
      const m = await measure(serial, instrument, target.observable, target.state, client, { ...(fn ? { function: fn } : {}), ...(channel !== undefined ? { channel } : {}) });
      const obs: ObservationInput[] = [{ observable: target.observable, state: target.state, value: canonicalValue(target.observable, m.value), ...(m.unit ? { unit: m.unit } : {}), ...(m.source ? { source: m.source } : {}) }];
      if ("features" in m && m.features && target.observable.type === "waveform") {
        const at = target.observable.at;
        for (const [feature, value] of Object.entries(m.features)) if (feature !== target.observable.feature) obs.push({ observable: { type: "waveform", at, feature: feature as "present" }, state: target.state, value, ...(m.source ? { source: m.source } : {}) });
      }
      // Read again: others may have added to it, or closed it, while a person was asked and the instrument read.
      const v = await changeDx(serial, id, client, (now) => {
        openOnly(now);
        now.observations.push(...obs.map((o) => toObs(o, client)));
      });
      return { ...v, value: m.value, action: m.action, ...("plot" in m && m.plot ? { plot: m.plot } : {}) };
    },
  };
}

/** A step for people: what to do and what a good unit reads. */
export function stepText(s: BringupStep): string {
  const L = [`Next: ${s.id}, ${s.title}.`];
  if (s.supply) L.push(`  Supply: ${s.supply.volts} V on ${s.supply.rail}, current limit ${s.supply.currentLimit * 1000} mA.`);
  s.checks.forEach((c, i) => L.push(`  ${i}: ${observableText(c.observable)} (${c.state.replace("_", " ")}): ${expectationText(c.expect)}${c.expect.method === "estimated" ? " (estimated)" : ""}`));
  if (s.note) L.push(`  ${s.note}`);
  return L.join("\n");
}

export function planText(plan: BringupPlan & { notes?: string[] }): string {
  const L = [`Bring-up checklist for ${plan.design} (${plan.steps.length} steps):`];
  let phase = "";
  for (const s of plan.steps) {
    if (s.phase !== phase) L.push(`${(phase = s.phase).toUpperCase()}`);
    L.push(`  ${s.id}: ${s.title}${s.supply ? ` [${s.supply.volts} V, ${s.supply.currentLimit * 1000} mA limit]` : ""}`);
    for (const c of s.checks) L.push(`      ${observableText(c.observable)}: ${expectationText(c.expect)}${c.expect.method === "estimated" ? " (estimated)" : ""}`);
  }
  for (const n of plan.notes ?? []) L.push(`Note: ${n}`);
  return L.join("\n");
}
