/**
 * Commands on a Zhinü cell that isn't open (Qixi Q0025, batch 33 n2): Niulang's cable length proposal writes the cable
 * part's `Cable_Length` on a system sheet nobody has open. The same commands as anywhere (Zhinü D0004: `symbol.setField`
 * through the core's Engine, with the caller as the actor, so the history and provenance say who and why, D0016), then
 * saved the way the session saves an open design (`saveProject` + `writeProjectDir`, as `flushOne` does). The session
 * runs them on the open copy instead when a window has the cell open (`Session`'s add-on host, `editCell`), so the two
 * never race.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Actor, batchTransactions, bomCsv, type CommandCall, Engine, loadProject, NETLIST_FILE, OLD_ENRICHED_NETLIST_FILE, plainNetlistText, type Project, saveProject } from "@zhinu/core";
import { backupEnrichedNetlist } from "@zhinu/kb-host";
import { derivedDirOf, exportsDirOf } from "./cell-views.ts";
import { prepareRuns } from "./sim/files.ts";
import { readProjectDir, writeProjectDir } from "./workspace.ts";

/**
 * What a save writes beside the design's own files (shared by the session's `flushOne` and `editCellHeadless`,
 * batch 33 review fix 8): the plain netlist (D0506), an old enriched-netlist.json moved to the backups (best effort),
 * and the bill of materials (D0047). circuit.cir is the session's (`sim.circuit`), written on its next save or run.
 */
export function writeDerivedFiles(workspace: string, dir: string, state: Project): void {
  mkdirSync(derivedDirOf(dir), { recursive: true });
  writeFileSync(join(derivedDirOf(dir), NETLIST_FILE), plainNetlistText(state));
  try {
    backupEnrichedNetlist(workspace, join(exportsDirOf(dir), OLD_ENRICHED_NETLIST_FILE));
  } catch {
    /* left where it is; the next save tries again */
  }
  mkdirSync(exportsDirOf(dir), { recursive: true });
  writeFileSync(join(exportsDirOf(dir), "bom.csv"), bomCsv(state));
}

/**
 * Run `commands` on the design in `designDir` (the cell's schematic view, relative to the knowledge base) and save it.
 * Throws in words when there's no design there or a command is refused (nothing is written then).
 */
export function editCellHeadless(workspace: string, designDir: string, commands: CommandCall[], actor: Actor, why: string): { seq: number } {
  if (designDir.split("/").includes("..") || designDir.startsWith("/")) throw new Error(`${designDir}: not a cell folder in the knowledge base`);
  const dir = join(workspace, designDir);
  const files = readProjectDir(dir);
  if (!files) throw new Error(`${designDir} has no Zhinü design to change`);
  const loaded = loadProject(files);
  // As opening it in the session does: runs a migration left inside the design become run folders, the newest read back.
  loaded.project.simulation = prepareRuns(dir, loaded.runFiles, loaded.project);
  const engine = new Engine(loaded.project, { now: () => new Date().toISOString(), newId: () => randomUUID() });
  const r = engine.dispatch(actor, commands, { why });
  const history = [...loaded.history, ...batchTransactions(engine.unsaved, engine.state, loaded.history.length + 1)];
  // As flushOne saves (review fix 8): saveProject's files only; writeProjectDir compares them with what's on disk, so
  // a file saveProject no longer writes is removed rather than written back as it was read.
  writeProjectDir(dir, saveProject(engine.state, history));
  writeDerivedFiles(workspace, dir, engine.state);
  return { seq: r.txn.seq };
}
