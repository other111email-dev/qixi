/**
 * The layout editor's own tools (D0260): select (click, box; a drag on a part drags it, Ctrl+drag moves it alone:
 * D0499, as the schematic's D0457), move and drag (no key, find-a-command), rotate,
 * flip, mirror, lock, delete, general shapes on the active layer (Box B, Polygon P, Path W, Circle C,
 * Text T, Via V), measure (M), layers (+ / −), undo, proposals (Ctrl+Enter / Ctrl+⌫ / N), place by
 * schematic, propose placement, align / distribute, KiCad export with KiCad's DRC. PCB and IC alike;
 * Flip and Via-with-drill are PCB only. Each is a `registerLayoutTool` (tools.ts), like any later one.
 */
import { attachedTracks, boxGeom, dragObstacles, followClearance, followGeometry, type FollowingTrack, type Geom, geomBox, type Instance, type Layout, instanceBox, instancesIn, type NmPoint, type PlaceOp, topCell } from "@zhinu/board";
import { openHotkeyIndex } from "@qixi/workbench";
import { runInChat } from "../../chat-queue.ts";
import type { OverlayView } from "../api.ts";
import { call, decideProposal, editor, liveDrag, liveTracks, toMm } from "./store.ts";
import { registerLayoutTool, type ToolContext } from "./tools.ts";
import { padAt, viaAt, zoneAt } from "./layout-card.ts";
import { measurementAt, removeMeasures } from "./measure-tool.tsx";

const INK = "#0e8a80";
const ACCENT = "#b393ff";

/** Pending proposed parts. */
export const pendingParts = () => editor.get().proposals.flatMap((p) => p.parts.filter((x) => x.status === "pending").map((x) => ({ p, x })));
const sel = () => editor.get().selected;
/** Footprint texts selected on their own (D0326), "R1#0". */
const selTexts = () => editor.get().texts ?? [];
const needSel = () => (sel().length || selTexts().length ? false : "Select parts first");
const textKey = (key: string) => ({ name: key.slice(0, key.lastIndexOf("#")), index: Number(key.slice(key.lastIndexOf("#") + 1)) });
/** move_label ops for the selected texts: moved by `by`, or turned by `turn` degrees. */
const textOps = (ctx: ToolContext, o: { by?: NmPoint; turn?: number }): PlaceOp[] => selTexts().flatMap((k) => {
  const { name, index } = textKey(k);
  const g = topCell(ctx.layout()).instances.find((i) => i.name === name)?.pcb?.labels[index]?.geom;
  if (g?.type !== "text") return [];
  return [{ op: "move_label", name, index, ...(o.by ? { by: o.by } : {}), ...(o.turn ? { rotation: (g.rotation ?? 0) + o.turn } : {}) } as PlaceOp];
});
const unlockedSel = (ctx: ToolContext) => sel().filter((n) => !topCell(ctx.layout()).instances.find((i) => i.name === n)?.locked);

function box(g: CanvasRenderingContext2D, v: OverlayView, a: { x: number; y: number }, b: { x: number; y: number }, color: string, dash: number[] = []) {
  const p = v.project(a), q = v.project(b);
  if (!p || !q) return;
  g.save();
  g.strokeStyle = color;
  g.lineWidth = 1.5;
  g.setLineDash(dash);
  g.strokeRect(Math.min(p.x, q.x), Math.min(p.y, q.y), Math.abs(q.x - p.x), Math.abs(q.y - p.y));
  g.restore();
}
function poly(g: CanvasRenderingContext2D, v: OverlayView, pts: { x: number; y: number }[], color: string, close = false) {
  const s = pts.map((p) => v.project(p)).filter((p): p is { x: number; y: number } => !!p);
  if (s.length < 2) return;
  g.save();
  g.strokeStyle = color;
  g.lineWidth = 1.5;
  g.setLineDash([5, 4]);
  g.beginPath();
  s.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
  if (close) g.closePath();
  g.stroke();
  g.restore();
}

// ---- Select (and drag to move) -------------------------------------------------------------------

let press: { at: { x: number; y: number }; mode: "drag" | "box"; names: string[]; shapes: string[]; texts?: string[]; moved: boolean; alone?: boolean; follow?: FollowMemo; /** The layout at the press (D0524). */ picked?: Layout } | undefined;
/**
 * The tracks that follow a Drag, where they'd go (q1), their lines reshaped whole with the reshaped pieces checked
 * for clearance (s5). The lines and what they must keep clear of are worked out once per press (`memo`), the
 * shape per move.
 */
type FollowMemo = { attached: ReturnType<typeof attachedTracks>; obstacles?: ReturnType<typeof dragObstacles> };
function follow(layout: Parameters<typeof attachedTracks>[0], names: string[], shapes: string[], by: NmPoint, memo?: FollowMemo): { tracks: FollowingTrack[]; memo: FollowMemo } {
  const m = memo ?? { attached: attachedTracks(layout, names, shapes) };
  const tracks = followGeometry(m.attached, by);
  if (!tracks.some((t) => t.how === "bent")) return { tracks, memo: m };
  m.obstacles ??= dragObstacles(layout, names, m.attached);
  return { tracks: followClearance(m.obstacles, tracks, by), memo: m };
}
/** A text drag in progress (board nm offset), drawn by the editor's selection overlay. */
let textOffset: NmPoint | undefined;
export const textDrag = (): NmPoint | undefined => textOffset;
/**
 * Drop a select-drag or box in progress (pointercancel, Escape; e15 review): nothing is moved, the live preview
 * goes. True when there was one.
 */
export function cancelSelectDrag(): boolean {
  const had = !!press || !!liveDrag.value || !!textOffset || !!rubber;
  press = undefined;
  textOffset = undefined;
  rubber = undefined;
  liveDrag.value = undefined;
  liveTracks.value = undefined;
  return had;
}
let rubber: { a: { x: number; y: number }; b: { x: number; y: number } } | undefined;
/** Where the pointer is (board mm): where M picks the selection up. */
export let cursor = { x: 0, y: 0 };

/** `picked`: the layout when they were picked up; with other people here (D0524) `by` counts from there, else from now. */
function movedPreview(ctx: ToolContext, names: string[], by: NmPoint, picked?: Layout): Map<string, Instance> {
  const m = new Map<string, Instance>();
  const from = pickedAt(ctx, names, picked);
  for (const i of topCell(ctx.layout()).instances) {
    const at = from?.[i.name] ?? i.at;
    if (names.includes(i.name)) m.set(i.name, { ...i, at: { x: at.x + by.x, y: at.y + by.y } });
  }
  return m;
}
/** Where the parts were when picked up, while other people are here (D0524). */
function pickedAt(ctx: ToolContext, names: string[], picked: Layout | undefined): Record<string, NmPoint> | undefined {
  if (!picked || !ctx.shared?.()) return undefined;
  return Object.fromEntries(topCell(picked).instances.flatMap((i) => (names.includes(i.name) ? [[i.name, i.at]] : [])));
}
const delta = (ctx: ToolContext, a: { x: number; y: number }, b: { x: number; y: number }, free: boolean): NmPoint => {
  const p = ctx.snap(a, free), q = ctx.snap(b, free);
  return { x: q.x - p.x, y: q.y - p.y };
};
/**
 * Put the moved selection down. `alone`: Move (Ctrl+drag, the Move command): the parts alone, tracks stay and the
 * ratsnest shows what broke. Otherwise Drag (a plain drag, the Drag command; D0499, batch 36 q1): the `drag` op,
 * whose tracks on the parts' pads follow, bent at 45° (KiCad's Drag, packages/board/src/layout/drag.ts). One edit,
 * so one undo step puts parts and tracks back.
 */
function commitMove(ctx: ToolContext, names: string[], shapes: string[], by: NmPoint, texts: string[] = [], alone = false, picked?: Layout) {
  textOffset = undefined;
  // The drop: the parts stay drawn where they went (preview) until the server's layout arrives, or an error clears it (e15, D0487).
  liveDrag.value = undefined;
  // Drag: the tracks that follow stay drawn where they go with the parts' preview (q1).
  // Selected tracks move whole with move_shape below, as the drag op leaves them (q1 review).
  liveTracks.value = !alone && names.length ? follow(ctx.layout(), names, shapes, by).tracks : undefined;
  if (names.length && (by.x || by.y)) ctx.set({ preview: movedPreview(ctx, names, by, picked) });
  const from = pickedAt(ctx, names, picked);
  const ops: PlaceOp[] = [];
  // Texts of parts that move anyway go with them; the others on their own.
  if (texts.length && (by.x || by.y)) ops.push(...textOps(ctx, { by }).filter((o) => o.op === "move_label" && !names.includes(o.name)));
  if (names.length) ops.push({ op: alone ? "move" : "drag", names, by, ...(from ? { from } : {}) });
  if (shapes.length) ops.push({ op: "move_shape", ids: shapes, by });
  if (!ops.length || (!by.x && !by.y)) return ctx.set({ preview: undefined });
  void ctx.edit(ops, alone ? "moved in the layout view" : "dragged in the layout view");
}

registerLayoutTool({
  id: "select", edits: false,
  title: "Select",
  key: "select",
  words: ["pick", "choose", "pointer"],
  strip: ["layout.idle"],
  pointer: (ctx) => ({
    cursor: "default",
    hover: (p) => void (cursor = p),
    // A finger, as on the schematic (D0050): it pans wherever it lands; only what was tapped first moves. A tap a little
    // beside something means it.
    finger(p, drag) {
      const s = ctx.state();
      if (drag) return ctx.viewOnly?.() ? undefined : nearFinger(ctx, p, (q) => {
        // What a press there would take (`down`), so it is that which has to be picked already: a text over a part, not the part.
        if (measurementAt(ctx, q) || viaUnder(ctx, q) !== undefined) return false;
        const text = textUnder(ctx, q);
        if (text) return selTexts().includes(text);
        const inst = ctx.instancesAt(q)[0];
        return inst ? s.selected.includes(inst) : s.shapes.includes(ctx.shapesAt(q)[0] ?? "");
      });
      return nearFinger(ctx, p, (q) => !!measurementAt(ctx, q) || !!(ctx.instancesAt(q)[0] ?? ctx.shapesAt(q)[0] ?? ctx.labelsAt?.(q)[0]));
    },
    down(p, e) {
      cursor = p;
      const s = ctx.state();
      // A kept measurement (e11, D0495): its line or label picks it (Shift adds); Delete removes it.
      const measure = measurementAt(ctx, p);
      if (measure) {
        const was = s.measureSel ?? [];
        ctx.set(e.shiftKey ? { measureSel: was.includes(measure) ? was.filter((x) => x !== measure) : [...was, measure] } : { measureSel: [measure], selected: [], shapes: [], texts: [], vias: [], zone: undefined, pad: undefined });
        ctx.redraw();
        return true;
      }
      if (!e.shiftKey && s.measureSel?.length) ctx.set({ measureSel: [] });
      // A via under the pointer before the texts, part or track around it (the smaller item): picked for the card
      // (e6, D0492); it isn't dragged here.
      const nm = { x: p.x * 1e6, y: p.y * 1e6 };
      const via = viaUnder(ctx, p);
      if (via !== undefined) {
        const had = s.vias ?? [];
        ctx.set(e.shiftKey ? { vias: had.includes(via) ? had.filter((k) => k !== via) : [...had, via] } : { vias: [via], selected: [], shapes: [], texts: [], zone: undefined, pad: undefined });
        return true;
      }
      // A footprint's text on silkscreen is picked before its part (KiCad: the smaller item under the
      // pointer); texts on other layers (the value on F.Fab, inside the body) only off the part.
      const onPart = ctx.instancesAt(p)[0], text = textUnder(ctx, p);
      if (text) {
        const isSel = selTexts().includes(text);
        const texts = isSel ? selTexts() : e.shiftKey ? [...selTexts(), text] : [text];
        if (!isSel) ctx.set(e.shiftKey ? { texts } : { texts, selected: [], shapes: [], ...NO_PICKS });
        else if (e.shiftKey) {
          ctx.set({ texts: selTexts().filter((t) => t !== text) });
          return true;
        }
        press = { at: p, mode: "drag", names: [], shapes: [], texts, moved: false };
        return true;
      }
      const inst = onPart;
      const shape = inst ? undefined : ctx.shapesAt(p)[0];
      if (selTexts().length && !e.shiftKey) ctx.set({ texts: [] });
      if (inst || shape) {
        const isSel = inst ? s.selected.includes(inst) : s.shapes.includes(shape!);
        let names = s.selected, shapes = s.shapes;
        // The pad clicked on one part: the card shows it (e6, D0492).
        const io = inst ? topCell(ctx.layout()).instances.find((i) => i.name === inst) : undefined;
        const pad = io && !e.shiftKey ? padAt(ctx.layout(), io, nm) : undefined;
        if (!isSel) {
          names = e.shiftKey ? [...s.selected, ...(inst ? [inst] : [])] : inst ? [inst] : [];
          shapes = e.shiftKey ? [...s.shapes, ...(shape ? [shape] : [])] : shape ? [shape] : [];
          ctx.set(e.shiftKey ? { selected: names, shapes, pad: undefined } : { selected: names, shapes, ...NO_PICKS, pad });
        } else if (!e.shiftKey && names.length === 1 && pad !== s.pad) ctx.set({ pad });
        else if (e.shiftKey) {
          ctx.set({ selected: names.filter((n) => n !== inst), shapes: shapes.filter((x) => x !== shape) });
          return true;
        }
        const locked = names.filter((n) => topCell(ctx.layout()).instances.find((i) => i.name === n)?.locked);
        // Ctrl (⌘ on a Mac) at the press: Move alone; else Drag (D0499, the schematic's gesture, D0457).
        press = { at: p, mode: "drag", names: names.filter((n) => !locked.includes(n)), shapes, moved: false, picked: ctx.layout(), alone: e.ctrlKey || !!e.metaKey };
        if (locked.length && inst && locked.includes(inst)) ctx.set({ note: `${locked.join(", ")} locked: L unlocks` });
        if (inst) editor.viewer().highlight([inst]);
        return true;
      }
      if (!e.shiftKey) ctx.set({ selected: [], shapes: [], texts: [], ...NO_PICKS });
      press = { at: p, mode: "box", names: [], shapes: [], moved: false };
      rubber = { a: p, b: p };
      return true;
    },
    move(p, e) {
      cursor = p;
      if (!press) return;
      // View only (batch 28 e3, D0488): a press picks for info; dragging doesn't move anything.
      if (press.mode === "drag" && ctx.viewOnly?.()) return;
      if (Math.hypot(p.x - press.at.x, p.y - press.at.y) > 2 * ctx.mmPerPx()) press.moved = true;
      if (press.mode === "drag" && press.moved && press.texts?.length) (textOffset = delta(ctx, press.at, p, e.altKey), ctx.redraw());
      // A move repaints the overlays over the kept board image, no React render (e15, D0487).
      else if (press.mode === "drag" && press.moved && press.names.length + press.shapes.length) {
        const by = delta(ctx, press.at, p, e.altKey);
        liveDrag.value = movedPreview(ctx, press.names, by, press.picked);
        // A plain drag: the tracks on the parts' pads follow (q1); which ones is worked out once per press.
        if (press.alone || !press.names.length) liveTracks.value = undefined;
        else {
          const f = follow(ctx.layout(), press.names, press.shapes, by, press.follow);
          press.follow = f.memo;
          liveTracks.value = f.tracks;
        }
        ctx.repaint();
      }
      if (press.mode === "box") (rubber = { a: press.at, b: p }, ctx.redraw());
    },
    up(p, e) {
      const pr = press;
      press = undefined;
      if (!pr) return;
      if (pr.mode === "drag") {
        if (pr.moved && !ctx.viewOnly?.()) commitMove(ctx, pr.names, pr.shapes, delta(ctx, pr.at, p, e.altKey), pr.texts ?? [], pr.alone, pr.picked);
        return;
      }
      rubber = undefined;
      if (!pr.moved) {
        // A click (no drag) picks a pour for the card (e6, D0492): near its outline, or inside it on the active layer;
        // a drag there still box-selects.
        const st = ctx.state();
        const zone = zoneAt(ctx.layout(), { x: p.x * 1e6, y: p.y * 1e6 }, (l) => !st.unpickable.has(l) && ctx.shown?.(l) !== false, { ...(st.active ? { active: st.active } : {}), tol: 3 * ctx.mmPerPx() * 1e6 });
        if (zone !== undefined) ctx.set(e.shiftKey ? { zone } : { zone, selected: [], shapes: [], texts: [], vias: [], pad: undefined });
        return ctx.redraw();
      }
      const r = { x0: Math.min(pr.at.x, p.x) * 1e6, y0: Math.min(pr.at.y, p.y) * 1e6, x1: Math.max(pr.at.x, p.x) * 1e6, y1: Math.max(pr.at.y, p.y) * 1e6 };
      const db = ctx.layout();
      const unpick = ctx.state().unpickable;
      const names = instancesIn(db, r, { pickable: (i) => pickableInstance(db, i, unpick) });
      const shapes = topCell(db).shapes.filter((s) => s.id && !unpick.has(s.layer) && (() => {
        const b = geomBox(s.geom);
        return !!b && b.x0 >= r.x0 && b.x1 <= r.x1 && b.y0 >= r.y0 && b.y1 <= r.y1;
      })()).map((s) => s.id!);
      const s = ctx.state();
      ctx.set({ selected: [...new Set([...(e.shiftKey ? s.selected : []), ...names])], shapes: [...new Set([...(e.shiftKey ? s.shapes : []), ...shapes])] });
    },
  }),
  draw(g, v) {
    if (rubber) box(g, v, rubber.a, rubber.b, ACCENT, [4, 3]);
  },
});

const viaUnder = (ctx: ToolContext, p: { x: number; y: number }) => viaAt(ctx.layout(), { x: p.x * 1e6, y: p.y * 1e6 }, 2 * ctx.mmPerPx() * 1e6, (l) => !ctx.state().unpickable.has(l) && ctx.shown?.(l) !== false);
/** The text that a press takes there: silkscreen before the part it lies on, any other only off the part. */
function textUnder(ctx: ToolContext, p: { x: number; y: number }): string | undefined {
  const under = ctx.labelsAt?.(p) ?? [];
  const silk = (k: string) => {
    const { name, index } = textKey(k);
    const l = topCell(ctx.layout()).instances.find((i) => i.name === name)?.pcb?.labels[index]?.layer ?? "";
    return ctx.layout().technology.layers.find((x) => x.id === l)?.role === "silk";
  };
  return under.find(silk) ?? (ctx.instancesAt(p)[0] ? undefined : under[0]);
}

/** The nearest point within a fingertip (12 px) where `ok` holds, or undefined. */
function nearFinger(ctx: ToolContext, p: { x: number; y: number }, ok: (q: { x: number; y: number }) => boolean): { x: number; y: number } | undefined {
  if (ok(p)) return p;
  for (const r of [4, 8, 12])
    for (let i = 0; i < 8; i++) {
      const q = { x: p.x + r * ctx.mmPerPx() * Math.cos((i * Math.PI) / 4), y: p.y + r * ctx.mmPerPx() * Math.sin((i * Math.PI) / 4) };
      if (ok(q)) return q;
    }
  return undefined;
}

/** What a plain click elsewhere unpicks besides parts, shapes and texts (e6, D0492). */
const NO_PICKS = { vias: [] as number[], zone: undefined, pad: undefined };

/** An instance is pickable when one of its layers is (👆): its cell's pads' and shapes' layers. */
export function pickableInstance(db: ReturnType<ToolContext["layout"]>, i: Instance, unpick: Set<string>): boolean {
  if (!unpick.size) return true;
  const cell = db.cells.find((c) => c.name === i.cell);
  const layers = new Set([...(cell?.pads ?? []).flatMap((p) => p.layers), ...(cell?.shapes ?? []).map((s) => s.layer)]);
  if (!layers.size) return true;
  return [...layers].some((l) => !unpick.has(l));
}

// ---- Move / drag (no key since D0499; find-a-command, the hotkey index, or a key the person gives): the selection
// follows the pointer, a click puts it down. Not on the strip: the gesture on a part does the same ------------------

let moveFrom: { x: number; y: number } | undefined;
/** The layout when Move / Drag picked the selection up (D0524). */
let movePicked: Layout | undefined;
/** The Drag command's tracks on the selection's pads, worked out once when it starts (q1). */
let moveAttached: FollowMemo | undefined;
/** M / G's click is a drop: stopping the tool then keeps the dropped preview (e15, D0487). */
let pendingDrop = false;
for (const [id, title, words] of [["move", "Move alone (or Ctrl+drag a part)", ["shift", "place", "ctrl drag"]], ["drag", "Drag (or drag a part)", ["tracks follow"]]] as const) {
  registerLayoutTool({
    id,
    title,
    key: id,
    words: [...words],
    label: id === "move" ? "Move" : "Drag",
    disabled: needSel,
    start(ctx) {
      moveFrom = cursor;
      movePicked = ctx.layout();
      if (!unlockedSel(ctx).length && !ctx.state().shapes.length) {
        ctx.toast("The selected parts are locked: L unlocks them");
        ctx.done();
      }
    },
    stop(ctx) {
      moveFrom = undefined;
      movePicked = undefined;
      moveAttached = undefined;
      if (!pendingDrop) liveTracks.value = undefined;
      if (liveDrag.value) (liveDrag.value = undefined), ctx.repaint();
      if (ctx.state().preview && !pendingDrop) ctx.set({ preview: undefined });
    },
    pointer: (ctx) => ({
      cursor: "move",
      hover(p) {
        cursor = p;
        if (!moveFrom) return;
        const by = delta(ctx, moveFrom, p, false);
        liveDrag.value = movedPreview(ctx, unlockedSel(ctx), by, movePicked);
        // Move alone: no tracks follow (a hover of the Drag tool before may have left some; q1 review).
        if (id === "drag") {
          const f = follow(ctx.layout(), unlockedSel(ctx), ctx.state().shapes, by, moveAttached);
          moveAttached = f.memo;
          liveTracks.value = f.tracks;
        } else liveTracks.value = undefined;
        ctx.repaint();
      },
      down(p, e) {
        if (!moveFrom) return false;
        const by = delta(ctx, moveFrom, p, e.altKey);
        moveFrom = undefined;
        pendingDrop = true; // done() stops the tool: the dropped preview stays until the server answers
        commitMove(ctx, unlockedSel(ctx), ctx.state().shapes, by, [], id === "move", movePicked);
        ctx.done();
        pendingDrop = false;
        return true;
      },
    }),
  });
}

// ---- One-shot actions on the selection ---------------------------------------------------------

const act = (id: string, title: string, key: string | undefined, ops: (ctx: ToolContext) => PlaceOp[], extra: { words?: string[]; strip?: string[]; again?: boolean; pcbOnly?: boolean; disabled?: (ctx: ToolContext) => string | false | undefined; short?: string } = {}) =>
  registerLayoutTool({
    id, title, ...(key ? { key } : {}), ...extra,
    disabled: (ctx) => extra.disabled?.(ctx) || needSel(),
    run(ctx) {
      const o = ops(ctx);
      if (o.length) void ctx.edit(o, `${title.toLowerCase()} in the layout view`);
    },
  });
const lockedNote = (ctx: ToolContext) => (unlockedSel(ctx).length ? false : "Locked: L unlocks");
const parts = (ctx: ToolContext, op: PlaceOp): PlaceOp[] => (unlockedSel(ctx).length ? [op] : []);
const lockedOrText = (ctx: ToolContext) => (selTexts().length ? false : lockedNote(ctx));
act("rotate", "Rotate 90°", "rotate", (ctx) => [...parts(ctx, { op: "rotate", names: unlockedSel(ctx), by: 90 }), ...textOps(ctx, { turn: 90 })], { words: ["turn", "spin", "orientation"], strip: ["layout.selected"], again: true, short: "Rotate", disabled: lockedOrText });
act("rotateBack", "Rotate 90° clockwise", "rotateBack", (ctx) => [...parts(ctx, { op: "rotate", names: unlockedSel(ctx), by: -90 }), ...textOps(ctx, { turn: -90 })], { words: ["turn back"], disabled: lockedOrText });
act("flip", "Flip to the other side", "flip", (ctx) => [{ op: "flip", names: unlockedSel(ctx) }], { words: ["bottom", "top", "side", "change side"], strip: ["layout.selected"], again: true, short: "Flip side", pcbOnly: true, disabled: lockedNote });
act("mirror", "Mirror the instance", "mirror", (ctx) => [{ op: "mirror", names: unlockedSel(ctx) }], { words: ["reflect"], disabled: (ctx) => (ctx.pcb() ? "IC only: on a board use Flip (Shift+F)" : lockedNote(ctx)) });
registerLayoutTool({
  id: "lock",
  title: "Lock / unlock",
  short: "Lock",
  key: "lock",
  words: ["fix", "freeze", "pin down"],
  strip: ["layout.selected"],
  disabled: needSel,
  run(ctx) {
    const insts = topCell(ctx.layout()).instances.filter((i) => sel().includes(i.name));
    const lock = insts.some((i) => !i.locked);
    void ctx.edit([{ op: "lock", names: insts.map((i) => i.name), locked: lock }], lock ? "locked in the layout view" : "unlocked in the layout view");
  },
});
for (const to of ["left", "right", "top", "bottom", "centre-x", "centre-y"] as const)
  registerLayoutTool({
    id: `align-${to}`,
    title: `Align ${to.startsWith("centre") ? `on the ${to === "centre-x" ? "vertical" : "horizontal"} centre line` : `to the ${to}`}`,
    words: ["align", "line up", to],
    disabled: () => (sel().length < 2 ? "Select two or more parts" : false),
    run: (ctx) => void ctx.edit([{ op: "align", names: unlockedSel(ctx), to }], "aligned in the layout view"),
  });
registerLayoutTool({ id: "align", title: "Align…", words: ["line up"], strip: ["layout.selected"], disabled: () => (sel().length < 2 ? "Select two or more parts" : false), run: () => openHotkeyIndex("align") });
for (const axis of ["x", "y"] as const)
  registerLayoutTool({
    id: `distribute-${axis}`,
    title: `Spread evenly ${axis === "x" ? "left to right" : "top to bottom"}`,
    words: ["distribute", "space", "even"],
    disabled: () => (sel().length < 3 ? "Select three or more parts" : false),
    run: (ctx) => void ctx.edit([{ op: "distribute", names: unlockedSel(ctx), axis }], "spread evenly in the layout view"),
  });
registerLayoutTool({
  id: "remove",
  // Not an edit when it removes kept measurements (e11, D0495, as Niulang D0138: the selected measurements first), so
  // it's offered in view only; shapes are refused there below.
  edits: false,
  title: "Delete the selected shapes or measurements",
  short: "Delete",
  key: "remove",
  words: ["remove", "erase", "measurement"],
  strip: ["layout.selected"],
  disabled: (ctx) => (ctx.state().measureSel?.length ? false : ctx.viewOnly?.() ? "View only" : ctx.state().shapes.length ? false : sel().length ? "Parts come from the schematic: delete them there" : "Select shapes first"),
  run(ctx) {
    const ms = ctx.state().measureSel ?? [];
    if (ms.length) return void removeMeasures(ctx.client, ctx, ms);
    if (ctx.viewOnly?.()) return ctx.toast("View only");
    const ids = ctx.state().shapes;
    ctx.set({ shapes: [] });
    void ctx.edit(ids.map((id) => ({ op: "remove_shape", id })), "deleted in the layout view");
  },
});

// ---- General shapes on the active layer ----------------------------------------------------------

let pts: NmPoint[] = [];
let hoverPt: NmPoint | undefined;
const layerOrToast = (ctx: ToolContext) => {
  const l = ctx.active();
  if (!l) ctx.toast("Pick a layer first (click it in the layer list)");
  return l;
};
const add = (ctx: ToolContext, geom: Geom, word: string) => {
  const l = layerOrToast(ctx);
  if (!l) return;
  void ctx.edit([{ op: "add_shape", shape: { layer: l.id, purpose: "drawing", geom } }], `${word} drawn in the layout view`);
};
/** A sensible width on this layer: the technology's smallest width rule × 2 on a board, its minimum on a chip. */
const widthFor = (ctx: ToolContext): number => {
  const db = ctx.layout(), l = ctx.active();
  const rule = db.technology.rules.find((r) => r.check === "width" && r.min && (r.layer === l?.id || (r.layer?.startsWith("*") && l?.id.endsWith(r.layer.slice(1)))));
  if (ctx.pcb()) return Math.max(250_000, (rule?.min ?? 0) * 2);
  return rule?.min ?? Math.max(db.technology.grid * 40, 200);
};
const shapeStrip = (id: string) => [`layout.tool.${id}`];
const toolKeys = (finish: (ctx: ToolContext) => void) => (e: KeyboardEvent, ctx: ToolContext) => {
  if (e.key === "Enter") return (finish(ctx), true);
  if (e.key === "Backspace") return (pts.pop(), ctx.redraw(), true);
  return false;
};

let drag: { a: NmPoint; b: NmPoint } | undefined;
registerLayoutTool({
  id: "box", title: "Box", key: "box", words: ["rectangle", "rect", "square"], strip: ["layout.idle"], label: "Box",
  stop: () => void (drag = undefined),
  pointer: (ctx) => ({
    cursor: "crosshair",
    down: (p, e) => ((drag = { a: ctx.snap(p, e.altKey), b: ctx.snap(p, e.altKey) }), true),
    move: (p, e) => drag && ((drag.b = ctx.snap(p, e.altKey)), ctx.redraw()),
    cancel: () => ((drag = undefined), ctx.redraw()),
    up(p, e) {
      if (!drag) return;
      const b = ctx.snap(p, e.altKey), a = drag.a;
      drag = undefined;
      if (a.x !== b.x && a.y !== b.y) add(ctx, boxGeom(a, b), "box");
      else ctx.redraw();
    },
  }),
  draw: (g, v) => drag && box(g, v, toMm(drag.a), toMm(drag.b), ACCENT),
});

const multi = (id: "polygon" | "path", title: string, key: string, words: string[], minPts: number, make: (ctx: ToolContext, p: NmPoint[]) => Geom) => {
  const finish = (ctx: ToolContext) => {
    const list = pts;
    pts = [];
    if (list.length >= minPts) add(ctx, make(ctx, list), title.toLowerCase());
    else ctx.redraw();
  };
  registerLayoutTool({
    id, title, key, words, strip: ["layout.idle"], label: title,
    start: () => void (pts = []),
    stop: () => void ((pts = []), (hoverPt = undefined)),
    onKey: toolKeys(finish),
    pointer: (ctx) => ({
      cursor: "crosshair",
      hover: (p) => ((hoverPt = ctx.snap(p)), ctx.redraw()),
      down: (p, e) => (pts.push(ctx.snap(p, e.altKey)), ctx.redraw(), true),
      dblclick: () => finish(ctx),
    }),
    draw: (g, v) => poly(g, v, [...pts, ...(hoverPt && pts.length ? [hoverPt] : [])].map(toMm), ACCENT, id === "polygon"),
  });
};
multi("polygon", "Polygon", "polygon", ["shape", "area", "outline"], 3, (_c, p) => ({ type: "polygon", points: p, width: 0, filled: true }));
multi("path", "Path", "path", ["track", "wire", "line", "trace", "route by hand"], 2, (ctx, p) => ({ type: "path", points: p, width: widthFor(ctx), ends: "round" }));

let circ: { c: NmPoint; r: number } | undefined;
registerLayoutTool({
  id: "circle", title: "Circle", key: "circle", words: ["round", "disc", "ring"], label: "Circle",
  stop: () => void (circ = undefined),
  pointer: (ctx) => ({
    cursor: "crosshair",
    down: (p, e) => ((circ = { c: ctx.snap(p, e.altKey), r: 0 }), true),
    cancel: () => ((circ = undefined), ctx.redraw()),
    move(p, e) {
      if (!circ) return;
      const q = ctx.snap(p, e.altKey);
      circ.r = Math.round(Math.hypot(q.x - circ.c.x, q.y - circ.c.y));
      ctx.redraw();
    },
    up() {
      const c = circ;
      circ = undefined;
      if (c && c.r > 0) add(ctx, { type: "circle", center: c.c, radius: c.r, width: 0, filled: true }, "circle");
    },
  }),
  draw(g, v) {
    if (!circ) return;
    const c = v.project(toMm(circ.c));
    if (!c) return;
    g.save();
    g.strokeStyle = ACCENT;
    g.setLineDash([5, 4]);
    g.beginPath();
    g.arc(c.x, c.y, (circ.r / 1e6) * v.scale, 0, 2 * Math.PI);
    g.stroke();
    g.restore();
  },
});

registerLayoutTool({
  id: "text", title: "Text", key: "text", words: ["label", "note", "word"], label: "Text",
  pointer: (ctx) => ({
    cursor: "text",
    down(p) {
      const t = window.prompt("Text on the active layer");
      if (t?.trim()) add(ctx, { type: "text", at: ctx.snap(p), text: t.trim(), size: ctx.pcb() ? 1_000_000 : 1_000, rotation: 0, mirrored: false }, "text");
      return true;
    },
  }),
});

registerLayoutTool({
  id: "via", title: "Via", key: "via", words: ["hole", "cut", "contact", "change layer"], strip: ["layout.idle"], label: "Via",
  pointer: (ctx) => ({
    cursor: "crosshair",
    down(p, e) {
      const at = ctx.snap(p, e.altKey);
      const db = ctx.layout();
      if (ctx.pcb()) {
        const cu = db.technology.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order);
        const drill = Math.max(300_000, db.technology.rules.find((r) => r.id === "via-drill")?.min ?? 0);
        const dia = Math.max(600_000, db.technology.rules.find((r) => r.id === "via-diameter")?.min ?? 0);
        void ctx.edit([{ op: "add_via", via: { at, net: null, diameter: dia, drill, from: cu[0]!.id, to: cu.at(-1)!.id, tented: [] } }], "via placed in the layout view");
      } else {
        // On a chip a via is a cut-layer square: the cut just above the active metal.
        const l = ctx.active();
        const cut = db.technology.layers.filter((x) => x.role === "cut").sort((a, b) => Math.abs(a.order - (l?.order ?? 0)) - Math.abs(b.order - (l?.order ?? 0)))[0];
        if (!cut) return (ctx.toast("This technology has no cut layer"), true);
        const s = db.technology.rules.find((r) => r.check === "width" && r.layer === cut.id)?.min ?? 260;
        void ctx.edit([{ op: "add_shape", shape: { layer: cut.id, purpose: "drawing", geom: boxGeom({ x: at.x - s / 2, y: at.y - s / 2 }, { x: at.x + s / 2, y: at.y + s / 2 }) } }], "via (cut) placed in the layout view");
      }
      return true;
    },
  }),
});

// Measure (e11, D0495): measure-tool.tsx.

// ---- Layers, undo, view ------------------------------------------------------------------------

registerLayoutTool({ id: "layerUp", edits: false, title: "Active layer: one up", short: "Layer + −", again: true, key: "layerUp", words: ["layer", "next layer"], strip: ["layout.idle"], run: (ctx) => stepLayer(ctx, -1) });
registerLayoutTool({ id: "layerDown", edits: false, title: "Active layer: one down", key: "layerDown", words: ["layer", "previous layer"], run: (ctx) => stepLayer(ctx, 1) });
export function stepLayer(ctx: ToolContext, d: number) {
  const db = ctx.layout();
  const rows = [...db.technology.layers].sort((a, b) => (a.role === "conductor" ? 0 : 1) - (b.role === "conductor" ? 0 : 1) || a.order - b.order);
  const i = rows.findIndex((l) => l.id === ctx.state().active);
  const next = rows[Math.max(0, Math.min(rows.length - 1, (i < 0 ? 0 : i) + d))];
  if (next) ctx.set({ active: next.id, note: `Active layer: ${next.name}` });
}
registerLayoutTool({ id: "undo", title: "Undo", key: "undo", words: ["back", "revert"], disabled: (ctx) => (ctx.state().undo ? false : "Nothing to undo"), run: (ctx) => void call(ctx.client, "layout.undo", {}) });
registerLayoutTool({ id: "redo", title: "Redo", key: "redo", words: ["again"], disabled: (ctx) => (ctx.state().redo ? false : "Nothing to redo"), run: (ctx) => void call(ctx.client, "layout.redo", {}) });

// ---- Placement: by schematic, the rule set, proposals ------------------------------------------

registerLayoutTool({
  id: "placeBySchematic", title: "Place by schematic", words: ["unplaced", "bring in parts", "update from schematic", "row"],
  run: (ctx) => void call(ctx.client, "layout.placeBySchematic", {}),
});
// The layouts of parts that are cells, each as one block (D0541): in the command list only.
registerLayoutTool({
  id: "placeCells", title: "Place the layouts of cells", words: ["block", "cell", "subcell", "sub-layout", "hierarchy", "instance", "reuse layout", "module"],
  pcbOnly: true,
  run: (ctx) => void call(ctx.client, "layout.placeCells", {}),
});
registerLayoutTool({
  id: "updateCells", title: "Update the layouts of cells", words: ["block", "cell", "out of date", "refresh", "sub-layout"],
  pcbOnly: true,
  run: (ctx) => void call(ctx.client, "layout.updateCells", {}),
});
registerLayoutTool({
  id: "placeLabels", title: "Place reference texts by their parts", short: "Place texts", key: "placeLabels", words: ["silkscreen", "reference", "designator", "value", "labels", "refdes", "tidy text"],
  pcbOnly: true,
  run: (ctx) => {
    const names = sel().length ? sel() : topCell(ctx.layout()).instances.filter((i) => i.pcb).map((i) => i.name);
    if (names.length) void ctx.edit([{ op: "place_labels", names, ...(sel().length ? {} : { only: "misplaced" as const }) }], "placed reference texts in the layout view");
  },
});
registerLayoutTool({
  id: "autoplace", title: "Propose a placement (rule set)", short: "Propose placement", words: ["auto place", "autoplace", "arrange", "suggest placement", "decoupling", "connectors to edge"],
  strip: ["layout.idle"],
  run: (ctx) => void call(ctx.client, "layout.autoplace", sel().length ? { names: sel() } : {}),
});
registerLayoutTool({
  id: "keepProposal", title: "Keep the proposed placement (all pending)", short: "Keep all", key: "keepProposal", words: ["accept", "approve", "yes"], strip: ["layout.proposals"],
  disabled: () => (pendingParts().length || editor.get().proposals.some((p) => p.opsStatus === "pending") ? false : "No proposal waiting"),
  run: (ctx) => void decideProposal(ctx.client, { names: "all", decision: "accepted" }),
});
registerLayoutTool({
  id: "dropProposal", title: "Drop the proposed placement (all pending)", short: "Drop all", key: "dropProposal", words: ["reject", "no", "discard"], strip: ["layout.proposals"],
  disabled: () => (pendingParts().length || editor.get().proposals.some((p) => p.opsStatus === "pending") ? false : "No proposal waiting"),
  run: (ctx) => void decideProposal(ctx.client, { names: "all", decision: "rejected" }),
});
registerLayoutTool({
  id: "nextProposal", edits: false, title: "Next proposed part", short: "Next", key: "nextProposal", words: ["proposal", "ghost"], strip: ["layout.proposals"],
  disabled: () => (pendingParts().length ? false : "No proposal waiting"),
  run(ctx) {
    const list = pendingParts();
    const i = list.findIndex((x) => x.x.name === ctx.state().focus);
    const next = list[(i + 1) % list.length]!;
    ctx.set({ focus: next.x.name, selected: [next.x.name], note: `${next.x.name}: ${next.x.why}` });
    editor.viewer().highlight([next.x.name]);
    // Marked where it is; off screen, the edge marker's Go to (Q0044: showing never moves the view).
    editor.viewer().reveal();
  },
});
registerLayoutTool({
  id: "askWhy", edits: false, title: "Ask the agent why (the focused proposal)", short: "Ask why", key: "ctrl+alt+a", words: ["explain", "reason"], strip: ["layout.proposals"],
  run(ctx) {
    const f = pendingParts().find((x) => x.x.name === (ctx.state().focus ?? sel()[0])) ?? pendingParts()[0];
    runInChat(f ? `Why does the placement proposal put ${f.x.name} there? It says: "${f.x.why}"` : "What does the placement proposal on the board do, and why?");
  },
});
registerLayoutTool({
  id: "exportKicad", edits: false, title: "Export the board to KiCad and run KiCad's DRC", words: ["kicad_pcb", "export", "drc", "check with kicad", "save as kicad"],
  run: (ctx) => void call(ctx.client, "layout.exportKicad", { drc: true }).then((t) => t && ctx.toast(t)),
});
// In the key strip since batch 26 d16 (its button left the white row, D0470). F fits here too since batch 27 e21
// (D0486, Ben: "ok lets do that"); Flip moved to Shift+F (KiCad's is F, pcb_actions.cpp PCB_ACTIONS::flip).
registerLayoutTool({ id: "fit", edits: false, title: "Zoom to fit", short: "Fit", key: "fit", words: ["whole board", "home", "zoom"], strip: ["layout.idle", "layout.selected", "layout.proposals"], run: () => editor.viewer().reveal(undefined, { frameMarkers: false }) });

/** Instance boxes for drawing (with the drag preview), mm. */
export function shownBox(ctx: ToolContext, i: Instance) {
  const b = instanceBox(ctx.layout(), (liveDrag.value ?? ctx.state().preview)?.get(i.name) ?? i, { courtyard: false });
  return b && { a: { x: b.x0 / 1e6, y: b.y0 / 1e6 }, b: { x: b.x1 / 1e6, y: b.y1 / 1e6 } };
}
export { box as drawBox, INK };
