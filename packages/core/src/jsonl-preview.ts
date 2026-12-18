/**
 * A readable view of a `.jsonl` file (batch 31 f9, Qixi Q0017): Markdown made on the fly, never saved. The file stays
 * the store (one node per line merges and diffs well, appends cheaply, validates); this is the person's way in.
 *
 * - `knowledge.jsonl`: grouped by subject (C2, Y1, /OUT, a group), each node as its kind, its text and fields, and one
 *   small line of who / when / verified.
 * - `history/*.jsonl`: a timeline, newest first: when, who (person or model), what changed in words, why.
 * - anything else (`vocabulary.jsonl`, `table.jsonl`, a unit's `log.jsonl`, …): a table, one row per line.
 *
 * Ben, 2026-12-09: "have it stored as jsonl … and when power users want inspect contents, maybe can have some viewer
 * that converts it temp to md that can show them preview? and not just knowledge jsonl files, same goes for history
 * jsonl files, or any others". Shown by the text viewer's Preview (no new button) and by `zhinu kb show <file> --md`.
 * Portable (D0019): text in, text out.
 */

export type JsonlPreviewKind = "knowledge" | "history" | "table";

export interface JsonlPreviewOptions {
  /** A link for a subject ("part:<uuid>", "pin:<uuid>.1", "net:…", "group:…"), e.g. to show it on the schematic. */
  subjectLink?: (subject: string, alias: string) => string | undefined;
  /** At most this many rows or nodes (default 2000); the rest is counted. */
  max?: number;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * Parsed lines (bad ones kept as their text) and the header line, if the file has one ({"kind": …, "schemaVersion": …}).
 * Parsing stops after `max` rows (batch 31 review: a 30 MB file isn't parsed whole for a 2000-row preview); the lines
 * after are only counted, in `more`.
 */
export function parseJsonl(text: string, max = Infinity): { header?: Obj; rows: Obj[]; bad: { line: number; text: string }[]; more: number } {
  const rows: Obj[] = [];
  const bad: { line: number; text: string }[] = [];
  let header: Obj | undefined;
  let more = 0;
  let at = 0;
  for (let n = 1; at <= text.length; n++) {
    const end = text.indexOf("\n", at);
    const stop = end < 0 ? text.length : end;
    if (rows.length >= max) {
      if (text.slice(at, stop).trim()) more++;
    } else {
      const l = text.slice(at, stop);
      if (l.trim()) {
        try {
          const v = JSON.parse(l) as unknown;
          if (!isObj(v)) bad.push({ line: n, text: l });
          // A header: the kind and schema version only, first line.
          else if (!rows.length && !header && "schemaVersion" in v && Object.keys(v).length <= 3 && !("id" in v)) header = v;
          else rows.push(v);
        } catch {
          bad.push({ line: n, text: l });
        }
      }
    }
    if (end < 0) break;
    at = end + 1;
  }
  return { ...(header ? { header } : {}), rows, bad, more };
}

export function jsonlPreviewKind(path: string, header?: Obj, rows: Obj[] = []): JsonlPreviewKind {
  if (header?.kind === "knowledge" || /(^|\/)knowledge\/(knowledge|roles|groups|chains|behaviour|probes|fmea|answers|talk|notes)\.jsonl$/i.test(path) || /(^|\/)knowledge\.jsonl$/i.test(path)) return "knowledge";
  if (/(^|\/)history\/[^/]+\.jsonl$/i.test(path) || (rows.length > 0 && rows.slice(0, 5).every((r) => "at" in r && Array.isArray(r.changes)))) return "history";
  return "table";
}

/** Markdown-safe text: one line, pipes and the start of a line escaped. */
const inline = (s: string) => s.replace(/\r?\n+/g, " ").replace(/\|/g, "\\|").replace(/^([#>*+-])/, "\\$1");
const cell = (v: unknown): string => {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return inline(v);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  const t = JSON.stringify(v);
  return inline(t.length > 160 ? `${t.slice(0, 157)}…` : t);
};
const day = (iso?: string) => (iso ? iso.replace("T", " ").slice(0, 16) : undefined);

/** Who did it, short: a person's handle, or a model (for a person). */
function whoOf(by: unknown, prov?: Obj): string | undefined {
  if (typeof by === "string") return prov && str(prov.for) && prov.for !== by ? `${by} for ${prov.for}` : by;
  if (isObj(by)) {
    const id = str(by.model) ?? str(by.id);
    const forWhom = str(by.onBehalfOf) ?? str(by.for);
    return id ? `${id}${forWhom && forWhom !== id ? ` for ${forWhom}` : ""}` : undefined;
  }
  return undefined;
}

/** The verification level a node carries (D0016); agent work without one is unverified. */
function verificationOf(n: Obj): string {
  const p = isObj(n.prov) ? n.prov : isObj(n.provenance) ? n.provenance : {};
  const v = p.verification ?? n.verification;
  return str(v) ?? (isObj(v) ? str(v.level) : undefined) ?? "unverified";
}

const SKIP_FIELDS = new Set(["id", "kind", "about", "text", "prov", "provenance", "title", "status_history", "schemaVersion"]);

function knowledge(rows: Obj[], o: JsonlPreviewOptions): string[] {
  const out: string[] = [];
  type Subject = { key: string; alias: string; subject?: string; nodes: Obj[] };
  const subjects = new Map<string, Subject>();
  const groups: Obj[] = [];
  for (const n of rows) {
    if (n.kind === "group") {
      groups.push(n);
      continue;
    }
    const about = Array.isArray(n.about) ? n.about.filter(isObj) : [];
    const first = about[0];
    const alias = str(first?.alias) ?? str(first?.subject) ?? "(about nothing in particular)";
    const key = str(first?.subject) ?? alias;
    const s = subjects.get(key) ?? { key, alias, ...(str(first?.subject) ? { subject: str(first?.subject)! } : {}), nodes: [] };
    s.nodes.push(n);
    subjects.set(key, s);
  }
  const head = (alias: string, subject?: string) => {
    const link = subject ? o.subjectLink?.(subject, alias) : undefined;
    return link ? `[${inline(alias)}](${link})` : inline(alias);
  };
  const node = (n: Obj) => {
    const others = (Array.isArray(n.about) ? n.about.filter(isObj) : []).slice(1).map((a) => str(a.alias) ?? str(a.subject)).filter(Boolean);
    out.push(`- **${inline(str(n.kind) ?? "node")}**${str(n.title) ? ` ${inline(str(n.title)!)}:` : ":"} ${inline(str(n.text) ?? "")}`);
    for (const [k, v] of Object.entries(n)) {
      if (SKIP_FIELDS.has(k) || v === undefined || v === null || v === "") continue;
      out.push(`  - ${k}: ${cell(v)}`);
    }
    if (others.length && n.kind !== "group") out.push(`  - also about: ${others.map((x) => inline(x!)).join(", ")}`);
    const p = isObj(n.prov) ? n.prov : isObj(n.provenance) ? n.provenance : {};
    const who = whoOf(p.by, p) ?? "unknown";
    const when = day(str(p.at) ?? str(p.date));
    out.push(`  - *${[who, when, verificationOf(n), str(p.why) ? `why: ${inline(str(p.why)!)}` : undefined].filter(Boolean).join(" · ")}*`);
  };
  const order = [...subjects.values()].sort((a, b) => a.alias.localeCompare(b.alias, undefined, { numeric: true }));
  out.push(`${rows.length} node${rows.length === 1 ? "" : "s"} about ${order.length} subject${order.length === 1 ? "" : "s"}${groups.length ? ` and ${groups.length} group${groups.length === 1 ? "" : "s"}` : ""}.`, "");
  if (groups.length) {
    out.push("## Groups", "");
    for (const g of groups) {
      const members = (Array.isArray(g.about) ? g.about.filter(isObj) : []).map((a) => head(str(a.alias) ?? str(a.subject) ?? "?", str(a.subject)));
      out.push(`### ${inline(str(g.title) ?? "group")}`, "");
      if (members.length) out.push(`Members: ${members.join(", ")}`, "");
      node(g);
      out.push("");
    }
  }
  for (const s of order) {
    out.push(`## ${head(s.alias, s.subject)}`, "");
    for (const n of s.nodes) node(n);
    out.push("");
  }
  return out;
}

function history(rows: Obj[]): string[] {
  const out: string[] = [];
  const sorted = [...rows].sort((a, b) => (str(b.at) ?? "").localeCompare(str(a.at) ?? ""));
  out.push(`${rows.length} entr${rows.length === 1 ? "y" : "ies"}, newest first.`, "");
  let lastDay = "";
  for (const e of sorted) {
    const at = str(e.at) ?? "";
    const d = at.slice(0, 10);
    if (d !== lastDay) {
      out.push(`## ${d || "(no date)"}`, "");
      lastDay = d;
    }
    const who = whoOf(e.by) ?? "unknown";
    const changes = Array.isArray(e.changes) ? e.changes.filter(isObj) : [];
    // Repeated identical changes in one entry ("drew ink on screen" ×12) read as one line with a count.
    const lines = new Map<string, number>();
    for (const c of changes) {
      const t = `${inline(str(c.text) ?? cell(c))}${str(c.why) && c.why !== c.text ? ` (why: ${inline(str(c.why)!)})` : ""}`;
      lines.set(t, (lines.get(t) ?? 0) + 1);
    }
    const why = str(e.why);
    out.push(`- **${at.slice(11, 16) || "?"}** ${inline(who)}${why ? `, why: ${inline(why)}` : ""}`);
    for (const [t, k] of lines) out.push(`  - ${t}${k > 1 ? ` ×${k}` : ""}`);
    if (!changes.length && str(e.text)) out.push(`  - ${inline(str(e.text)!)}`);
  }
  return out;
}

function table(rows: Obj[]): string[] {
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k) && cols.length < 12) cols.push(k);
  if (!cols.length) return ["(no rows)"];
  return [
    `${rows.length} row${rows.length === 1 ? "" : "s"}.`,
    "",
    `| ${cols.map(inline).join(" | ")} |`,
    `| ${cols.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${cols.map((c) => cell(r[c])).join(" | ")} |`),
  ];
}

/** The file as Markdown: a title, what it is, and its rows by kind. */
export function jsonlToMarkdown(path: string, text: string, o: JsonlPreviewOptions = {}): string {
  const max = o.max ?? 2000;
  const { header, rows, bad, more } = parseJsonl(text, max);
  const kind = jsonlPreviewKind(path, header, rows);
  const name = path.split("/").pop() ?? path;
  const what = kind === "knowledge" ? "Knowledge, by subject" : kind === "history" ? "History, as a timeline" : `${str(header?.kind) ? `${str(header!.kind)}: ` : ""}one row per line`;
  const out = [`# ${inline(name)}`, "", `*${what}. A preview made from the file, never saved; Source shows its lines.${header ? ` Format: ${cell(header.kind)} ${cell(header.schemaVersion)}.` : ""}*`, ""];
  out.push(...(kind === "knowledge" ? knowledge(rows, o) : kind === "history" ? history(rows) : table(rows)));
  if (more) out.push("", `*… and ${more} more line${more === 1 ? "" : "s"}, not shown (see Source).*`);
  if (bad.length) out.push("", `*${bad.length} line${bad.length === 1 ? "" : "s"} not JSON: ${bad.slice(0, 5).map((b) => b.line).join(", ")}${bad.length > 5 ? " …" : ""}.*`);
  return `${out.join("\n")}\n`;
}

export const isJsonlFile = (path: string) => /\.jsonl$/i.test(path);
