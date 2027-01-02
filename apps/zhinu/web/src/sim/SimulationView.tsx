/**
 * The Simulation window's contents (batch 31 f12, D0504), after Cadence ADE Assembler, built to the approved mockup
 * (apps/zhinu/docs/mockups/simulation-window-batch-31.html): a run bar (run mode, Run, Stop, History), the Data View on
 * the left (Tests, Variables, Parameters, Corners, Netlist, Run options) and three tabs (Outputs, Results, Corners).
 * Ben, 2026-12-09: "keep the simulation view plain, more like traditional virtuoso ade or adexl as a manual gui backup,
 * and for more complex sims, agent can set it up, human can open it to inspect, then run."
 *
 * Everything here is a view of the cell's simulation view (setup.json, the test files, runs/: Q0016). Every change goes
 * out as setup operations (`sim.setup.edit`, the same the agent's tools call) or a test file write; the window keeps no
 * setup of its own. No knowledge is shown here (f7).
 */
import { said } from "@zhinu/core/words";
import { formatSi, partModelLines, type PartModelUse, type ResultLine, type ResultsTable, type SetupCorner, type SetupOp, type SetupOutput, type SimRunSummary, type SimSetup } from "@zhinu/core";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { type PatchList, type RowChange, cellPoints, cellValue, columnName, parameterFromText, parameterText, pointWords, valueFromText, RUN_MODES, type RunMode, specFromText, specText, type TestRow } from "./sim-window-model.ts";

export interface SimActions {
  canEdit: boolean;
  canRun: boolean;
  /** Setup operations, one history line (Q0016 `sim.setup.edit`); true when the setup took them. */
  edit(ops: SetupOp[]): Promise<boolean>;
  /**
   * Change some fields of one row (`unset`: fields to drop), applied to the setup as it is when the change is sent:
   * quick edits one after another each build on the last, never on a stale copy (a function gets the row as it is then).
   */
  patch(list: PatchList, key: string, change: RowChange, unset?: string[]): Promise<boolean>;
  /** A corner or output renamed, on the setup as it is when its turn comes. */
  rename(list: "corner" | "output", key: string, to: string): Promise<boolean>;
  /** A test's analysis line, written into its test file. */
  setAnalysis(t: TestRow, typed: string): Promise<boolean>;
  addTest(name: string, analysis: string): void;
  removeTest(t: TestRow): void;
  /** `pastLimits`: don't stop at the first datasheet limit passed (D0599). */
  run(o?: { pastLimits?: boolean }): void;
  stop(run: SimRunSummary): void;
  resume(run: SimRunSummary): void;
  reevaluate(run: SimRunSummary): void;
  renameRun(run: SimRunSummary, name: string): void;
  /** Points of one test in the Plot: one point, or several as a family. */
  plot(run: SimRunSummary, points: number[], test: string): void;
  /** A point's ngspice log or deck (what ran). */
  openPointFile(run: SimRunSummary, dir: string, test: string, file: "log" | "deck"): void;
  openTest(t: TestRow): void;
  exportResults(run: SimRunSummary): void;
}

export interface SimulationViewProps {
  setup: SimSetup;
  tests: TestRow[];
  /** "3 RL × 2 C3 × 3 corners = 18 points" (Q0016's describePoints). */
  pointsWords: string;
  problems: string[];
  runs: SimRunSummary[];
  /** The run the History picker shows. */
  run: SimRunSummary | undefined;
  pickRun(dir: string): void;
  detail: { results: ResultLine[]; table: ResultsTable | null } | undefined;
  /** Also run (BOM & configs, Qixi Q0022): the runs started with the shown one, one per config: Results puts them side by side. */
  group?: { run: SimRunSummary; detail: { results: ResultLine[]; table: ResultsTable | null } }[];
  /** The cell's configs (none: the cell has no config view): the run bar's Config chip and Also run. */
  configs?: { names: string[]; default?: string | undefined } | undefined;
  alsoRun?: string[];
  /** The add-on Board parasitics is on (D0535): the run bar's Copper choice. */
  boardCopper?: boolean;
  setAlsoRun?(configs: string[]): void;
  actions: SimActions;
  /** The cell pill, before the run mode. */
  lead?: ReactNode;
  /** Lines under the bar (ngspice missing, a test waiting for approval, an error). */
  notice?: ReactNode;
  busy?: boolean;
  /** Under the Data View: the circuit's notes (stand-ins, parts left out) and the model library. */
  footer?: ReactNode;
}

type Tab = "outputs" | "results" | "corners";
const TABS: { id: Tab; label: string }[] = [{ id: "outputs", label: "Outputs" }, { id: "results", label: "Results" }, { id: "corners", label: "Corners" }];

export function SimulationView(p: SimulationViewProps) {
  const { setup, actions: a } = p;
  const [tab, setTab] = useState<Tab>("outputs");
  const mode = setup.options.mode;
  const enabledTests = p.tests.filter((t) => t.enabled).length;
  // A Run's results are what the person wants next: Results comes forward when a new run shows. A run started here
  // counts whatever state it shows in first: a short one can be done before the window hears of it (batch 32 e2e
  // fixes 2: two 1 ms transients finished first, and Results stayed behind Outputs). Picking an old run in History
  // still leaves the tab alone.
  const dir = p.run?.dir;
  const [shown, setShown] = useState(dir);
  const ranHere = useRef(false);
  useEffect(() => {
    if (dir && dir !== shown && (p.run?.record.state === "running" || ranHere.current)) {
      setTab("results");
      ranHere.current = false;
    }
    setShown(dir);
  }, [dir]);
  const running = p.run?.record.state === "running";
  const resumable = p.run && (p.run.record.state === "stopped" || p.run.record.state === "interrupted") && p.run.record.pointsDone < p.run.record.points;
  return (
    <div className="simw" aria-label="Simulation">
      <div className="simw-bar win-row" role="toolbar" aria-label="Run">
        {p.lead}
        <label className="simw-lbl">Run
          <select value={mode} disabled={!a.canEdit} onChange={(e) => a.edit([{ op: "options.set", options: { mode: e.target.value as RunMode } }])} aria-label="Run mode" title={RUN_MODES.find((m) => m.mode === mode)?.hint}>
            {RUN_MODES.map((m) => <option key={m.mode} value={m.mode} title={m.hint} disabled={m.mode === "montecarlo" && mode !== "montecarlo"}>{m.label}</option>)}
          </select>
        </label>
        <button className="primary" onClick={() => ((ranHere.current = true), a.run())} disabled={!a.canRun || p.busy || !enabledTests || mode === "montecarlo"} title={enabledTests ? p.pointsWords : "Tick a test to run"}>{p.busy ? "Starting…" : "Run"}</button>
        <button className="mini" onClick={() => p.run && a.stop(p.run)} disabled={!running} title="Stop the points still running or waiting; the finished ones stay">Stop</button>
        {resumable && a.canRun && <button className="mini" onClick={() => a.resume(p.run!)} title="Run the points this run didn't get to">Resume</button>}
        <label className="simw-lbl">History
          <select value={dir ?? ""} onChange={(e) => p.pickRun(e.target.value)} aria-label="History" disabled={!p.runs.length}>
            {!p.runs.length && <option value="">No runs yet</option>}
            {p.runs.map((r) => <option key={r.dir} value={r.dir}>{historyLabel(r)}</option>)}
          </select>
        </label>
        {p.run && a.canEdit && <RunName run={p.run} rename={a.renameRun} />}
        {p.configs && <ConfigChip {...p} />}
        {(p.boardCopper || setup.options.copper === "board") && (
          <label className="simw-lbl">Copper
            <select aria-label="Copper" value={setup.options.copper} disabled={!a.canEdit} title="With the board's capacitance: what each net's copper has to ground and its neighbours is added to the circuit, as worked out in the nets' cards. The run says what isn't in it" onChange={(e) => void a.edit([{ op: "options.set", options: { copper: e.target.value as "drawn" | "board" } }])}>
              <option value="drawn">as drawn</option>
              <option value="board">with the board's capacitance</option>
            </select>
          </label>
        )}
      </div>
      {p.notice}
      {p.problems.length > 0 && (
        <div className="sim-missing simw-notice" role="alert" aria-label="Setup problems">
          {p.problems.map((x) => <div key={x}>{x}</div>)}
        </div>
      )}
      <div className="simw-grid">
        <DataView {...p} />
        <div className="simw-main">
          <div className="simw-tabs" role="tablist" aria-label="Simulation tabs">
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} className={`chip${tab === t.id ? " on" : ""}`} onClick={() => setTab(t.id)}>{t.label}</button>
            ))}
          </div>
          <div className="simw-tab" role="tabpanel" aria-label={TABS.find((t) => t.id === tab)!.label}>
            {tab === "outputs" && <OutputsTab {...p} />}
            {tab === "results" && <ResultsTab {...p} />}
            {tab === "corners" && <CornersTab {...p} />}
          </div>
        </div>
      </div>
    </div>
  );
}

/** "2026-12-09 04:12 · open loop · 18 points", with its state when it isn't done. */

/** The run's model list in short (Q0020): "models: 2 entries, 1 stand-in" for History; "" when it has none. */
function modelsShort(list: PartModelUse[] | undefined): string {
  if (!list?.length) return "";
  const n = (k: PartModelUse["source"]) => list.filter((u) => u.source === k).length;
  const bits = [n("entry") ? `${n("entry")} model ${n("entry") === 1 ? "entry" : "entries"}` : "", n("stand-in") ? `${n("stand-in")} stand-in${n("stand-in") === 1 ? "" : "s"}` : "", n("missing") ? `${n("missing")} without a model` : ""].filter(Boolean);
  return bits.length ? `models: ${bits.join(", ")}` : "";
}
const modelsUsedWords = (list: PartModelUse[]) => `Models used: ${list.length} part${list.length === 1 ? "" : "s"}${list.some((u) => u.fallback) ? `, ${list.filter((u) => u.fallback).length} on a fallback` : ""}`;
export function historyLabel(r: SimRunSummary): string {
  const d = new Date(r.record.at);
  const pad = (n: number) => String(n).padStart(2, "0");
  const when = Number.isNaN(d.getTime()) ? r.dir : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const n = r.record.points;
  const st = r.record.state;
  const state = st === "running" ? ` · running ${r.record.pointsDone}/${n}` : st === "done" ? "" : ` · ${st}`;
  return [when, r.record.name, r.record.tests.join(" + "), n === 1 ? "1 point" : `${n} points`, modelsShort(r.record.partModels as PartModelUse[] | undefined)].filter(Boolean).join(" · ") + state;
}

/** The run's name ("open loop"), optional: shown in History and the Plot's Open… list (f7). */
function RunName({ run, rename }: { run: SimRunSummary; rename: SimActions["renameRun"] }) {
  const [v, setV] = useState(run.record.name ?? "");
  useEffect(() => setV(run.record.name ?? ""), [run.dir, run.record.name]);
  return (
    <input className="field-input simw-name" value={v} placeholder="Name this run" aria-label="Run name" title="A name for this run (e.g. open loop), shown in History and the Plot's Open…"
      onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== (run.record.name ?? "") && rename(run, v.trim())} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
  );
}

// ---------- Small controls ----------

/** A value edited in place: shown as text, an input while focused; commits on Enter or leaving it, Esc puts it back. */
/** What a commit gave back: false (or "") when the change was refused or not made, so the field shows the value again. */
const refused = (r: unknown) => r === false || r === "";
/** Undo the local change when the commit (maybe later) says it wasn't taken. */
const resetIfRefused = (r: unknown, reset: () => void) => void Promise.resolve(r).then((x) => refused(x) && reset(), reset);

/**
 * A value edited in place. What doesn't read (onCommit throws: "1 MΩ, 2" isn't one value) stays typed, marked, its
 * reason on the field and in a toast; a change the setup refused puts the value back.
 */
function Edit({ value, label, onCommit, disabled, wide, placeholder }: { value: string; label: string; onCommit(v: string): unknown; disabled?: boolean; wide?: boolean; placeholder?: string }) {
  const [v, setV] = useState(value);
  const [err, setErr] = useState<string>();
  useEffect(() => (setV(value), setErr(undefined)), [value]);
  const commit = () => {
    if (v === value) return setErr(undefined);
    let r: unknown;
    try {
      r = onCommit(v);
    } catch (e) {
      setErr((e as Error).message);
      return toast((e as Error).message);
    }
    setErr(undefined);
    resetIfRefused(r, () => setV(value));
  };
  return (
    <input className={`field-input simw-edit${wide ? " wide" : ""}${err ? " simw-bad" : ""}`} value={v} disabled={disabled} aria-label={label} placeholder={placeholder} title={err ?? value} aria-invalid={err ? true : undefined}
      onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => (e.key === "Enter" ? (e.target as HTMLInputElement).blur() : e.key === "Escape" ? (setV(value), setErr(undefined)) : undefined)} />
  );
}

/** A tick that flips at once and then follows the setup as it comes back (a refused change flips it back). */
function Tick({ on, label, set, disabled }: { on: boolean; label: string; set(on: boolean): unknown; disabled?: boolean }) {
  const [v, setV] = useState(on);
  useEffect(() => setV(on), [on]);
  return <input type="checkbox" checked={v} disabled={disabled} aria-label={label} onChange={(e) => (setV(e.target.checked), resetIfRefused(set(e.target.checked), () => setV(on)))} />;
}

/** A Data View section: its title, its tick (Variables, Parameters, Corners: a section off is left out of a run), Add…. */
function Section({ title, tick, add, children, empty }: { title: string; tick?: { on: boolean; set(on: boolean): unknown; disabled?: boolean } | undefined; add?: (() => void) | undefined; children: ReactNode[]; empty: string }) {
  return (
    <section className={`simw-sec${tick && !tick.on ? " off" : ""}`} aria-label={title}>
      <div className="simw-h">
        <label className="simw-ht">{tick && <Tick on={tick.on} label={`Use ${title}`} set={tick.set} {...(tick.disabled ? { disabled: true } : {})} />}{title}</label>
        {add && <button className="mini" onClick={add}>Add…</button>}
      </div>
      {children.length ? children : <div className="simw-r muted">{empty}</div>}
    </section>
  );
}

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
const ask = (q: string, d = "") => window.prompt(q, d)?.trim() || undefined;
/** Run a conversion of typed text; a mistake is said, not thrown. */
const tryOps = (f: () => SetupOp[] | undefined, edit: SimActions["edit"]) => {
  try {
    const ops = f();
    if (ops?.length) edit(ops);
  } catch (e) {
    toast((e as Error).message);
  }
};

// ---------- Data View ----------

function DataView({ setup, tests, pointsWords, actions: a, footer }: SimulationViewProps) {
  const ed = !a.canEdit;
  const sec = (k: keyof SimSetup["sections"]) => ({ on: setup.sections[k], set: (on: boolean) => a.edit([{ op: "sections.set", sections: { [k]: on } }]), disabled: ed });
  return (
    <div className="simw-dv" aria-label="Data View">
      <Section title="Tests" empty="No tests yet." add={a.canEdit ? () => {
        const name = ask("Name of the new test (letters, digits, - _)", tests.length ? `test${tests.length + 1}` : "tran");
        const analysis = name && ask("Its analysis, as ngspice writes it (tran 1u 5m, ac dec 20 1 10Meg, dc V1 0 5 0.1, op)", "tran 1u 1m");
        if (name && analysis) a.addTest(name, analysis);
      } : undefined}>
        {tests.map((t) => (
          <div key={t.name} className="simw-r" data-test={t.name}>
            <Tick on={t.enabled} label={`Test ${t.name}`} disabled={ed} set={(on) => a.patch("test", t.name, { enabled: on })} />
            <button className="link simw-b" onClick={() => a.openTest(t)} title="Open the test file">{t.name}</button>
            <span className="muted small">{t.engine}</span>
            <Edit value={t.analysis} label={`${t.name} analysis`} disabled={ed || t.text === undefined} placeholder="tran 1u 5m" onCommit={(v) => a.setAnalysis(t, v)} />
            {a.canEdit && <button className="chip-x" aria-label={`Remove test ${t.name}`} title="Remove this test (its runs stay)" onClick={() => window.confirm(`Remove the test ${t.name}? Its runs stay.`) && a.removeTest(t)}>×</button>}
          </div>
        ))}
      </Section>
      <Section title="Variables" tick={sec("variables")} empty="None: values come from the schematic." add={a.canEdit ? () => {
        const name = ask("Variable name (a .param the circuit uses as {name}, e.g. VDD)");
        const value = name && ask(`Value of ${name}`, "1");
        if (name && value) tryOps(() => [{ op: "variable.set", variable: { name, value: valueFromText(value) } }], a.edit);
      } : undefined}>
        {setup.variables.map((v) => (
          <div key={v.name} className="simw-r">
            <Tick on={v.enabled} label={`Variable ${v.name}`} disabled={ed} set={(on) => a.patch("variable", v.name, { enabled: on })} />
            <span className="mono">{v.name}</span>
            <span className="simw-right"><Edit value={String(v.value)} label={`${v.name} value`} disabled={ed} onCommit={(value) => a.patch("variable", v.name, { value: valueFromText(value) })} /></span>
            {a.canEdit && <button className="chip-x" aria-label={`Remove variable ${v.name}`} onClick={() => a.edit([{ op: "variable.remove", name: v.name }])}>×</button>}
          </div>
        ))}
      </Section>
      <Section title="Parameters" tick={sec("parameters")} empty="No sweeps." add={a.canEdit ? () => {
        const name = ask("Parameter to sweep (a variable, or a part's value: R5)");
        const values = name && ask(`Values of ${name}: a list (10k, 100k, 1M) or a range (10p to 47p, 3 steps)`);
        if (name && values) tryOps(() => [{ op: "parameter.set", parameter: { name, ...parameterFromText(values) } }], a.edit);
      } : undefined}>
        {setup.parameters.map((v) => (
          <div key={v.name} className="simw-r">
            <Tick on={v.enabled} label={`Parameter ${v.name}`} disabled={ed} set={(on) => a.patch("parameter", v.name, { enabled: on })} />
            <span className="mono">{v.name}</span>
            <span className="simw-right"><Edit value={parameterText(v)} label={`${v.name} values`} disabled={ed} wide onCommit={(text) => {
              const vals = parameterFromText(text);
              return a.patch("parameter", v.name, vals, "values" in vals ? ["range"] : ["values"]);
            }} /></span>
            {a.canEdit && <button className="chip-x" aria-label={`Remove parameter ${v.name}`} onClick={() => a.edit([{ op: "parameter.remove", name: v.name }])}>×</button>}
          </div>
        ))}
      </Section>
      <Section title="Corners" tick={sec("corners")} empty="Only nominal." add={a.canEdit ? () => addCorner(a) : undefined}>
        {setup.corners.map((c) => (
          <div key={c.name} className="simw-r">
            <Tick on={c.enabled} label={`Corner ${c.name}`} disabled={ed} set={(on) => a.patch("corner", c.name, { enabled: on })} />
            <span>{c.name}</span>
            <span className="muted small simw-right">{cornerWords(c)}</span>
          </div>
        ))}
      </Section>
      <Section title="Netlist" empty="The cell's own schematic.">
        {setup.netlist.map((n) => (
          <div key={n.path} className="simw-r" title="Which view each placed cell is netlisted from (only the schematic for now; extracted from layout comes later)">
            <span className="mono">{n.path === "/" ? "this cell" : n.path}</span>
            <span className="simw-right">{said(n.view)}{n.layoutRev ? ` (layout ${n.layoutRev})` : ""}</span>
          </div>
        ))}
      </Section>
      <section className="simw-sec" aria-label="Run options">
        <div className="simw-h"><span>Run options</span></div>
        <div className="simw-r">Jobs at once
          <select className="simw-right" value={setup.options.jobs ?? ""} disabled={ed} aria-label="Jobs at once" onChange={(e) => a.edit([{ op: "options.set", options: e.target.value ? { jobs: Number(e.target.value) } : { jobs: undefined } }])} title="How many points simulate at the same time (automatic: cores − 1, at most 3)">
            <option value="">automatic</option>
            {[1, 2, 3, 4, 6, 8].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <div className="simw-r">Keep waveforms
          <select className="simw-right" value={setup.options.keepWaveforms} disabled={ed} aria-label="Keep waveforms" onChange={(e) => a.edit([{ op: "options.set", options: { keepWaveforms: e.target.value as SimSetup["options"]["keepWaveforms"] } }])} title="Each point's out.raw: keep all, only the failed points', or none (outputs are always kept)">
            <option value="all">all</option>
            <option value="failed">failed</option>
            <option value="none">none</option>
          </select>
        </div>
      </section>
      <div className="muted small simw-plan" aria-label="Points">{pointsWords}</div>
      {footer}
    </div>
  );
}

const cornerWords = (c: SetupCorner) => [c.temp !== undefined && `${c.temp} °C`, ...Object.entries(c.vars).map(([k, v]) => `${k} ${v}`), c.models && c.models !== "typ" ? c.models : ""].filter(Boolean).join(" · ") || "typ";
function addCorner(a: SimActions) {
  const name = ask("Name of the corner (e.g. Hot, low supply)");
  if (name) a.edit([{ op: "corner.set", corner: { name, temp: "27" } }]);
}

// ---------- Outputs ----------

const outKey = (o: Pick<SetupOutput, "test" | "name">) => `${o.test}/${o.name}`;

function OutputsTab({ setup, tests, actions: a }: SimulationViewProps) {
  const ed = !a.canEdit;
  const set = (o: SetupOutput, change: Partial<SetupOutput>) => a.patch("output", outKey(o), change);
  const add = () => {
    const test = tests.length === 1 ? tests[0]!.name : ask(`Which test? (${tests.map((t) => t.name).join(", ")})`, tests[0]?.name);
    if (!test) return;
    const expr = ask("A signal (/OUT, /amp/U1.OUT) or a Python expression on the run's signals (db20(V(\"/OUT\")/V(\"/IN\")))");
    if (!expr) return;
    const signal = /^\/?[\w./]+$/.test(expr);
    const name = signal ? expr : ask("Its name (gain_1k)", "out1");
    if (name) a.edit([{ op: "output.set", output: { test, name, kind: signal ? "signal" : "expression", expr, plot: signal, save: true } }]);
  };
  return (
    <div className="simw-wrap">
      <table className="data-table" aria-label="Outputs">
        <thead><tr><th>Test</th><th>Name</th><th>Kind</th><th>Expression or signal</th><th>Plot</th><th>Save</th><th>Spec</th><th>Unit</th><th></th></tr></thead>
        <tbody>
          {setup.outputs.map((o) => (
            <tr key={outKey(o)} data-output={o.name}>
              <td>{o.test}</td>
              <td>{o.kind === "signal" ? <span className="mono">{o.name}</span> : <Edit value={o.name} label={`${o.name} name`} disabled={ed} onCommit={(name) => name.trim() && name.trim() !== o.name && a.rename("output", outKey(o), name.trim())} />}</td>
              <td>{o.kind}</td>
              <td className="mono"><Edit value={o.expr} label={`${o.name} expression`} disabled={ed} wide onCommit={(expr) => expr.trim() && set(o, { expr: expr.trim() })} /></td>
              <td><Tick on={o.plot} label={`Plot ${o.name}`} disabled={ed} set={(plot) => set(o, { plot })} /></td>
              <td><Tick on={o.save} label={`Save ${o.name}`} disabled={ed} set={(save) => set(o, { save })} /></td>
              <td className="mono"><Edit value={specText(o.spec)} label={`${o.name} spec`} disabled={ed || o.kind === "signal"} placeholder={o.kind === "expression" ? "> 1M" : ""} onCommit={(text) => {
                const spec = specFromText(text);
                return a.patch("output", outKey(o), spec ? { spec } : {}, spec ? [] : ["spec"]);
              }} /></td>
              <td><Edit value={o.unit ?? ""} label={`${o.name} unit`} disabled={ed} onCommit={(unit) => a.patch("output", outKey(o), unit.trim() ? { unit: unit.trim() } : {}, unit.trim() ? [] : ["unit"])} /></td>
              <td>{a.canEdit && <button className="chip-x" aria-label={`Remove output ${o.name}`} onClick={() => a.edit([{ op: "output.remove", test: o.test, name: o.name }])}>×</button>}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={9} className="muted small">
              {a.canEdit && tests.length > 0 && <><button className="mini" onClick={add}>Add an output…</button>{" "}</>}
              An expression is a Python line on the run's signals (the same helpers as computed traces); a spec is &gt; 1M, &lt; 1, or 19.5 to 20.5.
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

// ---------- Results ----------

function ResultsTab(p: SimulationViewProps) {
  const { run, detail, actions: a } = p;
  const [open, setOpen] = useState<{ row: string; col: string }>();
  /** The point whose operating point is shown (op tests: their values here, as they have no waveform). */
  const [vals, setVals] = useState<number>();
  if (!run) return <p className="muted simw-pad">No runs yet: Run puts each point's outputs here, against their specs.</p>;
  if (!detail) return <p className="muted simw-pad">Reading the run…</p>;
  const table = detail.table;
  const lines = detail.results;
  const r = run.record;
  // Also run (Qixi Q0022): the group's other runs (one per config) are more columns, like corners.
  const parts = [{ run, detail }, ...(p.group ?? [])];
  const multi = parts.length > 1;
  const cols = parts.flatMap((pt) => (pt.detail.table?.corners ?? [...new Set(pt.detail.results.map((l) => l.corner ?? ""))]).map((c) => ({
    key: `${pt.run.dir}\u0000${c}`, corner: c, run: pt.run, lines: pt.detail.results, table: pt.detail.table,
    label: multi ? `${pt.run.record.config ?? "As drawn"}${c ? ` · ${columnName(c)}` : ""}` : columnName(c),
  })));
  const colOf = (key: string) => cols.find((c) => c.key === key);
  const failed = lines.filter((l) => l.pass === false);
  // The values that vary between points name a point; the variables every point shares don't.
  const varying = [...new Set(lines.flatMap((l) => Object.keys(l.values)))].filter((k) => new Set(lines.map((l) => l.values[k])).size > 1);
  // An operating point has no waveform to plot: its points show their values and open their deck instead.
  const opOnly = (t: string) => lines.length > 0 && lines.every((l) => (l.tests[t]?.analyses ?? []).every((x) => /operating point/i.test(x)));
  const testsRun = r.tests.filter((t) => !opOnly(t));
  const allPoints = lines.map((l) => l.point);
  const span = cols.length + 4;
  return (
    <div>
      <div className="simw-sub muted small" aria-label="Run summary">
        {historyLabel(run)} · {table ? `${table.pass} pass, ${table.fail} fail` : `${lines.length} of ${r.points} points`}{run.outOfDate ? " · out of date: the testbench changed since" : ""}{r.error ? ` · ${r.error}` : ""}
      </div>
      {(r.partModels?.length ?? 0) > 0 && (
        // Qixi Q0020: what every part used in this run (its model entry, KiCad fields, a stand-in, or why it was left out).
        <details className="simw-sub muted small" aria-label="Models used">
          <summary>{modelsUsedWords(r.partModels as PartModelUse[])}</summary>
          <ul className="sim-lines">{partModelLines(r.partModels as PartModelUse[]).map((l) => <li key={l}>{l}</li>)}</ul>
        </details>
      )}
      <div className="simw-bar2">
        {testsRun.map((t) => <button key={t} className="mini" disabled={!allPoints.length} onClick={() => a.plot(run, allPoints, t)} title={`Every point's ${t} in one Plot window, as a family`}>{testsRun.length > 1 ? `Plot all ${t}` : "Plot all"}</button>)}
        {a.canRun && <button className="mini" disabled={r.state === "running" || !lines.length} onClick={() => a.reevaluate(run)} title="Evaluate the outputs and specs again on these points from their saved waveforms, without simulating again">Re-evaluate</button>}
        {a.canRun && <button className="mini" disabled title="Not built yet: a run re-runs only the points it didn't finish (Resume). Run again for the failed ones.">Re-run failed</button>}
        <button className="mini" onClick={() => a.exportResults(run)} title="This run's results table (results.jsonl) in the file viewer">Export…</button>
      </div>
      <div className="simw-wrap">
        <table className="data-table" aria-label="Results">
          <thead><tr><th>Output</th><th>Spec</th>{cols.map((c) => <th key={c.key} data-config={c.run.record.config}>{c.label}</th>)}<th>Min</th><th>Max</th></tr></thead>
          <tbody>
            {(table?.rows ?? []).map((row) => (
              <Fragment key={row.output}>
                <tr data-output={row.name}>
                  <td title={row.output}>{row.name}</td>
                  <td className="mono">{row.spec}{row.spec && row.unit ? ` ${row.unit}` : ""}</td>
                  {cols.map((col) => {
                    const c = col.corner;
                    const cell = (col.run === run ? row : col.table?.rows.find((x) => x.output === row.output))?.cells[c];
                    const w = cell?.worst;
                    const pass = !cell || !cell.points ? undefined : cell.failed ? false : w?.pass;
                    const v = cellValue(w?.value);
                    // Why a cell has no value (the expression gave a waveform, a signal isn't there…), on hover.
                    const why = w && (w.value === null || w.value === undefined) ? col.lines.find((l) => l.point === w.point)?.outputs[row.output]?.error : undefined;
                    return (
                      <td key={col.key} className={pass === true ? "cell-pass" : pass === false ? "cell-fail" : ""}>
                        {cell?.points ? (
                          <button className="simw-cellbtn" aria-label={`${row.name} ${col.label}: ${v}${pass === false ? " fail" : pass ? " pass" : ""}`}
                            title={`${why ? `${why}\n` : ""}${cell.points} point${cell.points === 1 ? "" : "s"}: click to see them${opOnly(row.test) ? "" : ", double-click to plot them"}`}
                            onClick={() => setOpen(open?.row === row.output && open.col === col.key ? undefined : { row: row.output, col: col.key })}
                            onDoubleClick={() => !opOnly(row.test) && a.plot(col.run, cellPoints(col.lines, row.output, c).map((x) => x.point), row.test)}>{v}</button>
                        ) : "—"}
                      </td>
                    );
                  })}
                  <td>{cellValue(row.min)}</td><td>{cellValue(row.max)}</td>
                </tr>
                {open?.row === row.output && colOf(open.col) && ((oc) => (
                  <tr className="simw-points">
                    <td colSpan={span}>
                      <div className="simw-ptlist" aria-label={`Points of ${row.name} in ${oc.label}`}>
                        {cellPoints(oc.lines, row.output, oc.corner, (oc.run === run ? row : oc.table?.rows.find((x) => x.output === row.output))?.cells[oc.corner]?.worst?.point).map((x) => (
                          <span key={x.point} className="simw-pt">
                            <button className={`chip${x.pass === false ? " chip-stale" : ""}${vals === x.point ? " on" : ""}`} onClick={() => (opOnly(row.test) ? setVals(vals === x.point ? undefined : x.point) : a.plot(oc.run, [x.point], row.test))}
                              title={`${x.error ? `${x.error}\n` : ""}${opOnly(row.test) ? `Point ${x.dir}'s operating point: every net's voltage and part's current` : `Open point ${x.dir}'s ${row.test} in the Plot`}`}>
                              {x.dir}: {pointWords({ values: x.values }, varying) || oc.label} → {x.value === null && x.error ? "no value" : cellValue(x.value)}
                            </button>
                            <button className="mini" onClick={() => a.openPointFile(oc.run, x.dir, row.test, "log")} title={`Point ${x.dir}'s ngspice log`} aria-label={`Point ${x.dir} log`}>log</button>
                            <button className="mini" onClick={() => a.openPointFile(oc.run, x.dir, row.test, "deck")} title={`Point ${x.dir}'s deck: the circuit and analysis as they ran`} aria-label={`Point ${x.dir} deck`}>deck</button>
                          </span>
                        ))}
                        {!opOnly(row.test) && <button className="mini" onClick={() => a.plot(oc.run, cellPoints(oc.lines, row.output, oc.corner).map((x) => x.point), row.test)}>Plot these</button>}
                      </div>
                      {vals !== undefined && opOnly(row.test) && <OpValues line={oc.lines.find((l) => l.point === vals)} test={row.test} />}
                    </td>
                  </tr>
                ))(colOf(open.col)!)}
              </Fragment>
            ))}
            {!table?.rows.length && <tr><td colSpan={span} className="muted">No outputs to judge: add expressions with specs in Outputs. Each point's waveforms: Plot all.</td></tr>}
            <tr><td colSpan={span} className="muted small">
              Each cell: the worst over the sweep points in that corner; click to see the points, double-click to plot them.
              {failed.length > 0 && ` Failed: ${failed.slice(0, 4).map((l) => pointWords(l, varying) || `point ${l.dir}`).join("; ")}${failed.length > 4 ? ` and ${failed.length - 4} more` : ""}.`}
            </td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A point's operating point: every net's voltage and part's current, as the runner kept it (results.jsonl). */
function OpValues({ line, test }: { line: ResultLine | undefined; test: string }) {
  const op = line?.tests[test]?.op;
  if (!op) return <p className="muted small">No operating point kept for this point.</p>;
  const rows = [
    ...Object.entries(op.voltages).filter(([n]) => n !== "GND" && n !== "0").map(([n, v]) => [n, formatSi(v, "V")] as const),
    ...Object.entries(op.currents).map(([n, v]) => [`I(${n})`, formatSi(v, "A")] as const),
  ];
  return (
    <table className="data-table simw-op" aria-label={`Point ${line!.dir} operating point`}>
      <tbody>{rows.map(([n, v]) => <tr key={n}><td className="mono">{n}</td><td>{v}</td></tr>)}</tbody>
    </table>
  );
}

// ---------- Corners ----------

function CornersTab({ setup, actions: a }: SimulationViewProps) {
  const ed = !a.canEdit;
  const cs = setup.corners;
  const vars = [...new Set([...setup.variables.map((v) => v.name), ...cs.flatMap((c) => Object.keys(c.vars))])];
  const set = (c: SetupCorner, change: Partial<SetupCorner>) => a.patch("corner", c.name, change);
  if (!cs.length) return <p className="muted simw-pad">Only nominal: the variables' values at 27 °C. {a.canEdit && <button className="mini" onClick={() => addCorner(a)}>Add…</button>}</p>;
  const optional = (s: string) => s.trim() || undefined;
  return (
    <div className="simw-wrap">
      <table className="data-table" aria-label="Corners">
        <thead><tr><th></th>{cs.map((c) => <th key={c.name}>{ed ? c.name : <Edit value={c.name} label={`Corner ${c.name} name`} onCommit={(to) => to.trim() && to.trim() !== c.name && a.rename("corner", c.name, to.trim())} />}</th>)}<th>{a.canEdit && <button className="mini" onClick={() => addCorner(a)}>Add…</button>}</th></tr></thead>
        <tbody>
          <tr><td>Enabled</td>{cs.map((c) => <td key={c.name}><Tick on={c.enabled} label={`${c.name} enabled`} disabled={ed} set={(enabled) => set(c, { enabled })} /></td>)}<td /></tr>
          <tr><td>Temperature</td>{cs.map((c) => <td key={c.name} className="mono"><Edit value={c.temp ?? ""} label={`${c.name} temperature`} disabled={ed} placeholder="27" onCommit={(t) => a.patch("corner", c.name, optional(t) ? { temp: valueFromText(t) } : {}, optional(t) ? [] : ["temp"])} /></td>)}<td /></tr>
          {vars.map((v) => (
            <tr key={v}><td className="mono">{v}</td>{cs.map((c) => <td key={c.name} className="mono"><Edit value={c.vars[v] !== undefined ? String(c.vars[v]) : ""} label={`${c.name} ${v}`} disabled={ed} placeholder={String(setup.variables.find((x) => x.name === v)?.value ?? "")} onCommit={(val) =>
              // Built on the corner as it is when the change goes out, so another quick edit of its variables stays.
              // The value is checked now (a mistake is said on the field), the corner read when the change goes out.
              (({ checked }) => a.patch("corner", c.name, (row) => {
                const vars2 = { ...(row["vars"] as Record<string, string>) };
                if (checked) vars2[v] = checked;
                else delete vars2[v];
                return { vars: vars2 };
              }))({ checked: val.trim() ? valueFromText(val) : "" })} /></td>)}<td /></tr>
          ))}
          <tr><td>Models</td>{cs.map((c) => <td key={c.name} className="mono"><Edit value={c.models ?? ""} label={`${c.name} models`} disabled={ed} placeholder="typ" onCommit={(m) => a.patch("corner", c.name, optional(m) ? { models: m.trim() } : {}, optional(m) ? [] : ["models"])} /></td>)}<td /></tr>
          {a.canEdit && <tr><td />{cs.map((c) => <td key={c.name}><button className="mini" onClick={() => window.confirm(`Remove the corner ${c.name}?`) && a.edit([{ op: "corner.remove", name: c.name }])}>Remove</button></td>)}<td /></tr>}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The run bar's Config chip and Also run (BOM & configs, Qixi Q0022): which config of the cell the setup runs
 * (setup.json's `config`, `config.set`; the Netlist bindings are overrides on it), and other configs Run also runs,
 * side by side in Results like corners. Each run keeps its config and every part's model (Q0020).
 */
function ConfigChip(p: SimulationViewProps) {
  const { setup, actions: a, configs } = p;
  const [open, setOpen] = useState(false);
  if (!configs) return null;
  const shown = setup.config ?? configs.default ?? "";
  const also = (p.alsoRun ?? []).filter((c) => c !== shown && configs.names.includes(c));
  return (
    <>
      <label className="simw-lbl">Config
        <select aria-label="Config" value={setup.config ?? ""} disabled={!a.canEdit} title="The cell's config this setup runs (BOM & configs): its parts not fitted are out, its values and its models rule are used" onChange={(e) => void a.edit([{ op: "config.set", config: e.target.value || null }])}>
          <option value="">{configs.default ? `default (${configs.default})` : "the default"}</option>
          {configs.names.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <button className={`chip${also.length ? " on" : ""}`} aria-expanded={open} aria-pressed={also.length > 0} onClick={() => setOpen(!open)} title="Run other configs too: Results puts them side by side, like corners">Also run{also.length ? `: ${also.join(", ")}` : "…"}</button>
      {open && (
        <span className="bc-rule" role="group" aria-label="Also run">
          {configs.names.filter((n) => n !== shown).map((n) => {
            const on = also.includes(n);
            return <button key={n} className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => p.setAlsoRun?.(on ? also.filter((x) => x !== n) : [...also, n])}>{n}</button>;
          })}
          <button className="mini" onClick={() => setOpen(false)}>Done</button>
        </span>
      )}
    </>
  );
}
