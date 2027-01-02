/**
 * The Simulation window (batch 31 f12, D0504): a plain manual setup after Cadence ADE Assembler, on a testbench cell
 * the window holds itself (D0456's windows; Ben: "also want make sure simulation window is decoupled from whatever cell
 * i have open in workspace or any other window"). Its cell pill is the title search, as the layout window's.
 *
 * What it shows and changes is the cell's simulation view (views/simulation/: setup.json, the test files, runs/, Q0016),
 * read and written through the session's simulation methods and setup commands (`useSimulationData`), so the agent and
 * the person set up the same thing. The circuit's notes (stand-ins, parts left out) and the model library sit under the
 * Data View; knowledge isn't shown here (f7: agents read and write it, people read it with the file viewer's Preview).
 */
import { said } from "@zhinu/core/words";
import { useCellVisit } from "../cell-renames.ts";
import { chatHasAi } from "@qixi/workbench";
import { simulationsOff, type SimModelInfo, type SimNetlistInfo, type SimStatus } from "@zhinu/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useZhinu } from "../context.tsx";
import { useWindowCell } from "../cell-scope.tsx";
import { CellPill } from "../WindowBar.tsx";
import type { SearchItem } from "../cell-search.ts";
import { can } from "../role.ts";
import { inspected, knowledgeHighlight } from "../inspect.ts";
import { showOnSchematic } from "../show.ts";
import { askInChat } from "../chat-queue.ts";
import { SimNotes } from "./SimNotes.tsx";
import { ModelLibrary } from "./ModelLibrary.tsx";
import { type Unallowed, unallowed, VerilogAsk } from "./VerilogAsk.tsx";
import { SimulationView } from "./SimulationView.tsx";
import { useCellRows } from "../cell-rows.ts";
import { defaultRow } from "@zhinu/core";
import { useSimulationData } from "./sim-window-data.tsx";
import "./sim.css";

export function SimulationWindow({ panelId }: { panelId: string }) {
  const z = useZhinu();
  const win = useWindowCell();
  const cell = win?.cell ?? z.src.designId;
  const client = z.src.client;
  const project = z.project;
  // The cell's configs (BOM & configs, Qixi Q0022): the run bar's Config chip and Also run.
  const rows = useCellRows(client, project && cell === z.src.designId ? cell ?? "" : "");
  const configs = rows.table ? { names: rows.table.rows.map((r) => r.row), default: defaultRow(rows.table) } : undefined;
  const onPick = (it: SearchItem) => {
    if (it.group === "all") {
      const now = z.prefs.workspace?.cells ?? [];
      if (!now.includes(it.cell)) z.setPrefs({ workspace: { cells: [...now, it.cell] } });
    }
    win?.setCell(it.cell);
  };
  // The cells only (as a layout window's search): a testbench is a cell; pages don't matter here.
  const lead = <CellPill panelId={panelId} kind="layout" cell={cell ?? ""} onPick={onPick} actions={win?.actions ?? []} searchFirst={win?.cell === ""} />;

  const [status, setStatus] = useState<SimStatus>();
  const check = useCallback((fresh = false) => {
    if (!client) return;
    client.call("sim.status", fresh ? { fresh: true } : {}).then(setStatus, (e: Error) => setStatus({ available: false, install: e.message }));
  }, [client]);
  useEffect(() => check(), [check]);

  const data = useSimulationData(client, project ? cell : undefined);

  // The circuit's notes and the model library (kept from the old Simulate panel, D0122, D0158).
  const [info, setInfo] = useState<SimNetlistInfo>();
  const [library, setLibrary] = useState<SimModelInfo[]>([]);
  const [libTick, setLibTick] = useState(0);
  useEffect(() => (client ? client.on("simModels", () => setLibTick((n) => n + 1)) : undefined), [client]);
  useEffect(() => {
    if (!client || !project) return setInfo(undefined);
    let live = true;
    client.call("sim.netlist", {}).then((n) => live && setInfo(n), () => {});
    client.call("sim.model.list", {}).then((r) => live && setLibrary(r.models), () => live && setLibrary([]));
    return () => void (live = false);
  }, [client, cell, project?.sheets, libTick]);
  /** Verilog to allow before the run that was asked for (D0527). */
  const [ask, setAsk] = useState<Unallowed[]>();
  const visit = useCellVisit(cell);
  useEffect(() => setAsk(undefined), [visit]);
  const [hasModel, setHasModel] = useState<boolean>();
  const modelChosen = useCallback(() => (client ? chatHasAi(client) : Promise.resolve(false)), [client]);
  useEffect(() => void modelChosen().then(setHasModel), [modelChosen]);

  const stand = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const e of info?.elements ?? []) {
      if (e.source !== "stand-in" || (e.unit && e.unit !== "A")) continue;
      const what = e.model.replace(/^stand-in: /, "");
      m.set(what, [...(m.get(what) ?? []), e.ref]);
    }
    return m;
  }, [info]);

  if (cell === "") return (
    <div className="simw">
      <div className="simw-bar win-row">{lead}</div>
      <div className="panel-empty win-empty">Type in the cell search to open a testbench (or any cell) here.</div>
    </div>
  );
  if (!project) return <div className="simw"><div className="simw-bar win-row">{lead}</div><div className="panel-empty">{said(z.src.status || "Opening…")}</div></div>;
  if (!client) return <div className="panel-empty">Simulation runs ngspice on the Qixi server (this computer). Open the cell from a running Zhinü to simulate; the offline viewer can't.</div>;

  const canEdit = can(client, "edit_design");
  const canRun = can(client, "annotate");
  const symId = (ref: string) => Object.values(project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations.some((a) => a.reference === ref))?.uuid;
  const list = (refs: string[]) => refs.map((r, i) => {
    const id = symId(r);
    return <span key={r}>{i ? ", " : ""}{id ? <button className="link" aria-label={`${r}: show it on the schematic`} onClick={() => (inspected.set({ type: "symbol", id }), knowledgeHighlight.set([{ type: "symbol", id }]), showOnSchematic({ type: "symbol", id }))}>{r}</button> : r}</span>;
  });
  const auto = new Set(Object.values(project.sheets).flatMap((d) => d.symbols).filter((s) => /automatic choice/.test(s.fields["Zhinu.Sim.Note"] ?? "")).map((s) => s.annotations[0]?.reference ?? ""));

  const actions = data.actions({ canEdit, canRun: canRun && !!status?.available, openFile: z.openFile });
  // A check that fails doesn't stop the run: the server asks for the yes itself.
  const run = () => void unallowed(client, project).catch(() => []).then((list) => (list.length ? setAsk(list) : (setAsk(undefined), actions.run())));
  /** The same run again, not stopping at the first datasheet limit passed (D0599). */
  const runOn = canRun && status?.available && !data.busy ? () => actions.run({ pastLimits: true }) : undefined;

  const notice = (
    <>
      {status && !status.available && (
        <div className="sim-missing simw-notice" role="alert">
          {status.box?.needed && !status.box.works ? simulationsOff(status) : <><b>ngspice isn't installed.</b> Zhinü uses your own copy and never downloads it. {status.install}</>}{" "}
          <button className="mini" onClick={() => check(true)}>Check again</button>
        </div>
      )}
      {data.notice}
    </>
  );
  const footer = (
    <>
      <SimNotes sim="the tests" stand={stand} auto={auto} missing={info?.missing ?? []} loops={info?.loops ?? []} ties={info?.ties ?? []} pinChecks={info?.pinChecks ?? []} limits={data.limits} runOn={runOn} warnings={[...(info?.warnings ?? []), ...data.warnings]} ran={data.runs.length > 0} hasModel={hasModel ?? true}
        ask={async (q) => {
          const m = hasModel ?? (await modelChosen());
          setHasModel(m);
          if (m) askInChat(q);
          return m;
        }}
        list={list} />
      {(z.has("sim-models") || library.length > 0) && (
        <details className="simw-lib">
          <summary>Model library ({library.length})</summary>
          <ModelLibrary models={library} canEdit={canEdit && z.has("sim-models")} human openvaf={status?.openvaf} client={client} />
        </details>
      )}
    </>
  );
  return (
    <SimulationView
      setup={data.setup}
      tests={data.tests}
      pointsWords={data.pointsWords}
      problems={data.problems}
      runs={data.runs}
      run={data.run}
      pickRun={data.pickRun}
      detail={data.detail}
      group={data.group}
      configs={configs}
      alsoRun={data.alsoRun}
      boardCopper={z.has("parasitics")}
      setAlsoRun={data.setAlsoRun}
      busy={data.busy}
      lead={lead}
      notice={ask ? <><VerilogAsk client={client} list={ask} done={(go) => { setAsk(undefined); if (go) actions.run(); }} />{notice}</> : notice}
      footer={footer}
      actions={{ ...actions, run }}
    />
  );
}
