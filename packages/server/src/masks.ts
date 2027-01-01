/**
 * Masks on the host (Zhinü D0389, D0347 point 13): the files (`_kb/masks/<id>.json`, `_kb/masks/on.json`, a
 * design's `masks.json`), the candidates for a point from data already on this computer (the cell's own
 * identity and MPN template, the person's JLC parts list D0179, the dated distributor cache D0101), and the
 * session's `masks.*` methods. Nothing here goes on the network except `masks.refresh`, which a person presses,
 * with their own keys, for one cell's part numbers.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { itemDir, readCellMeta, writeCellMeta } from "./workspace.ts";
import { dirname, join } from "node:path";
import {
  type Actor, actorLabel, builtinMasks, candidateText, cellPoint, DESIGN_MASKS_FILE, descValue, evaluateMasks, GENERIC_LIBRARY, inputOptions, type InventoryItem, jlcCandidate, jlcRowFits, type Library, type LibraryCell,
  type Mask, type MaskCandidate, type MaskChoice, type MaskedPart, type MaskEvaluation, type MaskInfo, type MaskMark, type MaskMatch, MASKS_DIR, MASKS_ON_FILE, MASKS_SCHEMA_VERSION, masksOn, type MaskVerdict,
  type Methods, migrateMaskChoice, migrateMaskFile, normMpn, PACKAGE_PARAM, parseValue, parameterType, parseMask, type PartResult, type Project, siFormat, tableMatrix, verdictText,
} from "@zhinu/core";
import type { PartLibraries } from "./part-libraries.ts";
import { type JlcRow, parseCsv } from "./parts/jlc-list.ts";
import type { PartSearchHost } from "./parts/host.ts";
import { cellFor } from "./shared-library/versions.ts";

const actorName = (a: Actor) => actorLabel(a);

function writeJson(file: string, data: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

/** The mask files of a workspace and the open design's choice. */
/** A cell's schematic view folder (`<cell>/views/schematic`), where the cell README is two up. */
const isViewFolder = (dir: string) => /[\\/]views[\\/]schematic[\\/]?$/.test(dir);

export class MaskStore {
  private workspace: () => string | undefined;
  private designFolder: () => string | undefined;
  constructor(workspace: () => string | undefined, designFolder: () => string | undefined) {
    this.workspace = workspace;
    this.designFolder = designFolder;
  }

  private dir(): string | undefined {
    const ws = this.workspace();
    return ws ? join(ws, MASKS_DIR) : undefined;
  }

  /** Every mask: the built-in ones, replaced by a workspace file of the same id; then the workspace's own. Unreadable files are named in `errors`. */
  all(): { masks: Mask[]; errors: string[] } {
    const byId = new Map(builtinMasks().map((m) => [m.id, m]));
    const errors: string[] = [];
    const d = this.dir();
    if (d && existsSync(d)) {
      for (const f of readdirSync(d).sort()) {
        if (!f.endsWith(".json") || f === MASKS_ON_FILE) continue;
        const id = f.slice(0, -5);
        try {
          byId.set(id, migrateMaskFile(readJson(join(d, f)), id).mask);
        } catch (e) {
          errors.push(`${MASKS_DIR}/${f}: ${(e as Error).message}`);
        }
      }
    }
    return { masks: [...byId.values()], errors };
  }

  get(id: string): Mask {
    const m = this.all().masks.find((x) => x.id === id);
    if (!m) throw new Error(`No mask ${id} (there are ${this.all().masks.map((x) => x.id).join(", ")})`);
    return m;
  }

  private choiceFile(scope: "design" | "kb"): string | undefined {
    if (scope === "kb") return this.dir() && join(this.dir()!, MASKS_ON_FILE);
    const f = this.designFolder();
    return f ? join(f, DESIGN_MASKS_FILE) : undefined;
  }

  /**
   * The cell's own choice (D0482, batch 27 e16): `masks` in the cell README's front matter (masks decide the cell's
   * BOM, D0389, so they're the cell's, not the drawing's); before v25 the design folder's `masks.json` (still read).
   */
  private cellChoice(): MaskChoice | undefined {
    const f = this.designFolder();
    if (!f || !isViewFolder(f)) return undefined;
    const m = readCellMeta(itemDir(f))?.meta.masks;
    if (!m || typeof m !== "object") return undefined;
    try {
      return migrateMaskChoice({ schemaVersion: MASKS_SCHEMA_VERSION, ...(m as object) });
    } catch {
      return undefined;
    }
  }

  choice(scope: "design" | "kb"): MaskChoice | undefined {
    if (scope === "design") {
      const c = this.cellChoice();
      if (c) return c;
    }
    const f = this.choiceFile(scope);
    if (!f || !existsSync(f)) return undefined;
    try {
      return migrateMaskChoice(readJson(f));
    } catch {
      return undefined;
    }
  }

  /** The ids on now (the design's choice over the workspace's). */
  onIds(): string[] {
    return masksOn(this.choice("kb"), this.choice("design"));
  }

  on(): Mask[] {
    const ids = new Set(this.onIds());
    return this.all().masks.filter((m) => ids.has(m.id));
  }

  list(): MaskInfo[] {
    const ws = this.choice("kb"), design = this.choice("design");
    const on = new Set(masksOn(ws, design));
    return this.all().masks.map((m) => ({ ...m, on: on.has(m.id), choice: design && (design.on.includes(m.id) || design.off.includes(m.id)) ? "design" : ws?.on.includes(m.id) ? "kb" : "default" }));
  }

  /** Turn one on or off; `id` "*" with on=false turns every mask off. */
  set(id: string, on: boolean, scope0: "design" | "kb" | "workspace", by: string, now: string): void {
    const ids = id === "*" ? this.all().masks.map((m) => m.id) : (this.get(id), [id]);
    const scope = scope0 === "workspace" ? "kb" : scope0; // its name before D0467
    const sc = scope === "design" && !this.designFolder() ? "kb" : scope;
    const f = this.choiceFile(sc);
    if (!f) throw new Error("Masks live in the knowledge base: open one first");
    const c: MaskChoice = this.choice(sc) ?? { schemaVersion: MASKS_SCHEMA_VERSION, on: [], off: [] };
    for (const x of ids) {
      c.on = c.on.filter((y) => y !== x);
      c.off = c.off.filter((y) => y !== x);
      if (on) c.on.push(x);
      else if (sc === "design") c.off.push(x);
    }
    const folder = this.designFolder();
    if (sc === "design" && folder && isViewFolder(folder)) {
      // A cell (kbSchemaVersion 6+): into its README's front matter (D0482); an old masks.json beside it goes.
      writeCellMeta(itemDir(folder), { masks: { on: c.on, off: c.off, by, at: now } });
      if (existsSync(f)) rmSync(f);
      return;
    }
    writeJson(f, { ...c, by, at: now });
  }

  /** Write a mask into the workspace (a built-in one becomes a file). */
  put(raw: unknown, by: string, now: string): Mask {
    const d = this.dir();
    if (!d) throw new Error("Masks live in the knowledge base: open one first");
    const m = parseMask({ ...(raw as object), schemaVersion: MASKS_SCHEMA_VERSION, by, asOf: (raw as { asOf?: string }).asOf ?? now });
    const { builtin: _b, ...out } = m;
    writeJson(join(d, `${m.id}.json`), out);
    return out;
  }

  /** One inventory line's count (null removes it). */
  setCount(maskId: string, match: MaskMatch, count: number | null, by: string, now: string, note?: string): { mask: Mask; item?: InventoryItem } {
    const m = this.get(maskId);
    if (m.kind !== "inventory") throw new Error(`${m.name} is a ${m.kind} mask: only inventory masks have counts`);
    const key = matchKey(match);
    const items = m.items.filter((i) => matchKey(i.match) !== key);
    let item: InventoryItem | undefined;
    if (count !== null) {
      if (!Number.isInteger(count) || count < 0) throw new Error("A count is a whole number, 0 or more");
      item = { match: clean(match), count, ...(note ? { note } : {}), by, at: now };
      items.push(item);
    }
    return { mask: this.put({ ...m, items, asOf: now }, by, now), ...(item ? { item } : {}) };
  }
}

const clean = (m: MaskMatch): MaskMatch => Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined && v !== "" && !(typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length))) as MaskMatch;
const stable = (v: unknown): unknown => (Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, stable(x)])) : typeof v === "string" ? v.trim().toLowerCase() : v);
const matchKey = (m: MaskMatch) => JSON.stringify(stable(clean(m)));

const KNOWN_COLS: Record<string, RegExp> = {
  mpn: /^(mpn|mfr\.? ?part( ?(#|no\.?|number))?|manufacturer ?part( ?(#|number))?|part ?number)$/,
  lcsc: /^(lcsc( ?part)?( ?(#|no\.?|number))?|c ?number)$/,
  maker: /^(manufacturer|maker|mfr|brand)$/,
  cell: /^cell$/,
  library: /^library$/,
  count: /^(count|qty|quantity|have|on ?hand|stock)$/,
  note: /^(note|notes|comment|where|location)$/,
};

/** Inventory lines from a CSV: MPN / LCSC / maker / cell / library / count / note by name; any other column is an input ("size", "length"). */
export function inventoryFromCsv(text: string): { items: { match: MaskMatch; count: number; note?: string }[]; warnings: string[] } {
  const rows = parseCsv(text);
  const warnings: string[] = [];
  if (!rows.length) return { items: [], warnings: ["The file is empty"] };
  const head = rows[0]!.map((h) => h.trim().toLowerCase().replace(/\s+/g, " "));
  const col = (k: string) => head.findIndex((h) => KNOWN_COLS[k]!.test(h));
  const ci = Object.fromEntries(Object.keys(KNOWN_COLS).map((k) => [k, col(k)])) as Record<string, number>;
  if (ci["count"]! < 0) throw new Error(`No count column (expected a header like "Count", "Qty" or "Have"); columns are ${rows[0]!.join(", ")}`);
  const known = new Set(Object.values(ci).filter((i) => i >= 0));
  const inputCols = head.map((h, i) => [h, i] as const).filter(([h, i]) => !known.has(i) && h);
  const items: { match: MaskMatch; count: number; note?: string }[] = [];
  rows.slice(1).forEach((r, n) => {
    const get = (k: string) => (ci[k]! >= 0 ? (r[ci[k]!] ?? "").trim() : "");
    const count = Number(get("count").replace(/[,\s]/g, ""));
    if (!Number.isInteger(count) || count < 0) return void warnings.push(`row ${n + 2}: count "${get("count")}" isn't a whole number; skipped`);
    const inputs = Object.fromEntries(inputCols.map(([h, i]) => [h, (r[i] ?? "").trim()]).filter(([, v]) => v));
    const match = clean({ ...(get("mpn") ? { mpn: get("mpn") } : {}), ...(get("lcsc") ? { lcsc: get("lcsc").toUpperCase() } : {}), ...(get("maker") ? { maker: get("maker") } : {}), ...(get("cell") ? { cell: get("cell") } : {}), ...(get("library") ? { library: get("library") } : {}), ...(Object.keys(inputs).length ? { inputs } : {}) });
    if (!Object.keys(match).length) return void warnings.push(`row ${n + 2}: no MPN, LCSC, cell or inputs; skipped`);
    items.push({ match, count, ...(get("note") ? { note: get("note") } : {}) });
  });
  return { items, warnings };
}

// ---------- Candidates and evaluation ----------

export interface MaskHostDeps {
  store: MaskStore;
  libraries: PartLibraries;
  parts: () => PartSearchHost;
  project: () => Project | undefined;
  now: () => string;
  /** The session's part.bind (a family point) and a dispatch (sourcing fields for a JLC row), both as the caller. */
  bind: (p: Methods["part.bind"]["params"], client: { actor: Actor }) => Methods["part.bind"]["result"];
  dispatch: (commands: unknown[], why: string | undefined, client: { actor: Actor }) => { seq: number };
  proposes: (a: Actor) => boolean;
  changed: () => void;
}

const isSpec = (lib: Library, cell: LibraryCell) => cell.role === "spec" || lib.name === GENERIC_LIBRARY;
const SPEC_KINDS = new Set(["resistor", "capacitor", "inductor"]);

/** Add what this computer knows to a candidate: its JLC list row (by LCSC, else MPN) and cached offers (by MPN). */
function enrich(c: MaskCandidate, parts: PartSearchHost): MaskCandidate {
  const jlc = parts.jlc;
  const asOf = jlc.asOf();
  const row = (c.lcsc ? jlc.get(c.lcsc) : undefined) ?? (c.mpn ? jlc.byMpn(c.mpn) : undefined);
  const out: MaskCandidate = { ...c };
  if (row && asOf) {
    if (!out.lcsc) out.lcsc = row.c;
    if (!out.maker && row.mfr) out.maker = row.mfr;
    if (row.lib) out.jlc = { library: row.lib, ...(row.stock !== undefined ? { stock: row.stock } : {}), asOf };
  }
  const offers: NonNullable<MaskCandidate["offers"]> = [...(c.offers ?? [])];
  const seenRows = row && asOf && row.price !== undefined ? [{ distributor: "LCSC", ...(row.stock !== undefined ? { stock: row.stock } : {}), price: row.price, at: asOf }] : [];
  if (!c.offers?.length) offers.push(...seenRows);
  if (c.mpn) {
    for (const r of parts.cached(c.mpn) as PartResult[]) {
      for (const o of r.offers) offers.push({ distributor: o.distributor, ...(o.stock !== undefined ? { stock: o.stock } : {}), ...(o.prices[0] ? { price: o.prices[0].price } : {}), at: o.fetchedAt ?? r.fetchedAt });
      if (!out.maker && r.manufacturer) out.maker = r.manufacturer;
    }
  }
  if (offers.length) out.offers = offers;
  return out;
}

/** The candidates of a point (D0389): a family's row, template MPN, sourcing and alternates; a spec's JLC list fits. */
export function candidatesFor(lib: Library, cell: LibraryCell, inputs: Record<string, string>, parts: PartSearchHost, index = new JlcFitIndex()): MaskCandidate[] {
  const out: MaskCandidate[] = [];
  if (isSpec(lib, cell)) {
    const asOf = parts.jlc.asOf();
    if (asOf && SPEC_KINDS.has(cell.kind)) for (const r of index.fits(parts, cell.kind, inputs)) out.push(jlcCandidate(r, asOf));
    return out.map((c) => enrich(c, parts));
  }
  const p = cellPoint(cell, inputs);
  const maker = cell.sourcing?.manufacturer;
  const id = p.row?.identity;
  if (id && (id.mpn || id.lcsc)) out.push({ source: "row", ...(id.mpn ? { mpn: id.mpn } : {}), ...(id.manufacturer ?? maker ? { maker: id.manufacturer ?? maker! } : {}), ...(id.lcsc ? { lcsc: id.lcsc } : {}) });
  else if (p.mpn?.mpn) out.push({ source: "template", mpn: p.mpn.mpn, ...(maker ? { maker } : {}) });
  else if (cell.sourcing?.mpn || cell.sourcing?.lcsc) out.push({ source: "sourcing", ...(cell.sourcing.mpn ? { mpn: cell.sourcing.mpn } : {}), ...(maker ? { maker } : {}), ...(cell.sourcing.lcsc ? { lcsc: cell.sourcing.lcsc } : {}), ...(cell.sourcing.jlc && !cell.sourcing.lcsc ? {} : {}) });
  for (const a of cell.sourcing?.alternates ?? []) out.push({ source: "alternate", mpn: a.mpn, maker: a.manufacturer });
  return out.map((c) => {
    const e = enrich(c, parts);
    // The cell's own JLC class (D0179 field) when the list doesn't know it.
    const own = c.source === "row" ? id?.jlc : c.source === "sourcing" ? cell.sourcing?.jlc : undefined;
    if (!e.jlc && own) e.jlc = { library: own, asOf: (cell.provenance as { date?: string }).date ?? "" };
    return e;
  });
}

/** The JLC list's rows by kind and value, read once per import (a real list has hundreds of thousands of rows). */
export class JlcFitIndex {
  private at: string | undefined;
  private byKind = new Map<string, Map<number, JlcRow[]>>();

  private build(parts: PartSearchHost) {
    const asOf = parts.jlc.asOf();
    if (asOf === this.at) return;
    this.at = asOf;
    this.byKind.clear();
    for (const kind of SPEC_KINDS) {
      const m = new Map<number, JlcRow[]>();
      for (const r of parts.jlc.rows()) {
        const v = descValue(kind, `${r.desc ?? ""} ${r.mpn ?? ""}`);
        if (v === undefined || !jlcRowFits(kind, { value: String(v) }, r)) continue;
        const k = Number(v.toPrecision(6));
        m.set(k, [...(m.get(k) ?? []), r]);
      }
      this.byKind.set(kind, m);
    }
  }

  /** Rows of a kind fitting a spec's inputs. */
  fits(parts: PartSearchHost, kind: string, inputs: Record<string, string>): JlcRow[] {
    this.build(parts);
    const want = parseValue(inputs["value"] ?? "");
    if (want === undefined) return [];
    return (this.byKind.get(kind)?.get(Number(want.toPrecision(6))) ?? []).filter((r) => jlcRowFits(kind, inputs, r));
  }

  /** Every value of a kind the list has (in a package, when given). */
  values(parts: PartSearchHost, kind: string, pkg?: string): number[] {
    this.build(parts);
    const out: number[] = [];
    for (const [v, rows] of this.byKind.get(kind) ?? []) if (!pkg || rows.some((r) => (r.pkg ?? "").includes(pkg) || (r.desc ?? "").includes(pkg))) out.push(v);
    return out.sort((a, b) => a - b);
  }
}

const mark = (v: MaskVerdict): MaskMark => ({ masked: v.masked, text: verdictText(v), ...(v.counts[0] ? { count: v.counts[0].count } : {}) });

export class MaskHost {
  private d: MaskHostDeps;
  private index = new JlcFitIndex();
  constructor(d: MaskHostDeps) {
    this.d = d;
  }

  private point(lib: Library, cell: LibraryCell, inputs: Record<string, string>, masks: Mask[]): MaskVerdict {
    const p = cellPoint(cell, inputs);
    return evaluateMasks({ library: lib.name, cell: cell.name, kind: cell.kind, inputs: p.inputs, candidates: candidatesFor(lib, cell, p.inputs, this.d.parts(), this.index) }, masks);
  }

  dataLines(): string[] {
    const j = this.d.parts().jlc.status();
    const n = this.d.parts().cacheSize();
    return [
      j.imported ? `JLC parts list ${j.source} from ${j.importedAt.slice(0, 10)} (${j.parts} parts: ${j.basic} basic, ${j.preferred} preferred, ${j.extended} extended)` : "No JLC parts list imported (Parts › JLC list), so JLC basic / extended and JLC stock aren't known",
      `${n} part${n === 1 ? "" : "s"} in the distributor cache on this computer`,
    ];
  }

  private cellOf(library: string, name: string): { lib: Library; cell: LibraryCell } {
    const lib = this.d.libraries.get(library);
    const cell = lib.cells[name];
    if (!cell) throw new Error(`No cell ${name} in library ${library}`);
    return { lib, cell };
  }

  evaluate(library: string, name: string, inputs: Record<string, string> = {}): MaskEvaluation {
    const { lib, cell } = this.cellOf(library, name);
    const masks = this.d.store.on();
    const on = masks.map((m) => ({ id: m.id, name: m.name, kind: m.kind }));
    const p = cellPoint(cell, inputs);
    const point = this.point(lib, cell, p.inputs, masks);
    const out: MaskEvaluation = { on, point, options: {}, data: this.dataLines() };
    if (!masks.length) return out;
    // Each option of each input with the others as they are (choices, table columns, a fixed package list).
    const opts = inputOptions(cell, p.inputs);
    for (const [k, def] of Object.entries(cell.parameters)) {
      if (def.fixed) continue;
      const values = opts[k]?.map((o) => o.value) ?? (parameterType(def) === "choice" ? def.choices ?? [] : []);
      if (!values.length || values.length > 60) continue;
      out.options[k] = Object.fromEntries(values.map((v) => [v, mark(this.point(lib, cell, { ...p.inputs, [k]: v }, masks))]));
    }
    const m = tableMatrix(cell);
    if (m) {
      out.matrix = {};
      for (const r of m.rowValues) for (const c of m.colValues) if (m.at(r, c)) out.matrix[`${r}\u0000${c}`] = mark(this.point(lib, cell, { ...p.inputs, [m.rows]: r, [m.cols]: c }, masks));
    }
    // A spec's values the JLC list has in this package (D0389: "extended values greyed" on a generic R).
    if (isSpec(lib, cell) && SPEC_KINDS.has(cell.kind) && this.d.parts().jlc.asOf()) {
      const pkg = p.inputs[PACKAGE_PARAM];
      out.values = this.index.values(this.d.parts(), cell.kind, pkg).slice(0, 48).map((v) => siFormat(v, 3)).map((value) => ({ value, mark: mark(this.point(lib, cell, { ...p.inputs, value }, masks)) }));
    }
    return out;
  }

  /** Points of a cell to look through: table rows, a spec's JLC values, else the choices' combinations in the domain (up to 400). */
  private points(lib: Library, cell: LibraryCell): Record<string, string>[] {
    const base = cellPoint(cell, {}).inputs;
    if (cell.table?.rows.length) return cell.table.rows.map((r) => ({ ...base, ...r.values })).filter((x) => cellPoint(cell, x).check.ok);
    if (isSpec(lib, cell)) {
      if (!this.d.parts().jlc.asOf() || !SPEC_KINDS.has(cell.kind)) return [base];
      const pkgs = cell.parameters[PACKAGE_PARAM]?.choices ?? [base[PACKAGE_PARAM] ?? ""];
      return pkgs.flatMap((pkg) => this.index.values(this.d.parts(), cell.kind, pkg || undefined).map((v) => ({ ...base, value: siFormat(v, 3), ...(pkg ? { [PACKAGE_PARAM]: pkg } : {}) })))
        .filter((x) => this.index.fits(this.d.parts(), cell.kind, x).length);
    }
    let acc: Record<string, string>[] = [base];
    for (const [k, def] of Object.entries(cell.parameters)) {
      if (def.fixed || parameterType(def) !== "choice" || !def.choices?.length) continue;
      acc = acc.flatMap((x) => def.choices!.map((c) => ({ ...x, [k]: c })));
      if (acc.length > 400) break;
    }
    return acc.slice(0, 400).filter((x) => cellPoint(cell, x).check.ok);
  }

  unmasked(library: string, name: string, limit = 20): Methods["masks.unmasked"]["result"] {
    const { lib, cell } = this.cellOf(library, name);
    const masks = this.d.store.on();
    const all = this.points(lib, cell).map((inputs) => ({ inputs, v: this.point(lib, cell, inputs, masks) }));
    const free = all.filter((x) => !x.v.masked);
    return {
      points: free.slice(0, limit).map((x) => ({ inputs: x.inputs, text: [verdictText(x.v), x.v.best ? candidateText(x.v.best) : ""].filter((t) => t && t !== "clear").join(" · ") || "clear", ...(x.v.best ? { best: x.v.best } : {}) })),
      total: all.length, masked: all.length - free.length, on: masks.map((m) => m.id),
    };
  }

  /** The inputs a placed part was bound with: its binding's parameters and package, a field-backed parameter from the part's field (Value). */
  private placedInputs(cell: LibraryCell, binding: { parameters: Record<string, string>; package?: string }, fields: Record<string, string>): Record<string, string> {
    const given: Record<string, string> = { ...binding.parameters, ...(binding.package ? { [PACKAGE_PARAM]: binding.package } : {}) };
    for (const [k, def] of Object.entries(cell.parameters)) if (def.field && fields[def.field] !== undefined) given[k] = fields[def.field]!;
    return given;
  }

  check(): Methods["masks.check"]["result"] {
    const p = this.d.project();
    const masks = this.d.store.on();
    const parts: MaskedPart[] = [];
    if (!p || !masks.length) return { parts, on: masks.map((m) => m.id) };
    for (const sheet of Object.values(p.sheets)) {
      for (const s of sheet.symbols) {
        const b = p.libraries?.bindings[s.uuid];
        const ref = s.annotations[0]?.reference ?? s.fields["Reference"] ?? "";
        if (!b || !ref || ref.startsWith("#") || parts.some((x) => x.uuid === s.uuid)) continue;
        let lib: Library, cell: LibraryCell | undefined;
        try {
          ({ lib, cell } = cellFor(this.d.libraries, p, b.library, b.cell));
        } catch {
          continue;
        }
        if (!cell || cell.kind === "power" || cell.kind === "nport") continue;
        const inputs = this.placedInputs(cell, b, s.fields);
        const v = this.point(lib, cell, inputs, masks);
        if (!v.masked) continue;
        const what = `${b.library}:${b.cell}${b.package ? ` ${b.package}` : ""}`;
        parts.push({
          uuid: s.uuid, reference: ref, what, hits: v.hits,
          text: `${ref}${s.fields["Value"] ? ` ${s.fields["Value"]}` : ""} (${what}) is on a masked point: ${v.hits.map((h) => `${h.reason} (${h.name})`).join("; ")}. It can stay; to clear it pick an unmasked point (the Library view greys the masked ones, or ask the chat: masks_unmasked), bind it to the best unmasked part (masks_bind_best), or turn the mask off for this design.`,
        });
      }
    }
    return { parts, on: masks.map((m) => m.id) };
  }

  /** Family points implementing a spec, for the spec's inputs (the spec's values fixed where the family has the same input). */
  private familyCandidates(specLib: string, specCell: string, inputs: Record<string, string>): MaskCandidate[] {
    const out: MaskCandidate[] = [];
    for (const lib of this.d.libraries.all().values()) {
      for (const cell of Object.values(lib.cells)) {
        if (cell.proposal || !cell.implements.some((i) => i.library === specLib && i.cell === specCell)) continue;
        const fixed: Record<string, string> = {};
        for (const [k, v] of Object.entries(inputs)) {
          const def = cell.parameters[k];
          if (!def || def.fixed) continue;
          const bare = (x: string) => x.replace(/[%±\s]/g, "");
          fixed[k] = def.choices?.find((c) => bare(c).toLowerCase() === bare(v).toLowerCase() || (Number(bare(c)) === Number(bare(v)) && bare(v) !== "")) ?? v;
        }
        let acc: Record<string, string>[] = [fixed];
        // The table's rows (its input columns), then the choices not given.
        const tcols = (cell.table?.columns ?? []).filter((k) => cell.parameters[k] && parameterType(cell.parameters[k]!) === "table" && !(k in fixed));
        if (tcols.length && cell.table?.rows.length) acc = acc.flatMap((x) => cell.table!.rows.map((r) => ({ ...x, ...Object.fromEntries(tcols.filter((k) => r.values[k] !== undefined).map((k) => [k, r.values[k]!])) })));
        for (const [k, def] of Object.entries(cell.parameters)) {
          if (k in fixed || def.fixed || parameterType(def) !== "choice" || !def.choices?.length) continue;
          acc = acc.flatMap((x) => def.choices!.map((c) => ({ ...x, [k]: c })));
          if (acc.length > 200) break;
        }
        for (const x of acc.slice(0, 200)) {
          const p = cellPoint(cell, x);
          if (!p.check.ok) continue;
          const mpn = p.row?.identity?.mpn ?? p.mpn?.mpn;
          out.push(enrich({ source: "family", library: lib.name, cell: cell.name, inputs: p.inputs, ...(mpn ? { mpn } : {}), ...(p.row?.identity?.lcsc ? { lcsc: p.row.identity.lcsc } : {}), ...(p.row?.identity?.manufacturer ?? cell.sourcing?.manufacturer ? { maker: p.row?.identity?.manufacturer ?? cell.sourcing!.manufacturer! } : {}) }, this.d.parts()));
        }
      }
    }
    return out;
  }

  bindBest(params: Methods["masks.bindBest"]["params"], client: { actor: Actor }): Methods["masks.bindBest"]["result"] {
    const p = this.d.project();
    if (!p) throw new Error("No cell is open");
    const sym = Object.values(p.sheets).flatMap((s) => s.symbols).find((s) => s.uuid === params.part || s.fields["Reference"] === params.part || s.annotations.some((a) => a.reference === params.part));
    if (!sym) throw new Error(`No part ${params.part}`);
    const ref = sym.annotations[0]?.reference ?? sym.fields["Reference"] ?? params.part;
    const b = p.libraries?.bindings[sym.uuid];
    if (!b) throw new Error(`${ref} isn't from a library cell, so it has no point to choose`);
    const lib = this.d.libraries.get(b.library);
    const cell = lib.cells[b.cell];
    if (!cell || !isSpec(lib, cell)) throw new Error(`${ref} is already a real part (${b.library}:${b.cell}); masks_bind_best is for generic parts`);
    const inputs = cellPoint(cell, this.placedInputs(cell, b, sym.fields)).inputs;
    const masks = this.d.store.on();
    const candidates = [...this.familyCandidates(b.library, b.cell, inputs), ...candidatesFor(lib, cell, inputs, this.d.parts(), this.index)];
    if (!candidates.length) return { part: ref, applied: false, text: `${ref}: no real part for ${inputs["value"] ?? ""} ${inputs[PACKAGE_PARAM] ?? ""} on this computer: no family in your libraries implements ${b.library}:${b.cell}, and ${this.d.parts().jlc.asOf() ? "your JLC parts list has no row that fits" : "no JLC parts list is imported"}.` };
    const v = evaluateMasks({ library: lib.name, cell: cell.name, kind: cell.kind, inputs, candidates }, masks);
    if (v.masked || !v.best) return { part: ref, applied: false, text: `${ref}: every part for it is masked (${v.hits.map((h) => `${h.reason}, ${h.name}`).join("; ")}). Turn a mask off for this design, or pick another value.` };
    const best = v.best;
    const decided = v.decided ?? [];
    const by = decided.length ? `, decided by ${decided.join(" and ")}` : masks.length ? ` (every part passes ${masks.map((m) => m.name).join(", ")}: best by drawer, stock, JLC class and price)` : " (no masks on: best by drawer, stock, JLC class and price)";
    const text = `${ref} → ${candidateText(best)}${best.source === "family" ? ` (${best.library}:${best.cell})` : ""}${by}`;
    if (params.check) return { part: ref, choice: best, text, ...(decided.length ? { decided } : {}), applied: false };
    if (best.source === "family") {
      const r = this.d.bind({ part: sym.uuid, library: best.library!, cell: best.cell!, ...(best.inputs?.[PACKAGE_PARAM] ? { package: best.inputs[PACKAGE_PARAM] } : {}), parameters: best.inputs ?? {}, why: params.why ?? `best unmasked point${by}` }, client);
      return { part: ref, choice: best, text, ...(decided.length ? { decided } : {}), applied: r.applied, proposal: r.proposal };
    }
    // A JLC list row: the part stays generic; its sourcing fields name the part to buy.
    const fields: [string, string | undefined][] = [["MPN", best.mpn], ["Manufacturer", best.maker], ["LCSC", best.lcsc], ["JLC Class", best.jlc?.library === "preferred" ? "Preferred Extended" : best.jlc?.library === "basic" ? "Basic" : best.jlc ? "Extended" : undefined]];
    this.d.dispatch(fields.filter(([, x]) => x).map(([name, value]) => ({ type: "symbol.setField", args: { uuid: sym.uuid, name, value } })), params.why ?? `${ref}: best unmasked part${by}`, client);
    return { part: ref, choice: best, text: `${text}. Its MPN, maker and LCSC are set; the symbol stays generic (bind it to a family for a checked footprint).`, ...(decided.length ? { decided } : {}), applied: true, proposal: this.d.proposes(client.actor) };
  }

  /** Search the distributors for a cell's part numbers (people only; keys needed). Found parts go into the dated cache. */
  async refresh(library: string, name: string, client: { actor: Actor }, limit = 20): Promise<Methods["masks.refresh"]["result"]> {
    if (client.actor.kind !== "human") throw new Error("Only a person can refresh availability: it searches the distributors with their keys");
    const parts = this.d.parts();
    if (!parts.providers().some((x) => x.configured)) return { searched: 0, found: 0, message: "No distributor keys set up, so nothing was searched. Masks use your JLC parts list and the cache; add a key (Parts › Keys) to refresh." };
    const { lib, cell } = this.cellOf(library, name);
    const mpns = [...new Set(this.points(lib, cell).flatMap((x) => candidatesFor(lib, cell, x, parts, this.index)).map((c) => c.mpn).filter((m): m is string => !!m))].slice(0, limit);
    let found = 0;
    const errors = new Set<string>();
    for (const m of mpns) {
      const r = await parts.search(m, { limit: 5 });
      for (const o of r.providers) if (!o.ok && o.message) errors.add(o.message);
      for (const x of r.results.filter((y) => normMpn(y.mpn) === normMpn(m) && y.offers.some((o) => o.via !== "jlc"))) {
        parts.remember(x.key);
        found++;
      }
    }
    this.d.changed();
    return { searched: mpns.length, found, message: `Searched ${mpns.length} part number${mpns.length === 1 ? "" : "s"} of ${cell.name}; ${found} found and kept in the cache${errors.size ? ` (${[...errors].join("; ")})` : ""}.` };
  }
}

type MaskMethod = Extract<keyof Methods, `masks.${string}`>;
type Handlers = { [M in MaskMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

/** The session's masks.* methods (D0389). */
export function maskHandlers(host: MaskHost, d: MaskHostDeps): Handlers {
  const by = (c: { actor: Actor }) => actorName(c.actor);
  const done = <T>(x: T) => (d.changed(), x);
  return {
    "masks.list": () => {
      const { errors } = d.store.all();
      return { masks: d.store.list(), data: [...host.dataLines(), ...errors.map((e) => `Can't read ${e}`)] };
    },
    "masks.set": ({ id, on, scope }, c) => (d.store.set(String(id), !!on, scope ?? "design", by(c), d.now()), done({ masks: d.store.list() })),
    "masks.none": ({ scope }, c) => (d.store.set("*", false, scope ?? "design", by(c), d.now()), done({ masks: d.store.list() })),
    "masks.put": ({ mask }, c) => {
      const m = parseMask({ ...(mask as object), schemaVersion: MASKS_SCHEMA_VERSION });
      const was = d.store.all().masks.find((x) => x.id === m.id);
      // Policy decides what agents do (D0243): only people write policy masks.
      if (c.actor.kind !== "human" && (m.kind === "policy" || was?.kind === "policy")) throw new Error("Only a person can change a policy mask (it decides what agents may use); tell them what you'd change");
      return done({ mask: d.store.put(m, by(c), d.now()) });
    },
    "masks.inventory.set": ({ mask, match, count, note }, c) => done(d.store.setCount(mask ?? "drawer", match, count, by(c), d.now(), note)),
    "masks.inventory.import": ({ mask, text, replace }, c) => {
      const id = mask ?? "drawer";
      const m = d.store.get(id);
      if (m.kind !== "inventory") throw new Error(`${m.name} is a ${m.kind} mask: only inventory masks take a list`);
      const { items, warnings } = inventoryFromCsv(String(text ?? ""));
      const keep = replace ? [] : m.items;
      let added = 0, updated = 0;
      const next = [...keep];
      for (const it of items) {
        const k = matchKey(it.match);
        const i = next.findIndex((x) => matchKey(x.match) === k);
        const line: InventoryItem = { ...it, by: by(c), at: d.now() };
        if (i >= 0) (next[i] = line), updated++;
        else next.push(line), added++;
      }
      return done({ mask: d.store.put({ ...m, items: next, asOf: d.now() }, by(c), d.now()), added, updated, warnings });
    },
    "masks.evaluate": ({ library, cell, inputs }) => host.evaluate(library, cell, inputs ?? {}),
    "masks.unmasked": ({ library, cell, limit }) => host.unmasked(library, cell, limit ?? 20),
    "masks.check": () => host.check(),
    "masks.bindBest": (p, c) => {
      const r = host.bindBest(p, c);
      return r.applied ? done(r) : r;
    },
    "masks.refresh": ({ library, cell, limit }, c) => host.refresh(library, cell, c, limit ?? 20),
  };
}
