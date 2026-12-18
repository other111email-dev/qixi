/**
 * Datasheets from the command line (D0135, D0136), no Zhinü session needed:
 *
 *   zhinu datasheet read <kb> <file.pdf> [--name MPN] [--force]   read the pin table and characteristics, keep the reading
 *   zhinu datasheet show|claims|issues <kb> <cell-or-mpn> [--quantity Q] [--variant V]
 *        the datasheet view as records (Q0036): sources, claims, variants, figures, issues, findings; claims of a
 *        quantity / variant; the issues and findings. <cell-or-mpn>: a cell's folder (libraries/parts/GL55-GL56) or a
 *        part number. `show --reading` prints the reading (row ids and pages) as before.
 *   zhinu datasheet symbol <kb> <mpn> <cell-dir> [--type PKG] [--apply]
 *        draw the symbol as a proposal in the design's folder; --apply keeps it (you, the person running it) into Zhinu_Datasheet.kicad_sym
 *   zhinu datasheet footprint <kb> <mpn> <cell-dir> [--type DRAWING] [--density least|nominal|most] [--apply]
 *        generate the footprint from the package drawing (D0242) as a proposal; --apply keeps it into Zhinu_Datasheet.pretty
 *   zhinu datasheet revision <kb> <file.pdf> --name MPN            read a newer revision (D0245): what changed, what's out of date
 *   zhinu datasheet derived <kb> <cell-dir>                    symbols and footprints made from readings, and which are out of date
 *   zhinu parts policy <kb> [show|set|reset] [--symbol a,b] [--footprint a,b] [--model a,b] [--model3d a,b] [--density …] [--note …]   the parts policy (D0243)
 *   zhinu fit <kb> <mpn> [--type behavioural|verilog-a]          fit a model in ngspice and write it to the model library (sim-models add-on)
 */
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { Actor, SimModelForm } from "@zhinu/core";
import { SimModelWrite } from "@zhinu/core";
import { datasheetViewSummary } from "@zhinu/core";
import { decideSymbol, findDatasheet, findView, listProposals, loadDatasheets, proposeSymbol, readDatasheet, viewResult } from "@zhinu/server/datasheet";
import { decideFootprint, derivedItems, proposeFootprint } from "@zhinu/server/datasheet-footprint";
import { readPartsPolicy, storePartsPolicy } from "@zhinu/server/parts-policy";
import { fitFromDatasheet, fitToWrite, validateModel, writeModel } from "@zhinu/server/sim-fit";

export const datasheetUsage = [
  "  zhinu datasheet read <kb> <file.pdf> [--name MPN] [--force]   read a datasheet's pin table and characteristics (D0135)",
  "  zhinu datasheet show|claims|issues <kb> <cell-or-mpn> [--quantity Q] [--variant V]   the datasheet view as records (Q0036); show --reading: the reading as before",
  "  zhinu datasheet symbol <kb> <mpn> <cell-dir> [--type PACKAGE] [--apply]   symbol proposal; --apply keeps it into the design's project library",
  "  zhinu datasheet footprint <kb> <mpn> <cell-dir> [--type DRAWING] [--density least|nominal|most] [--apply]   footprint from the package drawing (D0242); --apply keeps it",
  "  zhinu datasheet revision <kb> <file.pdf> --name MPN            read a newer revision of a datasheet (D0245)",
  "  zhinu datasheet derived <kb> <cell-dir>                    what was made from readings, and what's out of date",
  "  zhinu parts policy <kb> [show|set|reset] [--symbol a,b] [--footprint a,b] [--model a,b] [--model3d a,b] [--density …]   the parts policy (D0243; model3d: where 3D models come from, D0427)",
  "  zhinu fit <kb> <mpn> [--type behavioural|verilog-a]          fit a model to the datasheet in ngspice (D0136, add-on sim-models)",
].join("\n");

type Flags = { quantity?: string; variant?: string; condition?: string; reading?: boolean; name?: string; force?: boolean; type?: string; apply?: boolean; json?: boolean; density?: string; symbol?: string; footprint?: string; model?: string; model3d?: string; note?: string };

export async function runDatasheet(args: string[], flags: Flags, actor: () => Actor): Promise<number> {
  const [sub, kb, a, b] = args;
  if (!sub || !kb) throw new Error(`usage:\n${datasheetUsage}`);
  const ws = resolve(kb);
  if (sub === "read") {
    if (!a) throw new Error(`usage:\n${datasheetUsage}`);
    const r = await readDatasheet(ws, new Uint8Array(readFileSync(a)), { name: basename(a) }, actor(), { ...(flags.name ? { mpn: flags.name } : {}), ...(flags.force ? { replace: true } : {}) });
    if (flags.json) console.log(JSON.stringify(r, null, 2));
    else console.log(`${r.message}${r.path ? `\nKept at ${r.path}` : ""}\n${readingLines(r.datasheet).join("\n")}`);
    return 0;
  }
  if ((sub === "show" && !flags.reading) || sub === "claims" || sub === "issues") {
    if (!a) throw new Error(`usage:\n${datasheetUsage}`);
    // A cell's folder (its views/datasheet/), else a part number.
    const asPath = a.replace(/\/+$/, "");
    const d = (() => {
      try {
        return findView(ws, { path: `${asPath}/views/datasheet` });
      } catch {
        return findView(ws, { mpn: a });
      }
    })();
    const v = viewResult(ws, d);
    if (sub === "issues") {
      const issues = v.records.filter((r) => r.kind === "issue");
      if (flags.json) console.log(JSON.stringify({ issues, findings: v.findings }, null, 2));
      else console.log([...issues.map((r) => `${r.id} ${String(r.type)} [${String(r.status ?? "open")}] about ${JSON.stringify(r.about)}: ${String(r.text ?? r.claim ?? "")}${r.follows ? `; a model follows ${String(r.follows)}` : ""}`), ...v.findings.map((f) => `${f.level}${f.record ? ` ${f.record}` : ""}: ${f.message}`)].join("\n") || "No issues, no findings.");
      return 0;
    }
    if (sub === "claims") {
      const { listClaims } = await import("@zhinu/core");
      const claims = listClaims(d.view, { ...(flags.quantity ? { quantity: flags.quantity } : {}), ...(flags.variant ? { variant: flags.variant } : {}), ...(flags.condition ? { condition: flags.condition } : {}) });
      console.log(flags.json ? JSON.stringify(claims, null, 2) : datasheetViewSummary(v, claims));
      return 0;
    }
    console.log(flags.json ? JSON.stringify(v, null, 2) : datasheetViewSummary(v));
    return 0;
  }
  if (sub === "show") {
    const d = findDatasheet(ws, a ?? "");
    if (!d) throw new Error(`No reading of ${a} in ${ws}`);
    console.log(flags.json ? JSON.stringify(d.doc, null, 2) : readingLines(d.doc).join("\n"));
    return 0;
  }
  if (sub === "symbol") {
    if (!a || !b) throw new Error(`usage:\n${datasheetUsage}`);
    const p = await proposeSymbol(ws, resolve(ws, b), a, actor(), flags.type ? { package: flags.type } : {});
    for (const c of p.checks) console.log(`${c.ok ? "ok   " : `${c.level.toUpperCase().padEnd(5)}`} ${c.message}`);
    console.log(`Proposed ${p.libId} (${p.package}, ${p.units} unit${p.units > 1 ? "s" : ""}, ${p.pins.length} pins) in ${b}/${p.path ?? ""}`);
    if (flags.apply) {
      const k = decideSymbol(resolve(ws, b), p.name, true, actor(), "kept from the command line");
      console.log(`Kept into ${b}/Zhinu_Datasheet.kicad_sym (sym-lib-table updated); ${k.proposal.verification} by ${k.proposal.decided?.by}.`);
    }
    return 0;
  }
  if (sub === "footprint") {
    if (!a || !b) throw new Error(`usage:\n${datasheetUsage}`);
    const d = findDatasheet(ws, a);
    if (!d) throw new Error(`No reading of ${a} in ${ws}`);
    const dir = resolve(ws, b);
    const policy = readPartsPolicy(ws).policy;
    const p = await proposeFootprint(d, dir, actor(), { ...(flags.type ? { drawing: flags.type } : {}), density: (flags.density ?? policy.density) as "least" | "nominal" | "most", crossCheck: policy.footprint.crossCheck });
    for (const c of p.checks) console.log(`${c.ok ? "ok   " : `${c.level.toUpperCase().padEnd(5)}`} ${c.message}`);
    for (const t of p.footprint.trace) console.log(`  ${t.what}: ${t.value} mm (${t.how}) ← ${t.from.map((x) => `${x.symbol}${x.ref ? ` p${x.ref.page}` : ""}`).join(", ")}`);
    for (const side of p.crossCheck?.sides ?? []) console.log(`cross-check ${side.source} ${side.name}: ${side.available ? side.summary : `not available: ${side.why}`}${side.differences.length ? `\n${side.differences.map((x) => `    ${x.level}: ${x.message}`).join("\n")}` : ""}`);
    console.log(`Proposed ${p.libId} (${p.footprint.ipcClass}, ${p.footprint.density}) in ${b}/${p.path ?? ""}`);
    if (flags.apply) {
      const k = decideFootprint(dir, p.name, true, actor(), "kept from the command line");
      console.log(`Kept into ${b}/Zhinu_Datasheet.pretty (fp-lib-table updated); ${k.proposal.verification} by ${k.proposal.decided?.by}.`);
    }
    return 0;
  }
  if (sub === "revision") {
    if (!a || !flags.name) throw new Error(`usage:\n${datasheetUsage}`);
    const r = await readDatasheet(ws, new Uint8Array(readFileSync(a)), { name: basename(a) }, actor(), { mpn: flags.name, newRevision: true });
    console.log(flags.json ? JSON.stringify(r, null, 2) : r.message);
    return 0;
  }
  if (sub === "derived") {
    if (!a) throw new Error(`usage:\n${datasheetUsage}`);
    const dir = resolve(ws, a);
    const items = derivedItems(dir, loadDatasheets(ws), listProposals(dir));
    if (flags.json) console.log(JSON.stringify(items, null, 2));
    else console.log(items.length ? items.map((i) => `${i.kind} ${i.name} (${i.mpn}, ${i.status}): ${i.state.state}${i.state.why.length ? `: ${i.state.why.join("; ")}` : ""}`).join("\n") : "Nothing in this design was made from a datasheet reading.");
    return 0;
  }
  throw new Error(`usage:\n${datasheetUsage}`);
}

/** `zhinu parts policy <kb> [show|set|reset]` (D0243): you, the person running it, change it. */
export async function runPartsPolicy(args: string[], flags: Flags, actor: () => Actor): Promise<number> {
  const [kb, what = "show"] = args;
  if (!kb) throw new Error(`usage:\n${datasheetUsage}`);
  const ws = resolve(kb);
  if (what === "show") {
    const r = readPartsPolicy(ws);
    console.log(flags.json ? JSON.stringify(r, null, 2) : `${r.source === "default" ? "Default (D0238)" : r.file}${r.problem ? ` (${r.problem})` : ""}\n${r.agentsNote}`);
    return 0;
  }
  const list = (s?: string) => (s ? { order: s.split(",").map((x) => x.trim()).filter(Boolean) } : undefined);
  const change = what === "reset" ? { reset: true } : { ...(list(flags.symbol) ? { symbol: list(flags.symbol) } : {}), ...(list(flags.footprint) ? { footprint: list(flags.footprint) } : {}), ...(list(flags.model) ? { model: list(flags.model) } : {}), ...(list(flags.model3d) ? { model3d: list(flags.model3d) } : {}), ...(flags.density ? { density: flags.density } : {}) };
  if (what !== "reset" && what !== "set") throw new Error(`usage:\n${datasheetUsage}`);
  const r = await storePartsPolicy(ws, { ...change, ...(flags.note ? { note: flags.note } : {}) } as never, actor());
  console.log(r.message);
  return 0;
}

export async function runFit(args: string[], flags: Flags, actor: () => Actor): Promise<number> {
  const [kb, mpn] = args;
  if (!kb || !mpn) throw new Error(`usage:\n${datasheetUsage}`);
  const ws = resolve(kb);
  const d = findDatasheet(ws, mpn);
  if (!d) throw new Error(`No reading of ${mpn} in ${ws}: zhinu datasheet read first`);
  const fit = await fitFromDatasheet(d.doc, flags.type ? { form: flags.type as SimModelForm } : {});
  const who = actor();
  const w = await writeModel(ws, SimModelWrite.parse(fitToWrite(d.doc, fit, who)), who);
  const v = await validateModel(ws, w.entry.doc.id, who);
  if (flags.json) {
    console.log(JSON.stringify({ fit, validation: v.validation, file: w.entry.file }, null, 2));
    return v.validation.pass ? 0 : 1;
  }
  console.log(`${fit.evaluations} ngspice evaluations, ${fit.seconds} s (${fit.stopped}). Parameters: ${Object.entries(fit.values).map(([k, x]) => `${k}=${x}`).join(" ")}`);
  for (const c of v.validation.checks) console.log(`${c.pass ? "PASS" : "FAIL"} ${c.id}: ${c.points.map((p) => `${p.bound ?? "typ"} ${p.expect} → ${p.got === null ? "—" : Number(p.got.toPrecision(5))}`).join(", ")}${c.error ? ` (${c.error})` : ""}`);
  console.log(`Written to ${w.entry.file}; ${v.validation.pass ? "checks pass: the part's default model" : "checks fail: not used"}. Unverified until a person verifies it.`);
  return v.validation.pass ? 0 : 1;
}

function readingLines(d: import("@zhinu/core").DatasheetDoc): string[] {
  const L = [`${d.part.mpn}: class ${d.partClass}, packages ${d.packages.join(", ") || "-"}`];
  for (const p of d.pins) L.push(`  ${p.id.padEnd(4)} ${p.name.padEnd(12)} ${Object.entries(p.numbers).map(([k, v]) => `${k}:${v}`).join("  ").padEnd(28)} ${p.type.padEnd(4)} p${p.ref?.page ?? "?"}  ${p.description.slice(0, 50)}`);
  for (const c of d.characteristics) L.push(`  ${c.id.padEnd(4)} ${c.parameter.slice(0, 30).padEnd(30)} ${c.symbol.padEnd(8)} ${c.conditions.slice(0, 30).padEnd(30)} ${c.min.padStart(6)} ${c.typ.padStart(6)} ${c.max.padStart(6)} ${c.unit.padEnd(5)} p${c.ref?.page ?? "?"}`);
  for (const n of d.extraction.notes) L.push(`note: ${n}`);
  return L;
}
