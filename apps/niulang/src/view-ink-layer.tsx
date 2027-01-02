/**
 * The 3D view's ink layer (Niulang D0019, D0220, 0222): drawing on the view, other cameras' ink drawn in the model
 * or faded, "In 3D:", the Older-ink pills, picking ink and Show through. Its own file (batch 26 E) so the 3D window's
 * state (group C) and the ink (group E) don't share one.
 *
 * Niulang 0222 (batch 26 N6):
 * - ink follows its face: once the cell is shown (and after every recompute) each reading is followed to its faces
 *   and, when it moved, written back (`rewrite`), so the file and the agent say where it is now;
 * - text and step numbers lie on their face or plane (the view draws their picture there);
 * - click a stroke or a text to select it (Shift adds), right-click → Show through (kept in the ink file);
 * - the Older-ink pills: named by where their camera looks from, colour dots, a description on hover that also
 *   lights that view's ink.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type BodyMoves, dragInk, embedInk, inverse, isMoved, readMoved } from "@niulang/core";
import type { InkWorld, Stroke } from "@zhinu/core";
import { type DrawTarget, drawStroke, inkColor, type InkStore, useDrawing, useDrawTarget } from "@qixi/workbench";
import { useNiulang } from "./state.tsx";
import { flatHere, type FollowedMarks, followMarks, GHOST_ALPHA, isView, lastReading, markMoved, otherViews, sameCamera, strokeKey, strokesForReading, strokeMoved, viewSpace, viewTarget, viewToClient, type ViewInkMark, type WorldLine, worldLines } from "./view-ink.ts";
import { inkPoints } from "./draw-model.tsx";
import { type InkEmbed, type NiulangInkStore, targetOf } from "./stores.ts";
import type { Ink3dLine } from "@qixi/view3d/viewer";

/** A hovered pill's view: its flat ink drawn this strongly (FITTED). */
const HOT_ALPHA = 0.6;
/** How near (px) a click must be to ink to pick it (FITTED). */
const PICK_PX = 7;
/** Text pictures are drawn at this many canvas px per view px (sharp when zoomed in). */
const TEXT_RES = 4;

const textFont = (px: number) => `600 ${px}px system-ui, sans-serif`;
let measureCtx: CanvasRenderingContext2D | null | undefined;
/** A text's width as the ink layer draws it (same font). */
function measure(text: string, px: number): number {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return 0.6 * px * Math.max(1, text.length);
  measureCtx.font = textFont(px);
  return measureCtx.measureText(text).width;
}

/** A text or step number drawn as at its camera, on a canvas for the view to lay on its plane (Niulang 0222). */
function textPicture(l: WorldLine & { text: NonNullable<WorldLine["text"]> }, dark: boolean): Ink3dLine["text"] {
  const st = l.text.stroke;
  const pad = 2;
  const step = st.shape === "step";
  const px = step ? Math.max(6, (st.size ?? 4) / 2) : Math.max(6, st.size ?? 3);
  const w = step ? 2 * px : measure(st.text ?? "", px);
  const h = step ? 2 * px : 1.25 * px;
  const c = document.createElement("canvas");
  c.width = Math.ceil((w + 2 * pad) * TEXT_RES);
  c.height = Math.ceil((h + 2 * pad) * TEXT_RES);
  const ctx = c.getContext("2d");
  if (ctx) drawStroke(ctx, { ...st, points: [step ? { x: pad + px, y: pad + px } : { x: pad, y: pad }] } as Stroke, (p) => ({ x: p.x * TEXT_RES, y: p.y * TEXT_RES }), TEXT_RES, dark);
  const k = l.text.mmPerPx;
  const n = l.text.normal, r = l.text.right;
  const up = [n[1]! * r[2]! - n[2]! * r[1]!, n[2]! * r[0]! - n[0]! * r[2]!, n[0]! * r[1]! - n[1]! * r[0]!];
  // The picture's top left is `pad` px above and left of the text's own.
  const at = step ? l.text.at : l.text.at.map((v, i) => v - r[i]! * pad * k + up[i]! * pad * k);
  return { canvas: c, at, normal: n, right: r, wMm: (c.width / TEXT_RES) * k, hMm: (c.height / TEXT_RES) * k, centre: step };
}

/** How near a point is to a polyline on screen (px), and where on it: so far along the piece from its point `i`. */
function nearestOn(p: { x: number; y: number }, pts: ({ x: number; y: number } | undefined)[]): { d: number; i: number; t: number } {
  let best = { d: Infinity, i: 0, t: 0 };
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[i + 1] ?? (pts.length === 1 ? a : undefined);
    if (!a || !b) continue;
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const d = Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
    if (d < best.d) best = { d, i, t };
  }
  return best;
}
const nearLine = (...a: Parameters<typeof nearestOn>) => nearestOn(...a).d;
const inPoly = (p: { x: number; y: number }, poly: { x: number; y: number }[]) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};

/**
 * Ink on the 3D view (Niulang D0019): drawn with Draw like any window's ink, kept with the camera. Ink of
 * another camera is drawn here, lighter (alpha 0.18), with "Older ink from N other views · Back to view N" (D0081;
 * back after D0085's trial, Niulang D0128: no fade-in near the camera and no camera snap on release).
 */
export function ViewInk({ ink, host, cam }: { ink: InkStore; host: React.RefObject<HTMLDivElement | null>; cam: number }) {
  const s = useNiulang();
  const model = s.model!;
  const drawing = useDrawing();
  const kept = useSyncExternalStore(ink.subscribe, () => ink.marks());
  const faded = useRef<HTMLCanvasElement>(null);
  const [hot, setHot] = useState<string>();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const now = () => {
    const v = s.viewer.current, el = host.current;
    if (!v || !el || !el.clientHeight) return undefined;
    const c = v.getCamera();
    return viewSpace(model.id, model.title, { position: c.position, target: c.target, up: c.up, fov: c.fov }, [el.clientWidth, el.clientHeight]);
  };
  // Keyed by window (two 3D windows may show the same cell, Niulang 0221): each its own draw target and reader.
  const win = `${s.slot.index}`;
  // The eraser (Ben, 2026-12-31: "Eraser not able to work unless go back to that exact view angle"): what this window
  // draws of other cameras' ink, where it is seen, is erased here too. It goes as the eraser touches it.
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  /** What one points at while talking (Qixi Q0530): a part of an assembly by its name there, with the side for a single tap. */
  const thingAt = (x: number, y: number, among?: boolean): string | undefined => {
    const v = s.viewer.current, hit = v?.hitAt(x, y);
    if (!v || !hit || hit.kind === "dim") return undefined;
    if (hit.kind === "hole") return `the hole ${hit.hole.ref}${hit.hole.part ? ` of ${hit.hole.part}` : ""}`;
    const spec = v.bodySpec(hit.body);
    if (!spec) return undefined;
    const part = model.instances.length > 1 ? (model.instances.find((i) => i.id === spec.instance)?.alias ?? spec.view.body.title) : undefined;
    const side = hit.kind === "face" ? hit.ref?.name : hit.kind === "edge" ? "an edge" : hit.what === "centre" ? "a hole's centre" : "a corner";
    if (among) return part ?? side ?? spec.view.body.title;
    return [part ?? (side ? undefined : spec.view.body.title), side].filter(Boolean).join(", ");
  };
  const drawnAt = useRef<NonNullable<DrawTarget["drawnAt"]>>(() => []);
  useDrawTarget({ ...viewTarget(targetOf(win, model.id), () => host.current, now, model.title, () => ink.marks()), drawnAt: (...a) => drawnAt.current(...a), thingAt });
  const cur = now();
  const st = ink as InkStore & Partial<Pick<NiulangInkStore, "addEmbed" | "showAs" | "moved" | "follows" | "flatten" | "putIn3d" | "through" | "rewrite" | "notSaved" | "notSavedElsewhere" | "discardElsewhere" | "saveAgain">>;
  // Only the first window open on this cell writes followed ink back (the others draw it where it is).
  const writer = useSyncExternalStore(ink.subscribe, () => st.follows?.(win, model.id) ?? true);

  // Ink follows its face (Niulang 0222): with every body of the cell (shown or not), after each (re)load. Where the
  // assembly has them: this is written to the file, and a part moved for show (a driven joint) hasn't moved.
  const bodies = useMemo(() => (s.loaded ? s.viewer.current?.inkBodies({ hidden: true, designed: true }) ?? [] : []), [s.loaded, model.id]);
  const known = useRef<FollowedMarks>(new WeakMap());
  const followed = useMemo(() => followMarks(kept, model.id, bodies, known.current), [kept, bodies, model.id]);
  const marks = followed.marks;
  const written = useRef(new Map<string, string>());
  useEffect(() => {
    if (!st.rewrite || !writer || !followed.writes.length) return;
    // Once per move, from where the file has it to where it is now (a write that didn't take isn't tried again in a
    // loop). Only the last one counts: a mark that comes back to a place it was in before is written there again
    // (batch 46 item 1: every place ever written was skipped, and the file kept the one before).
    const todo = followed.writes.filter((w) => {
      const places = (world: typeof w.world | undefined) => JSON.stringify((world ?? []).map((x) => [x.points[0], x.lost]));
      const move = `${places(w.mark.world)} > ${places(w.world)}`;
      if (written.current.get(w.mark.id) === move) return false;
      written.current.set(w.mark.id, move);
      return true;
    });
    if (todo.length) void st.rewrite(todo.map((w) => ({ id: w.mark.id, world: w.world, strokes: w.strokes })));
  }, [followed, writer]);

  const others = useMemo(() => (cur ? otherViews(marks, cur) : []), [marks, cam, s.loaded, model.id, host.current?.clientWidth, host.current?.clientHeight]);
  // Ink embedded in 3D (Niulang D0220): new ink on this view is read into the model with the bodies shown, by code
  // (no model, hard rule 1) as it is kept; other cameras' readings are drawn in the model by the view.
  useEffect(() => {
    const fn: InkEmbed = (n) => {
      const v = s.viewer.current;
      if (!v || !isView(n.space) || n.space.item !== model.id) return undefined;
      const c = n.space.camera;
      const camera = { position: [...c.position], target: [...c.target], up: [...(c.up ?? [0, 0, 1])], ...(c.fov ? { fov: c.fov } : {}) };
      const shown = v.inkBodies();
      const moves = v.inkMoves();
      const input = { strokes: strokesForReading(n.strokes, inkPoints, measure), camera, size: [n.space.size[0], n.space.size[1]] as [number, number] };
      const was = n.dragged ? n.kept?.reading as InkWorld | undefined : undefined;
      const read = was ? [{ ...dragInk(input, was, shown, v.inkBodies({ hidden: true, designed: true }), moves), stroke: n.strokes[0]!.id }] : embedInk(input, shown);
      if (!read.some((w) => isMoved(w, moves))) return read;
      // On a part moved for show: kept where the assembly has the part, as all ink is, both the reading and the stroke.
      const back = new Map([...moves].map(([k, t]) => [k, inverse(t)]));
      const own = v.inkBodies({ hidden: true, designed: true }), space = n.space;
      const drawn = v.inkBodies({ hidden: true }); // a drag may be on a hidden part
      const world = read.map((w) => readMoved(w, drawn, own, back));
      return { world, strokes: n.strokes.map((x) => {
        const i = read.findIndex((w) => w.stroke === x.id);
        return i >= 0 && world[i] !== read[i] ? strokeMoved(x, read[i]!, world[i]!, space, inkPoints) : x;
      }) };
    };
    // Drawn at this window's camera: this window reads it first.
    const here = (n: Parameters<InkEmbed>[0]) => { const c = now(); return !!c && isView(n.space) && sameCamera(n.space, c); };
    return st.addEmbed?.(win, model.id, fn, here);
  }, [ink, model.id, win]);
  // Parts moved for show (a joint driven, a walkthrough, a run): their ink is drawn with them, from every camera.
  const [moves, setMoves] = useState<BodyMoves>(new Map());
  const onParts = useRef(false);
  onParts.current = marks.some((m) => isView(m.space) && m.space.item === model.id && !!(m as ViewInkMark).world?.some((w) => w.anchors?.length));
  const movedNow = () => {
    const next = (onParts.current && s.viewer.current?.inkMoves()) || new Map();
    setMoves((was) => (was.size || next.size ? next : was));
  };
  useEffect(() => {
    const v = s.viewer.current;
    if (!v) return;
    movedNow();
    v.onPose = movedNow;
    return () => { v.onPose = undefined; };
  }, [s.viewer.current, s.loaded, onParts.current]);
  // This camera's strokes are the ink layer's: it asks the store how they are now, again when parts move.
  useEffect(() => st.showAs?.(win, model.id, (m) => markMoved(m, s.viewer.current?.inkMoves() ?? new Map(), inkPoints).strokes,
    (sp) => { const c = now(); return !!c && isView(sp) && sameCamera(sp, c); }), [ink, model.id, win]);
  const movedHere = useRef(false);
  useEffect(() => {
    // Only for ink on what moved (or was moved until now) at this camera.
    const any = moves.size > 0 && marks.some((m) => !!cur && isView(m.space) && sameCamera(m.space, cur) && !!(m as ViewInkMark).world?.some((w) => isMoved(w, moves)));
    if (any || movedHere.current) st.moved?.();
    movedHere.current = any;
  }, [moves, cam]);
  const drawnMarks = useMemo(() => (moves.size && cur ? marks.map((m) => (isView(m.space) && sameCamera(m.space, cur) ? m : markMoved(m, moves, inkPoints, false))) : marks), [marks, moves, cam]);
  const lines = useMemo(() => (cur ? worldLines(drawnMarks, cur, { hot, selected }).filter((l) => !gone.has(strokeKey(l.mark, l.stroke))) : []), [drawnMarks, cam, s.loaded, model.id, hot, selected, gone]);
  // The store has them away by then; one that couldn't be erased is shown again.
  useEffect(() => {
    if (!gone.size) return;
    const t = setTimeout(() => setGone(new Set()), 3000);
    return () => clearTimeout(t);
  }, [gone]);
  const made = useRef(new WeakMap<object, { is: string; line: Ink3dLine }>());
  useEffect(() => {
    const v = s.viewer.current;
    if (!v) return;
    // All of it while drawing too, also what hangs in space (Qixi Q0088: a circle beside the part went away as soon as
    // one turned the part with Draw on). Only other cameras' flat ink steps aside then.
    v.setInk3d(lines.map((l) => {
      // The same line object while nothing about it changed: the view then leaves it as it is.
      const is = JSON.stringify([l.mark, l.color, l.width, l.alpha, l.through, l.lost, !!l.hot, !!l.selected, l.copies, l.text && { ...l.text, stroke: [l.text.stroke.text, l.text.stroke.size] }, s.dark]);
      const had = made.current.get(l.points);
      if (had?.is === is) return had.line;
      const line: Ink3dLine = {
        mark: l.mark, stroke: l.stroke, points: l.points, ...(l.copies ? { copies: l.copies } : {}), color: inkColor(l.color, s.dark), width: l.width, alpha: l.alpha,
        through: l.through, lost: l.lost, ...(l.hot ? { hot: true } : {}), ...(l.selected ? { selected: true } : {}),
        ...(l.text ? { text: textPicture(l as WorldLine & { text: NonNullable<WorldLine["text"]> }, s.dark) } : {}),
      };
      made.current.set(l.points, { is, line });
      return line;
    }));
  }, [lines, s.dark, s.loaded]);
  useEffect(() => () => s.viewer.current?.setInk3d([]), []);
  const reading = cur ? lastReading(marks, cur) : undefined;
  // Shown here only: a save that failed (Qixi Q0107).
  const failed = st.notSaved?.(model.id), away = failed ? undefined : st.notSavedElsewhere?.(model.id);
  const said = (p: Promise<void>) => void p.catch((e: unknown) => s.setError(e instanceof Error ? e.message : String(e)));
  // Flat ink drawn from here stays flat until asked (Qixi Q0088).
  const flat = cur && st.putIn3d ? flatHere(marks, cur) : { marks: [], strokes: 0 };

  /** A text as it lies on screen, or undefined when it is partly behind the camera. */
  const textOnScreen = (l: (typeof lines)[number]): { x: number; y: number }[] | undefined => {
    const t = textPicture(l as WorldLine & { text: NonNullable<WorldLine["text"]> }, s.dark)!;
    const n = t.normal, r = t.right;
    const up = [n[1]! * r[2]! - n[2]! * r[1]!, n[2]! * r[0]! - n[0]! * r[2]!, n[0]! * r[1]! - n[1]! * r[0]!];
    const o = t.centre ? t.at.map((x, i) => x - r[i]! * t.wMm / 2 + up[i]! * t.hMm / 2) : t.at;
    const corner = (a: number, b: number) => s.viewer.current?.project(o.map((x, i) => x + r[i]! * a * t.wMm - up[i]! * b * t.hMm) as [number, number, number]);
    const poly = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
    return poly.every(Boolean) ? poly as { x: number; y: number }[] : undefined;
  };
  drawnAt.current = (x, y, reach, hide) => {
    const v = s.viewer.current, r = host.current?.getBoundingClientRect();
    if (!v || !r || v.layers) return [];
    const p = { x: x - r.left, y: y - r.top };
    type V = [number, number, number];
    // Behind the part and not shown through it: not seen, so not erased.
    const seen = (l: (typeof lines)[number], q: V) => l.through || (l.alpha < 1 && !l.lost && !l.hot) || !v.isHidden(q);
    const hit = lines.filter((l) => {
      if (l.text) {
        const poly = textOnScreen(l);
        return !!poly && inPoly(p, poly) && seen(l, l.text.at as V);
      }
      return [l.points, ...(l.copies ?? [])].some((pts) => {
        const near = nearestOn(p, pts.map((q) => v.project(q as V))), a = pts[near.i], b = pts[near.i + 1] ?? a;
        return !!a && !!b && near.d <= reach + l.width / 2 && seen(l, a.map((c, i) => c + (b[i]! - c) * near.t) as V);
      });
    });
    if (hide && hit.length) setGone((was) => new Set([...was, ...hit.map((l) => strokeKey(l.mark, l.stroke))]));
    return hit.flatMap((l) => { const m = marks.find((x) => x.id === l.mark); return m ? [{ space: m.space, stroke: l.stroke }] : []; });
  };

  // Picking ink (Niulang 0222): a click near a stroke or on a text selects it (Shift adds); right-click → Show through.
  const pickAt = (p: { x: number; y: number }): string | undefined => {
    const v = s.viewer.current, el = host.current;
    if (!v || !el || !cur) return undefined;
    let best: { key: string; d: number } | undefined;
    const take = (key: string, d: number) => { if (d <= PICK_PX && (!best || d < best.d)) best = { key, d }; };
    for (const l of lines) {
      const key = strokeKey(l.mark, l.stroke);
      if (l.text) {
        const poly = textOnScreen(l);
        if (poly && inPoly(p, poly)) take(key, 0);
        continue;
      }
      for (const pts of [l.points, ...(l.copies ?? [])]) take(key, nearLine(p, pts.map((q) => v.project(q as [number, number, number]))));
    }
    // This camera's own ink is drawn flat as drawn: nothing to pick (Show through changes nothing there).
    return (best as { key: string } | undefined)?.key;
  };
  const pickRef = useRef(pickAt);
  pickRef.current = pickAt;
  const selRef = useRef(selected);
  selRef.current = selected;
  useEffect(() => {
    const v = s.viewer.current;
    if (!v) return;
    v.onInkClick = (p, shift) => {
      const k = pickRef.current(p);
      if (!k) {
        if (selRef.current.size && !shift) setSelected(new Set());
        return false;
      }
      setSelected((cur) => {
        if (!shift) return new Set([k]);
        const next = new Set(cur);
        if (next.has(k)) next.delete(k);
        else next.add(k);
        return next;
      });
      return true;
    };
    v.onInkMenu = (p, client) => {
      const k = pickRef.current(p);
      if (!k) return false;
      if (!selRef.current.has(k)) setSelected(new Set([k]));
      setMenu({ x: client.x, y: client.y });
      return true;
    };
    v.inkAt = (p) => !!pickRef.current(p);
    return () => { v.onInkClick = undefined; v.onInkMenu = undefined; v.inkAt = undefined; };
  }, [s.viewer.current, s.loaded]);
  useEffect(() => {
    if (!menu && !selected.size) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(undefined); setSelected(new Set()); } };
    const away = () => setMenu(undefined);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", away);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", away); };
  }, [menu, selected]);
  const chosen = [...selected].map((k) => { const [mark, stroke] = k.split("\u0001") as [string, string]; return { mark, stroke }; });
  const isThrough = (c: { mark: string; stroke: string }) => !!(marks.find((m) => m.id === c.mark) as ViewInkMark | undefined)?.world?.find((w) => w.stroke === c.stroke)?.through;
  const allThrough = chosen.length > 0 && chosen.every(isThrough);

  useEffect(() => {
    const c = faded.current, el = host.current;
    if (!c || !el) return;
    const w = el.clientWidth, h = el.clientHeight, dpr = window.devicePixelRatio || 1;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (drawing) return;
    // Older ink (Niulang D0081): lighter than before, so it reads as from another view, not as today's drawing;
    // the view whose pill is hovered stronger (Niulang 0222).
    const rect = { left: 0, top: 0, width: w, height: h };
    for (const o of others) {
      ctx.globalAlpha = o.key === hot ? HOT_ALPHA : GHOST_ALPHA;
      for (const m of o.marks) for (const st2 of m.strokes) drawStroke(ctx, st2, (p) => viewToClient(o.space, rect, p), h / (o.space.size[1] || 1), s.dark);
    }
  }, [others, drawing, s.dark, hot]);

  return (
    <>
      {failed && (
        <div className="nl-ink-read nl-ink-unsaved" role="status" data-testid="ink-unsaved" title={failed.why}>
          <span className="nl-ink-read-words">{failed.count === 1 ? "1 stroke isn't" : `${failed.count} strokes aren't`} saved yet: {failed.why}</span>
          <button type="button" className="chip" data-testid="ink-save-again" onClick={() => said(st.saveAgain!())}>Try again</button>
        </div>
      )}
      {away && (
        <div className="nl-ink-read nl-ink-unsaved" role="status" data-testid="ink-unsaved-away" title={away.why}>
          <span className="nl-ink-read-words">{away.count === 1 ? "1 stroke" : `${away.count} strokes`} on {away.cells.join(", ")} {away.count === 1 ? "isn't" : "aren't"} saved yet: {away.why}</span>
          <button type="button" className="chip" onClick={() => said(st.saveAgain!())}>Try again</button>
          <button type="button" className="chip" data-testid="ink-discard-away" onClick={() => said(st.discardElsewhere!(model.id))}>Discard</button>
        </div>
      )}
      <canvas ref={faded} className="nl-faded-ink" aria-hidden data-testid="faded-ink" data-count={others.reduce((n, o) => n + o.marks.length, 0)} data-alpha={GHOST_ALPHA} data-in-model={lines.length} data-texts={lines.filter((l) => l.text).length} data-through={lines.filter((l) => l.through).length} data-selected={selected.size} data-lost={lines.filter((l) => l.lost).length} />
      {(reading || flat.strokes > 0) && (
        <div className="nl-ink-read" data-testid={reading ? "ink-read" : "ink-flat"} title={reading?.words.join("\n")}>
          {reading && <><span className="muted nl-ink-flat">In 3D:</span> <span className="nl-ink-read-words">{reading.words.join("; ")}</span></>}
          {reading && st.flatten && <button type="button" className="chip" data-testid="ink-keep-flat" onClick={() => void st.flatten!(reading.mark).catch((e: unknown) => s.setError(String(e)))} title="Read wrong? Keep this drawing as 2D ink on this view, as before (it shows faded from other cameras)">Keep it flat</button>}
          {flat.strokes > 0 && <span className="muted nl-ink-flat">{flat.strokes} flat stroke{flat.strokes === 1 ? "" : "s"}</span>}
          {flat.strokes > 0 && <button type="button" className="chip" data-testid="ink-put-3d" onClick={() => void st.putIn3d!(flat.marks).catch((e: unknown) => s.setError(String(e)))} title={`Read ${flat.strokes === 1 ? "the flat stroke" : "the flat strokes"} drawn from here into the model, so ${flat.strokes === 1 ? "it turns" : "they turn"} with it`}>{flat.strokes === 1 ? "Put it in 3D" : "Put them in 3D"}</button>}
        </div>
      )}
      {others.length > 0 && !drawing && (
        <div className="nl-back-views" data-testid="back-views">
          <span className="muted" title="Drawn with the camera somewhere else: on the part it is drawn where it lies; ink with no place in the model (older, or kept flat) is faded. Hover a view to light its ink; click to turn the camera back. Clear (in Draw) erases the ink at every camera; Undo brings it back">Older ink from {others.length === 1 ? "another view" : `${others.length} other views`} · back to</span>
          {others.map((o) => (
            <button key={o.key} type="button" className={`chip${o.key === hot ? " on" : ""}`} data-testid="back-view" data-view={o.key}
              onClick={() => s.viewer.current?.setCamera(o.space.camera)} onMouseEnter={() => setHot(o.key)} onMouseLeave={() => setHot(undefined)} onFocus={() => setHot(o.key)} onBlur={() => setHot(undefined)} title={o.description}>
              {o.colors.map((c) => <span key={c} className="dot" aria-hidden style={{ background: inkColor(c, s.dark) }} />)}
              {o.name}
            </button>
          ))}
        </div>
      )}
      {menu && chosen.length > 0 && (
        <div className="ctx-menu" role="menu" data-testid="ink-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()}>
          <div className="menu-label">{chosen.length === 1 ? "1 ink stroke" : `${chosen.length} ink strokes`}</div>
          {st.through && (
            <button type="button" role="menuitem" data-testid="ink-show-through" title="Draw it see-through where the part is in front of it (kept with the ink)"
              onClick={() => { setMenu(undefined); void st.through!(chosen, !allThrough).catch((e: unknown) => s.setError(String(e))); }}>
              {allThrough ? "Stop showing through" : "Show through"}
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => { setMenu(undefined); setSelected(new Set()); }}>Clear the selection</button>
        </div>
      )}
    </>
  );
}
