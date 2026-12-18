/**
 * Drag (KiCad's G, a mouse drag on the schematic): the wires that follow the moved things. One function for
 * both the editor's live preview and the `objects.drag` command (e15, D0487), so what the person sees while
 * dragging is what the drop gives.
 *
 * Ported idea from KiCad 9.0.8 eeschema/tools/sch_move_tool.cpp SCH_MOVE_TOOL::orthoLineDrag: an attached
 * wire parallel to the move stretches; otherwise its end slides along it and a new segment makes the 90°
 * bend. FITTED simplification (as before D0487): KiCad first tries to reuse another connected wire and
 * re-merges bends; we always add the bend. Buses attached to moving bus points stretch, with no bends.
 * The preview makes its plan once at the press, then each move starts again from the wires as they were
 * (our choice, not checked against KiCad's move loop tonight).
 *
 * Works on today's in-memory sheet (SheetDoc), plain or an immer draft; nothing here knows how files are laid out.
 */
import { symbolTransform, applyTransform } from "./geometry.ts";
import { busEntryEnd } from "./junctions.ts";
import type { Point, SheetDoc } from "./model.ts";

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const key = (p: Point) => `${r4(p.x)},${r4(p.y)}`;

type Seg = { uuid?: string | undefined; a: Point; b: Point };

/** The connection points that move with `ids` on this sheet: wire-layer and bus-layer. */
export interface MovingPoints {
  wire: Set<string>;
  bus: Set<string>;
}

/**
 * Points that move with the objects: a part's pins (only its own: a sub-sheet box's pins don't move with
 * a part beside it), a wire's ends, a label's spot, a bus entry's wire end (wire layer) and start (bus layer),
 * a bus's ends (bus layer). Read before the objects move.
 */
export function movingPointsOf(doc: SheetDoc, ids: ReadonlySet<string>): MovingPoints {
  const wire = new Set<string>(), bus = new Set<string>();
  for (const s of doc.symbols) {
    if (!s.uuid || !ids.has(s.uuid)) continue;
    const lib = doc.libSymbols[s.libId];
    if (!lib) continue;
    const t = symbolTransform(s.rotation, s.mirror);
    for (const p of lib.pins) if ((p.unit === 0 || p.unit === s.unit) && (p.bodyStyle === 0 || p.bodyStyle === s.bodyStyle)) wire.add(key(applyTransform(s.at, t, p.at)));
  }
  for (const w of doc.wires) if (w.uuid && ids.has(w.uuid)) (wire.add(key(w.a)), wire.add(key(w.b)));
  for (const l of doc.labels) if (l.uuid && ids.has(l.uuid)) wire.add(key(l.at));
  for (const e of doc.busEntries ?? []) if (e.uuid && ids.has(e.uuid)) (wire.add(key(busEntryEnd(e))), bus.add(key(e.at)));
  for (const b of doc.buses ?? []) if (b.uuid && ids.has(b.uuid)) (bus.add(key(b.a)), bus.add(key(b.b)));
  return { wire, bus };
}

/** What `followWires` did: wires it changed and the bend wires it added. */
export interface Followed {
  touched: string[];
  created: string[];
}

/**
 * Make the wires and buses not being moved follow the moving points by `delta` (mutates `doc.wires` and
 * `doc.buses`): buses stretch; a wire stretches when it runs along the move (or is diagonal), else its end
 * slides along it and a new wire bends to where the point went. Wires and buses dragged down to nothing go.
 * Junction dots are left to the caller (tidyJunctions).
 */
export function followWires(doc: Pick<SheetDoc, "wires" | "buses">, ids: ReadonlySet<string>, moving: MovingPoints, delta: Point, newId: () => string): Followed {
  const out: Followed = { touched: [], created: [] };
  const { x: dx, y: dy } = delta;
  for (const b of doc.buses ?? []) {
    if (b.uuid && ids.has(b.uuid)) continue;
    for (const end of ["a", "b"] as const) if (moving.bus.has(key(b[end]))) b[end] = { x: r4(b[end].x + dx), y: r4(b[end].y + dy) };
  }
  if (doc.buses) doc.buses = doc.buses.filter((b) => !(b.a.x === b.b.x && b.a.y === b.b.y));
  if (moving.wire.size) {
    const added: Seg[] = [];
    for (const w of doc.wires) {
      if (w.uuid && ids.has(w.uuid)) continue;
      for (const end of ["a", "b"] as const) {
        const p = w[end];
        if (!moving.wire.has(key(p))) continue;
        const target = { x: r4(p.x + dx), y: r4(p.y + dy) };
        const horizontal = w.a.y === w.b.y && w.a.x !== w.b.x, vertical = w.a.x === w.b.x && w.a.y !== w.b.y;
        if ((horizontal && dy === 0) || (vertical && dx === 0) || (!horizontal && !vertical)) w[end] = target;
        else {
          // Slide the end along the wire, then bend to where the pin went.
          const slid = horizontal ? { x: target.x, y: p.y } : { x: p.x, y: target.y };
          w[end] = slid;
          const uuid = newId();
          added.push({ uuid, a: slid, b: target });
          out.created.push(uuid);
        }
        if (w.uuid) out.touched.push(w.uuid);
      }
    }
    if (added.length) doc.wires.push(...(added as SheetDoc["wires"]));
  }
  doc.wires = doc.wires.filter((w) => !(w.a.x === w.b.x && w.a.y === w.b.y));
  return out;
}

/** A drag being previewed: made once when the press starts, then asked for each pointer position. */
export interface DragPreview {
  /** Ids of the wires and buses (not moved themselves) that follow: drawn by the preview instead of where they were. */
  followers: Set<string>;
  /** The followers (and their bends) for this offset: the same wires `objects.drag` would leave. */
  at(delta: Point): { wires: Seg[]; buses: Seg[] };
}

/**
 * The live preview of dragging `ids` on one sheet (e15, D0487): the wires and buses with an end on a moving
 * point are found once (no scan of the sheet per move), and each move runs `followWires` on copies of just
 * those, from where they were at the press, as `objects.drag` runs it on the whole sheet.
 */
export function dragPreview(doc: SheetDoc, ids: ReadonlySet<string>): DragPreview {
  const moving = movingPointsOf(doc, ids);
  const wires = doc.wires.filter((w) => !(w.uuid && ids.has(w.uuid)) && (moving.wire.has(key(w.a)) || moving.wire.has(key(w.b))));
  const buses = (doc.buses ?? []).filter((b) => !(b.uuid && ids.has(b.uuid)) && (moving.bus.has(key(b.a)) || moving.bus.has(key(b.b))));
  const followers = new Set([...wires, ...buses].flatMap((w) => (w.uuid ? [w.uuid] : [])));
  const copy = (w: Seg): Seg => ({ ...(w.uuid ? { uuid: w.uuid } : {}), a: { x: w.a.x, y: w.a.y }, b: { x: w.b.x, y: w.b.y } });
  return {
    followers,
    at(delta) {
      const mini = { wires: wires.map(copy) as SheetDoc["wires"], buses: buses.map(copy) as SheetDoc["buses"] };
      let n = 0;
      followWires(mini, ids, moving, delta, () => `preview-${++n}`);
      return { wires: mini.wires, buses: mini.buses };
    },
  };
}
