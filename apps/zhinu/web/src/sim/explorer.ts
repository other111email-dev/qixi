/**
 * Simulation files in the file explorer (D0124): circuit.cir is marked as
 * generated and read-only, files of a run folder say when the run is out of
 * date or failed, and a run can be removed (its whole folder) from any of its
 * files' menu. out.raw opens in the Plot tab, log.txt as text (Explorer's
 * defaults by extension).
 */
import { clockTime } from "@qixi/workbench";
import { CIRCUIT_FILE, type SimRunInfo } from "@zhinu/core";
import { useEffect, useState } from "react";
import { useZhinu } from "../context.tsx";
import type { FileDecoration, FileEntry } from "@qixi/workbench";
import { can } from "../role.ts";
import { cellLoaded } from "../live.ts";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

export function useSimDecor(): ((f: FileEntry) => FileDecoration | undefined) | undefined {
  const z = useZhinu();
  const client = z.src.client;
  const [runs, setRuns] = useState<SimRunInfo[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => (client ? client.on("files", () => setTick((n) => n + 1)) : undefined), [client]);

  useEffect(() => {
    if (!client || !z.project) return setRuns([]);
    if (!cellLoaded(z.src)) return; // after the cell itself (batch 41 z1)
    let live = true;
    client.call("sim.files", {}).then((r) => live && setRuns(r.runs), () => live && setRuns([]));
    return () => {
      live = false;
    };
  }, [client, z.src.designId, tick, z.project?.sims, z.project?.sheets, cellLoaded(z.src)]);
  if (!client) return undefined;
  const canEdit = can(client, "edit_design");
  return (f) => {
    // The design's files, from its own root or from the workspace's tree (D0139).
    const path = z.designPathOf(f.id);
    if (path === undefined) return undefined;
    if (/^exports\/spice\/[^/]+\.cir$/.test(path)) return { badge: "export", title: `${path}: SPICE export, a snapshot for another simulator; not used by simulations (they include circuit.cir)` };
    if (/^sims\/[^/]+\.cir$/.test(path) && canEdit) return { title: `${path}: simulation file, editable here (Save is one undoable edit)` };
    if (path === CIRCUIT_FILE) return { badge: "generated", title: `${CIRCUIT_FILE}: generated from the cell, read-only (written again when the cell changes); the sims include it` };
    // Qixi Q0016: one run shape, sims/runs/<time>/… (sims/scratch/<time>/… for decks); a run is listed by its point 1's folder.
    const m = path.match(/^(sims\/(?:runs|scratch)\/[^/]+)\//);
    const run = m ? runs.find((r) => r.dir === m[1] || r.dir.startsWith(`${m[1]}/`)) : undefined;
    if (!run) return undefined;
    const badge = run.error ? "failed" : run.outOfDate ? "out of date" : undefined;
    return {
      ...(badge ? { badge } : {}),
      title: `${path}: run of ${run.sim === "scratch" ? "a scratch deck" : `sims/${run.sim}.cir`}, ${clockTime(run.at)} by ${run.by}${run.outOfDate ? " (the circuit or the sim changed since)" : ""}${run.error ? ` (failed: ${run.error})` : ""}`,
      ...(canEdit ? { menu: [{ label: "Remove this run", run: () => void client.call("sim.runs.remove", { dir: run.dir }).then(() => toast(`Removed ${run.dir}.`), (e: Error) => toast(e.message)) }] } : {}),
    };
  };
}
