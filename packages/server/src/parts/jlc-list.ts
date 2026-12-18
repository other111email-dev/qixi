/**
 * The JLC parts list (D0179): a CSV of JLCPCB's assembly parts that the person brings themselves (exported
 * from JLC's parts library, or a short list of their own), kept in Zhinü's config folder. It answers, with
 * no network: is this LCSC number a JLC **basic**, **preferred extended** or **extended** part, and how many
 * does JLC have. Zhinü ships no parts data (D0101: the jlcparts catalogue stays out, Ben); the file is the
 * person's, and its date is shown so old stock numbers read as old.
 *
 * Columns are found by name. Names recognised (FITTED: from the spreadsheet JLC published as its parts
 * library download, "LCSC Part, First Category, Second Category, MFR.Part, Package, Solder Joint,
 * Manufacturer, Library Type, Description, Datasheet, Price, Stock", and the names JLC's BOM sample uses):
 * an LCSC number column is required; library type, MPN, manufacturer, package, description, datasheet,
 * stock and price are optional.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type JlcInfo, type JlcLibrary, type JlcListStatus, normJlcLibrary, normMpn, type PartOffer, type PartResult, partKey } from "@zhinu/core";

export const JLC_LIST_FILE = "jlc-parts.json";
export const JLC_LIST_SCHEMA_VERSION = 1;

export interface JlcRow {
  /** LCSC number, "C25804". */
  c: string;
  lib?: JlcLibrary;
  mpn?: string;
  mfr?: string;
  pkg?: string;
  desc?: string;
  ds?: string;
  stock?: number;
  /** Unit price (first price in the cell), currency as in the file (JLC lists USD). */
  price?: number;
}

export interface JlcListFile {
  schemaVersion: typeof JLC_LIST_SCHEMA_VERSION;
  /** File name it was imported from (not the path). */
  source: string;
  importedAt: string;
  rows: JlcRow[];
}

type Col = "c" | "lib" | "mpn" | "mfr" | "pkg" | "desc" | "ds" | "stock" | "price";
const COLS: [Col, RegExp][] = [
  ["c", /^(lcsc( ?part)?( ?(#|no\.?|number|pn|p\/n))?|jlcpcb part( ?(#|no\.?|number))?|jlc( ?part)?( ?#)?|c ?number|part ?#)$/],
  ["lib", /^(library ?type|library|type|basic ?\/ ?extended|part ?type|category ?type)$/],
  ["mpn", /^(mfr\.? ?part( ?(#|no\.?|number))?|mpn|manufacturer ?part( ?(#|number))?|part ?number|model)$/],
  ["mfr", /^(manufacturer|mfr|brand)$/],
  ["pkg", /^(package|footprint|case)$/],
  ["desc", /^(description|comment)$/],
  ["ds", /^(datasheet|data ?sheet( ?url)?)$/],
  ["stock", /^(stock|stock ?qty|quantity|inventory|qty)$/],
  ["price", /^(price|unit ?price)$/],
];

/** RFC 4180 CSV (quotes, doubled quotes, CRLF); a leading UTF-8 BOM is dropped. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') (cell += '"'), i++;
        else q = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") q = true;
    else if (ch === ",") row.push(cell), (cell = "");
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell), rows.push(row), (row = []), (cell = "");
    } else cell += ch;
  }
  if (cell !== "" || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Parse a JLC parts list CSV. */
export function parseJlcList(text: string, source: string, importedAt: string): { list: JlcListFile; warnings: string[] } {
  const rows = parseCsv(text);
  const warnings: string[] = [];
  // The header is the first row that has an LCSC column (some exports start with a title line).
  let h = -1;
  let map = new Map<Col, number>();
  for (let i = 0; i < Math.min(rows.length, 10) && h < 0; i++) {
    const m = new Map<Col, number>();
    rows[i]!.forEach((name, k) => {
      const n = name.trim().toLowerCase().replace(/\s+/g, " ").replace(/[（(].*?[)）]/g, "").trim();
      const col = COLS.find(([, re]) => re.test(n))?.[0];
      if (col && !m.has(col)) m.set(col, k);
    });
    if (m.has("c")) (h = i), (map = m);
  }
  if (h < 0) throw new Error(`${source}: no LCSC number column found (expected a header like "LCSC Part" or "JLCPCB Part #")`);
  if (!map.has("lib")) warnings.push(`${source}: no "Library Type" column, so basic / extended isn't known from this list`);
  const out: JlcRow[] = [];
  const seen = new Set<string>();
  let bad = 0;
  for (const r of rows.slice(h + 1)) {
    const get = (c: Col) => (map.has(c) ? (r[map.get(c)!] ?? "").trim() : "");
    const c = get("c").toUpperCase();
    if (!/^C\d{1,9}$/.test(c)) { bad++; continue; }
    if (seen.has(c)) continue;
    seen.add(c);
    const row: JlcRow = { c };
    const lib = normJlcLibrary(get("lib"));
    if (lib) row.lib = lib;
    for (const k of ["mpn", "mfr", "pkg", "desc"] as const) { const v = get(k); if (v) row[k] = v; }
    const ds = get("ds");
    if (/^https?:\/\//i.test(ds)) row.ds = ds;
    const stock = Number(get("stock").replace(/[,\s]/g, ""));
    if (get("stock") && Number.isFinite(stock)) row.stock = stock;
    // JLC's Price cell can be a ladder ("1-9:0.0040,10-99:0.0030"); the first price is the one for few parts.
    const pm = /(\d+(\.\d+)?)\s*$|:(\d+(\.\d+)?)/.exec(get("price"));
    const price = pm ? Number(pm[3] ?? pm[1]) : NaN;
    if (Number.isFinite(price) && price > 0) row.price = price;
    out.push(row);
  }
  if (bad) warnings.push(`${source}: ${bad} row(s) without an LCSC number (C followed by digits) skipped`);
  return { list: { schemaVersion: JLC_LIST_SCHEMA_VERSION, source, importedAt, rows: out }, warnings };
}

/** The imported list, loaded once; lookups by LCSC number and a small search for part search. */
export class JlcPartsList {
  private file: string;
  private data: JlcListFile | null | undefined;
  private byC = new Map<string, JlcRow>();
  private mpnIndex: Map<string, JlcRow> | undefined;

  constructor(configDir: string) {
    this.file = join(configDir, JLC_LIST_FILE);
  }

  private load(): JlcListFile | null {
    if (this.data !== undefined) return this.data;
    try {
      const d = JSON.parse(readFileSync(this.file, "utf8")) as JlcListFile;
      if (d.schemaVersion !== JLC_LIST_SCHEMA_VERSION || !Array.isArray(d.rows)) throw new Error("unknown version");
      this.data = d;
    } catch {
      this.data = null;
    }
    this.byC = new Map((this.data?.rows ?? []).map((r) => [r.c, r]));
    this.mpnIndex = undefined;
    return this.data;
  }

  status(): JlcListStatus {
    const d = this.load();
    if (!d) return { imported: false };
    const n = (l: JlcLibrary) => d.rows.filter((r) => r.lib === l).length;
    return { imported: true, source: d.source, importedAt: d.importedAt, parts: d.rows.length, basic: n("basic"), preferred: n("preferred"), extended: n("extended") };
  }

  import(text: string, source: string, importedAt: string): { parts: number; warnings: string[] } {
    const { list, warnings } = parseJlcList(text, source, importedAt);
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, `${JSON.stringify(list)}\n`);
    renameSync(`${this.file}.tmp`, this.file);
    this.data = undefined;
    return { parts: list.rows.length, warnings };
  }

  clear(): void {
    if (existsSync(this.file)) rmSync(this.file);
    this.data = undefined;
  }

  /** Every row, and when the list was imported (masks read it, D0389). */
  rows(): JlcRow[] {
    return this.load()?.rows ?? [];
  }

  asOf(): string | undefined {
    return this.load()?.importedAt;
  }

  /** The row with this MPN (exact, ignoring spaces and case), if any. */
  byMpn(mpn: string): JlcRow | undefined {
    const d = this.load();
    if (!d) return undefined;
    if (!this.mpnIndex) this.mpnIndex = new Map(d.rows.filter((r) => r.mpn).map((r) => [normMpn(r.mpn!), r]));
    return this.mpnIndex.get(normMpn(mpn));
  }

  get(lcsc: string): JlcRow | undefined {
    this.load();
    return this.byC.get(lcsc.trim().toUpperCase());
  }

  info(lcsc: string): JlcInfo | undefined {
    const r = this.get(lcsc);
    const d = this.data;
    if (!r?.lib || !d) return undefined;
    return { library: r.lib, ...(r.stock !== undefined ? { stock: r.stock } : {}), asOf: d.importedAt };
  }

  /** Rows matching a query: an LCSC number exactly, else an MPN that starts with it. */
  search(query: string, limit: number): PartResult[] {
    const d = this.load();
    if (!d) return [];
    const q = query.trim().toUpperCase();
    let hits: JlcRow[];
    if (/^C\d{1,9}$/.test(q)) hits = this.byC.has(q) ? [this.byC.get(q)!] : [];
    else {
      const nq = q.replace(/[^A-Z0-9]/g, "");
      if (nq.length < 3) return [];
      hits = d.rows.filter((r) => r.mpn && r.mpn.toUpperCase().replace(/[^A-Z0-9]/g, "").startsWith(nq)).slice(0, limit);
    }
    return hits.filter((r) => r.mpn).map((r) => this.result(r, d));
  }

  private result(r: JlcRow, d: JlcListFile): PartResult {
    const offer: PartOffer = {
      distributor: "LCSC", sku: r.c, ...(r.stock !== undefined ? { stock: r.stock } : {}),
      currency: "USD", prices: r.price ? [{ qty: 1, price: r.price }] : [],
      url: `https://www.lcsc.com/product-detail/${r.c}.html`, via: "jlc", fetchedAt: d.importedAt,
      ...(r.lib ? { jlc: { library: r.lib, ...(r.stock !== undefined ? { stock: r.stock } : {}), asOf: d.importedAt } } : {}),
    };
    return {
      key: partKey(r.mpn!, r.mfr ?? ""), mpn: r.mpn!, manufacturer: r.mfr ?? "",
      ...(r.desc ? { description: r.desc } : {}), ...(r.pkg ? { package: r.pkg } : {}), ...(r.ds ? { datasheet: r.ds } : {}),
      lifecycle: "unknown", parameters: [], offers: [offer], sources: ["jlc"], fetchedAt: d.importedAt,
    };
  }

  /** Add JLC info to every LCSC offer the list knows (in place). */
  annotate(results: PartResult[]): void {
    if (!this.load()) return;
    for (const r of results) for (const o of r.offers) {
      if (o.jlc || !o.sku || !/^lcsc/i.test(o.distributor.replace(/\s/g, ""))) continue;
      const j = this.info(o.sku);
      if (j) o.jlc = j;
    }
  }
}
