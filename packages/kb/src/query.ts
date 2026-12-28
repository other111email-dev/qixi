/**
 * Questions asked of an index: what is this, what points at it, what is about
 * it, and how healthy is the whole tree (D0108 §4, §5).
 */
import type { Finding, KbEdge, KbIndex, KbNode, SubjectInfo } from "./types.ts";
import { canonSubject, implicitId } from "./extract.ts";
import { dict, own } from "./util.ts";

export type Target = { node: KbNode } | { subject: SubjectInfo };

/**
 * Find what a reference names: a node id, a path (relative to the root), a
 * subject (`net:…`), or an alias ("VIN", "A-0412"). An alias can name several.
 */
export function resolve(index: KbIndex, ref: string): Target[] {
  const r = canonSubject(ref.replace(/^\.\//, "").replace(/\/$/, ""));
  if (own(index.nodes, r)) return [{ node: own(index.nodes, r)! }];
  const byPath = own(index.nodes, implicitId(r)) ?? Object.values(index.nodes).find((n) => n.path === r && !n.pointer);
  if (byPath) return [{ node: byPath }];
  if (own(index.subjects, r)) return [{ subject: own(index.subjects, r)! }];
  if (own(index.subjects, `folder:${r}`)) return [{ subject: own(index.subjects, `folder:${r}`)! }];
  const named = own(index.aliases, r) ?? [];
  return named.flatMap((t): Target[] => (own(index.nodes, t) ? [{ node: own(index.nodes, t)! }] : own(index.subjects, t) ? [{ subject: own(index.subjects, t)! }] : []));
}

export const targetKey = (t: Target) => ("node" in t ? t.node.id : t.subject.key);

/** Edges leaving a node. */
export function outgoing(index: KbIndex, id: string): KbEdge[] {
  return index.edges.filter((e) => e.from === id);
}

/**
 * Edges arriving at a node or subject: links, about-edges and mentions. For a
 * subject, also edges to its homes; for a node, also edges to the subjects it
 * is the home of, so "what's about unit 0042" and "what links to its record"
 * are the same question.
 */
export function incoming(index: KbIndex, key: string): KbEdge[] {
  const keys = new Set([key]);
  const subj = own(index.subjects, key);
  if (subj) for (const h of subj.homes) keys.add(h);
  const node = own(index.nodes, key);
  if (node) for (const s of node.is) keys.add(s);
  return index.edges.filter((e) => (e.to && keys.has(e.to)) || (e.subject && keys.has(e.subject)) || (e.status === "ambiguous" && e.candidates?.some((c) => keys.has(c))));
}

/** Everything about a subject or node, grouped by node kind (the "one lookup" of D0108 §4). */
export function aboutGrouped(index: KbIndex, key: string): Record<string, KbNode[]> {
  const out = dict<KbNode[]>();
  const seen = new Set<string>();
  for (const e of incoming(index, key)) {
    if (e.via !== "about" || seen.has(e.from)) continue;
    seen.add(e.from);
    const n = own(index.nodes, e.from);
    if (n) (out[n.kind] ??= []).push(n);
  }
  return out;
}

export interface Summary {
  files: number;
  nodes: number;
  explicitIds: number;
  subjects: number;
  edges: Record<string, number>;
  links: { ok: number; broken: number; staleHint: number; ambiguous: number };
  mentions: { total: number; ambiguous: number; filesWithMentionsButNoLinks: number };
  readmes: { folders: number; missing: number; mayBeStale: number };
  findings: Record<string, number>;
}

/** What somebody isn't told of: node ids and files, and the findings that are left for them. Looked past, so no copy of the index is made. */
export interface Unseen {
  nodes: ReadonlySet<string>;
  file(path: string): boolean;
  findings: Finding[];
}

/** Health of the whole tree: how much is connected by real links vs prose, and what's broken. */
export function summarize(index: KbIndex, unseen?: Unseen): Summary {
  const edges = dict<number>();
  const links = { ok: 0, broken: 0, staleHint: 0, ambiguous: 0 };
  let mentions = 0, ambiguousMentions = 0;
  const linkedFiles = new Set<string>(), mentionFiles = new Set<string>();
  const gone = unseen?.nodes;
  for (const e of index.edges) {
    if (gone?.size && (gone.has(e.from) || (e.to !== undefined && gone.has(e.to)))) continue;
    edges[e.via] = (edges[e.via] ?? 0) + 1;
    const path = own(index.nodes, e.from)?.path;
    if (e.via === "link" || e.via === "about") {
      if (path) linkedFiles.add(path);
      if (e.via === "link") {
        if (e.status === "ok") links.ok++;
        else if (e.status === "broken") links.broken++;
        else if (e.status === "stale-hint") links.staleHint++;
        else links.ambiguous++;
      }
    } else if (e.via === "mention") {
      mentions++;
      if (e.status === "ambiguous") ambiguousMentions++;
      if (path) mentionFiles.add(path);
    }
  }
  const findings = dict<number>();
  for (const f of unseen?.findings ?? index.findings) findings[f.code] = (findings[f.code] ?? 0) + 1;
  const files = Object.keys(index.files).filter((p) => !unseen?.file(p)), nodes = Object.values(index.nodes).filter((n) => !gone?.has(n.id));
  const folderCount = new Set(files.map((p) => p.slice(0, Math.max(0, p.lastIndexOf("/"))))).size;
  return {
    files: files.length,
    nodes: nodes.length,
    explicitIds: nodes.filter((n) => n.explicitId).length,
    subjects: Object.keys(index.subjects).length,
    edges,
    links,
    mentions: { total: mentions, ambiguous: ambiguousMentions, filesWithMentionsButNoLinks: [...mentionFiles].filter((p) => !linkedFiles.has(p)).length },
    readmes: { folders: folderCount, missing: findings["missing-readme"] ?? 0, mayBeStale: findings["readme-may-be-stale"] ?? 0 },
    findings,
  };
}

const ORDER = { error: 0, warn: 1, info: 2 } as const;
export function sortFindings(fs: Finding[]): Finding[] {
  return [...fs].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.code.localeCompare(b.code) || a.path.localeCompare(b.path));
}
