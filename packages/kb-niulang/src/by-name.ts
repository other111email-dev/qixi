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
