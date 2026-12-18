/**
 * Build the index for a knowledge base (D0108 §5): extract each file (reusing
 * the previous index for files whose stamp hasn't changed), then resolve
 * about-edges, links and mentions over the whole tree, and check it.
 *
 * Files keep only their own outgoing links; backlinks come from the index, so
 * two files can never disagree about a link. The index is a cache: deleting it
 * loses nothing.
 */
import { mergedVocabulary, unknownKinds, VOCABULARY_PATH, type VocabularyWord } from "./knowledge.ts";
import { canonSubject, extractFile, fileType, folderSubject, implicitId, isReadme } from "./extract.ts";
import { ownershipFindings } from "./ownership.ts";
import type { FileEntry, FileRecord, Finding, KbConfig, KbEdge, KbIndex, KbNode, KbPlugin, Ownership, RawLink, ReadText, SubjectInfo } from "./types.ts";
import { INDEX_FORMAT } from "./types.ts";
import { ancestors, basename, dict, dirname, own, relativePath } from "./util.ts";

/** File names too generic to count as a mention of one particular file. */
const GENERIC_NAME = /^(readme|index|agents|claude|changelog|license|notes|todo|record|log|item|kb)\.[a-z0-9]+$/i;

export interface BuildOptions {
  /** The last index's file records: a file whose stamp is unchanged is reused, not read (only `files` is used). */
  previous?: Pick<KbIndex, "files">;
  kb?: KbConfig;
  /** Plugins that understand some files better than the generic reader (D0109 §2). */
  plugins?: KbPlugin[];
  /** The ownership table (parseOwnership of _kb/ownership.md); its checks run when given. */
  ownership?: Ownership;
  /** Text files larger than this aren't scanned (still nodes). Default 4 MB. */
  maxTextBytes?: number;
}

/** Folders and files the engine never indexes: dot-folders, node_modules, its own index. */
export function isIgnored(path: string, kb?: KbConfig): boolean {
  if (path.split("/").some((seg) => seg.startsWith(".") || seg === "node_modules")) return true;
  // The trash (D0327): what is in it is gone from the knowledge base until restored.
  // Migration backups (D0459): kept, never part of the knowledge base.
  // This machine's half of _kb/ (Qixi Q0005): index, metrics, backups, trash, migration logs, machine paths.
  if (path.startsWith("_kb/local/") || path.startsWith("_kb/index/") || path.startsWith("_kb/metrics/") || path.startsWith("_kb/trash/") || path.startsWith("_kb/backups/")) return true;
  // A knowledge folder's history (Qixi Q0042): every version of every record, read through the engine's history API
  // (b6's History tab), not searched: indexing it would find old versions and grow each re-index with every change.
  if (/(^|\/)knowledge\/history\//.test(path)) return true;
  return (kb?.ignore ?? []).some((p) => path === p.replace(/\/$/, "") || path.startsWith(p.endsWith("/") ? p : `${p}/`));
}

export async function buildIndex(allEntries: FileEntry[], read: ReadText, opts: BuildOptions = {}): Promise<KbIndex> {
  const maxText = opts.maxTextBytes ?? 4 * 1024 * 1024;
  const entries = allEntries.filter((e) => !isIgnored(e.path, opts.kb)).sort((a, b) => a.path.localeCompare(b.path));
  const paths = new Set(entries.map((e) => e.path));

  // Sidecars: X.json next to a non-JSON file X describes X.
  const sidecarOf = new Map<string, string>();   // sidecar path → described file
  for (const p of paths) {
    if (!p.endsWith(".json")) continue;
    const base = p.slice(0, -5);
    if (paths.has(base) && !/\.jsonl?$/i.test(base)) sidecarOf.set(p, base);
  }
  const described = new Set(sidecarOf.values());

  // 1. Extract (or reuse) each file.
  const files = dict<FileRecord>();
  for (const e of entries) {
    const sidecarFor = sidecarOf.get(e.path);
    const hasSidecar = described.has(e.path);
    const type = fileType(e.path, sidecarFor);
    const prev = opts.previous ? own(opts.previous.files, e.path) : undefined;
    if (prev && prev.stamp === e.stamp && prev.type === type && (type !== "other" && type !== "text" || (prev.nodes.length === 0) === hasSidecar)) {
      files[e.path] = prev;
      continue;
    }
    if (type === "other") {
      files[e.path] = extractFile(e, undefined, { hasSidecar });
    } else if (e.size > maxText) {
      const rec = extractFile(e, undefined, { hasSidecar });
      rec.problems.push({ severity: "info", code: "not-scanned", path: e.path, message: `${Math.round(e.size / 1024)} KB: too large to scan for links and mentions` });
      files[e.path] = rec;
    } else {
      files[e.path] = extractFile(e, await read(e.path), { ...(sidecarFor ? { sidecarFor } : {}), hasSidecar });
    }
  }

  const findings: Finding[] = Object.values(files).flatMap((f) => f.problems);

  // 2. Nodes (first one wins on duplicate ids).
  const nodes = dict<KbNode>();
  for (const f of Object.values(files)) {
    for (const n of f.nodes) {
      const prev = own(nodes, n.id);
      // A folder's README.md and the data file beside it that carries the same id (a technology's README.md +
      // technology.json, L e13) are one thing described twice, not two nodes sharing an id: the README wins.
      if (prev && !prev.pointer && !n.pointer && dirname(prev.path) === dirname(n.path) && isReadme(prev.path) !== isReadme(n.path)) {
        if (isReadme(n.path)) nodes[n.id] = n;
        continue;
      }
      if (prev) {
        findings.push({ severity: "error", code: "duplicate-id", path: n.path, node: n.id, message: `id "${n.id}" is also used in ${prev.path}${prev.pointer ? ` (${prev.pointer})` : ""}` });
        // Still reachable by its path, so links to the file itself keep working.
        const byPath = n.pointer ? `${implicitId(n.path)}#${n.pointer}` : implicitId(n.path);
        if (!own(nodes, byPath)) nodes[byPath] = { ...n, id: byPath, explicitId: false };
        continue;
      }
      nodes[n.id] = n;
    }
  }
  // 2b. Plugins: patches on copies (cached records stay as read), extra nodes and subjects.
  const pluginSubjects: { key: string; aliases?: string[]; homes?: string[] }[] = [];
  for (const plugin of opts.plugins ?? []) {
    let c;
    try {
      c = plugin.contribute({ nodes, files });
    } catch (e) {
      findings.push({ severity: "error", code: "invalid-json", path: ".", message: `plugin ${plugin.name} failed: ${(e as Error).message}` });
      continue;
    }
    for (const [id, patch] of Object.entries(c.patches ?? {})) {
      const n = own(nodes, id);
      if (n) nodes[id] = { ...n, ...patch };
    }
    for (const n of c.nodes ?? []) if (!own(nodes, n.id)) nodes[n.id] = n;
    pluginSubjects.push(...(c.subjects ?? []));
  }
  /** The node that stands for a whole file (not an entry in it). */
  const fileNode = new Map<string, string>();
  for (const n of Object.values(nodes)) if (!n.pointer && !fileNode.has(n.path)) fileNode.set(n.path, n.id);
  const folders = new Set<string>();
  for (const p of paths) for (const d of ancestors(p)) folders.add(d);

  // 3. Subjects and aliases.
  const subjects = dict<SubjectInfo>();
  const subject = (key0: string) => {
    const key = canonSubject(key0);
    return (subjects[key] ??= { key, homes: [], aliases: [] });
  };
  for (const ps of pluginSubjects) {
    const s = subject(ps.key);
    for (const a of ps.aliases ?? []) if (!s.aliases.includes(a)) s.aliases.push(a);
    for (const h of ps.homes ?? []) if (!s.homes.includes(h) && own(nodes, h)) s.homes.push(h);
  }
  for (const n of Object.values(nodes)) {
    for (const s of n.is) if (!subject(s).homes.includes(n.id)) subject(s).homes.push(n.id);
    for (const a of n.about) {
      if (!a.subject) continue;
      const s = subject(a.subject);
      if (a.alias && !s.aliases.includes(a.alias)) s.aliases.push(a.alias);
    }
  }
  const aliases = dict<string[]>();
  // What each name's list already holds, so a long list (a name many things share) isn't searched on every add
  // (batch 36 f4); the lists keep their order.
  const aliasSeen = new Map<string, Set<string>>();
  const alias = (name: string, target: string) => {
    const list = (aliases[name] ??= []);
    let seen = aliasSeen.get(name);
    if (!seen) aliasSeen.set(name, (seen = new Set(list)));
    if (seen.has(target)) return;
    seen.add(target);
    list.push(target);
  };
  for (const s of Object.values(subjects)) {
    for (const a of s.aliases) alias(a, s.key);
    alias(s.key, s.key);
    const value = s.key.slice(s.key.indexOf(":") + 1);
    if (value.length >= 4 && !s.key.startsWith("folder:")) alias(value, s.key);
  }
  for (const n of Object.values(nodes)) {
    for (const a of n.aliases) alias(a, n.id);
    if (n.explicitId && n.id.length >= 3) alias(n.id, n.id);
  }
  // File names that occur once in the tree ("vin-ramp.csv"), as mentions of that file.
  const byName = new Map<string, string[]>();
  for (const p of paths) {
    const b = basename(p);
    byName.set(b, [...(byName.get(b) ?? []), p]);
  }
  for (const [b, ps] of byName) {
    const id = fileNode.get(ps[0]!);
    if (ps.length === 1 && b.length >= 6 && /\.[a-z0-9]+$/i.test(b) && !GENERIC_NAME.test(b) && id) alias(b, id);
  }

  // 4. Edges.
  const edges: KbEdge[] = [];
  const linked = new Map<string, Set<string>>();   // from → targets already connected by about/link
  const mark = (from: string, target: string | undefined) => {
    if (target) (linked.get(from) ?? linked.set(from, new Set()).get(from)!).add(target);
  };
  const subjectTarget = (key: string) => key;

  const resolvePathRef = (p: string): { to?: string; subject?: string } | null => {
    const id = fileNode.get(p);
    if (id) return { to: id };
    if (folders.has(p)) {
      const key = folderSubject(p);
      subject(key);
      return { subject: key };
    }
    return null;
  };

  for (const n of Object.values(nodes)) {
    const dir = dirname(n.sidecar ?? n.path);
    if (n.parent && own(nodes, n.parent)) edges.push({ from: n.id, via: "part-of", rel: "part-of", to: n.parent, status: "ok" });

    for (const a of n.about) {
      if (a.subject) {
        edges.push({ from: n.id, via: "about", rel: "about", subject: a.subject, status: "ok", ...(a.alias ? { text: a.alias } : {}) });
        mark(n.id, a.subject);
        continue;
      }
      const ref = a.ref!;
      // A file's own ids (a datasheet.jsonl's records, a cell's release rules: `<id>@<path>`, extract.ts) first, so a record
      // about another record of its file finds that one, not a same-named record of another file (batch 37 fixK).
      const local = `${ref}@${n.path}`;
      const target = own(nodes, local) ? { to: local } : own(nodes, ref) ? { to: ref } : resolvePathRef(ref.startsWith("path:") ? ref.slice(5) : ref);
      if (target) {
        edges.push({ from: n.id, via: "about", rel: "about", ...target, status: "ok" });
        mark(n.id, target.to ?? target.subject);
      } else {
        edges.push({ from: n.id, via: "about", rel: "about", status: "broken", text: ref });
        findings.push({ severity: "warn", code: "about-unresolved", path: n.path, node: n.id, message: `about "${ref}": no node with that id or path` });
      }
    }

    for (const l of n.links) {
      const e = resolveLink(l, n, dir);
      edges.push(e);
      mark(n.id, e.to ?? e.subject);
      if (e.status === "broken") {
        findings.push({ severity: "error", code: "broken-link", path: n.path, node: n.id, message: `${describeLink(l)}: nothing there` });
      } else if (e.status === "stale-hint") {
        findings.push({ severity: "warn", code: "stale-hint", path: n.path, node: n.id, message: `link to ${e.to} says "${l.path}", but it is now at ${own(nodes, e.to!)!.path}`, fix: e.fix! });
      } else if (e.status === "ambiguous") {
        findings.push({ severity: "warn", code: "ambiguous-link", path: n.path, node: n.id, message: `${describeLink(l)} could mean any of: ${e.candidates!.join(", ")}` });
      }
    }
  }

  function resolveLink(l: RawLink, from: KbNode, dir: string): KbEdge {
    const base = { from: from.id, via: "link" as const, rel: l.rel, ...(l.text ? { text: l.text } : {}) };
    if (l.rel === "wikilink") {
      const name = l.name!;
      let c = own(aliases, name) ?? [];
      if (!c.length) {
        const ps = [...(byName.get(name) ?? []), ...(byName.get(`${name}.md`) ?? [])];
        c = ps.map((p) => fileNode.get(p)!).filter(Boolean);
      }
      if (!c.length) {
        const lower = name.toLowerCase();
        c = Object.values(nodes).filter((x) => x.title?.toLowerCase() === lower).map((x) => x.id);
      }
      if (c.length === 1) return { ...base, ...(subjects[c[0]!] ? { subject: c[0]! } : { to: c[0]! }), status: "ok" };
      if (c.length > 1) return { ...base, status: "ambiguous", candidates: c };
      return { ...base, status: "broken" };
    }
    // By id first: survives moves and renames. The path is a hint for people.
    if (l.to && own(nodes, l.to)) {
      const target = own(nodes, l.to)!;
      const actual = target.path;
      if (l.path !== undefined && l.path !== actual && l.path !== target.sidecar) {
        return { ...base, to: l.to, status: "stale-hint", fix: relativePath(dir, actual), ...(l.raw ? { raw: l.raw } : {}) };
      }
      return { ...base, to: l.to, status: "ok" };
    }
    if (l.path !== undefined) {
      const t = resolvePathRef(l.path);
      if (!t) return { ...base, status: "broken" };
      if (l.subject) {
        subject(l.subject);
        return { ...base, subject: l.subject, status: "ok" };
      }
      return { ...base, ...t, status: "ok" };
    }
    if (l.subject) {
      subject(l.subject);
      return { ...base, subject: l.subject, status: "ok" };
    }
    return { ...base, status: "broken" };
  }

  function describeLink(l: RawLink): string {
    if (l.rel === "wikilink") return `[[${l.name}]]`;
    return `link${l.rel !== "links-to" ? ` (${l.rel})` : ""} to ${[l.to, l.path].filter(Boolean).join(" at ") || l.subject}`;
  }

  // Mentions: known names found in prose, not already linked.
  for (const f of Object.values(files)) {
    for (const [tokId, toks] of Object.entries(f.tokens)) {
      const first = f.nodes[0]?.id;
      const owner = own(nodes, tokId) ? tokId : fileNode.get(f.path) ?? (first && own(nodes, first) ? first : undefined);
      if (!owner) continue;
      const n = own(nodes, owner)!;
      const already = linked.get(owner);
      const seen = new Set<string>();
      for (const tok of toks) {
        let targets = (own(aliases, tok) ?? []).filter((t) => t !== owner && t !== n.parent && !(already?.has(t)) && !(own(nodes, t) && own(nodes, t)!.path === n.path));
        if (targets.length > 1) targets = nearest(targets, n.path);
        if (!targets.length) continue;
        const key = targets.join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        if (targets.length === 1) {
          const t = targets[0]!;
          edges.push({ from: owner, via: "mention", rel: "mentions", ...(own(subjects, t) ? { subject: subjectTarget(t) } : { to: t }), status: "ok", text: tok });
        } else {
          edges.push({ from: owner, via: "mention", rel: "mentions", status: "ambiguous", candidates: targets, text: tok });
        }
      }
    }
  }

  /** Where a target lives: a node's file, or a subject's home(s). */
  function homePaths(t: string): string[] {
    const node = own(nodes, t);
    if (node) return [node.path];
    return (own(subjects, t)?.homes ?? []).map((h) => own(nodes, h)?.path).filter((p): p is string => !!p);
  }
  /**
   * Of several things a name could mean, the nearest to the text: the one
   * whose home shares the longest folder prefix with it ("U1" in a design's
   * facts means that design's U1). Ties stay ambiguous.
   */
  function nearest(targets: string[], from: string): string[] {
    const a = dirname(from).split("/"); // once per call, not once per home (batch 36 f4)
    const depth = (p: string) => {
      const b = dirname(p).split("/");
      let i = 0;
      while (i < a.length && i < b.length && a[i] === b[i] && a[i] !== "") i++;
      return i;
    };
    const scored = targets.map((t) => ({ t, d: Math.max(-1, ...homePaths(t).map(depth)) }));
    const best = Math.max(...scored.map((s) => s.d));
    if (best <= 0) return targets;
    return scored.filter((s) => s.d === best).map((s) => s.t);
  }

  // 5. README checks (D0108 §7).
  findings.push(...readmeFindings(entries, folders));
  // 6. Ownership: homes, stale quotes, contradictions (D0108 §6).
  findings.push(...ownershipFindings(nodes, edges, opts.ownership));

  // 7. Knowledge files (e19, Qixi Q0012): words the vocabulary doesn't know (information, never an error), and
  // knowledge kept below the level that holds all it is about.
  if (opts.kb) {
    // The knowledge base's own words: its vocabulary's lines, already indexed (ids `kind:<word>` / `relation:<word>`).
    const own = Object.values(nodes).filter((n) => n.path === VOCABULARY_PATH && n.pointer && /^(kind|relation):/.test(n.id)).map((n) => {
      const [kind, ...w] = n.id.split(":");
      return { id: n.id, kind: kind as "kind" | "relation", word: w.join(":"), definition: "" };
    });
    findings.push(...knowledgeFindings(Object.values(nodes), mergedVocabulary(own), subjects));
  }

  return { indexFormat: INDEX_FORMAT, ...(opts.kb ? { kb: opts.kb } : {}), ...(opts.ownership ? { ownership: opts.ownership } : {}), files, nodes, edges, subjects, aliases, findings };
}

function readmeFindings(entries: FileEntry[], folders: Set<string>): Finding[] {
  const out: Finding[] = [];
  const childFiles = new Map<string, FileEntry[]>();
  const childDirs = new Map<string, number>();
  for (const e of entries) {
    const d = dirname(e.path);
    childFiles.set(d, [...(childFiles.get(d) ?? []), e]);
  }
  for (const d of folders) if (d) childDirs.set(dirname(d), (childDirs.get(dirname(d)) ?? 0) + 1);
  const DAY = 24 * 3600 * 1000;
  for (const d of [...folders].sort()) {
    const fs = childFiles.get(d) ?? [];
    const readme = fs.find((e) => isReadme(e.path));
    const count = fs.length + (childDirs.get(d) ?? 0);
    if (!readme) {
      // A view's derived/ (rebuilt by a tool, git-ignored; Q0008, D0483) and history/ months aren't folders people read.
      if (/(^|\/)views\/[^/]+\/(derived|history)(\/|$)/.test(d)) continue;
      if (count >= 2) out.push({ severity: "info", code: "missing-readme", path: d || ".", message: `folder ${d || "(root)"} has ${count} items and no README` });
      continue;
    }
    if (readme.mtime === undefined) continue;
    const others = fs.filter((e) => e !== readme && e.mtime !== undefined);
    const newer = others.filter((e) => e.mtime! > readme.mtime! + DAY);
    if (newer.length >= 3 && newer.length * 2 >= others.length) {
      out.push({ severity: "info", code: "readme-may-be-stale", path: readme.path, message: `${newer.length} of ${others.length} files in ${d || "(root)"} changed after its README` });
    }
  }
  return out;
}

export { implicitId };

// A knowledge folder's files by kind since kbSchemaVersion 20 (Qixi Q0042), the old knowledge.jsonl before.
const KNOWLEDGE_NODE_FILE = /(^|\/)knowledge\/((knowledge|roles|groups|chains|behaviour|probes|fmea|answers|talk|notes)\.jsonl|decisions\/[^/]+\.md)$/;

/** The cell folder a path is in (`…/<cell>/views/…` or `…/<cell>/knowledge/…`), for the lowest-level rule. */
function cellOfKnowledgePath(path: string): string | undefined {
  const m = /^(.*?)\/(views\/[^/]+\/)?knowledge\//.exec(path);
  return m ? m[1] : undefined;
}

/**
 * e19's checks on knowledge nodes: an unknown kind (listed once per word, as information), and a node in a view's
 * knowledge about a whole other cell (it spans cells: it belongs a level up, the lowest level that holds all it is
 * about). Only nodes of `knowledge.jsonl` files and `knowledge/decisions/*.md`.
 */
export function knowledgeFindings(nodes: KbNode[], words: readonly VocabularyWord[], subjects: Record<string, SubjectInfo>): Finding[] {
  const mine = nodes.filter((n) => n.pointer !== undefined ? KNOWLEDGE_NODE_FILE.test(n.path) : /(^|\/)knowledge\/decisions\/[^/]+\.md$/.test(n.path));
  const out: Finding[] = [];
  out.push(...mergeHints(mine));
  const unknown = new Map<string, KbNode[]>();
  for (const k of unknownKinds(mine.filter((n) => n.kind !== "conflict"), words)) unknown.set(k, mine.filter((n) => n.kind === k));
  for (const [k, ns] of unknown) {
    out.push({ severity: "info", code: "unknown-kind", path: ns[0]!.path, node: ns[0]!.id, key: `unknown-kind:${k}`, message: `"${k}" isn't in the vocabulary (${ns.length} node${ns.length === 1 ? "" : "s"}); it is indexed like any node. Add it to _kb/vocabulary.jsonl if it should stay (Qixi Q0012)` });
  }
  for (const n of mine) {
    if (!/\/views\/[^/]+\/knowledge\//.test(n.path)) continue;
    const cell = cellOfKnowledgePath(n.path);
    for (const a of n.about) {
      if (a.context || !a.subject?.startsWith("cell:")) continue;
      const homes = subjects[a.subject]?.homes ?? [];
      // The cell's home: a node that says it is the subject, else the cell README whose id it names.
      const home = homes.map((h) => nodes.find((x) => x.id === h)?.path).find((p) => p !== undefined) ?? nodes.find((x) => x.id === a.subject!.slice("cell:".length) && !x.pointer)?.path;
      const other = home !== undefined && cell !== undefined && !home.startsWith(`${cell}/`);
      if (other) {
        out.push({ severity: "info", code: "knowledge-placement", path: n.path, node: n.id, message: `about another cell (${a.alias ?? a.subject}): knowledge lives at the lowest level that holds all it is about, here the project's or the knowledge base's knowledge/ (Qixi Q0012)` });
        break;
      }
    }
  }
  return out;
}

/** How close in time nodes with the same words and author must be to read as one statement (Qixi Q0013). */
const MERGE_WINDOW_MS = 60_000;

/**
 * "merge?" (Qixi Q0013, batch 28 e1): nodes in one file with the same quoted `words` by the same author within a minute
 * were most likely one statement split into several nodes (the cube pyramid's four colours). Information only: a
 * person decides; nothing is merged on its own, and existing nodes stay as they are.
 */
export function mergeHints(nodes: readonly KbNode[]): Finding[] {
  const groups = new Map<string, KbNode[]>();
  for (const n of nodes) {
    if (!n.said || n.kind === "conflict") continue;
    const k = `${n.path}\u0000${n.said}\u0000${n.provenance?.by ?? ""}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(n);
  }
  const out: Finding[] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const t = (n: KbNode) => Date.parse(n.provenance?.date ?? "");
    const sorted = [...g].sort((a, b) => (t(a) || 0) - (t(b) || 0) || (a.id < b.id ? -1 : 1));
    // Runs of nodes each within a minute of the one before (an undated node joins no run).
    let run: KbNode[] = [];
    const flush = () => {
      if (run.length > 1) {
        const ids = run.map((n) => n.id);
        out.push({ severity: "info", code: "merge-hint", path: run[0]!.path, node: ids[0]!, others: ids.slice(1), key: `merge-hint:${ids.join(",")}`, message: `merge? ${ids.length} nodes say the same words by ${run[0]!.provenance?.by ?? "the same author"} within a minute (${ids.join(", ")}): one statement is one node, with \`parts\` for what differs per subject (Qixi Q0013). A person decides; nothing is merged on its own` });
      }
      run = [];
    };
    for (const n of sorted) {
      const prev = run[run.length - 1];
      if (prev && !(Number.isFinite(t(n)) && Number.isFinite(t(prev)) && t(n) - t(prev) <= MERGE_WINDOW_MS)) flush();
      run.push(n);
    }
    flush();
  }
  return out;
}
