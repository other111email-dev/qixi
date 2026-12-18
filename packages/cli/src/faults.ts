/**
 * `zhinu faults <kb> <cell-dir> [--csv out.csv] [--full] [--context bringup|production|field]`:
 * generate a design's fault library (D0117) on a knowledge base folder, no
 * Zhinü session needed, store it next to the design as knowledge
 * (`derived/faults/library.json`, e19; was `knowledge/faults/library.json`), the simulated rows' circuits in its
 * `sims/faults/` (D0182), and print the design-time report. The built-in DC
 * solver only (the session uses ngspice too when installed).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DiagnosisContext, FaultLibrary, faultLogFromNodes, faultReport, faultReportText, fmeaCsv, generateFaultLibrary, knowledgeDirFor, mergeFaultLog, parseFaultLog } from "@zhinu/core";
import { loadDesignAt } from "@zhinu/kb-zhinu";
import { writeCircuits } from "@zhinu/server/faults";

export const faultsUsage = "  zhinu faults <kb> <cell-dir> [--csv out.csv] [--full] [--context bringup|production|field]   fault library (FMEA) of a design";

export async function runFaults(args: string[], flags: { csv?: string; full?: boolean; context?: string; json?: boolean }): Promise<number> {
  const [kb, designDir] = args;
  if (!kb || designDir === undefined) throw new Error(`usage:\n${faultsUsage}`);
  const project = loadDesignAt(kb, designDir);
  if (!project) throw new Error(`No Zhinü design at ${designDir} in ${kb}`);
  const context = DiagnosisContext.parse(flags.context ?? "bringup");
  // Generated, so derived (e19, Qixi Q0012): the view's derived/faults/; before, its knowledge/faults/ (still read).
  const oldFile = join(kb, knowledgeDirFor(designDir, (p) => existsSync(join(kb, p))), "faults", "library.json");
  const file = join(kb, designDir, "derived", "faults", "library.json");
  const from = existsSync(file) ? file : oldFile;
  const previous = existsSync(from) ? FaultLibrary.parse(JSON.parse(readFileSync(from, "utf8"))) : undefined;
  // Reasoned rows, people's checks and severities (fault-notes in the view's knowledge; the old log file too) always
  // survive, --full too.
  const logFile = join(dirname(oldFile), "reasoned.jsonl");
  const log = faultLogFromNodes(Object.values(project.knowledgeNodes ?? {}), parseFaultLog(existsSync(logFile) ? readFileSync(logFile, "utf8") : ""));
  const gen = await generateFaultLibrary(project, { ...(previous ? { previous } : {}), ...(flags.full ? { full: true } : {}), reasoned: [...log.rows.values()], item: designDir });
  const r = { ...gen, library: mergeFaultLog(gen.library, log) };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(r.library)}\n`);
  renameSync(`${file}.tmp`, file);
  if (from === oldFile && existsSync(oldFile)) rmSync(oldFile);
  // The simulated rows' circuits, next to the design's sim files (D0182).
  const circuits = writeCircuits(join(kb, designDir), r.circuits, r.library);
  if (flags.csv) writeFileSync(flags.csv, fmeaCsv(r.library, context));
  if (flags.json) {
    console.log(JSON.stringify({ stats: r.stats, warnings: r.warnings, file, report: faultReport(r.library, context) }, null, 2));
    return 0;
  }
  console.log(`${r.stats.parts} parts → ${r.stats.rows} rows (${r.stats.regenerated} regenerated, ${r.stats.kept} kept) in ${r.stats.ms} ms; saved ${file}${circuits.written.length ? `; ${circuits.written.length} circuit file(s) in ${join(designDir, "sims/faults")}` : ""}${flags.csv ? `; FMEA CSV ${flags.csv}` : ""}`);
  for (const w of r.warnings) console.log(`warning: ${w}`);
  console.log("");
  console.log(faultReportText(faultReport(r.library, context)));
  return 0;
}
