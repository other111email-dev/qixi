/**
 * Datasheets on the host (D0135): a PDF's text items through pdf.js (the
 * same pdfjs-dist the PDF tab uses, D0088; its Node build, no canvas), the
 * reading kept per part number in the workspace (since kbSchemaVersion 11 in the part's cell, its datasheet view
 * `<cell>/views/datasheet/`, Qixi Q0023; `common/datasheets/<slug>/` for a part no cell has yet, D0387; through
 * the knowledge base engine in a Zhinü knowledge base, like the model library, D0122), and symbol proposals kept in the design's folder
 * (`datasheet-symbols/<name>.json`) until a person keeps one into the
 * design's project library (`Zhinu_Datasheet.kicad_sym` + `sym-lib-table`).
 *
 * Proposed symbols are checked with KiCad's own reader when kicad-cli is
 * there (D0014): `kicad-cli sym upgrade --force` must load and re-save the
 * library with the same pins, and `kicad-cli sym export svg` draws it (the
 * picture the proposal shows).
 */
import { kicadCliPath, runKicadCli } from "./kicad-cli.ts";
import { severalKbs } from "./several.ts";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { expandHome, isInside, datasheetCellFor, datasheetRecordsFile, datasheetViewFile, loadDatasheetView, viewLinkFindings, looseRecordsFile, readingFiles, writeDatasheetView } from "@zhinu/kb-host";
import {
  type Actor, actorLabel, DATASHEET_LIB, type DatasheetDoc, DatasheetDoc as DatasheetDocSchema, datasheetDoc, type DatasheetOp, type DatasheetSummary, datasheetSlug, DATASHEETS_DIR, editDatasheet, footprintFor, guessMpn, type PdfTextItem, planSymbol,
  type SymbolCheck, symLibTableWith, linesOf, cellsOf, type SymbolProposal, upsertLibrarySymbol, planBoxSymbol, type BoxSymbolSpec, diffReadings, cellOf, type LandDensity,
  readingFromView, viewFromReading, type DatasheetView, datasheetFindings, pinFindings, listClaims, addClaim, editClaim, addFigure, addTable, addMisfit, addSecondReading, inventoryGaps, setInventory, raiseIssue, setGroups, groupsByColumn, addSource, type RecordActor, type DatasheetViewResult,
} from "@zhinu/core";
import { parseSymbolLibrary } from "@zhinu/kicad-io";
import { kicadFootprintDir } from "./export.ts";
import { decideFootprint, derivedItems, keptFootprintFor, listFootprintProposals, proposeFootprint, recheckFootprint } from "./datasheet-footprint.ts";
import { readPartsPolicy, storePartsPolicy } from "./parts-policy.ts";
import { writeSidecar } from "./sim/models.ts";
import { proposeFamily } from "./datasheet-family.ts";
import type { PartLibraries } from "./part-libraries.ts";


// ---------- PDF → text items ----------

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let pdfjs: Promise<PdfJs> | undefined;

/** Text items with positions (top-left origin, points), every page; vertical text is left out. */
export async function pdfTextItems(bytes: Uint8Array): Promise<{ items: PdfTextItem[]; pages: number }> {
  pdfjs ??= import("pdfjs-dist/legacy/build/pdf.mjs");
  const lib = await pdfjs;
  // No scripting, no eval, no fonts loaded (text and positions only), quiet.
  const task = lib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, enableScripting: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 } as Parameters<PdfJs["getDocument"]>[0]);
  const pdf = await task.promise;
  try {
    const items: PdfTextItem[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      for (const raw of tc.items) {
        const it = raw as { str?: string; transform?: number[]; width?: number; height?: number };
        if (!it.str?.trim() || !it.transform) continue;
        const [a, b, c, d, e, f] = it.transform as [number, number, number, number, number, number];
        if (Math.abs(b) > 1e-3 || Math.abs(c) > 1e-3 || a <= 0) continue; // rotated or mirrored text (axis titles)
        const h = Math.abs(it.height || d) || Math.hypot(c, d);
        // Page boxes can start anywhere: positions relative to the view box's top left.
        const [x0, , , y1] = vp.viewBox as [number, number, number, number];
        items.push({ page: n, str: it.str, x: e - x0, y: y1 - f - 0.8 * h, w: it.width ?? 0, h });
      }
      page.cleanup();
    }
    return { items, pages: pdf.numPages };
  } finally {
    await task.destroy();
  }
}

// ---------- The readings (per part number) ----------

/** A reading with no cell yet (kbSchemaVersion 18): common/datasheets/<slug>/datasheet.jsonl. */
const docPath = (mpn: string) => looseRecordsFile(datasheetSlug(mpn));

/**
 * Every reading: each cell's datasheet view (Q0023), then `common/datasheets/` (parts no cell has yet). Since
 * kbSchemaVersion 18 (Qixi Q0036) a reading is the view's records (`datasheet.jsonl` + data/*.csv); the reading the
 * tools work on is derived from them here (`readingFromView`), and `view` is the records themselves.
 */
export function loadDatasheets(ws: string | undefined): { doc: DatasheetDoc; path: string; view: DatasheetView }[] {
  if (!ws || !existsSync(ws)) return [];
  const out: { doc: DatasheetDoc; path: string; view: DatasheetView }[] = [];
  for (const rel of readingFiles(ws)) {
    try {
      // Older readings (datasheet.json) are brought up as they're read (D0013); written as records on the next save.
      const view = loadDatasheetView(ws, rel);
      out.push({ doc: readingFromView(view, dirname(rel)), path: rel, view });
    } catch {
      // not a reading (or broken): kb check reports it
    }
  }
  return out;
}

/**
 * Where a reading is kept (Q0023): where it is already; else its part's cell's datasheet view, when that cell has no
 * reading of another part; else `common/datasheets/<slug>/` until a cell has the part.
 */
export function readingPath(ws: string, doc: Pick<DatasheetDoc, "id" | "part"> & { aliases?: string[] }): string {
  const all = loadDatasheets(ws);
  const cur = all.find((d) => d.doc.id === doc.id) ?? all.find((d) => d.doc.part.mpn.toLowerCase() === doc.part.mpn.toLowerCase());
  if (cur) return cur.path;
  const cell = datasheetCellFor(ws, { mpn: doc.part.mpn, ...(doc.aliases ? { aliases: doc.aliases } : {}), slug: datasheetSlug(doc.part.mpn) });
  if (cell && !existsSync(join(ws, datasheetViewFile(cell.dir))) && !existsSync(join(ws, datasheetRecordsFile(cell.dir)))) return datasheetRecordsFile(cell.dir);
  return docPath(doc.part.mpn);
}

export function findDatasheet(ws: string | undefined, mpn: string): { doc: DatasheetDoc; path: string } | undefined {
  const k = mpn.trim().toLowerCase();
  const all = loadDatasheets(ws);
  return all.find((d) => d.doc.part.mpn.toLowerCase() === k || d.doc.id.toLowerCase() === k) ?? all.find((d) => datasheetSlug(d.doc.part.mpn).toLowerCase() === datasheetSlug(mpn).toLowerCase());
}

export const summary = (d: { doc: DatasheetDoc; path: string }): DatasheetSummary => ({
  mpn: d.doc.part.mpn, id: d.doc.id, path: d.path, partClass: d.doc.partClass, packages: d.doc.packages,
  pins: d.doc.pins.length, characteristics: d.doc.characteristics.length, figures: d.doc.figures.length, source: d.doc.source,
});

/** The header's provenance stamp for a save (D0016): who saved the view last; each record keeps its own `by`. */
const headerProvenance = (actor: Actor) => ({
  origin: actor.kind === "human" ? "human" : "ai", by: actor.kind === "human" ? actor.id : actor.model,
  ...(actor.kind === "agent" ? { model: actor.model || "model not reported", provider: actor.provider, ...(actor.onBehalfOf ? { on_behalf_of: actor.onBehalfOf } : {}) } : {}),
  date: new Date().toISOString(), verification: { level: "unverified" },
});

/** Write a reading back as the view's records (Q0036): records the reading has no place for are kept. */
async function save(ws: string, doc: DatasheetDoc, actor: Actor, at?: string): Promise<string> {
  const path = at ?? readingPath(ws, doc as DatasheetDoc & { aliases?: string[] });
  let prev: DatasheetView | undefined;
  try {
    prev = existsSync(join(ws, path)) ? loadDatasheetView(ws, path) : undefined;
  } catch {
    prev = undefined;
  }
  const viewDir = dirname(path);
  const view = viewFromReading({ ...doc, provenance: headerProvenance(actor) } as DatasheetDoc, prev, viewDir);
  return writeDatasheetView(ws, viewDir, view, prev?.files ?? {});
}

/** Write a view (records, as the record tools change them) and return its records file. */
export function saveView(ws: string, path: string, view: DatasheetView, prevFiles: Record<string, string>, actor: Actor): string {
  return writeDatasheetView(ws, dirname(path), { ...view, header: { ...view.header, provenance: headerProvenance(actor) } }, prevFiles);
}

const byOf = (a: Actor) => (a.kind === "human" ? { kind: "human" as const, id: a.id } : { kind: "agent" as const, id: a.model });

/**
 * Read a PDF and keep the reading. An existing reading of the same part number
 * is kept (with its edits) unless `replace`; reading the same PDF again then
 * only reports it.
 */
export async function readDatasheet(ws: string | undefined, bytes: Uint8Array, sourceIn: { name: string; file?: string; url?: string }, actor: Actor, opts: { mpn?: string; manufacturer?: string; replace?: boolean; newRevision?: boolean } = {}) {
  if (bytes.length < 5 || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") throw new Error(`${sourceIn.name} isn't a PDF`);
  const { items, pages } = await pdfTextItems(bytes);
  const r = await readDatasheetItems(ws, items, pages, sourceIn, actor, opts);
  // The workspace keeps its own copy of the PDF (D0387), beside the reading; also for a reading made before.
  if (ws && r.path && !r.datasheet.source.kept) {
    const kept = keepPdf(ws, r.datasheet.part.mpn, bytes, sourceIn.name);
    r.datasheet = { ...r.datasheet, source: { ...r.datasheet.source, ...kept } };
    await save(ws, r.datasheet, actor);
  }
  return r;
}

/**
 * Keep a copy of a datasheet PDF in the workspace (D0387, amending D0135 point 4; Ben, 2026-11-28: "Yes, keep a
 * copy"), beside its reading (the part's datasheet view, Q0023, or `common/datasheets/<slug>/`), with its SHA-256, so a
 * family's datasheet opens wherever the original went. **Kept in git** (Q0023, superseding D0387's `.gitignore`; Ben,
 * 2026-12-11: "why gitignor the pdf, why don't just include it for convinience, that way in future if maker url goes
 * down we'll still have it"); whether it travels to a community library is decided at that sharing step.
 */
export function keepPdf(ws: string, mpn: string, bytes: Uint8Array, name: string): { kept: string; sha256: string } {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const reading = findDatasheet(ws, mpn);
  // The makers' PDFs live in the view's source/ (Q0036).
  const dir = `${dirname(reading?.path ?? readingPath(ws, { id: `datasheet:${datasheetSlug(mpn)}`, part: { mpn } as DatasheetDoc["part"] }))}/source`;
  const file = (basename(name).replace(/[^\w.+-]+/g, "_").replace(/^\.+/, "") || "datasheet").replace(/(\.pdf)?$/i, ".pdf");
  const abs = join(ws, dir);
  mkdirSync(abs, { recursive: true });
  const target = join(abs, file);
  const same = existsSync(target) && createHash("sha256").update(readFileSync(target)).digest("hex") === sha256;
  // A different PDF under the same name (a newer revision): keep both, the new one with its hash in the name.
  const out = same || !existsSync(target) ? file : file.replace(/\.pdf$/i, `-${sha256.slice(0, 8)}.pdf`);
  if (!existsSync(join(abs, out))) writeFileSync(join(abs, out), bytes);
  return { kept: `${dir}/${out}`, sha256 };
}

/** A path the person names ("~/Downloads/x.pdf", an absolute path): any PDF on this computer (D0386). */
export function personPath(path: string): string {
  const p = expandHome(path.trim(), homedir());
  if (!isAbsolute(p)) throw new Error(`Give the PDF's full path (like ~/Downloads/x.pdf), not ${path}`);
  if (!/\.pdf$/i.test(p)) throw new Error(`${path} isn't a .pdf file`);
  return resolve(p);
}

/** The page text of a reading's kept PDF as lines of cells (the agent reads the datasheet itself, D0386). */
export async function datasheetText(ws: string | undefined, mpn: string, pages?: number[]): Promise<{ mpn: string; kept: string; pages: { page: number; lines: string[] }[]; total: number }> {
  const d = findDatasheet(ws, mpn);
  if (!d) throw new Error(`No reading of ${mpn}: read its datasheet first (datasheet_read)`);
  if (!ws || !d.doc.source.kept) throw new Error(`${mpn}'s reading has no copy of its PDF in the knowledge base: read it again (datasheet_read) to keep one`);
  // The reading's own word for where its PDF is.
  if (!isInside(join(ws, d.doc.source.kept), ws)) throw new Error(`${mpn}'s reading names a PDF outside the knowledge base: read it again (datasheet_read)`);
  const { items, pages: total } = await pdfTextItems(new Uint8Array(readFileSync(join(ws, d.doc.source.kept))));
  const want = pages?.length ? new Set(pages) : undefined;
  const byPage = new Map<number, string[]>();
  for (const l of linesOf(items)) {
    if (want && !want.has(l.page)) continue;
    const row = cellsOf(l).map((c) => c.text).join(" | ");
    byPage.set(l.page, [...(byPage.get(l.page) ?? []), `y${Math.round(l.y)}: ${row}`]);
  }
  return { mpn: d.doc.part.mpn, kept: d.doc.source.kept, pages: [...byPage].map(([page, lines]) => ({ page, lines })), total };
}

async function readDatasheetItems(ws: string | undefined, items: PdfTextItem[], pages: number, source: { name: string; file?: string; url?: string }, actor: Actor, opts: { mpn?: string; manufacturer?: string; replace?: boolean; newRevision?: boolean }): Promise<{ datasheet: DatasheetDoc; path?: string; isNew: boolean; message: string }> {
  if (!items.length) throw new Error(`${source.name} has no text that can be read (a scanned PDF?): enter the pins and characteristics by hand, or ask an agent that can read images`);
  const mpn = opts.mpn?.trim() || guessMpn(items) || source.name.replace(/\.pdf$/i, "");
  if (opts.newRevision) return readRevision(ws, items, pages, source, mpn, actor, opts.manufacturer);
  // A view with no source yet (only a library cell's family records, Q0036) hasn't been read: the reading goes into it.
  const found = !opts.replace ? (findDatasheet(ws, mpn) as { doc: DatasheetDoc; path: string; view?: DatasheetView } | undefined) : undefined;
  const old = found && (!found.view || found.view.header.sources.length) ? found : undefined;
  if (old) return { datasheet: old.doc, path: old.path, isNew: false, message: `${mpn} was read before (${old.doc.pins.length} pins, ${old.doc.characteristics.length} characteristics${old.doc.edits.length ? `, ${old.doc.edits.length} edits` : ""}); kept. Read again with replace to start over.` };
  // The reader is plain code: "extracted" by the pdf-text reader, run by whoever asked.
  const doc = datasheetDoc({ mpn, ...(opts.manufacturer ? { manufacturer: opts.manufacturer } : {}), source: { ...source, pages }, items, by: { kind: "extracted", id: `pdf-text (run by ${actorLabel(actor)})` } });
  const path = ws ? await save(ws, doc, actor) : undefined;
  const notes = doc.extraction.notes.length ? ` ${doc.extraction.notes.join(" ")}` : "";
  return { datasheet: doc, ...(path ? { path } : {}), isNew: true, message: `Read ${source.name}: ${doc.pins.length} pin rows${doc.packages.length ? ` (${doc.packages.join(", ")})` : ""}, ${doc.characteristics.length} characteristics, class ${doc.partClass}.${notes}${ws ? "" : " Not saved: no workspace."}` };
}

/**
 * A newer revision of a datasheet already read (D0245): a fresh reading of the
 * new PDF; the old PDF goes into `revisions` with the cells that changed, so
 * everything made from it shows as out of date with those cells. Disputes and
 * figures stay; a drawing the new PDF has no table for (entered by hand) is
 * kept from the old reading.
 */
async function readRevision(ws: string | undefined, items: PdfTextItem[], pages: number, source: { name: string; file?: string; url?: string }, mpn: string, actor: Actor, manufacturer?: string) {
  const old = findDatasheet(ws, mpn);
  if (!old) throw new Error(`No reading of ${mpn} yet: read it first (a new revision replaces an existing reading)`);
  const fresh = datasheetDoc({ mpn: old.doc.part.mpn, ...(manufacturer ?? old.doc.part.manufacturer ? { manufacturer: manufacturer ?? old.doc.part.manufacturer! } : {}), source: { ...source, pages }, items, by: { kind: "extracted", id: `pdf-text (run by ${actorLabel(actor)})` } });
  if (fresh.source.hash === old.doc.source.hash) return { datasheet: old.doc, path: old.path, isNew: false, message: `That is the same PDF as ${mpn}'s reading (${old.doc.source.revision ? `revision ${old.doc.source.revision}` : "same text"}); nothing changed.` };
  const kept = old.doc.drawings.filter((d) => !fresh.drawings.some((f) => f.package.toUpperCase() === d.package.toUpperCase()));
  const drawings = [...fresh.drawings, ...kept.map((d, k) => ({ ...d, id: `d${fresh.drawings.length + k + 1}`, dims: d.dims.map((x) => ({ ...x, id: x.id.replace(/^d\d+/, `d${fresh.drawings.length + k + 1}`) })), land: d.land.map((x) => ({ ...x, id: x.id.replace(/^d\d+/, `d${fresh.drawings.length + k + 1}`) })) }))];
  const next: DatasheetDoc = { ...fresh, id: old.doc.id, title: old.doc.title, partClass: old.doc.partClass, drawings, figures: old.doc.figures, disputes: old.doc.disputes, aliases: (old.doc as { aliases?: string[] }).aliases ?? [old.doc.part.mpn] } as DatasheetDoc;
  const changed = diffReadings(old.doc, next);
  // Disputes whose correction the new revision prints: fixed in it (the dispute stays, as the record of why).
  const fixed: string[] = [];
  next.disputes = next.disputes.map((x) => {
    try {
      if (x.correction !== undefined && String(cellOf(next, x.target).get()) === x.correction && !x.fixedIn) {
        fixed.push(x.id);
        return { ...x, fixedIn: next.source.revision ?? next.source.name };
      }
    } catch {
      // the row isn't in the new reading
    }
    return x;
  });
  const now = new Date().toISOString();
  next.revisions = [...old.doc.revisions, { ...(old.doc.source.revision ? { revision: old.doc.source.revision } : {}), ...(old.doc.source.date ? { date: old.doc.source.date } : {}), name: old.doc.source.name, ...(old.doc.source.file ? { file: old.doc.source.file } : {}), ...(old.doc.source.url ? { url: old.doc.source.url } : {}), hash: old.doc.source.hash, pages: old.doc.source.pages, replacedAt: now, replacedBy: actorLabel(actor), changed: changed.map((c) => c.target) }];
  next.edits = [...old.doc.edits, { at: now, by: actorLabel(actor), origin: actor.kind === "human" ? "human" : "ai", target: "source", was: { name: old.doc.source.name, revision: old.doc.source.revision, hash: old.doc.source.hash }, now: { name: next.source.name, revision: next.source.revision, hash: next.source.hash } }];
  const rowEdits = old.doc.edits.filter((e) => /^(pins|characteristics)\//.test(e.target)).length;
  const path = ws ? await save(ws, next, actor) : undefined;
  const list = changed.slice(0, 6).map((c) => `${c.target.replace(/^\w+\//, "")}: ${c.was ?? "—"} → ${c.now ?? "—"}`).join("; ");
  return {
    datasheet: next, ...(path ? { path } : {}), isNew: true,
    message: `Read ${source.name} as ${next.source.revision ? `revision ${next.source.revision}` : "a newer revision"} of ${mpn} (was ${old.doc.source.revision ? `revision ${old.doc.source.revision}` : old.doc.source.name}): ${changed.length} cell${changed.length === 1 ? "" : "s"} changed${list ? ` (${list}${changed.length > 6 ? ", …" : ""})` : ""}. Symbols and footprints made from the old one now show as out of date.${fixed.length ? ` It prints the correction of dispute${fixed.length > 1 ? "s" : ""} ${fixed.join(", ")}.` : ""}${rowEdits ? ` ${rowEdits} hand edit${rowEdits > 1 ? "s" : ""} of pin or characteristics rows were made on the old reading: check them against the new one.` : ""}`,
  };
}

export async function editStored(ws: string | undefined, mpn: string, ops: DatasheetOp[], actor: Actor): Promise<DatasheetDoc> {
  if (!ws) throw new Error("Datasheet readings are kept in the knowledge base; this server has none");
  const d = findDatasheet(ws, mpn);
  if (!d) throw new Error(`No reading of ${mpn}: read its datasheet first (datasheet.read)`);
  const next = editDatasheet(d.doc, ops, byOf(actor));
  // A new part number moves the reading.
  if (next.part.mpn !== d.doc.part.mpn) {
    const slug = datasheetSlug(next.part.mpn);
    next.id = `datasheet:${slug}`;
    next.title = `Datasheet reading: ${next.part.mpn}`;
    // A cell's datasheet view keeps it (Q0023: the view is the cell's, whatever the part number); an old-style reading moves.
    if (d.path.startsWith(`${DATASHEETS_DIR}/`)) rmSync(join(ws, d.path), { force: true });
    else {
      await save(ws, next, actor, d.path);
      return next;
    }
  }
  await save(ws, next, actor);
  return next;
}

// ---------- Symbol proposals (in the design's folder) ----------

const PROPOSALS = "datasheet-symbols";

export function listProposals(dir: string | undefined): SymbolProposal[] {
  if (!dir || !existsSync(join(dir, PROPOSALS))) return [];
  return readdirSync(join(dir, PROPOSALS)).filter((f) => f.endsWith(".json")).sort().flatMap((f) => {
    try {
      return [{ ...(JSON.parse(readFileSync(join(dir, PROPOSALS, f), "utf8")) as SymbolProposal), path: `${PROPOSALS}/${f}` }];
    } catch {
      return [];
    }
  });
}

/** kicad-cli on PATH (or $ZHINU_KICAD_CLI), else undefined; found without running it (batch 41 f1). Not on a server with several knowledge bases: whoever owns one may ask for this, and no sandbox holds KiCad (Q0140). */
const kicadCli = async (): Promise<string | undefined> => (severalKbs() ? undefined : kicadCliPath());

/**
 * KiCad's own reader on the symbol (D0014): kicad-cli must load the library,
 * re-save it with the same pins (numbers, names, types, positions), and draw
 * it. Returns the check and KiCad's drawing (SVG of unit 1).
 */
export async function kicadSymbolCheck(libText: string, name: string): Promise<{ check: SymbolCheck; svg?: string }> {
  const cli = await kicadCli();
  if (!cli) return { check: { id: "kicad", level: "info", ok: true, message: "kicad-cli isn't installed or isn't used here, so KiCad's own reader didn't check the symbol" } };
  const tmp = mkdtempSync(join(tmpdir(), "zhinu-sym-"));
  try {
    const src = join(tmp, `${DATASHEET_LIB}.kicad_sym`), out = join(tmp, "resaved.kicad_sym");
    writeFileSync(src, libText);
    try {
      await runKicadCli(["sym", "upgrade", "--force", "-o", out, src], { timeout: 60_000 }, cli);
    } catch (e) {
      const err = e as Error & { stderr?: string; stdout?: string };
      return { check: { id: "kicad", level: "error", ok: false, message: `KiCad couldn't read the symbol: ${(err.stderr || err.stdout || err.message).trim().split("\n").slice(0, 3).join(" · ")}` } };
    }
    if (!existsSync(out)) return { check: { id: "kicad", level: "error", ok: false, message: "kicad-cli ran but wrote no library back" } };
    const pinsOf = (t: string) => {
      const e = parseSymbolLibrary(t, DATASHEET_LIB).get(name);
      return e ? e.symbol.pins.map((p) => `${p.unit}|${p.number}|${p.name}|${p.type}|${p.at.x.toFixed(2)},${p.at.y.toFixed(2)}|${p.angle}|${p.hidden}`).sort() : undefined;
    };
    const ours = pinsOf(libText), theirs = pinsOf(readFileSync(out, "utf8"));
    if (!theirs) return { check: { id: "kicad", level: "error", ok: false, message: `KiCad re-saved the library without ${name}` } };
    const differ = ours!.filter((p) => !theirs.includes(p));
    if (differ.length) return { check: { id: "kicad", level: "error", ok: false, message: `KiCad read ${differ.length} pin(s) differently: ${differ.slice(0, 3).join("; ")}` } };
    let svg: string | undefined;
    try {
      await runKicadCli(["sym", "export", "svg", "-s", name, "-o", tmp, src], { timeout: 60_000 }, cli);
      const f = readdirSync(tmp).find((x) => x.endsWith(".svg"));
      if (f) svg = readFileSync(join(tmp, f), "utf8");
    } catch {
      // drawing is a nicety; the re-save above is the check
    }
    return { check: { id: "kicad", level: "info", ok: true, message: `KiCad (kicad-cli) read and re-saved the symbol with the same ${ours!.length} pins` }, ...(svg ? { svg } : {}) };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Draw the symbol for one package and keep it as a proposal in the design's folder. */
export async function proposeSymbol(ws: string | undefined, designDir: string | undefined, mpn: string, actor: Actor, opts: { package?: string; name?: string; units?: "auto" | "single" } = {}): Promise<SymbolProposal & { svg?: string }> {
  const d = findDatasheet(ws, mpn);
  if (!d) throw new Error(`No reading of ${mpn}: read its datasheet first (datasheet.read)`);
  if (!designDir) throw new Error("Open a cell first: the symbol goes into its project library");
  const pkgs = d.doc.packages.length ? d.doc.packages : ["default"];
  const pkg = opts.package ?? pkgs[0]!;
  if (!pkgs.includes(pkg)) throw new Error(`${mpn}'s pin table has no package "${pkg}" (it has ${pkgs.join(", ")})`);
  // A footprint only when KiCad's library has it (FITTED table in core).
  // The footprint kept from this datasheet's drawing first (D0242), else KiCad's when its library has it (FITTED table in core).
  const fp = footprintFor(pkg);
  const fpDir = kicadFootprintDir();
  const footprint = keptFootprintFor(designDir, d.doc.part.mpn, pkg) ?? (fp && fpDir && existsSync(join(fpDir, `${fp.split(":")[0]}.pretty`, `${fp.split(":")[1]}.kicad_mod`)) ? fp : "");
  const plan = planSymbol(d.doc, pkg, { ...(opts.name ? { name: opts.name } : {}), ...(opts.units ? { units: opts.units } : {}), footprint });
  const kc = await kicadSymbolCheck(plan.kicad, plan.name);
  const refOf = new Map(d.doc.pins.map((r) => [r.id, r.ref]));
  const proposal: SymbolProposal & { svg?: string } = {
    name: plan.name, libId: plan.libId, mpn: d.doc.part.mpn, package: pkg, status: "proposed", units: plan.units, unitNames: plan.unitNames,
    pins: plan.pins.map((p) => ({ ...p, ...(refOf.get(p.row) ? { ref: refOf.get(p.row)! } : {}) })),
    checks: [...plan.checks, kc.check], footprint, kicad: plan.block,
    datasheet: { reading: d.doc.id, path: d.path, source: d.doc.source }, proposedBy: actorLabel(actor), at: new Date().toISOString(), verification: "unverified",
    ...(kc.svg ? { svg: kc.svg } : {}),
  };
  mkdirSync(join(designDir, PROPOSALS), { recursive: true });
  writeFileSync(join(designDir, PROPOSALS, `${plan.name}.json`), `${JSON.stringify(proposal, null, 2)}\n`);
  return { ...proposal, path: `${PROPOSALS}/${plan.name}.json` };
}

/**
 * A box symbol from a pin list (make_symbol, item 23), kept as a proposal next to the datasheet
 * ones: the same checks (and KiCad's reader), the same keep or drop. It has no datasheet: its
 * `datasheet` says it came from a pin list, with no reading.
 */
export async function makeSymbol(designDir: string | undefined, spec: BoxSymbolSpec, actor: Actor): Promise<SymbolProposal & { svg?: string }> {
  if (!designDir) throw new Error("Open a cell first: the symbol goes into its project library");
  const plan = planBoxSymbol({ ...spec, lib: DATASHEET_LIB });
  const kc = await kicadSymbolCheck(plan.kicad, plan.name);
  const proposal: SymbolProposal & { svg?: string } = {
    name: plan.name, libId: plan.libId, mpn: spec.value ?? plan.name, package: plan.package, status: "proposed", units: 1, unitNames: plan.unitNames,
    pins: plan.pins, checks: [...plan.checks, kc.check], footprint: "", kicad: plan.block,
    datasheet: { reading: "", source: { name: plan.package === "drawn" ? "drawn (symbol editor)" : "pin list (make_symbol)", pages: 0, hash: "" } }, proposedBy: actorLabel(actor), at: new Date().toISOString(), verification: "unverified",
    ...(kc.svg ? { svg: kc.svg } : {}),
  };
  mkdirSync(join(designDir, PROPOSALS), { recursive: true });
  writeFileSync(join(designDir, PROPOSALS, `${plan.name}.json`), `${JSON.stringify(proposal, null, 2)}\n`);
  return { ...proposal, path: `${PROPOSALS}/${plan.name}.json` };
}

/**
 * Keep (into the project library) or drop a proposal. People only (D0016):
 * keeping is the person's verification of this symbol text.
 */
export function decideSymbol(designDir: string | undefined, name: string, keep: boolean, actor: Actor, note?: string): { proposal: SymbolProposal; entry?: { symbol: import("@zhinu/core").LibSymbol; kicad: string } } {
  if (actor.kind !== "human") throw new Error("Only a person can keep or drop a symbol drawn from a datasheet or a pin list (D0016); an agent can propose one");
  if (!designDir) throw new Error("Open a cell first");
  const file = join(designDir, PROPOSALS, `${name.replace(/[^\w.+-]+/g, "_")}.json`);
  if (!existsSync(file)) throw new Error(`No symbol proposal ${name}`);
  const p = JSON.parse(readFileSync(file, "utf8")) as SymbolProposal;
  const errors = p.checks.filter((c) => !c.ok && c.level === "error");
  if (keep && errors.length) throw new Error(`Fix the pin table first: ${errors.map((c) => c.message).join("; ")}`);
  const now = new Date().toISOString();
  const next: SymbolProposal = { ...p, status: keep ? "kept" : "dropped", decided: { by: actorLabel(actor), at: now, keep, ...(note ? { note } : {}) }, verification: keep ? "verified" : "unverified" };
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
  if (!keep) return { proposal: { ...next, path: `${PROPOSALS}/${p.name}.json` } };
  const lib = join(designDir, `${DATASHEET_LIB}.kicad_sym`);
  const text = upsertLibrarySymbol(existsSync(lib) ? readFileSync(lib, "utf8") : undefined, p.name, p.kicad);
  writeFileSync(lib, text);
  const table = join(designDir, "sym-lib-table");
  writeFileSync(table, symLibTableWith(existsSync(table) ? readFileSync(table, "utf8") : undefined));
  const entry = parseSymbolLibrary(text, DATASHEET_LIB).get(p.name);
  return { proposal: { ...next, path: `${PROPOSALS}/${p.name}.json` }, ...(entry ? { entry } : {}) };
}

/** The design's project library (kept datasheet symbols) as library hits and entries, for library.search / library.get. */
export function projectLibrary(designDir: string | undefined): { hits: { libId: string; description: string; keywords: string }[]; get(name: string): { symbol: import("@zhinu/core").LibSymbol; kicad: string } | undefined } {
  const file = designDir ? join(designDir, `${DATASHEET_LIB}.kicad_sym`) : undefined;
  if (!file || !existsSync(file)) return { hits: [], get: () => undefined };
  const lib = parseSymbolLibrary(readFileSync(file, "utf8"), DATASHEET_LIB);
  return {
    hits: [...lib].map(([n, e]) => ({ libId: `${DATASHEET_LIB}:${n}`, description: e.symbol.fields["Description"] ?? "", keywords: e.symbol.fields["ki_keywords"] ?? "" })),
    get: (n) => lib.get(n),
  };
}

// ---------- Session handlers (core, D0127) ----------

export interface DatasheetHost {
  workspace(): string | undefined;
  /** The open design's folder (created on demand), if a design is open. */
  designFolder(): string | undefined;
  /** The same, only if it is there already: reading must never make a cell's folder (Q0062). */
  folderIfAny(): string | undefined;
  /** A PDF tab's file id → bytes ("disk:design:x.pdf", "folder:<dir>:x.pdf"). */
  /** `actor`: who asks; a `folder:` file outside the knowledge base is the person's (batch 31 review of Q0017). */
  readFile(fileId: string, actor?: Actor): Uint8Array;
  fetchPdf(url: string): Promise<{ base64: string; url: string }>;
  changed(mpn?: string): void;
  /** The parts policy changed (D0243). */
  policyChanged?(): void;
  /** The workspace's part libraries, for a family proposed from a reading (D0386). */
  libraries?(): PartLibraries;
  librariesChanged?(library: string): void;
}

type DsMethod = Extract<keyof import("@zhinu/core").Methods, `datasheet.${string}` | `partsPolicy.${string}`>;
type DsHandlers = { [M in DsMethod]: (params: import("@zhinu/core").Methods[M]["params"], client: { actor: Actor }) => Promise<import("@zhinu/core").Methods[M]["result"]> | import("@zhinu/core").Methods[M]["result"] };

/** Who a record tool is used by: a person's handle, an agent's model id ("" → "model not reported", accepted). */
const recordActor = (a: Actor): RecordActor => (a.kind === "human" ? { kind: "human", id: a.id } : { kind: "agent", id: /model not reported/.test(a.model) ? "" : a.model });

/** A view by part number or by its records file (only one `datasheet.list` would list: never an arbitrary path). */
export function findView(ws: string | undefined, q: { mpn?: string; path?: string }): { doc: DatasheetDoc; path: string; view: DatasheetView } {
  if (!ws) throw new Error("Datasheets are kept in the knowledge base; this server has none");
  const want = q.path?.replace(/\/$/, "");
  if (want) {
    const hit = loadDatasheets(ws).find((d) => d.path === want || dirname(d.path) === want);
    if (!hit) throw new Error(`No datasheet view at ${q.path}`);
    return hit;
  }
  if (!q.mpn) throw new Error("Say which datasheet: mpn or path");
  const d = findDatasheet(ws, q.mpn);
  if (!d) throw new Error(`No datasheet of ${q.mpn}: read its datasheet first (datasheet_read), or give the view's path`);
  return d as { doc: DatasheetDoc; path: string; view: DatasheetView };
}

/** The view for the window / CLI / agent: records, data files, findings, and the cell's symbol against the pin claims. */
export function viewResult(ws: string, d: { path: string; view: DatasheetView }): DatasheetViewResult {
  const dir = dirname(d.path);
  const findings = [...datasheetFindings(d.view), ...viewLinkFindings(ws, d.path, d.view)];
  const m = /^(.*)\/views\/datasheet$/.exec(dir);
  if (m) {
    try {
      const sym = JSON.parse(readFileSync(join(ws, m[1]!, "views/symbol/symbol.json"), "utf8")) as { symbol?: { pins?: { number?: string; name?: string }[] } };
      const pins = (sym.symbol?.pins ?? []).filter((p) => typeof p.number === "string").map((p) => ({ number: p.number!, name: p.name ?? "" }));
      if (pins.length) findings.push(...pinFindings(d.view, pins));
    } catch {
      // no symbol view
    }
  }
  return { path: d.path, dir, header: d.view.header, records: d.view.records, files: d.view.files, findings };
}

export function datasheetHandlers(host: DatasheetHost): DsHandlers {
  const need = (mpn: string) => {
    const d = findDatasheet(host.workspace(), mpn);
    if (!d) throw new Error(`No reading of ${mpn}: read its datasheet first (datasheet.read)`);
    return d;
  };
  return {
    "datasheet.read": async (p, client) => {
      let bytes: Uint8Array, source: { name: string; file?: string; url?: string };
      if (p.path) {
        // Any PDF the person points at (Downloads, D0386); the workspace keeps a copy, the reading never the path.
        const full = personPath(p.path);
        if (!existsSync(full)) throw new Error(`No file ${p.path}`);
        [bytes, source] = [new Uint8Array(readFileSync(full)), { name: basename(full), ...(p.makerUrl ? { url: p.makerUrl } : {}) }];
      } else if (p.base64) [bytes, source] = [new Uint8Array(Buffer.from(p.base64, "base64")), { name: p.name ?? "datasheet.pdf" }];
      else if (p.fileId) [bytes, source] = [host.readFile(p.fileId, client.actor), { name: p.fileId.split(/[/:]/).pop()!, file: p.fileId }];
      else if (p.url) {
        const r = await host.fetchPdf(p.url);
        [bytes, source] = [new Uint8Array(Buffer.from(r.base64, "base64")), { name: new URL(r.url).pathname.split("/").filter(Boolean).pop() ?? "datasheet.pdf", url: r.url }];
      } else throw new Error("datasheet.read needs path, fileId, url or base64");
      if (p.makerUrl && !source.url) source = { ...source, url: p.makerUrl };
      const r = await readDatasheet(host.workspace(), bytes, source, client.actor, { ...(p.mpn ? { mpn: p.mpn } : {}), ...(p.manufacturer ? { manufacturer: p.manufacturer } : {}), ...(p.replace ? { replace: true } : {}), ...(p.newRevision ? { newRevision: true } : {}) });
      if (r.isNew) host.changed(r.datasheet.part.mpn);
      return r;
    },
    "datasheet.text": ({ mpn, pages }) => datasheetText(host.workspace(), mpn, pages),
    "datasheet.family.propose": ({ mpn, library, cell, points, why }, client) => {
      const libs = host.libraries?.();
      if (!libs) throw new Error("No part libraries here (open a knowledge base)");
      const r = proposeFamily(libs, need(mpn), { library, cell, ...(points ? { points } : {}), ...(why ? { why } : {}) }, client.actor, new Date().toISOString());
      host.librariesChanged?.(library);
      return r;
    },
    "datasheet.get": ({ mpn }) => {
      const d = findDatasheet(host.workspace(), mpn);
      return d ? { datasheet: d.doc, path: d.path } : {};
    },
    "datasheet.list": () => ({ datasheets: loadDatasheets(host.workspace()).map(summary) }),
    // The datasheet as records (Qixi Q0036): the view, claims, and the record tools.
    "datasheet.view": (q) => viewResult(host.workspace()!, findView(host.workspace(), q)),
    "datasheet.claims": (q) => {
      const d = findView(host.workspace(), q);
      return { path: d.path, claims: listClaims(d.view, { ...(q.quantity ? { quantity: q.quantity } : {}), ...(q.variant ? { variant: q.variant } : {}), ...(q.condition ? { condition: q.condition } : {}) }) };
    },
    "datasheet.claim.add": (q, client) => {
      const d = findView(host.workspace(), q);
      const r = addClaim(d.view, q.claim, recordActor(client.actor), undefined, q.how);
      const path = saveView(host.workspace()!, d.path, r.view, d.view.files, client.actor);
      host.changed(d.doc.part.mpn);
      return { path, claim: r.claim };
    },
    "datasheet.claim.edit": (q, client) => {
      const d = findView(host.workspace(), q);
      const r = editClaim(d.view, q.id, q.set, recordActor(client.actor));
      const path = saveView(host.workspace()!, d.path, r.view, d.view.files, client.actor);
      host.changed(d.doc.part.mpn);
      return { path, claim: r.claim };
    },
    "datasheet.figure.add": (q, client) => {
      const d = findView(host.workspace(), q);
      const r = addFigure(d.view, q.figure, recordActor(client.actor));
      const path = saveView(host.workspace()!, d.path, r.view, d.view.files, client.actor);
      host.changed(d.doc.part.mpn);
      return { path, figure: r.figure, file: r.file };
    },
    "datasheet.table.add": (q, client) => {
      const d = findView(host.workspace(), q);
      const r = addTable(d.view, q.table, recordActor(client.actor));
      const path = saveView(host.workspace()!, d.path, r.view, d.view.files, client.actor);
      host.changed(d.doc.part.mpn);
      return { path, table: r.table, file: r.file };
    },
    "datasheet.misfit.add": (q, client) => {
      const d = findView(host.workspace(), q);
      const r = addMisfit(d.view, q.misfit, recordActor(client.actor));
      const path = saveView(host.workspace()!, d.path, r.view, d.view.files, client.actor);
      host.changed(d.doc.part.mpn);
      return { path, misfit: r.misfit };
    },
    "datasheet.reading.second": (q, client) => {
      const d = findView(host.workspace(), q);
      const view = addSecondReading(d.view, q.notRead, recordActor(client.actor));
      const path = saveView(host.workspace()!, d.path, view, d.view.files, client.actor);
      host.changed(d.doc.part.mpn);
      return { path, readings: view.header.secondReadings!.length };
    },
    "datasheet.inventory.set": (q, client) => {
      const d = findView(host.workspace(), q);
      if (!q.lines.length) return { path: d.path, lines: [], open: d.view.records.some((r) => r.kind === "inventory") ? inventoryGaps(d.view) : ["there is no inventory yet"] };
      const r = setInventory(d.view, q.lines, recordActor(client.actor));
      const path = saveView(host.workspace()!, d.path, r.view, d.view.files, client.actor);
      host.changed(d.doc.part.mpn);
      return { path, lines: r.lines, open: inventoryGaps(r.view) };
    },
    "datasheet.issue.raise": (q, client) => {
      const d = findView(host.workspace(), q);
      const r = raiseIssue(d.view, q.issue, recordActor(client.actor));
      const path = saveView(host.workspace()!, d.path, r.view, d.view.files, client.actor);
      host.changed(d.doc.part.mpn);
      return { path, issue: r.issue };
    },
    "datasheet.groups.set": (q, client) => {
      const d = findView(host.workspace(), q);
      const groups = q.groups ?? (q.byColumn ? groupsByColumn(d.view, q.variants, q.byColumn) : undefined);
      if (!groups) throw new Error("Give the groups, or byColumn (a column of the table whose values split the variants)");
      const v = setGroups(d.view, q.variants, groups, recordActor(client.actor));
      const path = saveView(host.workspace()!, d.path, v, d.view.files, client.actor);
      host.changed(d.doc.part.mpn);
      return { path, groups };
    },
    "datasheet.source.add": (q, client) => {
      const d = findView(host.workspace(), q);
      const dir = dirname(d.path);
      // A kept file is one in the view's source/ folder (never a path outside the view).
      if (q.source.kept && !(q.source.kept.startsWith(`${dir}/source/`) && !q.source.kept.includes("..") && existsSync(join(host.workspace()!, q.source.kept)))) throw new Error(`kept is a file in ${dir}/source/`);
      const r = addSource(d.view, { ...q.source, ...(q.source.kept ? { file: q.source.kept.slice(dir.length + 1) } : {}) });
      const path = saveView(host.workspace()!, d.path, r.view, d.view.files, client.actor);
      host.changed(d.doc.part.mpn);
      return { path, source: r.source };
    },
    "datasheet.edit": async ({ mpn, ops }, client) => {
      const doc = await editStored(host.workspace(), mpn, ops, client.actor);
      host.changed(doc.part.mpn);
      return { datasheet: doc };
    },
    "datasheet.symbol.propose": async ({ mpn, package: pkg, name, units }, client) => {
      need(mpn);
      const proposal = await proposeSymbol(host.workspace(), host.designFolder(), mpn, client.actor, { ...(pkg ? { package: pkg } : {}), ...(name ? { name } : {}), ...(units ? { units } : {}) });
      host.changed(mpn);
      return { proposal };
    },
    "datasheet.symbol.make": async ({ name, pins, reference, value, description, shapes }, client) => {
      const proposal = await makeSymbol(host.designFolder(), { name, pins, ...(shapes?.length ? { shapes } : {}), ...(reference ? { reference } : {}), ...(value ? { value } : {}), ...(description ? { description } : {}) }, client.actor);
      host.changed();
      return { proposal };
    },
    "datasheet.symbol.list": () => ({ proposals: listProposals(host.folderIfAny()) }),
    "datasheet.symbol.decide": ({ name, keep, note }, client) => {
      const r = decideSymbol(host.designFolder(), name, keep, client.actor, note);
      host.changed(r.proposal.mpn);
      return r;
    },
    "datasheet.footprint.propose": async ({ mpn, drawing, density, name, others }, client) => {
      const d = need(mpn);
      const policy = readPartsPolicy(host.workspace()).policy;
      const proposal = await proposeFootprint(d, host.designFolder(), client.actor, { ...(drawing ? { drawing } : {}), density: (density ?? policy.density) as LandDensity, ...(name ? { name } : {}), crossCheck: policy.footprint.crossCheck, ...(others?.length ? { others } : {}) });
      host.changed(mpn);
      return { proposal };
    },
    "datasheet.footprint.list": () => ({ proposals: listFootprintProposals(host.folderIfAny()) }),
    "datasheet.footprint.crossCheck": ({ name, others, tolerance }) => {
      const policy = readPartsPolicy(host.workspace()).policy;
      return { proposal: recheckFootprint(host.designFolder(), name, others ?? [], policy.footprint.crossCheck, tolerance) };
    },
    "datasheet.footprint.decide": ({ name, keep, note }, client) => {
      const r = decideFootprint(host.designFolder(), name, keep, client.actor, note);
      host.changed(r.proposal.mpn);
      return r;
    },
    "datasheet.derived": ({ mpn }) => {
      const items = derivedItems(host.folderIfAny(), loadDatasheets(host.workspace()), listProposals(host.folderIfAny()));
      return { items: mpn ? items.filter((i) => i.mpn.toLowerCase() === mpn.toLowerCase()) : items };
    },
    "partsPolicy.get": () => readPartsPolicy(host.workspace()),
    "partsPolicy.set": async (change, client) => {
      const r = await storePartsPolicy(host.workspace(), change, client.actor);
      host.policyChanged?.();
      return r;
    },
    "datasheet.checks": async ({ mpn, form }) => {
      const { modelTemplateFor, autoChecks } = await import("@zhinu/core");
      const d = need(mpn);
      const t = modelTemplateFor(d.doc, form);
      const a = autoChecks(d.doc, t);
      return { ...a, template: { name: t.name, ports: t.ports, pins: t.pins, method: t.method, limits: t.limits, params: t.params } };
    },
  };
}
