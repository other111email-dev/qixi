/**
 * Runs saved inside a design (format ≤ 13, D0099) as run folders (D0124),
 * for the v13 → v14 migration in storage.ts. Each old run becomes
 * `sims/<kind>/runs/<time>/` with run.json, log.txt and an out.raw rebuilt
 * from the saved traces (thinned to 2000 points when they were saved, so
 * marked `migrated`); there was no deck to keep. Each analysis kind gets a
 * sim file `sims/<kind>.cir` from its newest run, so the runs sit under a
 * simulation the person can run again.
 *
 * Portable (D0019).
 */
import type { PlotData } from "./plot.ts";
import { describeAnalysis, type SimRun } from "./sim.ts";
import { newSimText, RUN_SCHEMA_VERSION, runFolderName, type RunRecord, simTextHash } from "./sim-files.ts";
import { type RawPlot, type RawVector, writeRaw } from "./sim-raw.ts";
import { spiceNodeName } from "./spice.ts";

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

function rawOf(run: SimRun, nodes: Record<string, string>): RawPlot[] {
  const vec = (name: string, type: string, real: number[], imag?: number[]): RawVector => ({ name, type, real, ...(imag ? { imag } : {}) });
  const traceVector = (name: string) => {
    const v = name.match(/^V\((.+)\)$/);
    if (v) return { name: `v(${(nodes[v[1]!] ?? spiceNodeName(v[1]!)).toLowerCase()})`, type: "voltage" };
    const i = name.match(/^I\((.+)\)$/);
    if (i) return { name: `i(${i[1]!.toLowerCase()})`, type: "current" };
    return undefined;
  };
  const out: RawPlot[] = [];
  if (run.op) {
    const vs = Object.entries(run.op.voltages).filter(([n]) => !/^(\/)?(gnd|0)$/i.test(n)).map(([n, x]) => vec(`v(${(nodes[n] ?? spiceNodeName(n)).toLowerCase()})`, "voltage", [x]));
    const is = Object.entries(run.op.currents).filter(([k]) => !k.includes(".")).map(([k, x]) => vec(`i(${k.toLowerCase()})`, "current", [x]));
    out.push({ title: describeAnalysis(run.analysis, run.step), plotname: "Operating Point", complex: false, points: 1, vectors: [...vs, ...is] });
  }
  const plots = run.plots as PlotData[];
  const isAc = run.analysis.kind === "ac";
  for (let k = 0; k < plots.length; k++) {
    const p = plots[k]!;
    if (isAc && /\(phase\)$/.test(p.title ?? "")) continue;
    const phase = isAc ? plots.find((q) => q.title === `${p.title} (phase)`) : undefined;
    // Stepped runs: one raw plot per step value (" R5=2k" after the trace name).
    const groups = new Map<string, typeof p.traces>();
    for (const t of p.traces) {
      const m = t.name.match(/^(\S+\([^)]*\))(?: dB)?(.*)$/);
      const suffix = m ? m[2]!.trim() : "";
      groups.set(suffix, [...(groups.get(suffix) ?? []), t]);
    }
    for (const [suffix, traces] of groups) {
      const xs = (traces[0] as { x?: number[] }).x ?? p.x.values;
      const xv = vec(isAc ? "frequency" : p.x.name === "time" ? "time" : `v(${p.x.name.toLowerCase()})`, isAc ? "frequency" : p.x.name === "time" ? "time" : "voltage", xs, isAc ? xs.map(() => 0) : undefined);
      const vectors: RawVector[] = [xv];
      for (const t of traces) {
        const base = (suffix ? t.name.slice(0, t.name.length - suffix.length - 1) : t.name).replace(/ dB$/, "");
        const tv = traceVector(base);
        if (!tv) continue;
        if (isAc) {
          const ph = phase?.traces.find((q) => q.name === `${base} phase${suffix ? ` ${suffix}` : ""}`);
          const mag = t.y.map((db) => 10 ** (db / 20));
          const re = mag.map((m, i) => m * Math.cos(((ph?.y[i] ?? 0) * Math.PI) / 180));
          const im = mag.map((m, i) => m * Math.sin(((ph?.y[i] ?? 0) * Math.PI) / 180));
          vectors.push(vec(tv.name, tv.type, re, im));
        } else vectors.push(vec(tv.name, tv.type, t.y));
      }
      const plotname = isAc ? "AC Analysis" : run.analysis.kind === "tran" ? "Transient Analysis" : "DC transfer characteristic";
      out.push({ title: `${p.title ?? ""}${suffix ? ` ${suffix}` : ""}`, plotname, complex: isAc, points: xs.length, vectors });
    }
  }
  return out;
}

/** The files of the run folders (and one sim file per analysis kind) for runs saved in a design. */
export function migratedRunFiles(runs: SimRun[]): Record<string, string> {
  const files: Record<string, string> = {};
  const sorted = [...runs].filter((r) => r && typeof r.at === "string" && r.analysis).sort((a, b) => (a.at < b.at ? 1 : -1));
  const simText = new Map<string, string>();
  for (const r of sorted) {
    const kind = r.analysis.kind;
    if (!simText.has(kind)) simText.set(kind, newSimText(`${describeAnalysis(r.analysis)} (brought over from an earlier run)`, { analysis: r.analysis, ...(r.step ? { step: r.step } : {}) }));
  }
  for (const [kind, text] of simText) files[`sims/${kind}.cir`] = text;
  const used = new Set<string>();
  for (const r of sorted) {
    const sim = r.analysis.kind;
    let folder = runFolderName(r.at);
    for (let i = 2; used.has(`${sim}/${folder}`); i++) folder = `${runFolderName(r.at)}-${i}`;
    used.add(`${sim}/${folder}`);
    const dir = `sims/${sim}/runs/${folder}`;
    const nodes: Record<string, string> = {};
    for (const n of [...Object.keys(r.op?.voltages ?? {}), ...r.plots.flatMap((p) => p.traces.map((t) => t.name.match(/^V\(([^)]+)\)/)?.[1]).filter((x): x is string => !!x))]) nodes[n] = spiceNodeName(n);
    const raw = rawOf(r, nodes);
    const record: RunRecord = {
      runSchemaVersion: RUN_SCHEMA_VERSION,
      sim,
      at: r.at,
      by: r.by,
      simulator: r.simulator,
      designHash: r.designHash,
      circuitHash: r.netlistHash,
      simHash: simTextHash(simText.get(sim)!),
      analyses: [describeAnalysis(r.analysis, r.step)],
      standIns: r.models.filter((m) => m.source === "stand-in").map((m) => ({ ref: m.ref, standIn: m.model.replace(/^stand-in: /, ""), summary: m.model, auto: false })),
      ties: [],
      leftOut: r.leftOut,
      warnings: r.warnings,
      ...(r.op ? { op: r.op } : {}),
      nodes,
      files: ["run.json", ...(r.log ? ["log.txt"] : []), ...(raw.length ? ["out.raw"] : [])],
      migrated: true,
      analysis: r.analysis,
      ...(r.step ? { step: r.step } : {}),
      uuid: r.uuid,
      models: r.models,
      netlistHash: r.netlistHash,
    };
    files[`${dir}/run.json`] = json(record);
    if (r.log) files[`${dir}/log.txt`] = r.log.endsWith("\n") ? r.log : `${r.log}\n`;
    if (raw.length) files[`${dir}/out.raw`] = writeRaw(raw);
  }
  return files;
}
