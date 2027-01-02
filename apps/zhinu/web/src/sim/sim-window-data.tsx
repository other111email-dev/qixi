/**
 * The Simulation window's data (batch 31 f12, D0504): the cell's current setup, its test files and its runs, read with
 * Q0016's session methods on the window's own connection (its cell, D0456), and every change sent back through them:
 * `sim.setup.edit` for the setup, `sim.file.write` / `sim.file.remove` for test files (D0124), `sim.setup.run` and
 * `sim.runs.*` for runs. The agent's tools call the same methods, so both see and change one setup.
 */
import { onCellRenamed, useCellVisit } from "../cell-renames.ts";
import { type CommandCall, DECK_FILE, LOG_FILE, RESULTS_FILE, emptySetup, type LimitReport, parseSimPath, simPaths, newSimText, simForm, type ResultLine, type ResultsTable, type SetupOp, type SimFileInfo, type SimRunSummary, type SimSetup } from "@zhinu/core";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { signalOutcome } from "@qixi/workbench/companion";
import type { useZhinu } from "../context.tsx";
import { openTab } from "../workbench/tabs.ts";
import { patchOps, renameOps, testAnalysis, type TestRow, withAnalysis } from "./sim-window-model.ts";
import type { SimActions } from "./SimulationView.tsx";

type Client = NonNullable<ReturnType<typeof useZhinu>["src"]["client"]>;
const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
const WHY = "Changed in the Simulation window";

/** A file in the knowledge base by its path there (the Plot and the file viewer open these). */
const kbFile = (path: string) => `disk:workspace:${path.replace(/^\/+/, "")}`;
/** The simulation view's folder in the knowledge base, from a run's (its `path` is …/views/simulation/<dir>). */
export const viewPathOf = (run: Pick<SimRunSummary, "path" | "dir">) => (run.path && run.path.endsWith(run.dir) ? run.path.slice(0, -run.dir.length).replace(/\/+$/, "") : undefined);

/** The out.raw files of some points of one test of a run, as Plot file ids (Q0016's `raws`; never paths of our own). */
export function rawFileIds(run: SimRunSummary, points: readonly number[], test: string): string[] {
  const view = viewPathOf(run);
  if (!view) return [];
  const want = new Set(points);
  return run.raws.filter((r) => r.test === test && want.has(r.point)).sort((a, b) => a.point - b.point).map((r) => kbFile(`${view}/${r.path}`));
}

/** More points than this and a run's curves wait for Plot all. */
const AUTO_PLOT_POINTS = 10;

export interface SimulationData {
  setup: SimSetup;
  tests: TestRow[];
  pointsWords: string;
  problems: string[];
  runs: SimRunSummary[];
  run: SimRunSummary | undefined;
  pickRun(dir: string): void;
  detail: { results: ResultLine[]; table: ResultsTable | null } | undefined;
  /** Also run (BOM & configs, Qixi Q0022): the other runs started with the shown one (one per config), side by side in Results. */
  group: { run: SimRunSummary; detail: { results: ResultLine[]; table: ResultsTable | null } }[];
  /** The configs Run also runs (beside the setup's), for this window. */
  alsoRun: string[];
  setAlsoRun(configs: string[]): void;
  busy: boolean;
  notice: ReactNode;
  warnings: string[];
  /** The shown run against the parts' datasheet limits (D0599). */
  limits: LimitReport | undefined;
  actions(o: { canEdit: boolean; canRun: boolean; openFile(id: string, line?: number): void }): SimActions;
}

export function useSimulationData(client: Client | undefined, cell: string | undefined): SimulationData {
  const [got, setGot] = useState<{ setup: SimSetup; points: string; problems: string[]; path?: string; cell: string }>();
  const [files, setFiles] = useState<SimFileInfo[]>([]);
  const [runs, setRuns] = useState<SimRunSummary[]>([]);
  const [picked, setPicked] = useState<string>();
  const [detail, setDetail] = useState<{ dir: string; results: ResultLine[]; table: ResultsTable | null }>();
  const [busy, setBusy] = useState(false);
  const [alsoRun, setAlsoRun] = useState<string[]>([]);
  const [groupDetail, setGroupDetail] = useState<{ key: string; list: SimulationData["group"] }>();
  const [error, setError] = useState<string>();
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  /** The setup edits are built on: the last edit's answer, or a read issued after it. */
  const latest = useRef<SimSetup>(emptySetup());
  /** Edit answers so far: a read issued before the latest one is older than `latest` and is dropped (a later read follows). */
  const edits = useRef(0);
  /** Edits and test-file changes go out one at a time, in order. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const visit = useCellVisit(cell);
  // A new cell: nothing of the old one stays (its runs, files, setup; the poll would read the old cell's run).
  useEffect(() => {
    setPicked(undefined);
    setDetail(undefined);
    setAlsoRun([]);
    setGroupDetail(undefined);
    setGot(undefined);
    setRuns([]);
    setFiles([]);
    setError(undefined);
    latest.current = emptySetup();
  }, [visit]);
  useEffect(() => onCellRenamed((r) => setGot((g) => (g?.cell === r.from ? { ...g, cell: r.to } : g))), []);
  // Anyone's change (the agent's too) shows here: files and the design change → read again.
  useEffect(() => (client ? client.on("files", refresh) : undefined), [client, refresh]);
  useEffect(() => {
    if (!client || !cell) return;
    let live = true;
    const asked = edits.current;
    client.call("sim.setup.get", {}).then((r) => {
      if (!live || asked !== edits.current) return;
      latest.current = r.setup;
      setGot({ setup: r.setup, points: r.points, problems: r.problems, ...(r.path ? { path: r.path } : {}), cell });
      setError(undefined);
    }, (e: Error) => live && setError(e.message));
    client.call("sim.files", {}).then((r) => live && setFiles(r.sims), () => {});
    client.call("sim.runs.list", {}).then((r) => live && setRuns(r.runs), () => {});
    return () => void (live = false);
  }, [client, cell, tick]);

  const run = runs.find((r) => r.dir === picked) ?? runs[0];
  // The shown run's results; while it runs, read again every 1.5 s (the points land one by one).
  const state = run?.record.state;
  useEffect(() => {
    if (!client || !run) return setDetail(undefined);
    let live = true;
    client.call("sim.runs.get", { dir: run.dir }).then((r) => live && setDetail({ dir: run.dir, results: r.results, table: r.table }), () => {});
    if (state !== "running") return () => void (live = false);
    const t = setInterval(refresh, 1500);
    return () => (live = false, clearInterval(t));
  }, [client, run?.dir, run?.record.pointsDone, state, tick]);

  // Also run's other runs (Q0022): the shown run's group, read as it is read (again while any runs).
  const siblings = run?.record.group ? runs.filter((r) => r.record.group === run.record.group && r.dir !== run.dir) : [];
  const groupKey = siblings.map((r) => `${r.dir}:${r.record.pointsDone}:${r.record.state}`).join("|");
  useEffect(() => {
    if (!client || !siblings.length) return setGroupDetail(undefined);
    let live = true;
    void Promise.all(siblings.map((s) => client.call("sim.runs.get", { dir: s.dir }).then((r) => ({ run: s, detail: { results: r.results, table: r.table } }), () => undefined))).then((list) => live && setGroupDetail({ key: groupKey, list: list.filter((x): x is NonNullable<typeof x> => !!x) }));
    if (!siblings.some((s) => s.record.state === "running")) return () => void (live = false);
    const t = setInterval(refresh, 1500);
    return () => (live = false, clearInterval(t));
  }, [client, groupKey, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  // The outputs ticked Plot open by themselves when a run started here is done (batch 45): a few points as a family,
  // a big sweep only by Plot all.
  const autoPlot = useRef<{ dir: string; show: Record<string, string[]> }>(undefined);
  useEffect(() => {
    const a = autoPlot.current;
    if (!a || !run || run.dir !== a.dir || state === "running") return;
    autoPlot.current = undefined;
    for (const [test, show] of Object.entries(a.show)) {
      const points = [...new Set(run.raws.filter((r) => r.test === test).map((r) => r.point))];
      const ids = points.length <= AUTO_PLOT_POINTS ? rawFileIds(run, points, test) : [];
      if (ids.length) openTab({ tab: "plot", fileId: ids[0]!, title: test, show, follows: `${cell}:${test}`, ...(ids.length > 1 ? { family: ids.slice(1) } : {}) });
    }
  }, [run?.dir, state]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = got && got.cell === cell ? got : undefined;
  const setup = shown?.setup ?? emptySetup();
  const byName = new Map(files.map((f) => [f.name, f]));
  const tests: TestRow[] = setup.tests.map((t) => {
    const f = byName.get(t.name);
    return { name: t.name, enabled: t.enabled, engine: t.engine, analysis: testAnalysis(f?.text, f?.form.analysisLine), ...(f ? { path: f.path, text: f.text } : {}) };
  });
  const approval = files.filter((f) => f.needsApproval && setup.tests.some((t) => t.name === f.name && t.enabled));

  /** Set by actions(): the person may edit the cell (approving is theirs, D0016). */
  const canApprove = useRef(false);
  const actions = ({ canEdit, canRun, openFile }: { canEdit: boolean; canRun: boolean; openFile(id: string, line?: number): void }): SimActions => {
    if (!client) throw new Error("no session");
    canApprove.current = canEdit;
    const call = <T,>(p: Promise<T>, done?: string): Promise<T | undefined> =>
      p.then((r) => (done && toast(done), refresh(), r), (e: Error) => (toast(e.message), refresh(), undefined));
    /** Run a step after the ones before it; its answer (false on a failure, said in a toast). */
    const serial = <T,>(step: () => Promise<T>): Promise<T> => {
      const p = queue.current.then(step);
      queue.current = p.catch(() => undefined);
      return p;
    };
    /** Setup operations, built on the latest setup when their turn comes; true when the setup took them. */
    const editOps = (make: (s: SimSetup) => SetupOp[] | undefined): Promise<boolean> =>
      serial(async () => {
        let ops: SetupOp[] | undefined;
        try {
          ops = make(latest.current);
        } catch (e) {
          toast((e as Error).message);
          return false;
        }
        if (!ops?.length) return false;
        const r = await client.call("sim.setup.edit", { ops, why: WHY }).catch((e: Error) => (toast(e.message), undefined));
        if (r) {
          edits.current++;
          latest.current = r.setup;
        }
        refresh();
        return !!r;
      });
    const dispatchOk = (c: CommandCall | CommandCall[]) => client.call("dispatch", { commands: c as never, why: WHY }).then(() => true, (e: Error) => (toast(e.message), false));
    const writeTest = (name: string, text: string) => dispatchOk({ type: "sim.file.write", args: { name, text } } as CommandCall);
    /** A file of the window's own cell (never the page's front cell: the window holds its own, D0456). */
    const viewFile = (rel: string) => (shown?.path ? kbFile(`${shown.path}/${rel}`) : undefined);
    return {
      canEdit,
      canRun,
      edit: (ops: SetupOp[]) => editOps(() => ops),
      patch: (list, key, change, unset = []) => editOps((s) => patchOps(s, list, key, change, unset)),
      rename: (list, key, to) => editOps((s) => renameOps(s, list, key, to)),
      setAnalysis: (t, typed) => {
        if (t.text === undefined) return Promise.resolve(false);
        let text: string;
        try {
          text = withAnalysis(t.text, byName.get(t.name)?.form.analysisLine, typed);
        } catch (e) {
          toast((e as Error).message);
          return Promise.resolve(false);
        }
        return serial(() => writeTest(t.name, text)).then((ok) => (refresh(), ok));
      },
      addTest: (name, analysis) => {
        let text: string;
        try {
          // A new file has the form's ".op": its analysis line becomes the one typed here.
          const base = newSimText(name);
          text = withAnalysis(base, simForm(base).analysisLine, analysis);
        } catch (e) {
          return void toast((e as Error).message);
        }
        void serial(() => writeTest(name, text)).then((ok) => (ok ? editOps(() => [{ op: "test.set", test: { name } }]) : (refresh(), false)));
      },
      removeTest: (t) => {
        // The file goes only once the setup has let go of the test (a failed edit leaves both as they were).
        void editOps((s) => (s.tests.some((x) => x.name === t.name) ? [{ op: "test.remove", name: t.name }] : undefined)).then((ok) =>
          ok && byName.has(t.name) ? serial(() => dispatchOk({ type: "sim.file.remove", args: { name: t.name } } as CommandCall)).then(refresh) : undefined);
      },
      run: (o) => {
        const past = o?.pastLimits ? { limits: "goOn" as const } : {};
        setBusy(true);
        // Also run (Q0022): one run per config, one group, side by side in Results like corners.
        const also = alsoRun.filter((c) => c !== (setup.config ?? ""));
        const group = also.length ? `also-${Date.now().toString(36)}` : undefined;
        // After the edits before it, so a Run right after a change runs the changed setup.
        void serial(() => call(client.call("sim.setup.run", { why: "Run in the Simulation window", ...past, ...(group ? { group } : {}) }))).then(async (r) => {
          if (r) for (const c of also) await call(client.call("sim.setup.run", { why: `Run in the Simulation window: also ${c}`, config: c, group: group!, ...past }));
          setBusy(false);
          if (!r) return signalOutcome(false, "simulation");
          const show: Record<string, string[]> = {};
          for (const o of latest.current.outputs) if (o.plot && o.kind === "signal") (show[o.test] ??= []).push(o.expr);
          autoPlot.current = { dir: r.dir, show };
          setPicked(r.dir);
          refresh();
        });
      },
      stop: (r) => void call(client.call("sim.runs.stop", { dir: r.dir }), "Stopped: the finished points stay; Resume runs the rest."),
      resume: (r) => void call(client.call("sim.runs.resume", { dir: r.dir })),
      reevaluate: (r) => void call(client.call("sim.runs.reevaluate", { dir: r.dir }), "Outputs and specs evaluated again."),
      renameRun: (r, name) => void call(client.call("sim.runs.name", { dir: r.dir, name })),
      plot: (r, points, test) => {
        const ids = rawFileIds(r, points, test);
        if (!ids.length) return toast(r.record.state === "running" ? "That point hasn't finished yet." : "No waveforms kept for that point (Run options › Keep waveforms).");
        const name = r.record.name ? `${r.record.name} ` : "";
        const title = ids.length === 1 ? `${test} · ${name}point ${points.length === 1 ? points[0] : ""}`.trim() : `${test} · ${name}${ids.length} points`;
        openTab({ tab: "plot", fileId: ids[0]!, title, ...(ids.length > 1 ? { family: ids.slice(1) } : {}) });
      },
      openPointFile: (r, dir, test, file) => {
        const view = viewPathOf(r);
        // Q0016's path helpers name the point's folder (runs/<time>/points/<n>/<test>), never a path of our own.
        const folder = parseSimPath(r.dir)?.run;
        if (view && folder) openFile(kbFile(`${view}/${simPaths.point(folder, Number(dir), r.record.points, test)}/${file === "log" ? LOG_FILE : DECK_FILE}`));
      },
      openTest: (t) => {
        const id = viewFile(simPaths.test(t.name));
        const gone = () => toast(`${t.name}.cir isn't there: add it again or write it in Files`);
        if (id && byName.has(t.name)) return openFile(id);
        // The setup is read apart from the test files and often lands first: ask before saying a file isn't there (batch 46).
        void client.call("sim.files", {}).then((r) => (id && r.sims.some((f) => f.name === t.name) ? openFile(id) : gone()), (e: Error) => toast(e.message));
      },
      exportResults: (r) => (r.path ? openFile(kbFile(`${r.path}/${RESULTS_FILE}`)) : toast("This run isn't in the knowledge base")),
    };
  };

  const approve = (f: SimFileInfo) =>
    client && client.call("dispatch", { commands: { type: "sim.file.approve", args: { name: f.name, hash: f.hash } } as never, why: "Approved in the Simulation window" }).then(() => (toast(`${f.name}.cir approved: it runs as written.`), refresh()), (e: Error) => toast(e.message));
  // An agent's test that reaches outside the simulation runs only once a person approved exactly its text (D0124).
  const notice = error || approval.length ? (
    <div className="sim-missing simw-notice" role="alert" aria-label="Needs approval">
      {error && <div>{error}</div>}
      {approval.map((f) => (
        <div key={f.name}>
          <b>{f.name}.cir</b>: an agent wrote, or another Qixi sent, lines that reach outside the simulation ({f.risks.map((r) => `line ${r.line + 1}: ${r.text.trim()}`).join("; ")}). It runs only after you approve exactly this text.{" "}
          {canApprove.current && <button className="mini" onClick={() => void approve(f)}>I checked it: approve</button>}
        </div>
      ))}
    </div>
  ) : null;

  return {
    setup,
    tests,
    pointsWords: shown?.points ?? "",
    problems: shown?.problems ?? [],
    runs,
    run,
    pickRun: setPicked,
    detail: detail && run && detail.dir === run.dir ? { results: detail.results, table: detail.table } : undefined,
    group: groupDetail && groupDetail.key === groupKey ? groupDetail.list : [],
    alsoRun,
    setAlsoRun,
    busy,
    notice,
    warnings: run?.record.warnings ?? [],
    limits: run?.record.limits,
    actions,
  };
}

