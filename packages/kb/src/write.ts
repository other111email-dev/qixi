/**
 * Writing through the engine (D0108 §6). The engine works out the new text of
 * one file for one node; the host then checks the tree as it would be after
 * the write, and in warn mode writes and reports, in block mode refuses when
 * the write brings new problems. Some writes are always refused because they
 * would corrupt the knowledge base, whatever the mode: an id already used
 * elsewhere, a path outside the knowledge base or in its generated index,
 * changing a log line (logs are append-only), a file type that can't hold a
 * node.
 *
 * Every write stamps provenance (D0016): who, when, origin, and verification
 * reset to unverified (a changed item is no longer what anyone verified).
 */
import { FRONT_MATTER } from "./front-matter.ts";
import { stringify as stringifyYaml, parse as parseYaml } from "yaml";
import { isIgnored } from "./build.ts";
import { implicitId } from "./extract.ts";
import type { Finding, KbIndex } from "./types.ts";
import { jsonlSpecFor, readJsonl, writeJsonl, type JsonlDoc, type JsonlObject } from "./jsonl.ts";
import { decodeView3d, encodeView3d, isView3dFile } from "./view-3d.ts";

/** The `.jsonl` object files a generic write may change by id (see planWrite). */
const WRITABLE_OBJECT_FILES = new Set(["3d.jsonl", "assembly.jsonl", "knowledge.jsonl", "vocabulary.jsonl"]);
/** View files only their app's commands change (Zhinü D0004): a node write is refused, never appended. */
const SESSION_VIEW_FILES = new Set(["schematic.jsonl", "layout.jsonl"]);
import { joinPath, own } from "./util.ts";
import { KNOWLEDGE_FILE, KNOWLEDGE_HEADER_KIND, KNOWLEDGE_SCHEMA_VERSION, KNOWLEDGE_SCHEMA_VERSION_UNPLACED, nodeToKnowledgeLine } from "./knowledge.ts";
import { agentKnowledgeRefusal, isKnowledgeFileName, knowledgeFileOf } from "./knowledge-files.ts";

export interface WriteRequest {
  /** File to write, relative to the root. */
  path: string;
  /** The node's fields: id (required), kind, title, about, is, links, claims, quotes, aliases, …, plus any of your own. */
  node: Record<string, unknown>;
  /** Markdown files only: the text below the front matter. */
  body?: string;
}

export interface Writer {
  /** "human" or "agent" (D0016). */
  kind: "human" | "agent";
  id: string;
  model?: string;
  provider?: string;
  onBehalfOf?: string;
}

export type WritePlan = { ok: true; path: string; id: string; text: string; created: boolean } | { ok: false; reason: string };

const ID = /^[^\s/#"'<>]{1,200}$/;

/** The front matter as it stands in the text, its two lines of dashes with it; "" when there is none. */
export const rawFrontMatter = (text: string): string => FRONT_MATTER.exec(text)?.[0] ?? "";

export function parseFrontMatter(text: string): { fm: Record<string, unknown>; body: string } {
  const m = FRONT_MATTER.exec(text);
  if (!m) return { fm: {}, body: text };
  const v = parseYaml(m[1]!) as unknown;
  return { fm: v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {}, body: text.slice(m[0].length) };
}

/** The node as it will be written: provenance stamped, quotes given their source's current hash. */
export function prepareNode(index: KbIndex, req: WriteRequest, writer: Writer, now: string): Record<string, unknown> {
  const node: Record<string, unknown> = { ...req.node };
  const quotes = Array.isArray(node.quotes) ? node.quotes : node.quotes ? [node.quotes] : [];
  if (quotes.length) {
    node.quotes = quotes.map((q) => {
      const from = typeof q === "string" ? q : (q as Record<string, unknown>)?.from;
      const base: Record<string, unknown> = typeof q === "string" ? { from: q } : { ...(q as Record<string, unknown>) };
      const src = typeof from === "string" ? own(index.nodes, from) : undefined;
      return base.hash === undefined && src?.hash ? { ...base, hash: src.hash } : base;
    });
  }
  node.provenance = {
    origin: writer.kind === "agent" ? "ai" : "human",
    by: writer.id,
    ...(writer.model ? { model: writer.model } : {}),
    ...(writer.provider ? { provider: writer.provider } : {}),
    ...(writer.onBehalfOf ? { on_behalf_of: writer.onBehalfOf } : {}),
    date: now,
    verification: { level: "unverified" },
  };
  return node;
}

/**
 * Work out the file's new text. `current` is the file's text now, or undefined
 * if it doesn't exist.
 */
export function planWrite(index: KbIndex, req: WriteRequest, node: Record<string, unknown>, current: string | undefined): WritePlan {
  const path = joinPath("", req.path.replace(/^\.\//, ""));
  if (path === null || !path || req.path.startsWith("/")) return { ok: false, reason: `"${req.path}" is not a path inside the knowledge base` };
  if (isIgnored(path, index.kb) || path.startsWith("_kb/metrics/")) return { ok: false, reason: `${path} is generated or ignored; it can't be written` };
  const id = typeof node.id === "string" ? node.id : typeof node.id === "number" ? String(node.id) : undefined;
  if (!id || !ID.test(id) || id.startsWith("path:")) return { ok: false, reason: "the node needs an id: no spaces, no / # quotes or < >, not starting with path:" };
  if (typeof node.kind !== "string" || !node.kind) return { ok: false, reason: "the node needs a kind (e.g. fact, unit, capture, note)" };
  const existing = own(index.nodes, id);
  if (existing && existing.path !== path && existing.sidecar !== path) {
    return { ok: false, reason: `id "${id}" is already used in ${existing.path}${existing.pointer ? ` (${existing.pointer})` : ""}; change it there, or pick another id` };
  }
  const lower = path.toLowerCase();

  if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
    let body = req.body;
    if (current !== undefined) {
      const { fm, body: oldBody } = parseFrontMatter(current);
      const oldId = fm.id === undefined ? undefined : String(fm.id);
      if (oldId && oldId !== id) return { ok: false, reason: `${path} is node "${oldId}"; one Markdown file holds one node` };
      body ??= oldBody;
      // A cell's README keeps who made the cell and when beside who wrote it last (Qixi Q0585): undo tells two cells of one name apart by it.
      const had = fm.kind === "cell" || fm.kind === "item" ? (fm.provenance as Record<string, unknown> | undefined) : undefined;
      // `created: {}`: it didn't say. Without that, the first writer after it would pass for its maker. An example's copy also has who added it.
      // A library cell's own record (`createdAt`) is left alone.
      const created = had?.created ?? (had?.date ? { by: had.by, date: had.date, ...(fm.exampleBy ? { exampleBy: fm.exampleBy } : {}) } : {});
      if (fm.kind === "cell" || fm.kind === "item") if ((node.provenance || had) && !had?.createdAt) node = { ...node, provenance: { ...(node.provenance as Record<string, unknown> | undefined), created } };
    }
    const fm = stringifyYaml(node, { lineWidth: 0 }).trimEnd();
    const text = `---\n${fm}\n---\n${body ? (body.startsWith("\n") ? body : `\n${body}`) : ""}${body && !body.endsWith("\n") ? "\n" : ""}`;
    return { ok: true, path, id, text, created: current === undefined };
  }

  // Object files a generic write may change by id (Niulang 0226 review): the 3D and assembly views' files through their
  // codec (a body tree or parameters into the header, `prov` on the line, order keys kept; a tree's build result is
  // derived and not written here) and knowledge.jsonl (e19, F4) by line with `prov`. Not schematic.jsonl / layout.jsonl:
  // a live session holds those and changes them only through its commands (rule 3). Conflict records are the merge
  // driver's, decided only by resolving them. Every other .jsonl is an append-only log.
  const name = path.split("/").pop() ?? "";
  // A knowledge folder's files by kind (Qixi Q0042): a write names the file its kind lives in (knowledgeWritePath).
  const isKnowledge = isKnowledgeFileName(name);
  if (isKnowledge && name !== knowledgeFileOf(String(node.kind)) && name !== KNOWLEDGE_FILE) return { ok: false, reason: `a ${String(node.kind)} record lives in ${knowledgeFileOf(String(node.kind))}, not ${name} (Qixi Q0042)` };
  // An agent's probe, expected reading or experience: the session's rules on this path too (fixK7, Qixi Q0042).
  const origin = (node.provenance as { origin?: unknown } | undefined)?.origin ?? (node.prov as { origin?: unknown; agent?: unknown } | undefined)?.origin;
  if (isKnowledge && (origin === "ai" || (node.prov as { agent?: unknown } | undefined)?.agent !== undefined)) {
    const why = agentKnowledgeRefusal(node);
    if (why) return { ok: false, reason: why };
  }
  if (SESSION_VIEW_FILES.has(name)) return { ok: false, reason: `${path} is a view's own file: change it through the app's or the session's commands, not a node write` };
  if (WRITABLE_OBJECT_FILES.has(name) || isKnowledge) {
    if (node.kind === "conflict") return { ok: false, reason: `${path}: a conflict record is the merge's; resolve it (kb.conflicts.resolve) instead of writing it` };
    if (isView3dFile(name)) {
      let nodes: Record<string, Record<string, unknown>> = {}, extra: Record<string, unknown> = {}, conflicts: JsonlObject[] = [];
      try {
        if (current !== undefined) ({ nodes, extra, conflicts } = decodeView3d(path, current));
      } catch (e) {
        return { ok: false, reason: `${path} can't be read now (${(e as Error).message}); fix it first` };
      }
      if (conflicts.some((c) => c.id === id)) return { ok: false, reason: `"${id}" is a conflict record in ${path}; resolve it instead` };
      const next = { ...nodes, [id]: { ...node, id } };
      return { ok: true, path, id, text: encodeView3d(path, [...Object.values(next), ...conflicts], extra, current).text, created: current === undefined };
    }
    const spec = jsonlSpecFor(path);
    let doc: JsonlDoc;
    try {
      // A new knowledge.jsonl starts with its header line (Q0012; batch 28 e1: `intent.add` wrote files without one).
      doc = current === undefined ? (isKnowledge ? { header: { kind: KNOWLEDGE_HEADER_KIND, schemaVersion: KNOWLEDGE_SCHEMA_VERSION_UNPLACED }, objects: [] } : { objects: [] }) : readJsonl(current, spec);
    } catch (e) {
      return { ok: false, reason: `${path} can't be read now (${(e as Error).message}); fix it first` };
    }
    const at = doc.objects.findIndex((o) => o.id === id);
    if (at >= 0 && doc.objects[at]!.kind === "conflict") return { ok: false, reason: `"${id}" is a conflict record in ${path}; resolve it instead` };
    const objects = [...doc.objects];
    // A knowledge file (Qixi Q0012) carries provenance on the line as `prov` (Q0011); D0016's `provenance` is mapped.
    const line = isKnowledge ? nodeToKnowledgeLine(node) : node;
    if (at >= 0) objects[at] = { ...line, id } as JsonlObject;
    else objects.push({ ...line, id } as JsonlObject);
    // A node with a place on a page makes the file v2 (Qixi Q0026).
    const header = isKnowledge && doc.header && objects.some((o) => !!(o as { place?: unknown }).place) ? { ...doc.header, schemaVersion: Math.max(Number(doc.header.schemaVersion) || 1, KNOWLEDGE_SCHEMA_VERSION) } : doc.header;
    return { ok: true, path, id, text: writeJsonl({ ...doc, ...(header ? { header } : {}), objects }, spec), created: current === undefined };
  }

  if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson")) {
    if (existing) return { ok: false, reason: `"${id}" is already a line in ${path}; log lines are append-only, so write a new entry (and link it to the old one with rel: supersedes)` };
    const line = JSON.stringify(node);
    const sep = current && !current.endsWith("\n") ? "\n" : "";
    return { ok: true, path, id, text: `${current ?? ""}${sep}${line}\n`, created: current === undefined };
  }

  if (lower.endsWith(".json")) {
    if (current === undefined) return { ok: true, path, id, text: JSON.stringify(node, null, 2) + "\n", created: true };
    let data: unknown;
    try {
      data = JSON.parse(current);
    } catch {
      return { ok: false, reason: `${path} isn't valid JSON now; fix it first` };
    }
    const indent = /^\{\s*\n(\s+)/.exec(current)?.[1]?.length ?? (/^\[\s*\n(\s+)/.exec(current)?.[1]?.length ?? 2);
    const out = (v: unknown) => JSON.stringify(v, null, indent) + "\n";
    if (Array.isArray(data)) {
      const i = data.findIndex((x) => x && typeof x === "object" && ((x as Record<string, unknown>).id === id || (x as Record<string, unknown>).uuid === id));
      const next = [...data];
      if (i >= 0) next[i] = node;
      else next.push(node);
      return { ok: true, path, id, text: out(next), created: false };
    }
    if (data && typeof data === "object") {
      const root = data as Record<string, unknown>;
      const rootId = root.id ?? root.uuid;
      if (rootId !== undefined) {
        if (String(rootId) !== id) return { ok: false, reason: `${path} is node "${String(rootId)}"; write "${id}" in its own file or a collection file` };
        return { ok: true, path, id, text: out(node), created: false };
      }
      // A collection: replace the entry where it is, or add it keyed by its id.
      for (const [k, v] of Object.entries(root)) {
        if (Array.isArray(v)) {
          const i = v.findIndex((x) => x && typeof x === "object" && ((x as Record<string, unknown>).id === id || (x as Record<string, unknown>).uuid === id));
          if (i >= 0) {
            const arr = [...v];
            arr[i] = node;
            return { ok: true, path, id, text: out({ ...root, [k]: arr }), created: false };
          }
        } else if (v && typeof v === "object" && ((v as Record<string, unknown>).id === id || (v as Record<string, unknown>).uuid === id)) {
          return { ok: true, path, id, text: out({ ...root, [k]: node }), created: false };
        }
      }
      return { ok: true, path, id, text: out({ ...root, [id]: node }), created: false };
    }
    return { ok: false, reason: `${path} holds a JSON ${typeof data}, not an object or a list` };
  }

  return { ok: false, reason: `${path} can't hold a node; to describe that file, write a sidecar ${path}.json` };
}

/** Findings the write would add: in the tree after, not before, and about this node or file. */
export function newFindings(before: Finding[], after: Finding[], id: string, path: string): Finding[] {
  const key = (f: Finding) => f.key ?? `${f.code}|${f.path}|${f.node ?? ""}|${f.message}`;
  const old = new Set(before.map(key));
  const mine = (f: Finding) => f.node === id || f.path === path || (f.others ?? []).includes(id) || f.node === implicitId(path);
  return after.filter((f) => !old.has(key(f)) && mine(f) && f.severity !== "info");
}

/** What to tell the writer about a problem, with the way to fix it. */
export function adviceFor(f: Finding): string {
  switch (f.code) {
    case "outside-home":
      return `${f.message}. Write it under ${f.fix}, and here link to it: [text](<path> "<id>") or links: [{to: <id>, hint: <path>}].`;
    case "stale-quote":
      return `${f.message}. Re-read the source and update the quote (its hash is filled in when you leave it out), or link instead of quoting.`;
    case "contradiction":
      return `${f.message}.`;
    case "stale-hint":
      return `${f.message}; use ${f.fix}.`;
    default:
      return f.message;
  }
}

/** Replace out-of-date link paths in one file's text. Returns the new text and how many links it fixed. */
export function fixLinksInText(path: string, text: string, fixes: { id: string; raw: string; fix: string }[]): { text: string; fixed: number } {
  let fixed = 0;
  const lower = path.toLowerCase();
  const newRaw = (raw: string, fix: string) => {
    const h = raw.indexOf("#");
    return h < 0 ? fix : fix + raw.slice(h);
  };
  if (lower.endsWith(".json")) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { text, fixed: 0 };
    }
    const visit = (v: unknown): void => {
      if (Array.isArray(v)) return v.forEach(visit);
      if (!v || typeof v !== "object") return;
      const o = v as Record<string, unknown>;
      for (const key of ["links", "link"]) {
        const ls = Array.isArray(o[key]) ? (o[key] as unknown[]) : o[key] ? [o[key]] : [];
        for (const l of ls) {
          if (!l || typeof l !== "object") continue;
          const lo = l as Record<string, unknown>;
          const to = lo.to ?? lo.id;
          for (const hk of ["hint", "path"]) {
            const f = fixes.find((x) => x.id === to && x.raw === lo[hk]);
            if (f) {
              lo[hk] = newRaw(f.raw, f.fix);
              fixed++;
            }
          }
        }
      }
      for (const [k, x] of Object.entries(o)) if (k !== "links" && k !== "link") visit(x);
    };
    visit(data);
    if (!fixed) return { text, fixed };
    const indent = /^[{[]\s*\n(\s+)/.exec(text)?.[1]?.length ?? 2;
    return { text: JSON.stringify(data, null, indent) + "\n", fixed };
  }
  // Markdown and front matter: change only lines that name the target id.
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    for (const f of fixes) {
      const line = lines[i]!;
      if (!line.includes(f.id) || !line.includes(f.raw)) continue;
      const esc = f.raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // ](raw "id") / ](<raw> "id") in text; hint: raw / path: raw in front matter.
      const re = new RegExp(`(\\]\\(\\s*<?)${esc}(>?\\s+["']${f.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'])|((?:hint|path):\\s*["']?)${esc}(?=["']?\\s*[,}\\n]|["']?$)`, "g");
      const next = line.replace(re, (_m, a?: string, b?: string, c?: string) => (a !== undefined ? `${a}${newRaw(f.raw, f.fix)}${b}` : `${c}${newRaw(f.raw, f.fix)}`));
      if (next !== line) {
        lines[i] = next;
        fixed++;
      }
    }
  }
  return { text: lines.join("\n"), fixed };
}
