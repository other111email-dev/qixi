/**
 * What a feature or a named face is called by (batch 43 rn2): its id, else its title or name. Titles aren't unique: a
 * new pad is "Pad 1" in every part, so one that fits several is refused with their ids instead of taking the first
 * (which could change another part without a word). Where the body is known, only that body's count.
 */
import type { Feature, NamedRef } from "@niulang/core";
import type { Located, NiulangData } from "./kb.ts";

const low = (s: string) => s.trim().toLowerCase();

/** The one of `hits` that is meant: the only one, else refused with every id. */
function only<T>(hits: T[], asked: string, kind: string, say: (x: T) => string): T | undefined {
  if (hits.length > 1) throw new Error(`"${asked}" fits ${hits.length} ${kind}: ${hits.slice(0, 12).map(say).join(", ")}${hits.length > 12 ? ` and ${hits.length - 12} more` : ""}. Give the id of the one you mean`);
  return hits[0];
}

/** A feature by id, title, or the name its kind gave it ("Pad 1"); undefined when there is none. `body`: only that body's, except by id. */
export function featureNamed(d: NiulangData, x: string, body?: string): Located<Feature> | undefined {
  const byId = d.features.get(x);
  if (byId && !byId.value.deleted) return byId;
  const live = [...d.features.values()].filter((f) => !f.value.deleted && (!body || f.value.body === body));
  const say = (f: Located<Feature>) => `${f.value.id} (${f.value.title}, in ${d.items.get(f.item ?? "")?.value.title ?? f.value.body})`;
  return only(live.filter((f) => low(f.value.title) === low(x)), x, "features", say) ?? only(live.filter((f) => low(f.value.typeName ?? "") === low(x)), x, "features", say);
}

/** A named face or edge set by id, name or an earlier name; undefined when there is none. `bodies`: only on those, except by id. */
export function refNamed(d: NiulangData, x: string, bodies?: readonly string[]): NamedRef | undefined {
  const byId = d.refs.get(x)?.value;
  if (byId) return byId;
  const on = [...d.refs.values()].map((r) => r.value).filter((r) => !bodies || bodies.includes(r.body));
  const say = (r: NamedRef) => `${r.id} (on ${d.bodies.get(r.body)?.value.title ?? r.body}${r.lost ? ", lost" : ""})`;
  const pick = (hits: NamedRef[]) => {
    const live = hits.filter((r) => !r.lost);
    return only(live.length ? live : hits, x, "faces", say);
  };
  return pick(on.filter((r) => low(r.name) === low(x))) ?? pick(on.filter((r) => r.aliases.some((a) => low(a) === low(x))));
}

/** The part (cell) a body is in. */
export const partOf = (d: NiulangData, body: string): string | undefined => d.trees.get(body)?.item ?? d.bodies.get(body)?.item;
const titleOf = (d: NiulangData, item: string) => d.items.get(item)?.value.title ?? item;

/** A feature works on a body of its own part (Qixi Q0105): another part's, given beside `item`, is refused before anything is written. */
export function ownBody(d: NiulangData, item: string | undefined, body: string | undefined): void {
  const of = body && item?.trim() ? partOf(d, body) : undefined;
  if (!of || of === item) return;
  const mine = titleOf(d, item!), theirs = titleOf(d, of), name = d.bodies.get(body!)?.value.title ?? body!;
  // A part's only body is often named after it: "Lid (Lid) is a body of Lid" says it three times.
  const what = name === theirs || name === `${theirs} (${theirs})` ? "The body" : name;
  throw new Error(`${what} belongs to ${theirs}, not to ${mine}: a feature works on a body of its own part. Nothing was changed: pick a body of ${mine}, or make the feature in ${theirs}`);
}

/**
 * The edges and faces a feature is given are its own part's (Qixi Q0105). `picks`: what was asked, in any of the shapes a
 * feature takes them: `edges` ({between} or {of}), `faces`, `edge`. A name nobody has is left for what names it.
 */
export function ownFaces(d: NiulangData, item: string | undefined, body: string | undefined, picks: Record<string, unknown>): void {
  const mine = item?.trim() || (body && partOf(d, body));
  if (!mine) return;
  const bodies = body ? [body] : [...d.bodies.values()].filter((b) => b.item === mine).map((b) => b.value.id);
  const one = (x: unknown, what: string) => {
    if (typeof x !== "string") return;
    const r = refNamed(d, x, bodies) ?? (body ? undefined : refNamed(d, x)), of = r && partOf(d, r.body);
    if (r && of && of !== mine) throw new Error(`${what}${r.name} is on ${titleOf(d, of)}, not on ${titleOf(d, mine)}: a feature takes the edges and faces of its own part. Nothing was changed: pick on ${titleOf(d, mine)}`);
  };
  const edge = (e: unknown) => {
    if (typeof e === "string") return one(e, "");
    const p = e as { between?: unknown; of?: unknown } | null | undefined;
    if (Array.isArray(p?.between)) for (const x of p.between) one(x, "the edge at ");
    else one(p?.of, "the edges around ");
  };
  for (const k of ["edges", "faces"]) if (Array.isArray(picks[k])) for (const e of picks[k] as unknown[]) edge(e);
  edge(picks.edge);
}
