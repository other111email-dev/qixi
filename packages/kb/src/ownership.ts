/**
 * Ownership (D0108 §6): one home per kind of information, written as a table
 * in the front matter of `_kb/ownership.md` (the prose below it explains the
 * why and the edge cases, for agents and people). The engine checks the whole
 * tree against it, and checks writes before they happen.
 *
 *   ---
 *   id: kb-ownership
 *   kind: ownership
 *   mode: warn                  # warn | block (an experiment; Ben decides, PLAN §10)
 *   rules:
 *     - kinds: [expected, role]
 *       home: ["products/*\/knowledge/**"]
 *       owner: design engineering
 *   ---
 */
import { FRONT_MATTER } from "./front-matter.ts";
import { parse as parseYaml } from "yaml";
import type { Finding, KbEdge, KbNode, Ownership, OwnershipRule } from "./types.ts";
import { own } from "./util.ts";

export const OWNERSHIP_PATH = "_kb/ownership.md";

/** Parse the table. Returns problems instead of throwing, so a bad table is reported, not fatal. */
export function parseOwnership(text: string): { ownership?: Ownership; problems: Finding[] } {
  const m = FRONT_MATTER.exec(text);
  const bad = (message: string) => ({ problems: [{ severity: "error" as const, code: "invalid-ownership" as const, path: OWNERSHIP_PATH, message }] });
  if (!m) return bad("no front matter with a rules table");
  let fm: unknown;
  try {
    fm = parseYaml(m[1]!);
  } catch (e) {
    return bad(`front matter isn't valid YAML: ${(e as Error).message.split("\n")[0]}`);
  }
  const o = (fm ?? {}) as Record<string, unknown>;
  const mode = o.mode === undefined ? "warn" : o.mode;
  if (mode !== "warn" && mode !== "block") return bad(`mode must be "warn" or "block", not ${JSON.stringify(mode)}`);
  if (!Array.isArray(o.rules)) return bad("rules must be a list");
  const list = (v: unknown) => (Array.isArray(v) ? v : v === undefined ? [] : [v]).filter((x): x is string => typeof x === "string");
  const rules: OwnershipRule[] = [];
  const problems: Finding[] = [];
  o.rules.forEach((r, i) => {
    const rr = (r ?? {}) as Record<string, unknown>;
    const kinds = list(rr.kinds ?? rr.kind), home = list(rr.home);
    if (!kinds.length || !home.length) {
      problems.push({ severity: "error", code: "invalid-ownership", path: OWNERSHIP_PATH, message: `rule ${i + 1} needs kinds and home` });
      return;
    }
    rules.push({ kinds, home, ...(typeof rr.owner === "string" ? { owner: rr.owner } : {}), ...(typeof rr.note === "string" ? { note: rr.note } : {}) });
  });
  return { ownership: { mode, rules }, problems };
}

/** Path glob → RegExp: `*` within one folder, `**` across folders, `?` one character. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          re += "(?:.*/)?";
        } else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** Each home glob compiled once (batch 36 f4: the check asks for every node at every open). No `g` flag, so `test` keeps no state. */
const homeRegExps = new Map<string, RegExp>();
function homeRegExp(glob: string): RegExp {
  let re = homeRegExps.get(glob);
  if (!re) {
    if (homeRegExps.size > 1000) homeRegExps.clear();
    homeRegExps.set(glob, (re = globToRegExp(glob)));
  }
  return re;
}

export function matchesHome(path: string, rule: OwnershipRule): boolean {
  // A home naming a folder's `knowledge/knowledge.jsonl` (an ownership file written before kbSchemaVersion 20) names
  // that folder's records, which live in its files by kind now (Qixi Q0042): a record there matches it too.
  const asOne = KNOWLEDGE_KIND_PATH.test(path) ? path.replace(KNOWLEDGE_KIND_PATH, "$1knowledge/knowledge.jsonl") : undefined;
  const paths = asOne === undefined ? [path] : [path, asOne];
  // A cell whose folder has no `.cell` yet (one a pull brought, Qixi Q0578) is where a cell's home says, as before.
  return rule.home.some((g) => [g, ...(g.startsWith(ANY_CELL) ? [`projects/*/*/${g.slice(ANY_CELL.length)}`] : [])].some((h) => paths.some((p) => homeRegExp(h).test(p))));
}
const ANY_CELL = "projects/**/*.cell/";
const KNOWLEDGE_KIND_PATH = /(^|\/)knowledge\/(roles|groups|chains|behaviour|probes|fmea|answers|talk|notes)\.jsonl$/;

/** The rules that cover a kind of node. */
export function rulesFor(ownership: Ownership | undefined, kind: string): OwnershipRule[] {
  return ownership?.rules.filter((r) => r.kinds.includes(kind)) ?? [];
}

const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

function who(n: KbNode): string {
  const p = n.provenance;
  if (!p) return "";
  const parts = [p.by, p.date, p.origin, p.verification].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

/**
 * Checks over the whole tree, whoever wrote the files (D0108 §6):
 *   - outside-home: a node of a kind with a home, somewhere else;
 *   - stale-quote: a quote whose source changed since it was copied, or is gone;
 *   - contradiction: nodes stating different values for the same claim about
 *     the same subject (nodes another node supersedes don't count).
 */
export function ownershipFindings(nodes: Record<string, KbNode>, edges: KbEdge[], ownership: Ownership | undefined): Finding[] {
  const out: Finding[] = [];
  const all = Object.values(nodes);

  for (const n of all) {
    if (n.generated) continue;
    const rules = rulesFor(ownership, n.kind);
    if (rules.length && !rules.some((r) => matchesHome(n.path, r))) {
      const r = rules[0]!;
      out.push({ severity: "warn", code: "outside-home", path: n.path, node: n.id, message: `${n.kind} lives in ${r.home.join(" or ")}${r.owner ? ` (owned by ${r.owner})` : ""}; link to it there instead of keeping it here`, fix: r.home.join(" | ") });
    }
  }

  for (const n of all) {
    for (const q of n.quotes ?? []) {
      const src = own(nodes, q.from);
      if (!src) {
        out.push({ severity: "warn", code: "stale-quote", path: n.path, node: n.id, message: `quotes ${q.from}, which no longer exists`, others: [q.from] });
      } else if (q.hash && src.hash && q.hash !== src.hash) {
        out.push({ severity: "warn", code: "stale-quote", path: n.path, node: n.id, message: `quotes ${q.from}${q.field ? ` (${q.field})` : ""}, which changed after it was copied${who(src)}`, others: [q.from], fix: src.hash, key: `stale-quote|${n.id}|${q.from}|${q.hash}` });
      }
    }
  }

  const superseded = new Set<string>();
  for (const n of all) for (const s of n.supersedes ?? []) superseded.add(s);
  for (const e of edges) if (e.via === "link" && e.rel === "supersedes" && e.to) superseded.add(e.to);
  /** subject → claim → value → nodes */
  const claims = new Map<string, Map<string, Map<string, KbNode[]>>>();
  for (const n of all) {
    if (!n.claims || superseded.has(n.id) || n.generated) continue;
    const subjects = [...new Set([...n.about.flatMap((a) => (a.context ? [] : a.subject ? [a.subject] : a.ref ? [a.ref] : [])), ...n.is])];
    for (const s of subjects) {
      for (const [k, v] of Object.entries(n.claims)) {
        const byClaim = claims.get(s) ?? claims.set(s, new Map()).get(s)!;
        const byValue = byClaim.get(k) ?? byClaim.set(k, new Map()).get(k)!;
        const key = stable(v);
        byValue.set(key, [...(byValue.get(key) ?? []), n]);
      }
    }
  }
  for (const [s, byClaim] of claims) {
    for (const [k, byValue] of byClaim) {
      if (byValue.size < 2) continue;
      const sides = [...byValue].map(([v, ns]) => `${v} in ${ns.map((n) => `${n.id}${who(n)}`).join(", ")}`);
      const first = [...byValue.values()][0]![0]!;
      const members = [...byValue].map(([v, ns]) => `${v}=${ns.map((n) => n.id).sort().join(",")}`).sort();
      out.push({ severity: "warn", code: "contradiction", path: first.path, node: first.id, message: `${s} ${k}: ${sides.join(" vs ")}. A person decides which is right; mark the other superseded`, others: [...byValue.values()].flat().map((n) => n.id), key: `contradiction|${s}|${k}|${members.join("|")}` });
    }
  }
  return out;
}
