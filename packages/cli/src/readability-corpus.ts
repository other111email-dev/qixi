/**
 * Score a corpus of real schematics with the readability check (batch 35 k7, D0512), to tune its thresholds
 * on drawings people made rather than only on the three reference circuits g2 drew.
 *
 *   node packages/cli/src/readability-corpus.ts [--json out.json] [--stub <mm>] [--far <mm>] <source>…
 *
 * A source is a `.kicad_sch` (root sheet), a folder of `.SchDoc` files (one Altium design), a `.DSN` (OrCAD),
 * or `cell:<kb>:<cell dir>` (a Zhinü cell; point it at a copy, never at a live workspace). Read only: nothing
 * is written except the optional JSON. Not a `zhinu` command: a tuning tool, kept so the numbers in
 * docs/batch-35-reports/k7.md can be made again.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { checkReadability, computeNetlist, type Project, type ReadabilityOptions, type ReadabilityReport } from "@zhinu/core";
import { importAltium, importKicadSchematic, importOrcad } from "@zhinu/kicad-io";
import { loadDesignAt } from "@zhinu/kb-zhinu";

async function load(src: string): Promise<Project | undefined> {
  if (src.startsWith("cell:")) {
    const [, kb, dir] = src.split(":");
    return loadDesignAt(kb!, dir!);
  }
  if (src.endsWith(".kicad_sch")) return importKicadSchematic(src, (p) => readFile(p, "utf8"));
  if (/\.dsn$/i.test(src)) return importOrcad(new Uint8Array(readFileSync(src)), basename(src)).project;
  if (statSync(src).isDirectory()) {
    const files: Record<string, Uint8Array> = {};
    for (const f of readdirSync(src)) if (/\.schdoc$/i.test(f)) files[f] = new Uint8Array(readFileSync(join(src, f)));
    return importAltium(files, basename(src)).project;
  }
  return undefined;
}

export interface CorpusRow { source: string; pages: number; parts: number; score: number; checked: number; total: number; byRule: Record<string, number>; error?: string; report?: ReadabilityReport }

export async function scoreSource(src: string, opts: ReadabilityOptions = {}): Promise<CorpusRow> {
  try {
    const p = await load(src);
    if (!p) return { source: src, pages: 0, parts: 0, score: 0, checked: 0, total: 0, byRule: {}, error: "did not load" };
    const netlist = computeNetlist(p);
    const r = checkReadability(p, { ...opts, netlist, maxFindings: 100000 });
    const byRule: Record<string, number> = {};
    for (const f of r.findings) byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
    const parts = Object.values(p.sheets).reduce((n, d) => n + d.symbols.length, 0);
    return { source: src, pages: Object.keys(p.sheets).length, parts, score: r.score, checked: r.checked, total: r.total, byRule, report: r };
  } catch (e) {
    return { source: src, pages: 0, parts: 0, score: 0, checked: 0, total: 0, byRule: {}, error: (e as Error).message.slice(0, 200) };
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opts: ReadabilityOptions = {};
  let json: string | undefined;
  const srcs: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--json") json = args[++i];
    else if (a === "--stub") opts.stubMm = Number(args[++i]);
    else if (a === "--far") opts.farMm = Number(args[++i]);
    else srcs.push(a);
  }
  const rows: CorpusRow[] = [];
  for (const s of srcs) {
    const r = await scoreSource(s, opts);
    rows.push(r);
    const rules = Object.entries(r.byRule).map(([k, v]) => `${k.replace(/^read_/, "")}=${v}`).join(" ");
    console.log(`${String(r.score).padStart(3)}  ${String(r.checked).padStart(5)}  ${String(r.total).padStart(5)}  ${s}${r.error ? `  ERROR ${r.error}` : ""}  ${rules}`);
  }
  if (json) writeFileSync(json, JSON.stringify(rows, null, 1));
}
