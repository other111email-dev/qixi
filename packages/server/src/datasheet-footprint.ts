/**
 * Footprints from datasheets on the host (D0242, D0244, D0245): generated
 * from a reading's package drawing (core land-pattern.ts), written as KiCad 9
 * `.kicad_mod` (kicad-io footprint-writer.ts), checked with KiCad's own
 * reader (`kicad-cli fp upgrade --force` must load and re-save it with the
 * same pads, D0014), cross-checked against KiCad's library footprint of the
 * package and any other footprint a person brings (JLC's, EasyEDA's, a
 * distributor's), and kept as proposals in the design's folder
 * (`datasheet-footprints/<name>.json`) until a person keeps one into the
 * design's footprint library (`Zhinu_Datasheet.pretty` + `fp-lib-table`).
 */
import { kicadCliPath, runKicadCli } from "./kicad-cli.ts";
import { severalKbs } from "./several.ts";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Actor, actorLabel, compareFootprints, type ComparePad, type CrossCheck, type CrossSide, DATASHEET_FP_LIB, type DatasheetDoc, derivedState, type DerivedItem, footprintFor, type FootprintProposal,
  IPC_FOOTPRINT_GENERATOR, landInputFrom, rowsUsed, runGenerator, unavailable, type LandDensity, type SymbolProposal,
} from "@zhinu/core";
import { generatorCache } from "./generator-cache.ts";
import { parseFootprint, writeFootprint } from "@zhinu/kicad-io";
import { kicadFootprintDir } from "./export.ts";

export const FP_PROPOSALS = "datasheet-footprints";

/** kicad-cli on PATH (or $ZHINU_KICAD_CLI), else undefined; found without running it (batch 41 f1). Not on a server with several knowledge bases: whoever owns one may ask for this, and no sandbox holds KiCad (Q0140). */
const kicadCli = async (): Promise<string | undefined> => (severalKbs() ? undefined : kicadCliPath());

const padsOf = (text: string): ComparePad[] => (parseFootprint(text)?.pads ?? []).filter((p) => p.copper || p.layers.includes("F.Paste")).map((p) => ({ number: p.number, x: p.x, y: p.y, w: p.w, h: p.h, angle: p.angle }));
const padKey = (p: ComparePad) => `${p.number}|${p.x.toFixed(3)},${p.y.toFixed(3)}|${p.w.toFixed(3)}x${p.h.toFixed(3)}`;

/** KiCad's own reader on the footprint: kicad-cli must load the library and re-save it with the same pads. */
export async function kicadFootprintCheck(text: string, name: string): Promise<{ id: string; level: "error" | "info"; ok: boolean; message: string }> {
  const cli = await kicadCli();
  if (!cli) return { id: "kicad", level: "info", ok: true, message: "kicad-cli isn't installed or isn't used here, so KiCad's own reader didn't check the footprint" };
  const tmp = mkdtempSync(join(tmpdir(), "zhinu-fp-"));
  try {
    const src = join(tmp, `${DATASHEET_FP_LIB}.pretty`), out = join(tmp, "out.pretty");
    mkdirSync(src);
    writeFileSync(join(src, `${name}.kicad_mod`), text);
    try {
      await runKicadCli(["fp", "upgrade", "--force", "-o", out, src], { timeout: 60_000 }, cli);
    } catch (e) {
      const err = e as Error & { stderr?: string; stdout?: string };
      return { id: "kicad", level: "error", ok: false, message: `KiCad couldn't read the footprint: ${(err.stderr || err.stdout || err.message).trim().split("\n").slice(0, 3).join(" · ")}` };
    }
    const back = join(out, `${name}.kicad_mod`);
    if (!existsSync(back)) return { id: "kicad", level: "error", ok: false, message: "kicad-cli ran but wrote no footprint back" };
    const ours = padsOf(text).map(padKey).sort(), theirs = padsOf(readFileSync(back, "utf8")).map(padKey).sort();
    const differ = ours.filter((p) => !theirs.includes(p));
    if (differ.length || ours.length !== theirs.length) return { id: "kicad", level: "error", ok: false, message: `KiCad read ${differ.length || Math.abs(ours.length - theirs.length)} pad(s) differently: ${differ.slice(0, 3).join("; ")}` };
    return { id: "kicad", level: "info", ok: true, message: `KiCad (kicad-cli) read and re-saved the footprint with the same ${ours.length} pads` };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** KiCad library footprints for a package, best first: the FITTED name table, then names in the library that fit the drawing (pins, body, pitch, exposed pad). */
export function kicadCandidates(pkg: string, fp: { pads: { number: string; heatsink?: boolean; w: number; h: number }[]; body: { w: number; h: number } }, dims: Record<string, number | undefined>, dir = kicadFootprintDir()): string[] {
  if (!dir) return [];
  const out: string[] = [];
  const has = (id: string) => existsSync(join(dir, `${id.split(":")[0]}.pretty`, `${id.split(":")[1]}.kicad_mod`));
  const named = footprintFor(pkg);
  if (named && has(named)) out.push(named);
  const p = pkg.toUpperCase();
  const fmt = (v: number | undefined) => (v === undefined ? "" : String(Math.round(v * 100) / 100));
  const qfn = p.match(/^([UVWX]?QFN|[UVWXT]?DFN)-?(\d+)/);
  if (qfn) {
    const lib = "Package_DFN_QFN";
    const libDir = join(dir, `${lib}.pretty`);
    if (existsSync(libDir)) {
      const base = `${qfn[1]}-${qfn[2]}-1EP_${fmt(dims["D"] ?? dims["E"])}x${fmt(dims["E"] ?? dims["D"])}mm_P${fmt(dims["e"])}mm_EP`;
      const ep = fp.pads.find((x) => x.heatsink);
      const files = readdirSync(libDir).filter((f) => f.startsWith(base) && f.endsWith(".kicad_mod") && !/ThermalVias/.test(f)).map((f) => f.replace(/\.kicad_mod$/, ""));
      const epOf = (n: string) => n.match(/_EP([\d.]+)x([\d.]+)mm/)?.slice(1).map(Number) ?? [0, 0];
      files.sort((a, b) => {
        const [ax, ay] = epOf(a), [bx, by] = epOf(b);
        return Math.hypot(ax! - (ep?.w ?? 0), ay! - (ep?.h ?? 0)) - Math.hypot(bx! - (ep?.w ?? 0), by! - (ep?.h ?? 0));
      });
      out.push(...files.slice(0, 2).map((f) => `${lib}:${f}`));
    }
  }
  return [...new Set(out)];
}

/** Cross-check a generated footprint (D0244): KiCad's library footprint of the package, plus any footprints brought by a person. */
export function crossCheck(ours: ComparePad[], kicad: string[], others: { source: string; name: string; text: string }[], policyCross: string[], tolerance = 0.1, dir = kicadFootprintDir()): CrossCheck {
  const sides: CrossSide[] = [];
  if (policyCross.includes("kicad") || kicad.length) {
    if (!dir) sides.push(unavailable("kicad", "KiCad library", "KiCad's footprint library isn't installed here"));
    else if (!kicad.length) sides.push(unavailable("kicad", "KiCad library", "no KiCad library footprint matches this package"));
    for (const id of kicad.slice(0, 1)) {
      const [lib, n] = id.split(":") as [string, string];
      const file = join(dir!, `${lib}.pretty`, `${n}.kicad_mod`);
      sides.push(existsSync(file) ? compareFootprints(ours, padsOf(readFileSync(file, "utf8")).filter((p) => p.number !== ""), { source: "kicad", name: id }, tolerance) : unavailable("kicad", id, "not in KiCad's library"));
    }
  }
  for (const o of others) {
    const pads = padsOf(o.text).filter((p) => p.number !== "");
    sides.push(pads.length ? compareFootprints(ours, pads, { source: o.source, name: o.name }, tolerance) : unavailable(o.source, o.name, "not a KiCad footprint (or no pads)"));
  }
  for (const s of policyCross) {
    if (s === "kicad" || others.some((o) => o.source === s)) continue;
    sides.push(unavailable(s, s, `not fetched: ${s}'s terms don't clearly allow fetching by a program (D0246); bring its .kicad_mod (exported by a person) to compare`));
  }
  return { at: new Date().toISOString(), tolerance, ours: ours.filter((p) => p.number !== ""), sides };
}

// ---------- Proposals (in the design's folder) ----------

const fileOf = (dir: string, name: string) => join(dir, FP_PROPOSALS, `${name.replace(/[^\w.+-]+/g, "_")}.json`);

export function listFootprintProposals(dir: string | undefined): FootprintProposal[] {
  if (!dir || !existsSync(join(dir, FP_PROPOSALS))) return [];
  return readdirSync(join(dir, FP_PROPOSALS)).filter((f) => f.endsWith(".json")).sort().flatMap((f) => {
    try {
      return [{ ...(JSON.parse(readFileSync(join(dir, FP_PROPOSALS, f), "utf8")) as FootprintProposal), path: `${FP_PROPOSALS}/${f}` }];
    } catch {
      return [];
    }
  });
}

/** Generate the footprint of one package drawing and keep it as a proposal. */
export async function proposeFootprint(d: { doc: DatasheetDoc; path: string }, designDir: string | undefined, actor: Actor, opts: { drawing?: string; density?: LandDensity; name?: string; crossCheck?: string[]; others?: { source: string; name: string; text: string }[] } = {}): Promise<FootprintProposal> {
  if (!designDir) throw new Error("Open a cell first: the footprint goes into its footprint library");
  const drawing = opts.drawing ?? d.doc.drawings[0]?.id;
  if (!drawing) throw new Error(`${d.doc.part.mpn}'s reading has no package drawing: read one (datasheet.read) or enter its dimensions (datasheet.edit addDrawing, setDim)`);
  const input = landInputFrom(d.doc, drawing, { ...(opts.density ? { density: opts.density } : {}), ...(opts.name ? { name: opts.name } : {}) });
  // Through the generator interface (D0369): pure, versioned, cached per input set; the proposal names it.
  const gen = runGenerator(IPC_FOOTPRINT_GENERATOR, input, { cache: generatorCache() });
  const fp = gen.output;
  const kicad = writeFootprint(fp);
  const kc = await kicadFootprintCheck(kicad, fp.name);
  const dims = Object.fromEntries(input.dims.map((x) => [x.symbol, x.nom ?? (x.min !== undefined && x.max !== undefined ? (x.min + x.max) / 2 : x.min ?? x.max)]));
  const ours = [...fp.pads, ...fp.paste].map((p) => ({ number: p.number, x: p.x, y: p.y, w: p.w, h: p.h }));
  const cc = crossCheck(ours, kicadCandidates(input.package, fp, dims), opts.others ?? [], opts.crossCheck ?? ["kicad"]);
  const dr = d.doc.drawings.find((x) => x.id === drawing || x.package.toLowerCase() === drawing.toLowerCase())!;
  const proposal: FootprintProposal = {
    name: fp.name, libId: `${DATASHEET_FP_LIB}:${fp.name}`, mpn: d.doc.part.mpn, package: input.package, drawing: dr.id, status: "proposed",
    footprint: fp, kicad, checks: [...fp.checks, kc], rows: rowsUsed(fp),
    datasheet: { reading: d.doc.id, path: d.path, source: d.doc.source }, proposedBy: actorLabel(actor), at: new Date().toISOString(), verification: "unverified", crossCheck: cc, generator: gen.provenance,
  };
  mkdirSync(join(designDir, FP_PROPOSALS), { recursive: true });
  writeFileSync(fileOf(designDir, fp.name), `${JSON.stringify(proposal, null, 2)}\n`);
  return { ...proposal, path: `${FP_PROPOSALS}/${fp.name}.json` };
}

/** Compare a proposal again, with footprints a person brought (JLC's, EasyEDA's…). */
export function recheckFootprint(designDir: string | undefined, name: string, others: { source: string; name: string; text: string }[], policyCross: string[], tolerance?: number): FootprintProposal {
  if (!designDir) throw new Error("Open a cell first");
  const file = fileOf(designDir, name);
  if (!existsSync(file)) throw new Error(`No footprint proposal ${name}`);
  const p = JSON.parse(readFileSync(file, "utf8")) as FootprintProposal;
  const ours = [...p.footprint.pads, ...p.footprint.paste].map((q) => ({ number: q.number, x: q.x, y: q.y, w: q.w, h: q.h }));
  const kicadSide = p.crossCheck?.sides.find((s) => s.source === "kicad" && s.available)?.name;
  const next = { ...p, crossCheck: crossCheck(ours, kicadSide ? [kicadSide] : [], others, policyCross, tolerance) };
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
  return { ...next, path: `${FP_PROPOSALS}/${p.name}.json` };
}

/** `fp-lib-table` with the datasheet footprint library in it (KiCad's project table format, version 7). */
export function fpLibTableWith(table: string | undefined, lib = DATASHEET_FP_LIB, descr = "Footprints generated by Zhinü from datasheets"): string {
  const entry = `\t(lib (name "${lib}") (type "KiCad") (uri "\${KIPRJMOD}/${lib}.pretty") (options "") (descr "${descr}"))`;
  if (!table?.trim()) return `(fp_lib_table\n\t(version 7)\n${entry}\n)\n`;
  if (new RegExp(`\\(name "?${lib}"?\\)`).test(table)) return table;
  return table.replace(/\)\s*$/, `${entry}\n)\n`);
}

/** Keep (into Zhinu_Datasheet.pretty) or drop. People only (D0016): keeping is that person's verification of this footprint. */
export function decideFootprint(designDir: string | undefined, name: string, keep: boolean, actor: Actor, note?: string): { proposal: FootprintProposal; libId?: string } {
  if (actor.kind !== "human") throw new Error("Only a person can keep or drop a footprint generated from a datasheet (D0016); an agent can propose one");
  if (!designDir) throw new Error("Open a cell first");
  const file = fileOf(designDir, name);
  if (!existsSync(file)) throw new Error(`No footprint proposal ${name}`);
  const p = JSON.parse(readFileSync(file, "utf8")) as FootprintProposal;
  const errors = p.checks.filter((c) => !c.ok && c.level === "error");
  if (keep && errors.length) throw new Error(`Fix the package drawing first: ${errors.map((c) => c.message).join("; ")}`);
  const now = new Date().toISOString();
  const next: FootprintProposal = { ...p, status: keep ? "kept" : "dropped", decided: { by: actorLabel(actor), at: now, keep, ...(note ? { note } : {}) }, verification: keep ? "verified" : "unverified" };
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
  if (!keep) return { proposal: { ...next, path: `${FP_PROPOSALS}/${p.name}.json` } };
  const lib = join(designDir, `${DATASHEET_FP_LIB}.pretty`);
  mkdirSync(lib, { recursive: true });
  writeFileSync(join(lib, `${p.name}.kicad_mod`), p.kicad);
  const table = join(designDir, "fp-lib-table");
  writeFileSync(table, fpLibTableWith(existsSync(table) ? readFileSync(table, "utf8") : undefined));
  return { proposal: { ...next, path: `${FP_PROPOSALS}/${p.name}.json` }, libId: p.libId };
}

/** The kept datasheet footprint for a part's package, if any (a symbol drawn later takes it, D0242). */
export function keptFootprintFor(designDir: string | undefined, mpn: string, pkg: string): string | undefined {
  return listFootprintProposals(designDir).find((p) => p.status === "kept" && p.mpn.toLowerCase() === mpn.toLowerCase() && p.package.toUpperCase() === pkg.toUpperCase())?.libId;
}

// ---------- Out of date (D0245) ----------


/** Symbols and footprints in the design's folder made from readings, and whether each is still current. */
export function derivedItems(designDir: string | undefined, readings: { doc: DatasheetDoc }[], symbols: SymbolProposal[]): DerivedItem[] {
  const byId = new Map(readings.map((r) => [r.doc.id, r.doc]));
  const out: DerivedItem[] = [];
  for (const s of symbols) {
    const doc = byId.get(s.datasheet.reading);
    if (!doc) continue;
    const rows = [...new Set(s.pins.flatMap((p) => (p.row ? [`pins/${p.row}`] : [])))];
    out.push({ kind: "symbol", name: s.name, mpn: s.mpn, status: s.status, ...(s.path ? { path: s.path } : {}), state: derivedState(doc, { hash: s.datasheet.source.hash, ...(s.datasheet.source.revision ? { revision: s.datasheet.source.revision } : {}), at: s.decided?.at ?? s.at, rows }) });
  }
  for (const f of listFootprintProposals(designDir)) {
    const doc = byId.get(f.datasheet.reading);
    if (!doc) continue;
    out.push({ kind: "footprint", name: f.name, mpn: f.mpn, status: f.status, ...(f.path ? { path: f.path } : {}), state: derivedState(doc, { hash: f.datasheet.source.hash, ...(f.datasheet.source.revision ? { revision: f.datasheet.source.revision } : {}), at: f.decided?.at ?? f.at, rows: f.rows }) });
  }
  return out;
}
