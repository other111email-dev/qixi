/**
 * The limit watcher's host side (D0599): which library cell each placed part is, its datasheet record, and a finished
 * run's results judged against it (packages/core/src/limit-watch.ts). Every run of a design passes here, whoever or
 * whatever started it (handlers.ts `runTest`).
 */
import { existsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cutAtLimit, judgeLimits, type LimitMode, type LimitReport, type PartLimits, partLimits, publicLibrary, type SimPart, type RawPlot, type RecordPin, recordPins, type RunDeck, type SpiceNetlist, spiceToNumber, type WatchPart, writeRawBinary } from "@zhinu/core";
import { cellNameOf } from "@zhinu/kb";
import { cellForPart, cellInfos, datasheetRecordsFile, datasheetViewFile, loadDatasheetView, type ModelCellInfo } from "@zhinu/kb-host";
import { homesOf, listedCells } from "../project-copy/links.ts";
import { keptFolder } from "../shared-library/versions.ts";

type Read = { record: { limits: PartLimits; pins: RecordPin[] } } | { why: string };
/** Records read, by file, its stamp and what picks the rows: a run of many points reads each once. */
const read = new Map<string, Read>();

function readRecord(kb: string, cell: string, known: Record<string, string>): Read | undefined {
  const rel = [datasheetRecordsFile(cell), datasheetViewFile(cell)].find((f) => existsSync(join(kb, f)));
  if (!rel) return undefined;
  const st = statSync(join(kb, rel)), key = [join(kb, rel), st.mtimeMs, st.size, JSON.stringify(known)].join("\n"), had = read.get(key);
  if (had) return had;
  let out: Read;
  try {
    const view = loadDatasheetView(kb, rel);
    out = { record: { limits: partLimits(view, known), pins: recordPins(view) } };
  } catch (e) {
    out = { why: `its datasheet record can't be read: ${(e as Error).message}` };
  }
  if (read.size >= 256) read.clear();
  read.set(key, out);
  return out;
}

const norm = (s: string) => s.toUpperCase().replace(/[\s_-]+/g, "");
const MPN = /^(mpn|mfrpart|manufacturerpart(number|no)?|part(number|no)|pn)$/i;

/** The library cell a placed part is: what it was placed from, else the cell of its part number. */
function cellOf(p: SimPart, cells: ModelCellInfo[], lists: ReadonlyMap<string, string>): { dir: string; name: string; version?: number } | undefined {
  // The part it is bought as says more than the generic resistor it was drawn with.
  const numbers = Object.entries(p.fields).filter(([k, v]) => MPN.test(k.replace(/[ _#.]/g, "")) && v.trim()).map(([, v]) => v.trim());
  const b = p.binding, here = b && cells.filter((c) => norm(cellNameOf(c.dir)) === norm(b.cell) || c.names.some((n) => norm(n) === norm(b.cell)));
  // Also one that moved to another public library, or is listed by link (Q0577).
  const bound = b && homesOf(b, lists).flatMap((l) => here!.find((c) => c.library === l) ?? [])[0];
  if (b && bound) return { dir: bound.dir, name: b.cell, ...(publicLibrary(bound.library ?? "") && b.revision !== undefined ? { version: b.revision } : {}) };
  const names = [...numbers, p.value.trim(), p.libId.split(":").pop() ?? ""].filter(Boolean);
  const c = names.length ? cellForPart(cells, names[0]!, names.slice(1)) : undefined;
  return c ? { dir: c.dir, name: c.names[0] ?? cellNameOf(c.dir) } : undefined;
}

/** What is known of a placed part that picks its rows in a family's tables. */
function knownOf(p: SimPart): Record<string, string> {
  const size = /_(\d{4})_\d{4}Metric/.exec(p.fields["Footprint"] ?? "")?.[1], pack = p.binding?.package ?? size;
  return { ...(p.value.trim() ? { value: p.value.trim() } : {}), ...(pack ? { package: pack } : {}), ...(p.binding?.parameters ?? {}) };
}

/** Every placed part as the watcher needs it. */
export function watchParts(kb: string | undefined, n: SpiceNetlist): WatchPart[] {
  const cells = kb ? cellInfos(kb) : [], lists = kb ? listedCells(kb) : new Map<string, string>();
  return n.placed.filter((p) => !n.inert.includes(p.ref)).flatMap((p): WatchPart[] => {
    const elements = n.elements.filter((e) => e.ref === p.ref), cell = cellOf(p, cells, lists);
    // A source on the sheet is the test's, not a part that can be damaged.
    if (!cell && elements.length && elements.every((e) => /^[VI]/i.test(e.name))) return [];
    const standIn = elements.find((e) => e.source === "stand-in");
    const base = { ref: p.ref, part: cell?.name ?? p.value, pins: p.pins, elements, ...(standIn ? { standIn: standIn.model.replace(/^stand-in: /, "") } : {}) };
    if (!cell || !kb) return [{ ...base, why: "no datasheet record: it isn't a part of a library here" }];
    const known = knownOf(p), kept = cell.version !== undefined ? `${keptFolder(cell.name, cell.version)}/${cell.name}` : undefined;
    const r = (kept && existsSync(join(kb, kept)) ? readRecord(kb, kept, known) : undefined) ?? readRecord(kb, cell.dir, known);
    return [{ ...base, ...(r ?? { why: "its library part has no datasheet record" }) }];
  });
}

/** The time step of each result that started from given values. */
function uicStep(rd: RunDeck): (plot: number) => number | undefined {
  const of = (line: string | undefined) => (line && /\buic\b/i.test(line) ? ((s) => (Number.isFinite(s) ? s : undefined))(spiceToNumber(line.trim().split(/\s+/)[1] ?? "")) : undefined);
  const tran = (lines: string[]) => lines.find((l) => /^\s*\.?tran\s/i.test(l));
  if (rd.ownControl) return () => of(tran(rd.deck.split("\n").filter((l) => !/^\s*\*/.test(l))));
  return (i) => of(tran(rd.commands[i] ?? []));
}

/**
 * Judge a run and, unless it is to go on, keep its results up to the first limit passed (out.raw too, so what opens
 * later is what was reported). `plots` are the results to go on with.
 */
export function watchRun(parts: WatchPart[], rd: RunDeck, plots: RawPlot[], o: { mode: LimitMode; raw: string; noCurrents?: string; inside?: string[]; /** Some of out.raw was too much to read. */ partial?: boolean }): { report: LimitReport; plots: RawPlot[] } {
  // What wasn't read can't be written back: such a run is never cut.
  const report = judgeLimits(parts, plots, { mode: o.partial ? "goOn" : o.mode, uicStep: uicStep(rd), ...(o.noCurrents ? { noCurrents: o.noCurrents } : {}) });
  for (const ref of o.inside ?? []) report.notChecked.push({ ref, why: "the parts inside it aren't watched from here: simulate its own cell" });
  if (o.partial) report.notChecked.push({ ref: "this run", why: "its results are too much to read whole, so only the part that was read is compared, and nothing was stopped" });
  if (!report.stopped.length) return { report, plots };
  const cut = cutAtLimit(plots, report);
  if (cut.some((p, i) => p !== plots[i])) writeFileSync(o.raw, writeRawBinary(cut));
  return { report, plots: cut };
}
