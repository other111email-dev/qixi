/**
 * Layout proposals drawn as they will be (D0309): the board with every pending proposal applied in the
 * page (placement ghosts moved, an autoroute's tracks and vias added, an unroute's tracks taken off), so
 * the board view's own drawing shows proposed copper in its layer's colour at its width and moved parts in
 * their real colours at the new spot. The "proposed" marking and the old spots are an overlay
 * (proposal-overlay in LayoutEditor). Nothing here changes the session's layout: Keep goes through
 * `layout.decide` (D0004, D0041).
 *
 * Also the card's list of what the proposals change (D0310): one line per part, track, via, pour or
 * removal, each with the points to frame when clicked. Plain code, no React.
 */
import { applyPlaceOps, rebaseOps, type Layout, type LayoutShape, type LayoutVia, type LayoutZone, type NmPoint, type PlaceOp, tentingWords, topCell, viasToCover } from "@zhinu/board";
import type { LayoutProposal } from "@zhinu/core";

/** The ops a proposal would do if kept now: its pending parts' moves (and flips), and its pending ops. Same as `layout.decide`. */
export function opsOf(db: Layout, p: LayoutProposal): PlaceOp[] {
  const top = topCell(db);
  const ops: PlaceOp[] = [];
  for (const x of p.parts) {
    if (x.status !== "pending") continue;
    const i = top.instances.find((q) => q.name === x.name);
    if (!i) continue;
    if (x.side && i.pcb && i.pcb.side !== x.side) ops.push({ op: "flip", names: [x.name] });
    ops.push({ op: "move_to", name: x.name, at: x.at, rotation: x.rotation });
  }
  // Index-based removals found by content on the board as it is (D0318), as layout.decide does.
  if (p.opsStatus === "pending" && p.ops) ops.push(...rebaseOps(db, p.ops, p.targets).ops);
  return ops;
}

export const isPending = (p: LayoutProposal) => p.opsStatus === "pending" || p.parts.some((x) => x.status === "pending");

/**
 * The layout with every pending proposal applied, in order; one that no longer applies (a part gone, an
 * index out of range) is left out and named in `failed`. Locks don't stop it (a proposal may move a locked
 * part only if the person keeps it; here it's only drawn).
 */
export function afterLayout(db: Layout, proposals: LayoutProposal[]): { db: Layout; applied: string[]; failed: string[] } {
  let out = db;
  const applied: string[] = [], failed: string[] = [];
  for (const p of proposals) {
    if (!isPending(p)) continue;
    const ops = opsOf(out, p);
    if (!ops.length) continue;
    try {
      out = applyPlaceOps(out, ops, { by: "proposal", origin: "ai", at: p.at }, { force: true }).db;
      applied.push(p.id);
    } catch {
      failed.push(p.id);
    }
  }
  return { db: out, applied, failed };
}

export type ChangeKind = "part" | "track" | "via" | "pour" | "teardrop" | "removed" | "other";
export interface LayoutChange {
  /** Unique on the card: `<proposal>:<n>`. */
  key: string;
  proposal: string;
  kind: ChangeKind;
  mark: "+" | "~" | "−";
  text: string;
  title?: string;
  /** A moved part's name. */
  part?: string;
  /** What to frame when clicked (nm). */
  points: NmPoint[];
  /** For drawing it: a proposed track or pour outline, a via, or the old copper an op removes. */
  shape?: LayoutShape;
  via?: LayoutVia;
  zone?: LayoutZone;
}

const mm = (nm: number) => `${+(nm / 1e6).toFixed(2)}`;
const geomPoints = (g: LayoutShape["geom"]): NmPoint[] => ("points" in g ? g.points : g.type === "arc" ? [g.start, g.mid, g.end] : g.type === "circle" ? [g.center] : "at" in g ? [g.at] : []);
const zonePoints = (z: LayoutZone): NmPoint[] => (z as { outline?: NmPoint[] }).outline ?? z.fills[0]?.points ?? [];
const trackText = (s: LayoutShape) => `${s.net ?? "no net"} on ${s.layer}${s.geom.type === "path" ? `, ${mm(s.geom.width)} mm, ${Math.max(1, s.geom.points.length - 1)} segment${s.geom.points.length > 2 ? "s" : ""}` : ""}`;

/** Teardrops come as commands and a set of stitching vias as one (D0551): told object by object, like the others. */
function plain(o: PlaceOp): PlaceOp[] {
  if (o.op !== "command") return [o];
  const c = o.command;
  if (c.op === "add_vias") return c.vias.map((via) => ({ op: "add_via", via }));
  if (c.op === "remove_vias") return c.indices.map((index) => ({ op: "remove_via", index }));
  return c.op === "add_zone" || c.op === "remove_zone" ? [c as PlaceOp] : [o];
}

/** What each pending proposal changes, one line per object. `db` is the layout before (where old copper is found). */
export function layoutChanges(db: Layout, proposals: LayoutProposal[]): LayoutChange[] {
  const top = topCell(db);
  const out: LayoutChange[] = [];
  for (const p of proposals) {
    let n = 0;
    const add = (c: Omit<LayoutChange, "key" | "proposal">) => out.push({ ...c, key: `${p.id}:${n++}`, proposal: p.id });
    for (const x of p.parts) {
      if (x.status !== "pending") continue;
      const i = top.instances.find((q) => q.name === x.name);
      add({ kind: "part", mark: "~", part: x.name, text: `${x.name} → (${mm(x.at.x)}, ${mm(x.at.y)}) ${x.rotation}°${x.side && i?.pcb && i.pcb.side !== x.side ? `, to the ${x.side}` : ""}`, title: x.why, points: [x.at, ...(i ? [i.at] : [])] });
    }
    if (p.opsStatus !== "pending") continue;
    for (const o of (p.ops ?? []).flatMap(plain)) {
      if (o.op === "add_shape") {
        const track = o.shape.purpose === "track";
        add({ kind: track ? "track" : "other", mark: "+", text: track ? trackText(o.shape) : `${o.shape.geom.type} on ${o.shape.layer}`, points: geomPoints(o.shape.geom), shape: o.shape });
      } else if (o.op === "add_via") add({ kind: "via", mark: "+", text: `via ${o.via.net ?? "no net"} at (${mm(o.via.at.x)}, ${mm(o.via.at.y)}), ${mm(o.via.diameter)}/${mm(o.via.drill)} mm`, points: [o.via.at], via: o.via });
      else if (o.op === "add_zone" && o.zone.teardrop) add({ kind: "teardrop", mark: "+", text: `teardrop ${o.zone.net ?? "no net"} on ${o.zone.layers.join(", ")}`, points: zonePoints(o.zone), zone: o.zone });
      else if (o.op === "add_zone") add({ kind: "pour", mark: "+", text: `pour ${o.zone.net ?? "no net"} on ${o.zone.layers.join(", ")}`, points: zonePoints(o.zone), zone: o.zone });
      else if (o.op === "set_zone") {
        const z = top.zones?.[o.index];
        add({ kind: "pour", mark: "~", text: `pour ${z?.net ?? `#${o.index}`}: ${Object.keys(o.settings).join(", ")} changed`, points: z ? zonePoints(z) : [], ...(z ? { zone: z } : {}) });
      } else if (o.op === "remove_zone") {
        const z = top.zones?.[o.index];
        add({ kind: "removed", mark: "−", text: `${z?.teardrop ? "teardrop" : "pour"} ${z?.net ?? `#${o.index}`} removed`, points: z ? zonePoints(z) : [], ...(z ? { zone: z } : {}) });
      } else if (o.op === "remove_via") {
        const v = top.vias?.[o.index];
        add({ kind: "removed", mark: "−", text: `via ${v?.net ?? `#${o.index}`} removed`, points: v ? [v.at] : [], ...(v ? { via: v } : {}) });
      } else if (o.op === "remove_shape" || (o.op === "command" && o.command.op === "remove_shape_at")) {
        const s = o.op === "remove_shape" ? top.shapes.find((x) => x.id === o.id) : top.shapes[(o.command as { index: number }).index];
        add({ kind: "removed", mark: "−", text: s ? `${s.purpose === "track" ? "track" : s.geom.type} ${s.purpose === "track" ? trackText(s) : `on ${s.layer}`} removed` : "a shape removed", points: s ? geomPoints(s.geom) : [], ...(s ? { shape: s } : {}) });
      } else if (o.op === "command" && o.command.op === "set_shape") {
        const c = o.command, was = top.shapes.find((x) => x.id === c.id), geom = c.geom ?? was?.geom, layer = c.layer ?? was?.layer;
        const word = (g: LayoutShape["geom"] | undefined) => (g?.type === "text" ? `text "${g.text}"` : (g?.type ?? "a shape"));
        const from = word(was?.geom), to = word(geom);
        add({ kind: "other", mark: "~", text: `${from === to ? from : `${from} → ${to}`} on ${layer ?? "?"} changed`, points: geom ? geomPoints(geom) : [], ...(was && geom && layer ? { shape: { ...was, layer, geom } } : {}) });
      } else if (o.op === "cover_vias") {
        const change = viasToCover(top.vias ?? [], o.tented, o.nets).change;
        add({ kind: "via", mark: "~", text: `${change.length} via${change.length === 1 ? "" : "s"}${o.nets ? ` of ${o.nets.join(", ")}` : ""} ${tentingWords(o.tented)}`, points: change.map((i) => top.vias![i]!.at) });
      } else if (o.op === "move_to") add({ kind: "part", mark: "~", part: o.name, text: `${o.name} → (${mm(o.at.x)}, ${mm(o.at.y)})${o.rotation !== undefined ? ` ${o.rotation}°` : ""}`, points: [o.at] });
      else if ("names" in o) add({ kind: "part", mark: "~", text: `${o.op} ${o.names.join(", ")}`, points: top.instances.filter((i) => o.names.includes(i.name)).map((i) => i.at) });
      else add({ kind: "other", mark: "~", text: o.op === "command" ? o.command.op.replace(/_/g, " ") : o.op.replace(/_/g, " "), points: [] });
    }
  }
  return out;
}

const KIND_NAMES: Record<ChangeKind, [string, string]> = { part: ["part", "parts"], track: ["track", "tracks"], via: ["via", "vias"], pour: ["pour", "pours"], teardrop: ["teardrop", "teardrops"], removed: ["removal", "removals"], other: ["other change", "other changes"] };
const ORDER: ChangeKind[] = ["part", "track", "via", "pour", "teardrop", "removed", "other"];

/** "12 tracks, 3 vias, 2 parts" (the card's title, D0191's counts by kind). */
export function changeCounts(list: LayoutChange[]): string {
  return ORDER.map((k) => [k, list.filter((c) => c.kind === k).length] as const).filter(([, n]) => n).map(([k, n]) => `${n} ${KIND_NAMES[k][n === 1 ? 0 : 1]}`).join(", ") || "nothing";
}

/** Grouped by kind for a big proposal (more than 8 lines, as D0191). */
export function changeGroupsOf(list: LayoutChange[]): { key: string; name: string; lines: LayoutChange[] }[] {
  return ORDER.map((k) => ({ key: `kind:${k}`, name: KIND_NAMES[k][1].replace(/^./, (c) => c.toUpperCase()), lines: list.filter((c) => c.kind === k) })).filter((g) => g.lines.length);
}
export const bigList = (list: LayoutChange[]) => list.length > 8;
