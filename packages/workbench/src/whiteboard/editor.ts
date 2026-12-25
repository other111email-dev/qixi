/**
 * The shared whiteboard's edits (Zhinü D0142, D0173; shared in batch 9, D0228), over a `WhiteboardStore`:
 * make, rename and delete whiteboards; put, move and remove shapes; give a drawing its meaning (a block,
 * a text note); the whiteboard's own pen strokes. Each edit changes the board in memory and saves the
 * whole board through the store (Niulang: `kb.whiteboard.put`). Every new shape and stroke says who made
 * it (D0016; the session stamps it again from the connection, so it can't be claimed).
 *
 * Zhinü's own whiteboard panel edits through design commands instead (`sketch.shapes.put`, …: one
 * entry each in the design's history and undo) and only shares the drawing (draw.ts, view.ts).
 */
import { bbox, type KbWhiteboard, whiteboardFileName, type Pt, type SketchShape, type Stroke, type StrokeAuthor, strokeOutline } from "@zhinu/core";
import type { WhiteboardStore } from "../adapters.ts";
import { shapeNow, withWords } from "./shape-words.ts";

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/**
 * "Whiteboard 1", "Whiteboard 2", …: a name no board has yet, compared as the knowledge base keeps them (the same file
 * name, `whiteboardFileName`, collides there) and ignoring case.
 */
export function freeName(taken: string[], base = "Whiteboard"): string {
  const key = (n: string) => whiteboardFileName(n).toLowerCase();
  const have = new Set(taken.map(key));
  for (let i = 1; ; i++) {
    const n = `${base} ${i}`;
    if (!have.has(key(n))) return n;
  }
}

export interface WhiteboardEditor {
  /** A new, empty whiteboard (named "Whiteboard N" when no name is given); its id. */
  create(name?: string): Promise<string>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Add or replace shapes (by id). */
  put(id: string, shapes: SketchShape[]): Promise<void>;
  /** Change only a shape's words, on the shape as it is by then; `fresh`: make it if it isn't there, else it was deleted and this rejects. */
  words(id: string, shape: SketchShape, text: string, fresh?: boolean): Promise<void>;
  /** Move shapes by (dx, dy) whiteboard units; links follow their blocks. */
  move(id: string, ids: string[], dx: number, dy: number): Promise<void>;
  removeShapes(id: string, ids: string[]): Promise<void>;
  /** A sticky note with this text at a point. */
  note(id: string, at: Pt, text: string): Promise<string>;
  /** A drawing (one of the board's strokes) becomes a block with this label, in its box: the stroke goes, one save. */
  makeBlock(id: string, strokeId: string, label: string): Promise<string>;
  /** The whiteboard's own pen strokes. */
  addStrokes(id: string, strokes: Stroke[]): Promise<void>;
  eraseStrokes(id: string, ids: string[]): Promise<void>;
}

/** Per store, home and whiteboard (copied cells share whiteboard ids), the last change asked for: a change reads the whole whiteboard and writes it whole, so each takes its turn. */
const turns = new WeakMap<WhiteboardStore, Map<string, Promise<unknown>>>();
function inTurn<R>(store: WhiteboardStore, id: string, f: (s: ReturnType<NonNullable<WhiteboardStore["here"]>>) => Promise<R>): Promise<R> {
  const here = store.here?.() ?? store, key = `${store.home ?? ""}\u0001${id}`;
  const last = turns.get(store) ?? new Map<string, Promise<unknown>>();
  turns.set(store, last);
  const run = (last.get(key) ?? Promise.resolve()).then(() => f(here));
  last.set(key, run.catch(() => undefined));
  return run;
}

export function whiteboardEditor(store: WhiteboardStore, by: StrokeAuthor): WhiteboardEditor {
  /** Change one board and save it whole. */
  const edit = async (id: string, f: (b: KbWhiteboard) => KbWhiteboard) => inTurn(store, id, async (s) => s.put(f(await s.get(id))));
  const typed = { strokes: [] as string[], source: "typed" as const, by };
  /** Shapes added, or put in the place of those with their ids. */
  const placed = (b: KbWhiteboard, shapes: SketchShape[]): KbWhiteboard => {
    const byId = new Map(shapes.map((s) => [s.id, { ...s, by: s.by ?? by }]));
    return { ...b, shapes: [...b.shapes.map((s) => byId.get(s.id) ?? s), ...[...byId.values()].filter((s) => !b.shapes.some((x) => x.id === s.id))] };
  };
  return {
    async create(name) {
      const here = store.here?.() ?? store;
      const list = await here.list();
      const id = newId();
      // Named among the store's own (boards kept elsewhere, a `group`, are in another folder).
      await here.put({ id, name: name?.trim() || freeName(list.filter((b) => !b.group).map((b) => b.name)), strokes: [], shapes: [] });
      return id;
    },
    rename: (id, name) => inTurn(store, id, (s) => s.rename(id, name.trim())),
    remove: (id) => inTurn(store, id, (s) => s.remove(id)),
    put: (id, shapes) => edit(id, (b) => placed(b, shapes)),
    words: (id, shape, text, fresh) => edit(id, (b) => placed(b, [withWords(shapeNow(b.shapes, shape, fresh), text)])),
    move: (id, ids, dx, dy) =>
      edit(id, (b) => ({ ...b, shapes: b.shapes.map((s) => (ids.includes(s.id) ? moved(s, dx, dy) : s)) })),
    removeShapes: (id, ids) =>
      // Links to a removed shape go with it.
      edit(id, (b) => ({ ...b, shapes: b.shapes.filter((s) => !ids.includes(s.id) && !(s.kind === "link" && (ids.includes(s.from) || ids.includes(s.to)))) })),
    async note(id, at, text) {
      const sid = newId();
      await edit(id, (b) => ({ ...b, shapes: [...b.shapes, { id: sid, kind: "sticky", at, text, w: 40, h: 30, color: "yellow", ...typed }] }));
      return sid;
    },
    async makeBlock(id, strokeId, label) {
      const sid = newId();
      await edit(id, (b) => {
        const st = b.strokes.find((s) => s.id === strokeId);
        if (!st) throw new Error(`No drawing ${strokeId} on this whiteboard`);
        const r = bbox(strokeOutline(st));
        const box = { x: r.x, y: r.y, w: Math.max(r.w, 4), h: Math.max(r.h, 4) };
        return { ...b, strokes: b.strokes.filter((s) => s.id !== strokeId), shapes: [...b.shapes, { id: sid, kind: "block", box, label, ...typed, source: "drawn", strokes: [strokeId] }] };
      });
      return sid;
    },
    addStrokes: (id, strokes) => edit(id, (b) => ({ ...b, strokes: [...b.strokes, ...strokes.map((s) => ({ ...s, by: s.by ?? by }))] })),
    eraseStrokes: (id, ids) => edit(id, (b) => ({ ...b, strokes: b.strokes.filter((s) => !ids.includes(s.id)) })),
  };
}

/** A shape moved by (dx, dy). */
function moved(s: SketchShape, dx: number, dy: number): SketchShape {
  const p = (q: Pt) => ({ ...q, x: q.x + dx, y: q.y + dy });
  switch (s.kind) {
    case "outline":
    case "keepout":
      return { ...s, points: s.points.map(p) };
    case "region":
    case "block":
    case "image":
      return { ...s, box: { ...s.box, x: s.box.x + dx, y: s.box.y + dy } };
    case "link":
      return { ...s, path: s.path.map(p) };
    default:
      return { ...s, at: p(s.at) };
  }
}

/** A whiteboard store kept in memory (tests, and a page with no server yet). */
export function memoryWhiteboards(initial: KbWhiteboard[] = []): WhiteboardStore & { boards: Map<string, KbWhiteboard> } {
  const boards = new Map(initial.map((b) => [b.id, structuredClone(b)]));
  const fns = new Set<() => void>();
  const changed = () => fns.forEach((f) => f());
  const get = (id: string) => {
    const b = boards.get(id);
    if (!b) throw new Error(`No whiteboard ${id}`);
    return b;
  };
  return {
    boards,
    list: async () => [...boards.values()].map((b) => ({ id: b.id, name: b.name })),
    get: async (id) => structuredClone(get(id)),
    put: async (b) => (boards.set(b.id, structuredClone(b)), changed()),
    rename: async (id, name) => (boards.set(id, { ...get(id), name }), changed()),
    remove: async (id) => (boards.delete(id), changed()),
    subscribe: (f) => (fns.add(f), () => void fns.delete(f)),
  };
}
