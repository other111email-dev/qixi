/**
 * A simulation run's operating point as a table source (D0097, D0141): every
 * net's voltage and every part's current, as plain numbers (shown with SI
 * prefixes, exported as numbers). Selecting a row selects the net or part.
 *
 * Which run (D0505, batch 31 f4: like the Plot, it stands on its own): a run
 * folder's file by its knowledge base path (`kbFile`: its run.json or any file
 * in it), read from that folder whatever cell is open; else the run named in
 * the request, else the latest one with an operating point, of the open cell.
 */
import { clockTime } from "@qixi/workbench";
import { designHash, isRunStale, kbFileId, opPointTable, plotFileWhat, refIndex, runsOf, type SimRun } from "@zhinu/core";
import { useEffect, useMemo, useState } from "react";
import { useZhinu } from "../../context.tsx";
import { readText, type OpenTab } from "../../workbench/tabs.ts";
import { TableView } from "../TableView.tsx";

type OpRun = Pick<SimRun, "op" | "uuid" | "at" | "sim" | "by" | "simulator">;

export function OpSource(p: OpenTab) {
  const z = useZhinu();
  // A run folder by its path: its own run.json (never the open cell's memory).
  const runDir = p.kbFile ? plotFileWhat(p.kbFile).runDir ?? p.kbFile.replace(/\/[^/]*$/, "") : undefined;
  const [fromFile, setFromFile] = useState<OpRun | { error: string }>();
  useEffect(() => {
    if (!runDir) return;
    let live = true;
    readText(z.src.client, kbFileId(`${runDir}/run.json`))
      .then((t) => JSON.parse(t) as Partial<OpRun> & { tests?: string[] })
      .then((r) => live && setFromFile({ op: r.op, uuid: r.uuid ?? runDir, at: r.at ?? "", sim: r.sim ?? r.tests?.[0], by: r.by ?? "", simulator: r.simulator ?? "" } as OpRun), (e: Error) => live && setFromFile({ error: e.message }));
    return () => void (live = false);
  }, [runDir, z.src.client]);
  const runs = useMemo(() => (z.project && !runDir ? runsOf(z.project).filter((r) => r.op && !r.error) : []), [z.project, runDir]);
  const run: OpRun | undefined = runDir ? (fromFile && !("error" in fromFile) && fromFile.op ? fromFile : undefined) : runs.find((r) => r.uuid === p.run || (!!r.dir && r.dir === p.run)) ?? (p.run ? undefined : runs[0]);
  // Rows select their net or part only on the run's own cell.
  const own = !runDir || (!!z.cellInKb && plotFileWhat(p.kbFile!).cellDir === z.cellInKb);
  const refs = useMemo(() => (z.project && own ? refIndex(z.project) : undefined), [z.project, own]);
  const table = useMemo(() => (run ? opPointTable(run, refs) : undefined), [run, refs]);
  if (!runDir && !z.project) return <div className="wb-message">Open a cell first.</div>;
  if (runDir && !fromFile) return <div className="wb-message">Loading…</div>;
  if (!run || !table) return <div className="wb-message">{runDir ? (fromFile && "error" in fromFile ? `Couldn't read that run: ${fromFile.error}` : "That run has no operating point.") : p.run ? "That simulation run isn't in the cell any more." : "No operating point yet: run an Operating point simulation (Simulate)."}</div>;
  const stale = !runDir && z.netlist && z.project ? isRunStale(run as SimRun, designHash(z.project, z.netlist)) : false;
  const name = runDir ? plotFileWhat(p.kbFile!).label : z.project?.name;
  return (
    <TableView
      table={table}
      prefsKey="op"
      exportName={`${name} ${run.sim ?? "op"} operating point`}
      note={<>{run.at ? clockTime(run.at) : ""} · {run.by} · {run.simulator}{stale ? <span className="sim-stale"> · out of date: the circuit changed since</span> : null}</>}
    />
  );
}
