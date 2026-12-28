/**
 * The knowledge base answers the session gives the app (D0108, D0109): what is
 * about a part, a net or any node, as items the explorer can open.
 */
import type { KbAbout, KbItem } from "@zhinu/core";
import { aboutGrouped, incoming, own, resolve, type KbIndex } from "@zhinu/kb";
import type { OpenedKb } from "@zhinu/kb-host";

function item(index: KbIndex, id: string): KbItem | undefined {
  const n = own(index.nodes, id);
  if (!n) return undefined;
  return { id: n.id, title: n.title ?? n.path.split("/").pop()!, kind: n.kind, path: n.sidecar ?? n.path };
}

/**
 * Which design a lookup is from (paths relative to the workspace): a part's "points here" keeps what's in
 * this design's folder and explicit links, and leaves out mentions of the same name ("R1") in other designs'
 * files and mentions that could mean several things (batch 6 item 3, D0210).
 */
export interface KbScope {
  here?: string;
  others: string[];
}

const inside = (path: string, dir: string) => !!dir && (path === dir || path.startsWith(dir.endsWith("/") ? dir : `${dir}/`));

const NONE: ReadonlySet<string> = new Set();

export function kbAbout(kb: OpenedKb, ref: string, title: string, scope?: KbScope, /** Nodes this person isn't told of. */ gone: ReadonlySet<string> = NONE): KbAbout {
  const index = kb.index;
  const found = resolve(index, ref).filter((t) => !("node" in t && gone.has(t.node.id)));
  if (found.length !== 1) return { title, groups: [], pointsHere: [] };
  const t = found[0]!;
  const key = "node" in t ? t.node.id : t.subject.key;
  const grouped = aboutGrouped(index, key);
  const groups = Object.entries(grouped)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([kind, ns]) => ({ kind, items: ns.filter((n) => !gone.has(n.id)).map((n) => item(index, n.id)).filter((x): x is KbItem => !!x) }))
    .filter((g) => g.items.length);
  const seen = new Set<string>();
  const keep = (via: string, ambiguous: boolean, path: string) => {
    if (!scope) return true;
    if (scope.here && inside(path, scope.here)) return true;
    if (via === "link") return !ambiguous;
    if (ambiguous || scope.others.some((d) => d !== scope.here && inside(path, d))) return false;
    return true;
  };
  const pointsHere = incoming(index, key)
    .filter((e) => e.via === "link" || e.via === "mention")
    .flatMap((e) => {
      const from = item(index, e.from);
      const k = `${e.from}|${e.rel}`;
      if (!from || gone.has(e.from) || seen.has(k) || !keep(e.via, e.status === "ambiguous", from.path)) return [];
      seen.add(k);
      return [{ rel: e.rel, via: e.via, ...(e.text ? { text: e.text } : {}), from }];
    });
  return { title, groups, pointsHere };
}

/**
 * What links to or mentions a file of the knowledge base (D0120): every other
 * node or design that points at any node in it. One line per source file and
 * way of pointing, so the file viewer can list them as clickable backlinks.
 */
export function kbPointsHere(kb: OpenedKb, path: string, gone: ReadonlySet<string> = NONE): KbAbout["pointsHere"] {
  const index = kb.index;
  const here = Object.values(index.nodes).filter((n) => (n.path === path || n.sidecar === path) && !n.pointer && !gone.has(n.id));
  const seen = new Set<string>();
  const out: KbAbout["pointsHere"] = [];
  for (const n of here) {
    for (const e of incoming(index, n.id)) {
      if (e.via !== "link" && e.via !== "mention") continue;
      const from = item(index, e.from);
      if (!from || gone.has(e.from) || from.path === path) continue;
      const k = `${from.path}|${e.via}|${e.rel}|${e.text ?? ""}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ rel: e.rel, via: e.via, ...(e.text ? { text: e.text } : {}), from });
    }
  }
  return out.sort((a, b) => a.from.path.localeCompare(b.from.path));
}
