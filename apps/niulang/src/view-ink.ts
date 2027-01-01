/**
 * Ink on the 3D view (batch 9 item 9, Niulang D0019; the space is Zhinü's `ViewInkSpace`, D0224 §5, D0227):
 * a stroke is kept with the camera it was drawn from, in CSS px of the view at that camera. While the
 * camera is that camera, the ink layer draws it like any window's ink; once the camera turns, the view draws
 * it faded where it was and offers "Back to this view". It never claims to stick to the model (FITTED: a
 * markup on a viewpoint, as CAD review tools do).
 *
 * Niulang D0128 (2026-11-28): D0085's trial (fade-in near its camera, the camera eased onto the drawing on
 * release) is reversed on Ben's word; the lighter ghosts and the "Back to view N" bar of D0081 are back.
 *
 * The mapping between the view as drawn and the view now: the camera's field of view is vertical, so the
 * picture scales with the view's height, about its centre (a wider window shows more at the sides).
 *
 * Ink embedded in 3D (Niulang D0220, batch 25 L4): a stroke kept with a reading in the model (`world`, ink file
 * v2) is drawn by the 3D view itself from every other camera: on the faces (`surface`), as the symbol it was
 * read as (ring, arrow, segment, marker), or, off the part (`hung`), pinned in space as a ghost. Only strokes
 * with no reading (older ink, or "Keep it flat") stay 2D ghosts; "Back to view N" stays for every other camera
 * with ink. From the camera it was drawn at, every stroke is drawn by the ink layer as before.
 *
 * Niulang 0222 (batch 26 N6): ink follows its face after a change (`followMarks`, written back so the file says where
 * it is), text and step numbers lie on their face or plane, a mark on a hole shows at its open ends, any stroke can be
 * shown through the part, and the Older-ink pills are named by where their camera looks from, with colour dots and a
 * description on hover that also lights that view's ink.
 */
import { clockTime } from "@qixi/workbench";
import { type CameraView, inkSpaceKey, type InkSpace, type InkWorld, type Stroke, type ViewInkSpace } from "@zhinu/core";
import { anchorStored, type BodyMoves, followWorld, type InkBody, type InkTextBox, isMoved, projectPoint, showMoved, viewFromName } from "@niulang/core";
import type { DrawTarget, InkMark } from "@qixi/workbench";

/** A mark as the 3D view keeps it: with its strokes' reading in the model, when it has one (Niulang D0220). */
export type ViewInkMark = InkMark & { world?: InkWorld[] };

type Pt = { x: number; y: number };
type Rect = { left: number; top: number; width: number; height: number };

export const isView = (s: InkSpace): s is ViewInkSpace => s.type === "view";

/** The place ink drawn now goes to: this item, this camera, this size. */
export function viewSpace(item: string, title: string | undefined, camera: CameraView, size: [number, number]): ViewInkSpace {
  return { type: "view", item, camera, size, ...(title ? { title } : {}) };
}

/** Is `s` drawn from the camera the view has now (same key: position and target to 0.01 mm). */
export const sameCamera = (s: ViewInkSpace, now: ViewInkSpace) => inkSpaceKey(s) === inkSpaceKey(now);

/** A point of `s` (px of the view as drawn) on screen in the view's rect now. */
export function viewToClient(s: ViewInkSpace, rect: Rect, p: Pt): Pt {
  const k = rect.height / (s.size[1] || 1);
  return { x: rect.left + rect.width / 2 + (p.x - s.size[0] / 2) * k, y: rect.top + rect.height / 2 + (p.y - s.size[1] / 2) * k };
}

/** Screen px → px of the view as drawn in `s`. */
export function clientToView(s: ViewInkSpace, rect: Rect, x: number, y: number): Pt {
  const k = (s.size[1] || 1) / (rect.height || 1);
  return { x: s.size[0] / 2 + (x - rect.left - rect.width / 2) * k, y: s.size[1] / 2 + (y - rect.top - rect.height / 2) * k };
}

/** How strongly another camera's ink is drawn (Niulang D0081, back in D0128): lighter, so it reads as older. */
export const GHOST_ALPHA = 0.18;

/** How strongly a note hung off the part is drawn from another camera (Niulang D0220): a ghost, a little stronger than a 2D one since it sits where it was meant. FITTED. */
export const HUNG_ALPHA = 0.35;

/** A stroke's reading that lies in the model (not flat): drawn by the 3D view from other cameras. */
const inModel = (w: InkWorld | undefined): w is InkWorld => !!w && w.kind !== "flat" && w.points.length >= 1;
const worldOf = (m: InkMark, stroke: string) => (m as ViewInkMark).world?.find((w) => w.stroke === stroke);

/** A stroke of a mark with no place in the model: kept flat, or older than the reading (Qixi Q0088). */
export const flatStroke = (m: InkMark, stroke: string): boolean => !inModel(worldOf(m, stroke));

/** A person's drawings at this camera with a flat stroke, and how many of those: what "Put it in 3D" reads (Qixi Q0088). */
export function flatHere(marks: InkMark[], now: ViewInkSpace): { marks: string[]; strokes: number } {
  const here = marks.filter((x) => isView(x.space) && sameCamera(x.space, now) && x.origin === "human")
    .map((x) => ({ id: x.id, n: x.strokes.filter((st) => flatStroke(x, st.id)).length })).filter((x) => x.n);
  return { marks: here.map((x) => x.id), strokes: here.reduce((n, x) => n + x.n, 0) };
}

/** A view (camera) of this item with ink, other than the one shown now (Niulang D0128, 0222). */
export interface OtherView {
  /** Its space key (stable: the pills and the hover light are keyed by it). */
  key: string;
  space: ViewInkSpace;
  /** Its strokes with no place in the model (older ink, kept flat): faded as 2D ghosts. */
  marks: InkMark[];
  /** All its strokes. */
  strokes: number;
  /** What its pill says: where its camera looks from ("From top"), with what's in it when two views share that ("From top · ring Ø6"). */
  name: string;
  /** Up to three ink colours drawn from it, for the pill's dots. */
  colors: string[];
  /** The pill's hover: direction, when and by whom, how many strokes, what they were read as. */
  description: string;
}

/** The short "what's in it" of a view, from its first reading: "ring Ø6", "text "test"", "hole Ø3". */
function shortWhat(marks: InkMark[]): string {
  const ws = marks.flatMap((m) => ((m as ViewInkMark).world ?? []).filter(inModel));
  const w = ws[0];
  if (w?.ring) return `ring Ø${+(2 * w.ring.hole).toFixed(2)}`;
  if (w?.hole) return `hole Ø${+w.hole.diameter.toFixed(2)}`;
  const t = marks.flatMap((m) => m.strokes).find((st) => st.shape === "text" && st.text);
  if (t) return `"${t.text!.slice(0, 16)}"`;
  if (w) return w.kind === "surface" ? "on the part" : w.kind;
  const n = marks.reduce((k, m) => k + m.strokes.length, 0);
  return `${n} stroke${n === 1 ? "" : "s"}`;
}

/**
 * The views (cameras) of this item that have ink, other than the one shown now: each is offered "Back to view N"
 * as before (Niulang D0128), and only its strokes with no place in the model (older ink, kept flat, text) fade as
 * 2D ghosts in `marks`; the rest the 3D view draws in the model (Niulang D0220). `strokes`: all of the view's.
 * Named by direction (Niulang 0222): the same name whichever view is current, in the order they were first drawn.
 */
export function otherViews(marks: InkMark[], now: ViewInkSpace): OtherView[] {
  const m = new Map<string, { space: ViewInkSpace; marks: InkMark[]; all: InkMark[]; strokes: number; first: string }>();
  for (const x of marks) {
    if (!isView(x.space) || x.space.item !== now.item || sameCamera(x.space, now)) continue;
    const k = inkSpaceKey(x.space);
    const g = m.get(k) ?? { space: x.space, marks: [], all: [], strokes: 0, first: x.at ?? "" };
    const flat = x.strokes.filter((st) => !inModel(worldOf(x, st.id)));
    if (flat.length || !x.strokes.length) g.marks.push(flat.length === x.strokes.length ? x : { ...x, strokes: flat });
    g.all.push(x);
    g.strokes += x.strokes.length;
    if ((x.at ?? "") < g.first) g.first = x.at ?? "";
    m.set(k, g);
  }
  const list = [...m.entries()].sort(([ka, a], [kb, b]) => (a.first < b.first ? -1 : a.first > b.first ? 1 : ka.localeCompare(kb)));
  const dir = list.map(([, g]) => viewFromName(g.space.camera));
  return list.map(([key, g], i) => {
    const same = dir.filter((d) => d === dir[i]).length > 1;
    let name = same ? `${dir[i]} · ${shortWhat(g.all)}` : dir[i]!;
    // Still the same (two views from the top, both with a ring): numbered in the order they were drawn.
    const twins = list.filter((_, j) => j < i && (same ? `${dir[j]} · ${shortWhat(list[j]![1].all)}` : dir[j]) === name).length;
    if (twins) name = `${name} (${twins + 1})`;
    const colors = [...new Set(g.all.flatMap((x) => x.strokes.map((st) => st.color ?? "ink")))].slice(0, 3);
    const newest = g.all.reduce((a, b) => ((b.at ?? "") > (a.at ?? "") ? b : a));
    const who = [...new Set(g.all.map((x) => (x.origin === "ai" ? `agent ${x.by}` : x.by)))].join(", ");
    const words = g.all.flatMap((x) => ((x as ViewInkMark).world ?? []).filter((w) => inModel(w) && w.words).map((w) => w.words));
    const texts = g.all.flatMap((x) => x.strokes.filter((st) => (st.shape === "text" || st.shape === "step") && st.text && !inModel(worldOf(x, st.id))).map((st) => `${st.shape === "step" ? "step" : "text"} "${st.text}"`));
    const when = newest.at ? clockTime(newest.at, { dateStyle: "medium", timeStyle: "short" }) : "";
    const description = [
      `${dir[i]}: ${g.strokes} stroke${g.strokes === 1 ? "" : "s"}${who ? ` by ${who}` : ""}${when ? `, ${when}` : ""}`,
      ...[...words, ...texts].slice(0, 4).map((w) => `- ${w}`),
      ...(words.length + texts.length > 4 ? [`- and ${words.length + texts.length - 4} more`] : []),
      "Click to turn the camera back to where it was drawn.",
    ].join("\n");
    return { key, space: g.space, marks: g.marks, strokes: g.strokes, name, colors, description };
  });
}

/** A stroke drawn by the 3D view: model points (mm), its colour and width as drawn (px at its camera), how strong. */
export interface WorldLine {
  mark: string; stroke: string; kind: InkWorld["kind"]; points: InkWorld["points"]; color: string; width: number; alpha: number;
  /** The view it was drawn from (its space key): the Older-ink pill's hover lights it. */
  view: string;
  /** Show through (Niulang 0222): also drawn see-through when the part is in front of it. */
  through: boolean;
  /** Its face is gone: drawn dimmed where it last was. */
  lost: boolean;
  /** A hole mark: the same drawing again at the hole's other open end. */
  copies?: InkWorld["points"][];
  /** A text or step number lying on its face or plane, and the stroke itself (the view draws it as drawn). */
  text?: NonNullable<InkWorld["text"]> & { stroke: Stroke };
  /** Lit by the pill's hover; picked (Shift adds). */
  hot?: boolean;
  selected?: boolean;
}

/** How strongly a stroke whose face is gone is drawn (Niulang 0222): dimmed. FITTED. */
export const LOST_ALPHA = 0.45;

/** A stroke's key in a selection: its mark and its id. */
export const strokeKey = (mark: string, stroke: string) => `${mark}\u0001${stroke}`;

/**
 * What the 3D view draws in the model now (Niulang D0220): every stroke of this item's ink with a reading in the
 * model, from cameras other than the one shown now (that camera's ink is the ink layer's, as drawn). Hung notes
 * are ghosts (`HUNG_ALPHA`); the rest full strength, on the faces. Niulang 0222: text and step numbers lying on
 * their face or plane, hole marks at each open end, lost ones dimmed, Show through, the hovered view lit.
 */
export function worldLines(marks: InkMark[], now: ViewInkSpace, opts: { hot?: string | undefined; selected?: ReadonlySet<string> } = {}): WorldLine[] {
  const out: WorldLine[] = [];
  for (const x of marks) {
    if (!isView(x.space) || x.space.item !== now.item || sameCamera(x.space, now)) continue;
    const view = inkSpaceKey(x.space);
    for (const st of x.strokes) {
      const w = worldOf(x, st.id);
      if (!inModel(w)) continue;
      const hot = !!opts.hot && opts.hot === view;
      const base = w.kind === "hung" || (w.kind === "text" && w.text?.on === "plane") ? HUNG_ALPHA : 1;
      const line: WorldLine = {
        mark: x.id, stroke: st.id, kind: w.kind, points: w.points, color: st.color, width: st.width,
        alpha: hot ? 1 : w.lost ? Math.min(base, LOST_ALPHA) : base, view, through: !!w.through, lost: !!w.lost,
        ...(hot ? { hot } : {}),
        ...(opts.selected?.has(strokeKey(x.id, st.id)) ? { selected: true } : {}),
      };
      if (w.kind === "hole" && w.hole && w.hole.ends.length > 1) {
        const [a, ...rest] = w.hole.ends;
        line.copies = rest.map((e) => w.points.map((p) => [p[0]! + e[0]! - a![0]!, p[1]! + e[1]! - a![1]!, p[2]! + e[2]! - a![2]!] as [number, number, number]));
      }
      if (w.kind === "text" && w.text) line.text = { ...w.text, stroke: st };
      out.push(line);
    }
  }
  return out;
}

const drawCam = (c: CameraView) => ({ position: [...c.position], target: [...c.target], up: [...(c.up ?? [0, 0, 1])], ...(c.fov ? { fov: c.fov } : {}) });

/**
 * A stroke as drawn, on its camera, where its reading went (`from` → `to`, the same points moved with their part): each
 * point goes by as much as the reading's point there went on screen, so one that comes back is as it was drawn. What was
 * drawn as a line or an arrow stays one; a rectangle or ellipse that turned is kept as its outline. `pointsOf`: a drawn
 * shape's outline, as the reader takes it.
 */
export function strokeMoved(st: Stroke, from: InkWorld, to: InkWorld, space: ViewInkSpace, pointsOf: (st: Stroke) => Pt[]): Stroke {
  const cam = drawCam(space.camera);
  const by: Pt[] = [];
  for (const [i, p] of from.points.entries()) {
    const a = projectPoint(cam, space.size, p as [number, number, number]), b = to.points[i] && projectPoint(cam, space.size, to.points[i] as [number, number, number]);
    if (!a || !b) return st; // behind the camera: nowhere to show it
    by.push({ x: b.x - a.x, y: b.y - a.y });
  }
  if (!by.length || by.every((d) => Math.hypot(d.x, d.y) < 0.01)) return st;
  const all = pointsOf(st);
  // The reader takes at most so many of a long stroke's points, evenly: those between go between.
  const shift = (i: number): Pt => {
    const t = all.length > 1 ? (i * (by.length - 1)) / (all.length - 1) : 0, k = Math.min(Math.floor(t), by.length - 1), n = by[k + 1] ?? by[k]!, f = t - k;
    return { x: by[k]!.x + (n.x - by[k]!.x) * f, y: by[k]!.y + (n.y - by[k]!.y) * f };
  };
  const go = <P extends Pt>(p: P, i: number): P => { const d = shift(i); return { ...p, x: p.x + d.x, y: p.y + d.y }; };
  if (!st.shape || st.points.length < 2) return { ...st, points: st.points.map(go) };
  if (st.shape === "line" || st.shape === "arrow") {
    const last = st.points.at(-1)!;
    const tip = all.findIndex((p) => Math.hypot(p.x - last.x, p.y - last.y) < 1e-6);
    return { ...st, points: [go(st.points[0]!, 0), go(last, Math.max(0, tip))] };
  }
  if (by.every((d) => Math.hypot(d.x - by[0]!.x, d.y - by[0]!.y) < 0.01)) return { ...st, points: st.points.map((p) => ({ ...p, x: p.x + by[0]!.x, y: p.y + by[0]!.y })) };
  const { shape: _, ...line } = st;
  return { ...line, points: all.map(go) };
}

/** A mark where its parts are drawn now (a joint driven, a walkthrough, a run): its reading and its strokes. To show, never to keep. */
export function markMoved(x: InkMark, moves: BodyMoves, pointsOf: (st: Stroke) => Pt[], drawn = true): ViewInkMark {
  const m = x as ViewInkMark;
  if (!moves.size || !isView(m.space) || !m.world?.some((w) => isMoved(w, moves))) return m;
  const space = m.space;
  const world = m.world.map((w) => showMoved(w, moves));
  // Its strokes on their camera only where they are drawn so (`drawn`): another camera shows the reading.
  const strokes = !drawn ? m.strokes : m.strokes.map((st) => {
    const i = m.world!.findIndex((w) => w.stroke === st.id);
    return i >= 0 && world[i] !== m.world![i] ? strokeMoved(st, m.world![i]!, world[i]!, space, pointsOf) : st;
  });
  return { ...m, world, strokes };
}

/** The point a reading is about (its key point): where a 2D stroke is shifted from when its reading moves. */
function keyPoint(w: InkWorld): readonly number[] | undefined {
  const k = w.ring?.center ?? w.hole?.center ?? w.marker?.at ?? w.arrow?.at ?? w.text?.at;
  if (k) return k;
  if (w.segment) return w.segment.from.map((v, i) => (v + w.segment!.to[i]!) / 2);
  if (!w.points.length) return undefined;
  return [0, 1, 2].map((a) => w.points.reduce((sum, p) => sum + p[a]!, 0) / w.points.length);
}

export interface FollowWrite { mark: ViewInkMark; world: InkWorld[]; strokes: Stroke[] }
/** Marks followed before, on the same bodies: a page asks again whenever something about its ink changes, and most of it hasn't. */
export type FollowedMarks = WeakMap<InkMark, { bodies: readonly InkBody[]; mark: InkMark; write?: FollowWrite }>;

/**
 * This item's view ink where its faces are now (Niulang 0222, d3): each reading followed to its faces (and an older
 * one, with no anchors yet, anchored from its stored points), with the marks to write back: the reading moved (or
 * lost or found its face), so the file says where it is, and the stroke as drawn is shifted on its camera by as much
 * as its key point moved there, so it is right from that camera too. Bodies: all the item's, shown or not.
 */
export function followMarks(marks: InkMark[], item: string, bodies: readonly InkBody[], known: FollowedMarks = new WeakMap()): { marks: InkMark[]; writes: FollowWrite[] } {
  if (!bodies.length) return { marks, writes: [] };
  const writes: FollowWrite[] = [];
  const next = marks.map((x) => {
    const had = known.get(x);
    if (had?.bodies === bodies) {
      if (had.write) writes.push(had.write);
      return had.mark;
    }
    const mark = one(x);
    known.set(x, { bodies, mark, ...(mark !== x ? { write: writes.at(-1)! } : {}) });
    return mark;
  });
  function one(x: InkMark): InkMark {
    const vm = x as ViewInkMark;
    if (!isView(x.space) || x.space.item !== item || !vm.world?.length) return x;
    const space = x.space;
    let any = false;
    const strokes = [...x.strokes];
    const world = vm.world.map((w) => {
      const anchored = anchorStored(w, bodies);
      const { world: f, changed } = followWorld(anchored ?? w, bodies);
      if (!changed && !anchored) return w;
      any = true;
      const a = keyPoint(w), b = keyPoint(f);
      const cam = drawCam(space.camera);
      const pa = a && projectPoint(cam, space.size, a as [number, number, number]), pb = b && projectPoint(cam, space.size, b as [number, number, number]);
      const i = strokes.findIndex((st) => st.id === w.stroke);
      if (pa && pb && i >= 0 && Math.hypot(pb.x - pa.x, pb.y - pa.y) > 0.01) {
        const dx = pb.x - pa.x, dy = pb.y - pa.y;
        strokes[i] = { ...strokes[i]!, points: strokes[i]!.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) };
      }
      return f;
    });
    if (!any) return x;
    const m = { ...vm, strokes, world };
    writes.push({ mark: vm, world, strokes });
    return m;
  }
  return { marks: writes.length ? next : marks, writes };
}

/** The newest mark at this camera with a reading in the model, and its readings' words: what "In 3D:" says after a stroke. */
export function lastReading(marks: InkMark[], now: ViewInkSpace): { mark: string; words: string[] } | undefined {
  const here = marks.filter((x) => isView(x.space) && sameCamera(x.space, now) && x.origin === "human");
  const last = here.reduce<InkMark | undefined>((a, b) => (!a || (b.at ?? "") >= (a.at ?? "") ? b : a), undefined);
  const read = last ? ((last as ViewInkMark).world ?? []).filter(inModel) : [];
  return last && read.length ? { mark: last.id, words: read.map((w) => w.words).filter(Boolean) } : undefined;
}

/** A text's width on screen when the view can't measure it (FITTED: system-ui at weight 600 runs about 0.6 em a letter). */
export const textWidth = (text: string, px: number) => 0.6 * px * Math.max(1, text.length);

/**
 * Strokes as the reader takes them (ids and px of the view as drawn); `pointsOf` turns a drawn shape into its outline.
 * Text and step numbers (Niulang 0222) come as their anchor point and box: text by its top left, a step by its centre;
 * `measure` (the view's canvas) gives a text's width, else it is estimated.
 */
export function strokesForReading(strokes: Stroke[], pointsOf: (st: Stroke) => { x: number; y: number }[], measure?: (text: string, px: number) => number): { id: string; points: { x: number; y: number }[]; text?: InkTextBox }[] {
  return strokes.map((st) => {
    const p = st.points[0];
    if (st.shape === "text" && p) {
      const px = Math.max(6, st.size ?? 3);
      return { id: st.id, points: [{ x: p.x, y: p.y }], text: { w: (measure ?? textWidth)(st.text ?? "", px), h: px, centre: false, label: `text "${st.text ?? ""}"` } };
    }
    if (st.shape === "step" && p) {
      const d = 2 * Math.max(6, (st.size ?? 4) / 2);
      return { id: st.id, points: [{ x: p.x, y: p.y }], text: { w: d, h: d, centre: true, label: `step ${st.text ?? ""}` } };
    }
    return { id: st.id, points: pointsOf(st) };
  });
}

/** Every camera's place of this item with ink, the one shown now too: what Clear on the 3D view erases (Niulang D0081). */
export function itemViewSpaces(marks: InkMark[], item: string): ViewInkSpace[] {
  const m = new Map<string, ViewInkSpace>();
  for (const x of marks) if (isView(x.space) && x.space.item === item) m.set(inkSpaceKey(x.space), x.space);
  return [...m.values()];
}

/**
 * The draw target of the 3D view: ink drawn on it goes to the current camera's place; ink of another camera
 * isn't drawn by the ink layer (the view draws it faded itself). `kept`: the ink kept now, so Clear erases the
 * item's ink at every camera (one drawing to the person, Niulang D0081), and Undo brings it all back.
 */
export function viewTarget(id: string, el: () => Element | null | undefined, now: () => ViewInkSpace | undefined, title: string, kept?: () => InkMark[]): DrawTarget {
  const rect = () => el()?.getBoundingClientRect();
  return {
    id,
    el,
    ...(kept ? { clearsAlso: () => {
      const s = now();
      return s ? itemViewSpaces(kept(), s.item) : [];
    } } : {}),
    spaceAt: () => now(),
    spaces: () => {
      const s = now();
      return s ? [s] : [];
    },
    toSpace: (s, x, y) => {
      const r = rect();
      return r && isView(s) ? clientToView(s, r, x, y) : { x, y };
    },
    toClient: (s, p) => {
      const r = rect(), cur = now();
      if (!r || !cur || !isView(s) || !sameCamera(s, cur)) return undefined;
      return viewToClient(s, r, p);
    },
    pxPerUnit: (s) => {
      const r = rect();
      return r && isView(s) ? r.height / (s.size[1] || 1) : 1;
    },
    name: () => `the 3D view of ${title}`,
    info: () => {
      const r = rect();
      return { name: `the 3D view of ${title}`, ...(r ? { size: { w: r.width, h: r.height } } : {}) };
    },
  };
}
