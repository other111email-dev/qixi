/**
 * Which ratsnest lines the layout window draws (batch 29 f1, D0496), apart from the editor so it can be tested.
 */
import { type Instance, type Layout, ratsnest, type RatLine, topCell } from "@zhinu/board";

/**
 * The ratsnest lines to draw (batch 29 f1, D0496). `all`: the whole board's (asked for). Otherwise only the moments:
 * the nets of the parts moving (a drag, e15 D0487) or picked, and of the parts a pending placement proposal moves
 * (`proposed`: the layout with it applied; `beforeOf`: the same, held Before, so those nets as they are now).
 * `pieces`: the pads' copper pieces from the worker; until they come, copper isn't counted for the moments and the
 * whole ratsnest waits (nothing here may compute connectivity on the main thread).
 * During a drag the still nets are worked out once per drag (same layout, same parts) and each pointer move redoes only
 * the moved parts' nets.
 */
let ratCache: { db: Layout; names: string; all: boolean; pieces: ReadonlyMap<string, string> | undefined; nets: Set<string>; still: RatLine[] } | undefined;
export function ratsnestLines(db: Layout, o: { all: boolean; preview?: ReadonlyMap<string, Instance> | undefined; selected?: string[]; proposed?: Layout | undefined; beforeOf?: Layout | undefined; pieces: ReadonlyMap<string, string> | undefined }): RatLine[] {
  const pieces = o.pieces ?? new Map<string, string>();
  if (o.all && !o.pieces) return [];
  const top = topCell(db);
  const netsOf = (names: Iterable<string>) => {
    const want = new Set(names), nets = new Set<string>();
    for (const i of top.instances) if (want.has(i.name)) for (const n of i.pcb?.nets ?? Object.values(i.block?.nets ?? {})) if (n) nets.add(n);
    return nets;
  };
  // A placement proposal: its moved parts, where it puts them (or where they are, held Before).
  const prop = o.proposed ?? o.beforeOf;
  if (prop && !o.preview?.size) {
    const moved = new Map<string, Instance>();
    const was = new Map(top.instances.map((i) => [i.name, i]));
    for (const i of topCell(prop).instances) {
      const w = was.get(i.name);
      if (w && (w.at.x !== i.at.x || w.at.y !== i.at.y || (w.rotation ?? 0) !== (i.rotation ?? 0) || !!w.mirror !== !!i.mirror)) moved.set(i.name, i);
    }
    if (moved.size && !o.all) {
      const nets = netsOf(moved.keys());
      return ratsnest(db, { pieces, skip: (n) => !nets.has(n), ...(o.proposed ? { override: moved } : {}) });
    }
  }
  if (!o.preview?.size) {
    if (o.all) return ratsnest(db, { pieces });
    if (!o.selected?.length) return [];
    const nets = netsOf(o.selected);
    return nets.size ? ratsnest(db, { pieces, skip: (n) => !nets.has(n) }) : [];
  }
  const names = [...o.preview.keys()].sort().join("\n");
  if (ratCache?.db !== db || ratCache.names !== names || ratCache.all !== o.all || ratCache.pieces !== o.pieces) {
    const nets = netsOf(o.preview.keys());
    ratCache = { db, names, all: o.all, pieces: o.pieces, nets, still: o.all ? ratsnest(db, { pieces, skip: (n) => nets.has(n) }) : [] };
  }
  const { nets, still } = ratCache;
  return [...(o.all ? still : []), ...ratsnest(db, { pieces, override: o.preview, skip: (n) => !nets.has(n) })];
}

export const forgetRatsnestCache = (): void => void (ratCache = undefined);
