/**
 * Per-file extraction: what nodes a file holds, what they say they're about,
 * what they link to, and their word-like tokens (for mentions). Pure: one
 * file's text in, one FileRecord out, so it can be cached by stamp (D0108 §5).
 *
 * Recognised fields (front matter in Markdown, root object in JSON):
 *   id, kind, title (or name), about, is, aliases, links (or link), generated
 * Everything else is left alone. A file without an `id` still becomes a node
 * with the implicit id `path:<path>`, so a folder that has never seen Zhinü
 * can be audited as it is.
 */
import { decodeView3d, isView3dFile } from "./view-3d.ts";
import { KNOWLEDGE_PATH_RE } from "./knowledge-files.ts";
import { parse as parseYaml } from "yaml";
import type { AboutRef, FileEntry, FileRecord, Finding, KbNode, Quote, RawLink } from "./types.ts";
import { absolutePathsIn, basename, dirname, hashText, joinPath, tokenize } from "./util.ts";

export const implicitId = (path: string) => `path:${path}`;

const SUBJECT = /^([a-z][a-z0-9_-]*):(.+)$/;
/** URL schemes that are external links, not subjects. */
const EXTERNAL = /^(https?|ftp|mailto|tel|file|data|javascript|ssh|git|zotero|onenote|vscode):/i;
const RESERVED_ABOUT = new Set(["alias", "aliases", "rev", "note", "hint", "path", "text", "title", "context"]);
const STRUCTURAL_KEYS = new Set(["id", "uuid", "about", "is", "links", "link", "aliases"]);

export function fileType(path: string, sidecarFor: string | undefined): FileRecord["type"] {
  if (sidecarFor) return "sidecar";
  const lower = path.toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson")) return "jsonl";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".txt")) return "text";
  return "other";
}

export function isReadme(path: string): boolean {
  return /^readme(\.(md|markdown|txt))?$/i.test(basename(path));
}

export function folderSubject(dir: string): string {
  return `folder:${dir || "."}`;
}

// ---------------------------------------------------------------- fields

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined;
}

/**
 * One spelling per subject: `item:<id>` (Niulang's word before D0467) is read as `cell:<id>`, so knowledge
 * written before the rename still finds its cell. Applied wherever a subject is read (about, is, links, queries).
 */
export function canonSubject(s: string): string {
  return s.startsWith("item:") ? `cell:${s.slice(5)}` : s;
}

function isSubjectString(s: string): boolean {
  return SUBJECT.test(s) && !EXTERNAL.test(s) && !s.startsWith("path:");
}

export function normAbout(v: unknown): AboutRef[] {
  if (v == null) return [];
  if (Array.isArray(v)) return v.flatMap(normAbout);
  const s = str(v);
  if (s !== undefined) return [isSubjectString(s) ? { subject: canonSubject(s) } : { ref: s }];
  if (typeof v !== "object") return [];
  const o = v as Record<string, unknown>;
  const alias = str(o.alias), rev = str(o.rev);
  const extra = { ...(alias ? { alias } : {}), ...(rev ? { rev } : {}), ...(o.context === true ? { context: true } : {}) };
  const ref = str(o.id) ?? str(o.ref);
  if (ref) return [{ ref, ...extra }];
  // `{ subject: "part:…", alias }`: the knowledge node shape (e19, Qixi Q0012), also Niulang's intent.
  const subj = str(o.subject);
  if (subj !== undefined) return isSubjectString(subj) ? [{ subject: canonSubject(subj), ...extra }] : [{ ref: subj, ...extra }];
  const out: AboutRef[] = [];
  for (const [k, val] of Object.entries(o)) {
    if (RESERVED_ABOUT.has(k)) continue;
    const sv = str(val);
    if (sv) out.push({ subject: canonSubject(`${k}:${sv}`), ...extra });
  }
  return out;
}

function normIs(v: unknown): string[] {
  return normAbout(v).flatMap((a) => (a.subject ? [a.subject] : []));
}

function normAliases(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(normAliases);
  const s = str(v);
  return s ? [s] : [];
}

/**
 * A link target as written ("../x.md#net:3f2a(VIN)", "#unit:0042") → RawLink
 * fields, resolved against the file's folder. Returns null for external URLs
 * and plain heading anchors.
 */
export function parseTarget(target: string, fromDir: string): Pick<RawLink, "path" | "subject"> | { outside: string } | null {
  target = target.trim();
  if (!target) return null;
  const hash = target.indexOf("#");
  const pathPart = hash < 0 ? target : target.slice(0, hash);
  const frag = hash < 0 ? "" : decodeSafe(target.slice(hash + 1));
  if (EXTERNAL.test(pathPart) || (!pathPart && !frag)) return null;
  const m = SUBJECT.exec(frag);
  const subject = m && !EXTERNAL.test(frag) ? canonSubject(`${m[1]}:${m[2]!.replace(/\(.*\)$/, "")}`) : undefined;
  if (!pathPart) return subject ? { subject } : null;
  const path = joinPath(fromDir, decodeSafe(pathPart));
  if (path === null) return { outside: pathPart };
  return { path: path.replace(/\/$/, ""), ...(subject ? { subject } : {}) };
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function normLinks(v: unknown, fromDir: string, problems: Finding[], path: string): RawLink[] {
  if (v == null) return [];
  const list = Array.isArray(v) ? v : [v];
  const out: RawLink[] = [];
  for (const item of list) {
    const s = str(item);
    if (s !== undefined) {
      out.push(isSubjectString(s) ? { rel: "links-to", subject: canonSubject(s) } : { rel: "links-to", to: s });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const rel = str(o.rel) ?? "links-to";
    const to = str(o.to) ?? str(o.id);
    const hint = str(o.hint) ?? str(o.path);
    const text = str(o.text);
    const link: RawLink = { rel, ...(text ? { text } : {}) };
    if (to) {
      if (isSubjectString(to)) link.subject = canonSubject(to);
      else link.to = to;
    }
    if (hint) {
      const t = parseTarget(hint, fromDir);
      if (t && "outside" in t) problems.push({ severity: "error", code: "broken-link", path, message: `link hint "${hint}" points outside the knowledge base` });
      else if (t) Object.assign(link, t.path !== undefined ? { path: t.path, raw: hint } : {}, t.subject && !link.subject ? { subject: t.subject } : {});
    }
    if (link.to || link.path || link.subject) out.push(link);
  }
  return out;
}


/** claims, quotes, supersedes and provenance: the fields the ownership checks read (D0108 §6). */
function extras(o: Record<string, unknown>): Pick<KbNode, "claims" | "quotes" | "supersedes" | "provenance"> {
  const out: Pick<KbNode, "claims" | "quotes" | "supersedes" | "provenance"> = {};
  if (o.claims && typeof o.claims === "object" && !Array.isArray(o.claims)) out.claims = o.claims as Record<string, unknown>;
  const quotes = (Array.isArray(o.quotes) ? o.quotes : o.quotes ? [o.quotes] : []).flatMap((q): Quote[] => {
    const s = str(q);
    if (s) return [{ from: s }];
    if (!q || typeof q !== "object") return [];
    const r = q as Record<string, unknown>;
    const from = str(r.from) ?? str(r.id);
    if (!from) return [];
    const hash = str(r.hash), field = str(r.field);
    return [{ from, ...(hash ? { hash } : {}), ...(field ? { field } : {}) }];
  });
  if (quotes.length) out.quotes = quotes;
  const sup = normAliases(o.supersedes);
  if (sup.length) out.supersedes = sup;
  // `provenance` (D0016's files) or `prov` (on the line, Q0011 / e16's shape: by, at, origin when it differs, ver).
  const p = o.provenance ?? o.prov;
  if (p && typeof p === "object" && !Array.isArray(p)) {
    const r = p as Record<string, unknown>;
    const v = r.verification ?? r.ver;
    const by = str(r.by) ?? str(r.decided_by) ?? str(r.proposed_by);
    const date = str(r.date) ?? str(r.at);
    const origin = str(r.origin) ?? (o.prov ? (r.agent ? "ai" : "human") : undefined);
    const verification = str(v) ?? (v && typeof v === "object" ? str((v as Record<string, unknown>).level) : undefined);
    out.provenance = { ...(by ? { by } : {}), ...(date ? { date } : {}), ...(origin ? { origin } : {}), ...(verification ? { verification } : {}) };
  }
  return out;
}

// ---------------------------------------------------------------- markdown

const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

/** Text with fenced code blocks and inline code removed (links inside code aren't links). */
function withoutCode(md: string): string {
  return md.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "").replace(/`[^`\n]*`/g, "");
}

function markdownLinks(body: string, fromDir: string, problems: Finding[], path: string): RawLink[] {
  const text = withoutCode(body);
  const out: RawLink[] = [];
  const add = (rel: string, target: string, title: string | undefined, label: string | undefined) => {
    const t = parseTarget(target, fromDir);
    if (!t) return;
    if ("outside" in t) {
      problems.push({ severity: "error", code: "broken-link", path, message: `link "${target}" points outside the knowledge base` });
      return;
    }
    out.push({ rel, ...t, ...(title ? { to: title } : {}), ...(label ? { text: label } : {}), ...(t.path !== undefined ? { raw: target } : {}) });
  };
  // Inline links and images: [text](target "title")
  for (const m of text.matchAll(/(!?)\[((?:[^\][]|\[[^\]]*\])*)\]\(\s*(?:<([^>\n]+)>|((?:[^()\s<>]|\([^()\s]*\))+))(?:\s+["']([^"']*)["'])?\s*\)/g)) {
    add(m[1] ? "embeds" : "links-to", (m[3] ?? m[4])!, m[5], m[2]);
  }
  // Reference definitions: [label]: target "title"
  for (const m of text.matchAll(/^[ \t]{0,3}\[([^\]]+)\]:[ \t]*<?(\S+?)>?(?:[ \t]+["'(]([^"')]*)["')])?[ \t]*$/gm)) {
    add("links-to", m[2]!, m[3], m[1]);
  }
  // Wikilinks: [[name]], [[name|text]], [[name#heading]]
  for (const m of text.matchAll(/\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]*))?\]\]/g)) {
    out.push({ rel: "wikilink", name: m[1]!.trim(), ...(m[2] ? { text: m[2].trim() } : {}) });
  }
  return out;
}

/** Body text for tokens: link targets removed (the link itself is recorded as a link). */
function proseForTokens(body: string): string {
  return body.replace(/\]\([^)]*\)/g, "] ").replace(/^[ \t]{0,3}\[[^\]]+\]:.*$/gm, "");
}

function extractMarkdown(entry: FileEntry, text: string): Pick<FileRecord, "nodes" | "tokens" | "problems"> {
  const problems: Finding[] = [];
  const path = entry.path, dir = dirname(path);
  let fm: Record<string, unknown> = {};
  let body = text;
  const m = FRONT_MATTER.exec(text);
  if (m) {
    body = text.slice(m[0].length);
    try {
      const parsed = parseYaml(m[1]!);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) fm = parsed as Record<string, unknown>;
    } catch (e) {
      problems.push({ severity: "error", code: "invalid-front-matter", path, message: `front matter isn't valid YAML: ${(e as Error).message.split("\n")[0]}` });
    }
  }
  problems.push(...machinePaths(path, fm));
  const explicit = str(fm.id);
  const heading = /^#[ \t]+(.+?)[ \t#]*$/m.exec(withoutCode(body))?.[1];
  const readme = isReadme(path);
  const node: KbNode = {
    id: explicit ?? implicitId(path),
    explicitId: !!explicit,
    path,
    kind: str(fm.kind) ?? (readme ? "readme" : "document"),
    ...((str(fm.title) ?? heading) ? { title: (str(fm.title) ?? heading)! } : {}),
    about: normAbout(fm.about),
    is: [...normIs(fm.is), ...(readme ? [folderSubject(dir)] : [])],
    aliases: normAliases(fm.aliases),
    links: [...normLinks(fm.links ?? fm.link, dir, problems, path), ...markdownLinks(body, dir, problems, path)],
    ...(fm.generated === true ? { generated: true } : {}),
    ...extras(fm),
    hash: hashText(text),
  };
  const tokens = new Set<string>();
  tokenize(proseForTokens(body), tokens);
  return { nodes: [node], tokens: { [node.id]: [...tokens] }, problems };
}

// ---------------------------------------------------------------- json

function stringsIn(v: unknown, into: Set<string>, depth = 0): void {
  if (depth > 12) return;
  if (typeof v === "string") tokenize(v, into);
  else if (Array.isArray(v)) for (const x of v) stringsIn(x, into, depth + 1);
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) if (!STRUCTURAL_KEYS.has(k)) stringsIn(x, into, depth + 1);
  }
}

/**
 * A knowledge node's title when the line has none (Qixi Q0013, no stored copies): its subjects' aliases and its text,
 * "Cube 10 mm, Cube 20 mm: top to bottom red, green, blue, white" (as Niulang's `intent.add` used to store it).
 */
export function titleFromAbout(about: readonly AboutRef[], text: string | undefined, max = 80): string | undefined {
  if (!text) return undefined;
  const names = [...new Set(about.filter((a) => !a.context).map((a) => a.alias).filter((x): x is string => !!x))];
  const t = names.length ? `${names.join(", ")}: ${text}` : text;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function nodeFromObject(o: Record<string, unknown>, base: { id: string; explicitId: boolean; path: string; kind: string; pointer?: string; parent?: string; sidecar?: string }, dir: string, problems: Finding[], errPath: string): KbNode {
  const about = normAbout(o.about);
  // Only a knowledge.jsonl line is titled from its aliases (Q0013: those leave out a title that would repeat them); other
  // files' entries (an old facts.json, a log line) are shown by id as before.
  const title = str(o.title) ?? str(o.name) ?? (base.pointer !== undefined && KNOWLEDGE_PATH_RE.test(base.path) ? titleFromAbout(about, str(o.text)) : undefined);
  const words = str(o.words);
  return {
    ...base,
    kind: str(o.kind) ?? str(o.type) ?? base.kind,
    ...(title ? { title } : {}),
    ...(words ? { said: hashText(words) } : {}),
    about,
    is: normIs(o.is),
    aliases: normAliases(o.aliases),
    links: normLinks(o.links ?? o.link, dir, problems, errPath),
    ...(o.generated === true ? { generated: true } : {}),
    ...extras(o),
    hash: hashText(JSON.stringify(o)),
  };
}

const entryId = (o: Record<string, unknown>) => str(o.id) ?? str(o.uuid);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * No machine paths in shared files (Qixi Q0005, batch 27 e8): a path on this computer (`/usr/…`, `C:\…`, `~/…`) goes in
 * `_kb/local/` keyed by the cell. Personal and rebuilt files (`chat/`, `_kb/local/`, `derived/`, sim run folders)
 * aren't shared, so they aren't checked. One finding per file (the first few paths named).
 */
/**
 * Links to a cell by folder (Qixi Q0007, batch 27 e10): a system block's `Zhinu_Item` (D0114) naming
 * `projects/<p>/<cell>/…` instead of the cell's id. It still resolves (the old path is followed), but moving the cell
 * to another project would rewrite the path; by id it needs nothing. One finding per file.
 */
function pathLinks(path: string, data: unknown): Finding[] {
  if (!/(^|\/)sheets\/[^/]+\.json$/.test(path)) return [];
  const found: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 8 || found.length > 5) return;
    if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (isObj(v)) {
      const item = v["Zhinu_Item"];
      if (typeof item === "string" && item.includes("/")) found.push(item);
      for (const x of Object.values(v)) if (typeof x === "object") walk(x, depth + 1);
    }
  };
  walk(data, 0);
  if (!found.length) return [];
  return [{ severity: "warn", code: "path-link", path, message: `a block links its cell by folder (${[...new Set(found)].slice(0, 3).join(", ")}); link by the cell's id so moving it between projects needs nothing (Qixi Q0007)` }];
}

function machinePaths(path: string, data: unknown, where = ""): Finding[] {
  if (/^(chat|_kb\/local)\//.test(path) || /(^|\/)(derived|runs)\//.test(path)) return [];
  const found = absolutePathsIn(data);
  if (!found.length) return [];
  const shown = found.slice(0, 3).map((f) => `${f.at || "(value)"} = ${f.path}`).join("; ");
  return [{ severity: "warn", code: "absolute-path", path, message: `a path on this computer in a shared file${where}: ${shown}${found.length > 3 ? ` and ${found.length - 3} more` : ""}; keep it in _kb/local/ (Qixi Q0005)` }];
}

function extractJson(entry: FileEntry, text: string, sidecarFor: string | undefined): Pick<FileRecord, "nodes" | "tokens" | "problems"> {
  const problems: Finding[] = [];
  const path = entry.path;
  const nodePath = sidecarFor ?? path;
  const dir = dirname(path);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    problems.push({ severity: "error", code: "invalid-json", path, message: `not valid JSON: ${(e as Error).message}` });
    const id = implicitId(nodePath);
    return { nodes: [{ id, explicitId: false, path: nodePath, kind: sidecarFor ? "file" : "data", about: [], is: [], aliases: [], links: [], ...(sidecarFor ? { sidecar: path } : {}) }], tokens: {}, problems };
  }
  problems.push(...machinePaths(path, data));
  problems.push(...pathLinks(path, data));
  if (TECHNOLOGY_COPY.test(path)) return { nodes: [{ id: implicitId(nodePath), explicitId: false, path: nodePath, kind: "data", about: [], is: [], aliases: [], links: [] }], tokens: {}, problems };
  const root = isObj(data) ? data : {};
  // Kept copies and files whose ids are their own (batch 32 g7): one node by path, its strings only for search.
  if (KEPT_COPY.test(path) || FILE_LOCAL_IDS.test(path)) {
    const id = implicitId(nodePath);
    const t = new Set<string>();
    stringsIn(root, t);
    return { nodes: [{ id, explicitId: false, path: nodePath, kind: "data", about: [], is: [], aliases: [], links: [] }], tokens: { [id]: [...t] }, problems };
  }
  const explicit = isObj(data) ? entryId(root) : undefined;
  const fileId = explicit ?? implicitId(nodePath);
  const fileNode = nodeFromObject(root, { id: fileId, explicitId: !!explicit, path: nodePath, kind: sidecarFor ? "file" : "data", ...(sidecarFor ? { sidecar: path } : {}) }, dir, problems, path);
  const nodes: KbNode[] = [fileNode];
  const tokens: Record<string, string[]> = {};
  const fileTokens = new Set<string>();

  // A file with its own id is one node (ids inside it are references). A
  // collection file (no root id) holds entries: root array items, root map
  // values, or items of root arrays, that carry an `id` (or `uuid`).
  if (!explicit && !sidecarFor) {
    const candidates: [string, unknown][] = Array.isArray(data)
      ? data.map((x, i) => [`/${i}`, x])
      : Object.entries(root).flatMap(([k, v]): [string, unknown][] =>
          Array.isArray(v) ? v.map((x, i) => [`/${k}/${i}`, x]) : [[`/${k}`, v]]);
    for (const [pointer, v] of candidates) {
      if (!isObj(v) || !entryId(v)) continue;
      const n = nodeFromObject(v, { id: entryId(v)!, explicitId: true, path, kind: "entry", pointer, parent: fileId }, dir, problems, path);
      nodes.push(n);
      const t = new Set<string>();
      stringsIn(v, t);
      tokens[n.id] = [...t];
    }
    const covered = new Set(nodes.slice(1).map((n) => n.pointer));
    if (Array.isArray(data)) data.forEach((x, i) => { if (!covered.has(`/${i}`)) stringsIn(x, fileTokens); });
    else for (const [k, v] of Object.entries(root)) {
      if (STRUCTURAL_KEYS.has(k) || covered.has(`/${k}`)) continue;
      if (Array.isArray(v)) v.forEach((x, i) => { if (!covered.has(`/${k}/${i}`)) stringsIn(x, fileTokens); });
      else stringsIn(v, fileTokens);
    }
  } else stringsIn(root, fileTokens);
  tokens[fileId] = [...fileTokens];
  return { nodes, tokens, problems };
}

/**
 * A view's history months (Q0011; the layout's e17 / D0483, the schematic's e16 / D0482): a line's `kind` is the event
 * ("kept", "edit"), not a knowledge kind, so the file is one node. A view's own object file: `VIEW_JSONL_FILES` below.
 */
// A knowledge folder's history too (Qixi Q0042): its lines are changes to records (with the record as it became), not nodes.
const VIEW_OBJECT_FILE = /(^|\/)(views\/[^/]+|knowledge)\/history\/\d{4}-\d{2}\.jsonl$/;
/** A layout view's own copy of its technology (D0449, e17): a copy of `technologies/<id>/technology.json`, not a node of that id. */
const TECHNOLOGY_COPY = /(^|\/)views\/layout\/technology\.json$/;
/**
 * A format-1 simulation run kept beside its point by the kbSchemaVersion 8 migration (Q0016, batch 31 M): a copy of the
 * run whose `run.json` now carries the same uuid, not a second node of that id (batch 32 g7).
 */
const KEPT_COPY = /(^|\/)views\/simulation\/.+\/run-v1\.json$/;
/**
 * Files whose ids only mean something inside the file (batch 32 g7): a plot view's strip ids (`s1`, `s2`) are its own,
 * like a view's drawing objects (`VIEW_JSONL_FILES`), so two plot views both having `s1` isn't a duplicate.
 */
const FILE_LOCAL_IDS = /(^|\/)plot-view\.json$|\.view\.json$/;

/**
 * Whether a path is a plot view (D0123): `plot-view.json` beside a run's `out.raw`, else `<file>.view.json` beside any
 * other plot file. `plotViewPathFor` (@zhinu/core plot-raw.ts) names them; its test checks every name it makes passes
 * this, so the knowledge base engine keeps treating their strip ids as the file's own (batch 32 review fix).
 */
export function isPlotViewPath(path: string): boolean {
  return FILE_LOCAL_IDS.test(path);
}

/**
 * A view's own file (Q0011: `schematic.jsonl` e16 / D0482, `layout.jsonl`, `3d.jsonl`, `assembly.jsonl`): its lines are
 * drawing objects (parts, wires, shapes, features), not knowledge, so the file is one node (kind "view") and its lines
 * only feed search; a knowledge base of big boards would otherwise hold a node per wire, and ids a view shares with
 * the knowledge about it (a fact's provenance line) would be reported as duplicates.
 */
/**
 * Knowledge kinds whose ids are fixed per cell (one release-rules node, one fault-note per FMEA row id, one export-notes
 * pick per export target: `export-notes-kicad`, Qixi Q0026, batch 33 trial fix).
 */
export const FILE_SCOPED_KINDS = new Set(["release-rules", "fault-note", "failure-mode", "answer-template", "answer-override", "export-notes"]);

export const VIEW_JSONL_FILES = new Set(["schematic.jsonl", "layout.jsonl"]);
/**
 * A datasheet as records (Qixi Q0036, kbSchemaVersion 18): `<cell>/views/datasheet/datasheet.jsonl`, or a reading with no
 * cell yet in `common/datasheets/<slug>/`. Its record ids (`ordering`, `variants`, `f1`, a claim's quantity) are the
 * file's own and repeat in every datasheet by design, and a later record with the same id in the file replaces the
 * earlier one (packages/kb/src/datasheet-records.ts). So they are indexed as `<id>@<path>`, the last line of an id wins,
 * and two datasheets never share an id (batch 37 fixK: the `ordering` record of every migrated family was reported as
 * a duplicate id). Nothing looks these nodes up by bare id: the datasheet tools read the file itself.
 */
const DATASHEET_RECORDS = /(^|\/)datasheet\.jsonl$/;
// Not `3d.jsonl` / `assembly.jsonl` (e18, Niulang 0226): their lines are named references, features, sketches and mates,
// which knowledge, interfaces and mates point at by id (Niulang D0003, Zhinü D0109 §4: anchors are nodes), as they were
// in the map files they replace; a part has tens of them, not a board's thousands of wires.

function extractJsonl(entry: FileEntry, text: string): Pick<FileRecord, "nodes" | "tokens" | "problems"> {
  const problems: Finding[] = [];
  const path = entry.path, dir = dirname(path);
  if (VIEW_OBJECT_FILE.test(path)) return { nodes: [{ id: implicitId(path), explicitId: false, path, kind: "data", about: [], is: [], aliases: [], links: [] }], tokens: {}, problems };
  const fileId = implicitId(path);
  // The 3D and assembly views' files (e18, Niulang 0226): their nodes as the codec reads them, the header's body
  // trees and parameters too, provenance from `prov` (review: the dup check and the index see them all).
  if (isView3dFile(path)) {
    let decoded: ReturnType<typeof decodeView3d> | undefined;
    try {
      decoded = decodeView3d(path, text);
    } catch (e) {
      problems.push({ severity: "error", code: "invalid-json", path, message: `${path} can't be read: ${(e as Error).message}` });
    }
    if (decoded) {
      const nodes: KbNode[] = [{ id: fileId, explicitId: false, path, kind: "log", about: [], is: [], aliases: [], links: [] }];
      const tokens: Record<string, string[]> = {};
      const lineOf = new Map<string, number>();
      text.split("\n").forEach((l, i) => {
        const m = /^\{"id":("(?:[^"\\]|\\.)*")/.exec(l);
        if (m) lineOf.set(JSON.parse(m[1]!) as string, i + 1);
      });
      for (const v of Object.values(decoded.nodes)) {
        const n = nodeFromObject(v, { id: v.id, explicitId: true, path, kind: "entry", pointer: `L${lineOf.get(v.id) ?? 1}`, parent: fileId }, dir, problems, path);
        nodes.push(n);
        const t = new Set<string>();
        stringsIn(v, t);
        tokens[n.id] = [...t];
      }
      tokens[fileId] = [];
      problems.push(...machinePaths(path, decoded.nodes, ""));
      return { nodes, tokens, problems };
    }
  }
  const view = VIEW_JSONL_FILES.has(path.split("/").pop() ?? "");
  const datasheet = DATASHEET_RECORDS.test(path);
  const nodes: KbNode[] = [{ id: fileId, explicitId: false, path, kind: view ? "view" : "log", about: [], is: [], aliases: [], links: [] }];
  const tokens: Record<string, string[]> = {};
  const fileTokens = new Set<string>();
  text.split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch (e) {
      problems.push({ severity: "error", code: "invalid-json", path, message: `line ${i + 1} isn't valid JSON: ${(e as Error).message}` });
      return;
    }
    if (i < 2000 && !problems.some((p) => p.code === "absolute-path")) problems.push(...machinePaths(path, v, ` (line ${i + 1})`));
    if (isObj(v) && entryId(v) && !view) {
      // A cell's own fixed ids in its knowledge.jsonl (Qixi Q0012: its release rules, a fault-note per FMEA row, an export's pick of notes (Q0026), whose
      // row ids repeat in every cell) are that file's: indexed as `<id>@<path>`, so two cells don't share an id.
      const scoped = datasheet || KNOWLEDGE_PATH_RE.test(path) && typeof v.kind === "string" && FILE_SCOPED_KINDS.has(v.kind);
      const n = nodeFromObject(v, { id: scoped ? `${entryId(v)!}@${path}` : entryId(v)!, explicitId: true, path, kind: "entry", pointer: `L${i + 1}`, parent: fileId }, dir, problems, path);
      // A datasheet's later record of an id replaces the earlier one (its own grammar), so it isn't a duplicate.
      const earlier = datasheet ? nodes.findIndex((m) => m.id === n.id) : -1;
      if (earlier >= 0) {
        delete tokens[n.id];
        nodes.splice(earlier, 1);
      }
      nodes.push(n);
      const t = new Set<string>();
      stringsIn(v, t);
      tokens[n.id] = [...t];
    } else stringsIn(v, fileTokens);
  });
  tokens[fileId] = [...fileTokens];
  return { nodes, tokens, problems };
}

// ---------------------------------------------------------------- entry point

/** A file in a `derived/` folder (any level): rebuildable, git-ignored, not knowledge. */
export const isDerivedPath = (path: string) => path.split("/").slice(0, -1).includes("derived");

/**
 * Extract one file. `text` is undefined for files that aren't read (binary,
 * too large). `sidecarFor` is set when this JSON file describes another file
 * (`capture.csv.json` next to `capture.csv`); `hasSidecar` when this file is
 * described by one (its node then comes from the sidecar).
 */
export function extractFile(entry: FileEntry, text: string | undefined, opts: { sidecarFor?: string; hasSidecar?: boolean } = {}): FileRecord {
  const type = fileType(entry.path, opts.sidecarFor);
  const base = { path: entry.path, stamp: entry.stamp, size: entry.size, ...(entry.mtime !== undefined ? { mtime: entry.mtime } : {}), type };
  if (text === undefined) {
    const nodes: KbNode[] = opts.hasSidecar ? [] : [{ id: implicitId(entry.path), explicitId: false, path: entry.path, kind: "file", about: [], is: [], aliases: [], links: [] }];
    return { ...base, nodes, tokens: {}, problems: [] };
  }
  const hash = hashText(text);
  let part: Pick<FileRecord, "nodes" | "tokens" | "problems">;
  // Rebuilt by tools (Qixi Q0008; Q0012: generated is derived, judgement is knowledge): the FMEA rows, the enriched
  // netlist, fault decks, STEP builds. One node for the file (links to it still work), no entries: their ids aren't
  // knowledge (the fault rows copied between cells were most of the duplicate ids, e19).
  if (isDerivedPath(entry.path)) {
    const id = implicitId(entry.path);
    part = { nodes: opts.hasSidecar ? [] : [{ id, explicitId: false, path: entry.path, kind: "derived", about: [], is: [], aliases: [], links: [], generated: true }], tokens: {}, problems: [] };
  } else if (type === "markdown") part = extractMarkdown(entry, text);
  else if (type === "json" || type === "sidecar") part = extractJson(entry, text, opts.sidecarFor);
  else if (type === "jsonl") part = extractJsonl(entry, text);
  else {
    const t = new Set<string>();
    tokenize(text, t);
    const id = implicitId(entry.path);
    part = { nodes: opts.hasSidecar ? [] : [{ id, explicitId: false, path: entry.path, kind: "text", about: [], is: [], aliases: [], links: [] }], tokens: { [id]: [...t] }, problems: [] };
  }
  return { ...base, hash, ...part };
}
