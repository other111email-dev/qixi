/**
 * What is drawn on a board itself (D0597): printed texts, boxes, lines, the outline; not the parts' own names, which are
 * their parts' (`move_text`). An agent finds one with its id (`get_layout_parts` drawn), and changes or takes it off in a
 * `place_parts` list, as `layout.edit` commands that were there before. mm in, nm out.
 */
import { type Geom, geomBox, type Layout, type LayoutShape, moveGeom, type NmPoint, normalize180, type PlaceOp, readsMirrored, shapeWord, topCell } from "@zhinu/board";

const nm = (v: number) => Math.round(v * 1e6);
const mm = (v: number) => `${+(v / 1e6).toFixed(4)}`;
const at = (p: NmPoint) => `(${mm(p.x)}, ${mm(p.y)})`;

/** What a change may say; a field left out stays. Lengths in mm. */
export interface DrawnEdit {
  id: string;
  text?: string | undefined; size?: number | undefined; rotation?: number | undefined; layer?: string | undefined;
  x?: number | undefined; y?: number | undefined; dx?: number | undefined; dy?: number | undefined;
  points?: NmPoint[] | undefined; width?: number | undefined; radius?: number | undefined;
}

/** The point a shape is placed by: a text's own, a circle's centre, else the middle of its box. */
function anchor(g: Geom): NmPoint {
  if (g.type === "text") return g.at;
  if (g.type === "circle") return g.center;
  const b = geomBox(g);
  return b ? { x: Math.round((b.x0 + b.x1) / 2), y: Math.round((b.y0 + b.y1) / 2) } : { x: 0, y: 0 };
}

const words = (s: LayoutShape) => {
  const g = s.geom, what = s.purpose === "track" ? "track" : shapeWord(g);
  const b = geomBox(g);
  const where = g.type === "text"
    ? `"${g.text}" at ${at(g.at)}, ${mm(g.size)} mm high${g.rotation ? `, ${g.rotation}°` : ""}${g.mirrored ? ", mirrored" : ""}`
    : b ? `from ${at({ x: b.x0, y: b.y0 })} to ${at({ x: b.x1, y: b.y1 })}` : "";
  return `${what} ${where} on ${s.layer}${s.net ? `, net ${s.net}` : ""}${s.purpose === "outline" ? " (board outline)" : ""}`;
};

const MOST = 150;
/** The shapes a `drawn` asks for: "all" (tracks left out), a layer's id, a net's name, else the words of a text. */
export function describeDrawn(db: Layout, want: string): string {
  const shapes = topCell(db).shapes, w = want.trim(), low = w.toLowerCase();
  const layer = db.technology.layers.find((l) => l.id.toLowerCase() === low)?.id;
  const list = low === "all" ? shapes.filter((s) => s.purpose !== "track")
    : layer ? shapes.filter((s) => s.layer === layer)
    : shapes.filter((s) => s.net === w || (s.geom.type === "text" && s.geom.text.toLowerCase().includes(low)));
  if (!list.length) return `Nothing drawn on the board itself${low === "all" ? "" : ` for "${w}" (a layer's id, a net, words of a text, or "all"; a part's own name is moved with move_text)`}.`;
  return `Drawn on the board itself${low === "all" ? " (tracks left out)" : ""}, ${list.length}: mm, by id, for place_parts edit_drawn / delete_drawn.\n${list.slice(0, MOST).map((s) => `${s.id ?? "(no id yet: saved with the next change)"}: ${words(s)}`).join("\n")}${list.length > MOST ? `\n… ${list.length - MOST} more: ask for one layer or a text's words.` : ""}`;
}

const TEXT_ONLY = ["text", "size", "rotation"] as const;

function changed(db: Layout, s: LayoutShape, e: DrawnEdit): { layer?: string; geom: Geom } {
  let g = s.geom;
  const not = TEXT_ONLY.filter((k) => e[k] !== undefined);
  if (g.type !== "text" && not.length) throw new Error(`${e.id} is a ${shapeWord(g)}: ${not.join(", ")} ${not.length === 1 ? "is" : "are"} for texts`);
  if (e.radius !== undefined && g.type !== "circle") throw new Error(`${e.id} is a ${shapeWord(g)}: radius is for circles`);
  if (e.points && g.type !== "polygon" && g.type !== "path") throw new Error(`${e.id} is a ${shapeWord(g)}: points are for boxes, polygons and paths`);
  if (e.width !== undefined && g.type === "text") throw new Error(`${e.id} is a text: size sets its height`);
  if ((e.x === undefined) !== (e.y === undefined)) throw new Error(`${e.id}: give x and y together (or dx / dy)`);
  if (g.type === "text") {
    if (e.text !== undefined) {
      if (!e.text.trim()) throw new Error(`${e.id}: an empty text can't be seen: delete_drawn takes it off`);
      g = { ...g, text: e.text };
      delete g.template;
    }
    if (e.rotation !== undefined) g = { ...g, rotation: normalize180(e.rotation) };
    if (e.size !== undefined) {
      const k = nm(e.size) / g.size;
      g = { ...g, size: nm(e.size), ...(g.width !== undefined ? { width: Math.round(g.width * k) } : {}), ...(g.thickness !== undefined ? { thickness: Math.max(1, Math.round(g.thickness * k)) } : {}) };
    }
    // Put on the other side, it reads from there. On its own side it stays as it was written.
    if (e.layer !== undefined && readsMirrored(db.technology, e.layer) !== readsMirrored(db.technology, s.layer)) g = { ...g, mirrored: readsMirrored(db.technology, e.layer) };
  }
  if (e.radius !== undefined && g.type === "circle") g = { ...g, radius: nm(e.radius) };
  if (e.points) {
    const points = e.points.map((p) => ({ x: nm(p.x), y: nm(p.y) })), least = g.type === "path" ? 2 : 3;
    if (points.length < least) throw new Error(`${e.id}: a ${g.type} needs at least ${least} points`);
    if (g.type === "polygon") {
      g = { ...g, points };
      delete g.holes;
    } else if (g.type === "path") g = { ...g, points };
  }
  if (e.width !== undefined && g.type !== "text") g = { ...g, width: nm(e.width) };
  const from = anchor(g);
  const by = { x: (e.x !== undefined ? nm(e.x) - from.x : 0) + nm(e.dx ?? 0), y: (e.y !== undefined ? nm(e.y) - from.y : 0) + nm(e.dy ?? 0) };
  if (by.x || by.y) g = moveGeom(g, (p) => ({ x: p.x + by.x, y: p.y + by.y }));
  return { ...(e.layer !== undefined ? { layer: e.layer } : {}), geom: g };
}

/** The shapes of the board as a list of changes goes on: a second change of one sees the first. */
export class Drawn {
  private readonly db: Layout;
  private readonly shapes: Map<string, LayoutShape>;
  constructor(db: Layout) {
    this.db = db;
    this.shapes = new Map(topCell(db).shapes.flatMap((s) => (s.id ? [[s.id, s] as const] : [])));
  }
  private of(id: string): LayoutShape {
    const s = this.shapes.get(id);
    if (!s) throw new Error(`Nothing drawn on the board has the id "${id}": get_layout_parts with drawn lists them (a pending proposal's aren't on it yet)`);
    return s;
  }
  edit(e: DrawnEdit): { op: PlaceOp; text: string } {
    const was = this.of(e.id), c = changed(this.db, was, e), now: LayoutShape = { ...was, ...c };
    if (JSON.stringify(now) === JSON.stringify(was)) throw new Error(`Nothing to change on ${e.id}: give text, x and y, dx / dy, rotation, size, layer, points, width or radius`);
    this.shapes.set(e.id, now);
    return { op: { op: "command", command: { op: "set_shape", cell: this.db.top, id: e.id, ...c } }, text: `${e.id}: ${words(was)} → ${words(now)}.` };
  }
  remove(ids: string[]): { ops: PlaceOp[]; text: string } {
    const gone = ids.map((id) => {
      const s = this.of(id);
      this.shapes.delete(id);
      return s;
    });
    return { ops: ids.map((id) => ({ op: "remove_shape", id })), text: gone.map((s) => `Taken off: ${s.id}, ${words(s)}.`).join("\n") };
  }
}
