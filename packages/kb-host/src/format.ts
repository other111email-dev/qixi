/** Plain-text answers shared by the CLI and the MCP server, for people and agents alike. */
import { aboutGrouped, incoming, outgoing, resolve, sortFindings, summarize, type KbEdge, type KbIndex, type KbNode, type Target, type Unseen, own } from "@zhinu/kb";

const where = (n: KbNode) => `${n.path}${n.pointer ? ` ${n.pointer}` : ""}`;
const label = (index: KbIndex, key: string | undefined) => {
  if (!key) return "?";
  const n = own(index.nodes, key);
  if (n) return `${n.title ? `${n.title} ` : ""}[${n.id}] (${where(n)})`;
  const s = own(index.subjects, key);
  return s?.aliases.length ? `${key} (${s.aliases.join(", ")})` : key;
};

function edgeLine(index: KbIndex, e: KbEdge, dir: "out" | "in"): string {
  const other = dir === "out" ? (e.to ?? e.subject) : e.from;
  const status = e.status === "ok" ? "" : ` [${e.status}${e.fix ? `: now ${e.fix}` : ""}]`;
  const text = e.via === "mention" ? ` "${e.text}"` : "";
  const target = e.status === "ambiguous" ? `one of ${e.candidates!.map((c) => label(index, c)).join(" | ")}` : label(index, other);
  return `  ${e.rel}${text} ${dir === "out" ? "→" : "←"} ${target}${status}`;
}

export function formatShow(index: KbIndex, ref: string, opts: { limit?: number } = {}): string {
  const limit = opts.limit ?? 50;
  const found = resolve(index, ref);
  if (!found.length) return `Nothing called "${ref}". Try a node id, a path relative to the knowledge base, a subject (net:…, unit:…) or a name.`;
  if (found.length > 1) return `"${ref}" could mean:\n${found.map((t) => `  ${describe(index, t)}`).join("\n")}`;
  const t = found[0]!;
  const lines: string[] = [describe(index, t)];
  const cap = (title: string, list: string[], count = list.length) => {
    if (!list.length) return;
    lines.push(`${title} (${count}):`, ...list.slice(0, limit));
    if (list.length > limit) lines.push(`  … ${list.length - limit} more`);
  };
  if ("node" in t) {
    const n = t.node;
    if (n.about.length) lines.push(`about: ${n.about.map((a) => a.subject ? `${a.subject}${a.alias ? ` (${a.alias})` : ""}` : a.ref).join(", ")}`);
    if (n.is.length) lines.push(`home of: ${n.is.join(", ")}`);
    const out = outgoing(index, n.id).filter((e) => e.via !== "about");
    cap("links and mentions from here", groupLines(out.map((e) => edgeLine(index, e, "out"))));
  }
  const key = "node" in t ? t.node.id : t.subject.key;
  const grouped = aboutGrouped(index, key);
  const aboutLines = Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b)).flatMap(([kind, ns]) => [`  ${kind}:`, ...ns.map((n) => `    ${label(index, n.id)}`)]);
  cap("about this", aboutLines, Object.values(grouped).reduce((n, ns) => n + ns.length, 0));
  const inc = incoming(index, key).filter((e) => e.via !== "about" && e.via !== "part-of");
  cap("points here", groupLines(inc.map((e) => edgeLine(index, e, "in"))));
  return lines.join("\n");
}

/** Identical lines once, with a count ("… ×4"). */
function groupLines(lines: string[]): string[] {
  const counts = new Map<string, number>();
  for (const l of lines) counts.set(l, (counts.get(l) ?? 0) + 1);
  return [...counts].map(([l, n]) => (n > 1 ? `${l} ×${n}` : l));
}

function describe(index: KbIndex, t: Target): string {
  if ("node" in t) {
    const n = t.node;
    return `${n.kind} ${label(index, n.id)}${n.explicitId ? "" : " (no id of its own)"}${n.generated ? " (generated)" : ""}`;
  }
  const s = t.subject;
  return `subject ${s.key}${s.aliases.length ? ` (${s.aliases.join(", ")})` : ""}${s.homes.length ? `, home: ${s.homes.map((h) => label(index, h)).join(", ")}` : ""}`;
}

export function formatAbout(index: KbIndex, ref: string): string {
  const found = resolve(index, ref);
  if (found.length !== 1) return formatShow(index, ref);
  const t = found[0]!;
  const key = "node" in t ? t.node.id : t.subject.key;
  const grouped = aboutGrouped(index, key);
  const kinds = Object.keys(grouped).sort();
  if (!kinds.length) return `${describe(index, t)}\nNothing says it is about this.`;
  return [describe(index, t), ...kinds.flatMap((k) => [`${k}:`, ...grouped[k]!.map((n) => `  ${label(index, n.id)}`)])].join("\n");
}

export function formatCheck(index: KbIndex, opts: { all?: boolean; limit?: number; unseen?: Unseen } = {}): string {
  const s = summarize(index, opts.unseen);
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)} %` : "-");
  const lines = [
    `${s.files} files, ${s.nodes} nodes (${s.explicitIds} with their own id, ${pct(s.explicitIds, s.nodes)}), ${s.subjects} subjects`,
    `edges: ${Object.entries(s.edges).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}`,
    `links: ${s.links.ok} ok, ${s.links.broken} broken, ${s.links.staleHint} with an out-of-date path, ${s.links.ambiguous} ambiguous`,
    `mentions in prose: ${s.mentions.total} (${s.mentions.ambiguous} ambiguous); ${s.mentions.filesWithMentionsButNoLinks} files are connected only by mentions`,
    `READMEs: ${s.readmes.missing} folders without one, ${s.readmes.mayBeStale} may be out of date`,
  ];
  const fs = sortFindings(opts.unseen?.findings ?? index.findings).filter((f) => opts.all || f.severity !== "info");
  const limit = opts.limit ?? 200;
  if (fs.length) {
    lines.push("", `${fs.length} ${opts.all ? "findings" : "problems (add --all for notes such as missing READMEs)"}:`);
    for (const f of fs.slice(0, limit)) lines.push(`  ${f.severity.padEnd(5)} ${f.code.padEnd(20)} ${f.path}: ${f.message}${f.fix ? ` → ${f.fix}` : ""}`);
    if (fs.length > limit) lines.push(`  … ${fs.length - limit} more (use --json for all)`);
  } else lines.push("", opts.all ? "No findings." : "No problems.");
  return lines.join("\n");
}

/** Nodes and subjects whose id, title or alias contains the text (case-insensitive). */
export function formatSearch(index: KbIndex, text: string, limit = 30): string {
  const q = text.toLowerCase();
  const hits: string[] = [];
  for (const n of Object.values(index.nodes)) {
    if (n.id.toLowerCase().includes(q) || n.title?.toLowerCase().includes(q) || n.aliases.some((a) => a.toLowerCase().includes(q)) || n.path.toLowerCase().includes(q)) hits.push(`  ${n.kind} ${label(index, n.id)}`);
  }
  for (const s of Object.values(index.subjects)) {
    if (s.key.toLowerCase().includes(q) || s.aliases.some((a) => a.toLowerCase().includes(q))) hits.push(`  subject ${label(index, s.key)}`);
  }
  if (!hits.length) return `Nothing matches "${text}".`;
  return [`${hits.length} matches:`, ...hits.slice(0, limit), ...(hits.length > limit ? [`  … ${hits.length - limit} more`] : [])].join("\n");
}
