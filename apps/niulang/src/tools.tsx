/**
 * Niulang's tools in the 3D view (Zhinü D0352: AI first; without AI, keys and a short strip of named tools; panels
 * show information). Niulang D0101–D0104, batch 16 items 5 and 15:
 *
 *  - **The key strip** under the view (the shared KeyStrip, Zhinü D0262) replaces the hint line and the assembly's
 *    own strip. What it shows follows the situation (`niulang.idle`, `niulang.assembly`, `niulang.mate`,
 *    `niulang.picked`, `niulang.measure`, `niulang.edges`), a few words + keys at a time; everything else is in the hotkey index (?, Zhinü D0373) and the chat.
 *  - **Measure (M)**: click two things → the dimension in mm, drawn in 3D; one thing, then Enter → its own number
 *    (a hole's Ø, an edge's length, a flat face: the body's size). Snaps to corners, edge middles and hole centres.
 *    Shown until cleared; Keep puts it on the item (`niulang.measure` with `show`), as an agent's are.
 *  - **Fillet (B) and Chamfer (C)**: click edges (hover lights them), or a face for every edge around it, type the
 *    size, Enter. Edges are sent as "between ref A and ref B" (D0032), so they hold through rebuilds.
 *  - **Push/pull (E), Move faces (G), Rotate (R), Delete face (Del)** on the selected faces (a click selects a face,
 *    Shift+click adds one; no Look / Pick faces modes since Niulang D0127, in parts and assemblies alike): the key opens the tool's
 *    row under the view (the number, Enter applies, Esc leaves), where Details' buttons used to be.
 *
 * The tool's own row (its number box) sits between the view and the strip; it is the tool's input, not a panel.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type CommandDef, drawMode, KeyStrip, lazyPanel, registerCommands, setLookOnlyStrips, setSituation, typingIn, useDrawing, usePhoneLayout } from "@qixi/workbench";
import { type BodyAnswer, DIRECT_TITLES, type EdgePick, type FaceOp, type KeptMeasurement, type MeasureAt, type Measurement, type MeasureTarget, measureOne, measureThree, measureTwo, mm, sizeOf, type Vec3 } from "@niulang/core";
import { askInChat, CardShell } from "./cards.tsx";
import { useKeymap } from "./keys.tsx";
import { useFeatureCall } from "./features-panel.tsx";
import { focusFirst } from "./focus-first.ts";
import { cancelFeatureForm, clickThere, FeatureForm, featureFormCommands, featureFormState, FORM_WORDS, meshPicked, pickWanted, startFeatureForm, takePick, useFeatureForms } from "./feature-tools.tsx";
import { cancelMoreForm, explodeLabel, MORE_WORDS, moreCommands, MoreForm, useMoreForms, cancelSurfaceForm, pickedSurface, SURFACE_WORDS, surfaceCommands, SurfaceForm, useSurfaceForms, cancelSheetForm, SHEET_WORDS, sheetCommands, SheetForm, useSheetForms } from "./forms.tsx";
import { type Card, useNiulang } from "./state.tsx";
import { slicerCommand } from "./slicer-open.ts";
import { heatCommand, strengthCommand, useStrength, vibrationCommand } from "./strength-open.tsx";
import { useWalk, walkClick, walkCommand } from "./walkthrough-open.tsx";
import { motionCommand, useMotion } from "./motion-open.tsx";
import { cancelExactForm, exactCommand, ExactForm, useExactForm } from "./exact-form.tsx";
import { cancelToleranceForm, toleranceCommand, ToleranceForm, useToleranceForm } from "./tolerance-form.tsx";
import { useValue } from "./view-stores.ts";
import { reviewLabel, useLens } from "./review-lens.tsx";
import type { BodySpec, DimSpec, EdgeMark, Hit, Reshaped, Viewer } from "@qixi/view3d/viewer";
import { runMakeCheck } from "./make-open.ts";

/** Its code loads when it first opens; it then stays, as what is typed in it does. */
const WalkthroughForm = lazyPanel(() => import("./walkthrough-form.tsx"), "WalkthroughForm", null);
const StrengthForm = lazyPanel(() => import("./strength-form.tsx"), "StrengthForm", null);
const MotionForm = lazyPanel(() => import("./motion-form.tsx"), "MotionForm", null);
const VibrationForm = lazyPanel(() => import("./vibration-form.tsx"), "VibrationForm", null);
const HeatForm = lazyPanel(() => import("./heat-form.tsx"), "HeatForm", null);

// ── The tool store (one per page: the main window and its pop-outs share it) ─────────────────────────

export type Tool = { kind: "measure"; three?: boolean } | { kind: "edges"; feature: "fillet" | "chamfer" } | { kind: "direct"; op: Exclude<FaceOp, "delete-faces"> };

/** Something picked for a measurement: what to draw lit, what to measure, and how to send it to the server. */
interface Picked { target: MeasureTarget; words: string; at: MeasureAt; hit: Hit }
/** A measurement of the person's on this view, not (yet) kept with the item. */
export interface Shown { id: string; m: Measurement; between: string[]; a: MeasureAt; b?: MeasureAt; c?: MeasureAt; /** Asked by one tap: the next one takes its place. */ tap?: true }
/** The fillet / chamfer tool's picks: an edge (by its two faces) or a face (every edge around it). */
export interface EdgeSel { body: string; key: string; words: string; pick?: EdgePick; edge?: number; face?: number }

interface ToolState {
  tool?: Tool;
  first?: Picked;
  /** A three-point angle's second pick, the vertex (batch 17 item 9.2). */
  second?: Picked;
  /** The corner before `first`, once there is a distance between them: a third corner gives the angle at `first`. */
  from?: Picked | undefined;
  /** The thing the last tap measured: a distance can go on from it. */
  last?: Picked | undefined;
  /** The dimension whose card is open (yours or a kept one's id), batch 17 item 9.1. */
  open?: string;
  /** More measurements selected with Shift+click beside the open one (batch 18 item 6): Delete removes them all. */
  sel?: string[];
  mine: Shown[];
  kept: KeptMeasurement[];
  picks: EdgeSel[];
  amount: string;
  /** Fillet: the radius at the other end (variable radius, Niulang D0169); empty: constant. */
  amount2?: string;
  axis: "x" | "y" | "z";
  /** An open sketch waiting for body edges as external geometry (Niulang D0125): each edge clicked in the view goes to it. */
  edgeFor?: EdgeFor;
  /** The part (or assembly) the tool picks in: only its own faces and edges are taken, in whichever window shows it (Qixi Q0105). */
  toolItem?: string | undefined;
}

/** Who takes the edges clicked in the view: a sketch's "Pick edges in 3D" (D0125). */
export interface EdgeFor { /** The part the sketch is in: only its own edges are taken (a page may show several, Qixi Q0089). */ item: string; sketch: string; take(pick: EdgePick, words: string): void }
/** Is it this sketch of this part that waits? Two parts may each have a "sketch-1". */
export const edgeForIs = (f: Pick<EdgeFor, "item" | "sketch"> | undefined, item: string, sketch: string): boolean => f?.item === item && f.sketch === sketch;
/** Why an edge clicked in a window that shows `shown` isn't taken; undefined: it is the sketch's own part. */
export const notItsPart = (f: Pick<EdgeFor, "item">, shown: { kind?: string; id?: string } | undefined): string | undefined =>
  shown?.kind === "item" && shown.id === f.item ? undefined : `The sketch is in ${f.item}: click an edge in the 3D window that shows that part; Esc stops picking`;

let st: ToolState = { mine: [], kept: [], picks: [], amount: "1", axis: "x" };
const subs = new Set<() => void>();
const set = (patch: Partial<ToolState>) => {
  st = { ...st, ...patch };
  for (const f of subs) f();
};
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useTools = () => useSyncExternalStore(subscribe, () => st);
export const toolState = () => st;

/** Start a tool (a key, the strip, find-a-command); the same tool again leaves it. */
export function startTool(t: Tool | undefined, item?: string) {
  const there = st.toolItem === item;
  const same = t && st.tool && there && st.tool.kind === t.kind && JSON.stringify(st.tool) === JSON.stringify(t);
  const next = same ? undefined : t;
  set({
    tool: next,
    toolItem: next && item,
    first: undefined,
    second: undefined,
    from: undefined,
    last: undefined,
    ...(next ? { edgeFor: undefined } : {}),
    ...(next?.kind === "edges" && (st.tool?.kind !== "edges" || !there) ? { picks: [], amount: "1", amount2: "" } : {}),
    ...(next?.kind === "edges" ? {} : { picks: [] }),
    ...(next?.kind === "direct" ? { amount: next.op === "rotate" ? "90" : "2" } : {}),
  });
  if (next && next.kind !== "measure") focusFirst("[data-testid=tool-row] input[type=number]");
}

/** The part a tool or a sketch waits for a click on, if one does: a direct edit has its faces already. */
export const toolPicksIn = (): string | undefined => st.edgeFor?.item ?? (st.tool && st.tool.kind !== "direct" ? st.toolItem : undefined);

/** A sketch picks body edges in the view (D0125); undefined stops (only that sketch's own picking, when named). */
export function pickEdgesFor(x: EdgeFor | undefined, own?: { item: string; sketch: string }) {
  if (!x && own && !edgeForIs(st.edgeFor, own.item, own.sketch)) return;
  set({ edgeFor: x, ...(x ? { tool: undefined, first: undefined, picks: [] } : {}) });
}

/** Esc: the measurement in progress first (not a distance that could go on: that one is done), then the tool. True when it did something. */
export function cancelTool(): boolean {
  if (st.edgeFor) { set({ edgeFor: undefined }); return true; }
  if (st.tool?.kind === "measure" && st.first && !st.from) { set(none); return true; }
  if (st.tool) { set({ tool: undefined, ...none, last: undefined, picks: [] }); return true; }
  return false;
}

export function clearMeasurements(): void {
  set({ mine: [], ...none, last: undefined, ...(st.open?.startsWith("m") ? { open: undefined } : {}) });
}

/** Open a dimension's card (a click on its words), or close it (undefined). */
export function openDimension(id: string | undefined): void {
  set({ open: id, sel: [] });
}

/**
 * A click on a measurement (its words, its line, its row in Items › Measurements), batch 18 item 6: selects it and
 * opens its card (the same one again: closes it); Shift+click adds it to the selection (or takes it out).
 */
export function selectDimension(id: string, shift = false): void {
  if (!shift) return openDimension(st.open === id && !st.sel?.length ? undefined : id);
  const all = selectedDimensions();
  if (all.includes(id)) {
    const rest = all.filter((x) => x !== id);
    return set({ open: rest[0], sel: rest.slice(1) });
  }
  set(st.open ? { sel: [...(st.sel ?? []), id] } : { open: id, sel: [] });
}

/** The selected measurements (the open one first). */
export function selectedDimensions(): string[] {
  return [...new Set([st.open, ...(st.sel ?? [])].filter((x): x is string => !!x))];
}

/**
 * Delete selected (Delete / Backspace, batch 18 item 6, Niulang D0138): what each one's Remove does, for every
 * selected measurement: yours go from the view, kept ones through `measurements.clear` (so Ctrl+Z brings each back,
 * yours only). False when none is selected (the key then falls to the picked faces).
 */
export function deleteSelectedDimensions(s: ReturnType<typeof useNiulang>): boolean {
  const ids = selectedDimensions().filter((id) => st.mine.some((x) => x.id === id) || st.kept.some((k) => k.id === id));
  if (!ids.length || !s.model) return false;
  const item = s.model.id;
  const kept = ids.filter((id) => st.kept.some((k) => k.id === id));
  set({ mine: st.mine.filter((x) => !ids.includes(x.id)), open: undefined, sel: [] });
  if (kept.length) void s.run("Removing…", async () => {
    let k = st.kept;
    for (const id of kept) k = await s.call("measurements.clear", { item, id });
    set({ kept: k });
  });
  return true;
}

let seq = 0;

// ── Measuring ───────────────────────────────────────────────────────────────

/** What a hit is in words, and how the server finds it again. */
function describe(s: ReturnType<typeof useNiulang>, hit: Hit): { words: string; at: MeasureAt } | undefined {
  const v = s.viewer.current;
  if (!v) return undefined;
  if (hit.kind === "vertex") return { words: `the ${hit.what === "centre" ? "hole's centre" : hit.what === "middle" ? "edge's middle" : "corner"}`, at: { point: hit.at.map((x) => Number(x.toFixed(4))) as unknown as Vec3 } };
  if (hit.kind === "hole") return undefined;
  if (hit.kind === "dim") {
    const k = st.kept.find((x) => x.id === hit.id);
    return k ? { words: k.name, at: { measure: k.id } } : undefined;
  }
  const spec = v.bodySpec(hit.body);
  if (!spec) return undefined;
  const inst = spec.instance === "self" ? {} : { instance: spec.instance };
  if (hit.kind === "edge") {
    const [a, b] = hit.refs;
    return { words: a && b ? `the edge between ${a.name} and ${b.name}` : "the edge", at: a && b ? { edge: [a.id, b.id], ...inst } : { body: spec.view.body.id, edgeFaces: hit.edge.faces, ...inst } };
  }
  return { words: hit.ref?.name ?? `face ${hit.face}`, at: hit.ref ? { ref: hit.ref.id, ...inst } : { body: spec.view.body.id, face: hit.face, ...inst } };
}

/** Your dimensions without the one of the last tap: a tap only asks, so the next one takes its place (Keep, or a distance from it, stays). */
const lasting = () => st.mine.filter((x) => !x.tap);
const shownBy = (ps: Picked[], m: Measurement, tap?: true): Shown => ({ id: `m${++seq}`, m, between: ps.map((p) => p.words), a: ps[0]!.at, ...(ps[1] ? { b: ps[1].at } : {}), ...(ps[2] ? { c: ps[2].at } : {}), ...(tap ? { tap } : {}) });
const none = { first: undefined, second: undefined, from: undefined };

/**
 * A click with Measure on (Niulang 0271; Ben, 2026-12-31: "simply tapping a side, hole rim, etc can tell you dim"). An edge,
 * a hole or a face says its own number at once. A corner starts from there: a second one gives the distance, a third the
 * next distance and the angle at the second. `more` (Shift), or the card's "Distance from here": from the last thing to this.
 */
function measureClick(s: ReturnType<typeof useNiulang>, hit: Hit | undefined, more = false) {
  const v = s.viewer.current;
  if (!v) return;
  const three = st.tool?.kind === "measure" && st.tool.three;
  // Beside the part: the next click starts anew.
  if (!hit) return three || !st.first ? undefined : set(none);
  const t = v.targetOf(hit);
  const d = describe(s, hit);
  if (!t || !d) return;
  const p: Picked = { target: { ...t, label: d.words }, words: d.words, at: d.at, hit };
  // The card takes the corner (batch 17 item 9.4): any other card there closes.
  s.setCard(undefined);
  if (three) {
    if (!st.first) return set({ first: p, open: undefined });
    if (!st.second) return set({ second: p });
    const x = shownBy([st.first, st.second, p], measureThree(st.first.target, st.second.target, p.target));
    return set({ ...none, open: x.id, mine: [...st.mine, x] });
  }
  const point = hit.kind === "vertex", first = st.first ?? (more ? st.last : undefined);
  const again = first && JSON.stringify(first.at) === JSON.stringify(p.at);
  // The same corner, or back to the first of three: done.
  if (again || (st.from && point && JSON.stringify(st.from.at) === JSON.stringify(p.at))) return set(none);
  if (first && st.from && point) {
    const x = shownBy([first, p], measureTwo(first.target, p.target)), y = shownBy([st.from, first, p], measureThree(st.from.target, first.target, p.target));
    return set({ ...none, last: undefined, open: y.id, mine: [...lasting(), x, y] });
  }
  // After a distance only a corner goes on with it; anything else is asked for itself.
  if (first && !st.from) {
    const x = shownBy([first, p], measureTwo(first.target, p.target));
    const on = point && first.hit.kind === "vertex";
    return set({ ...none, last: undefined, ...(on ? { from: first, first: p } : {}), open: x.id, mine: [...lasting(), x] });
  }
  if (point) return set({ ...none, first: p, last: undefined, open: undefined, mine: lasting() });
  const x = shownBy([p], measureOne(p.target), true);
  set({ ...none, last: p, open: x.id, mine: [...lasting(), x] });
}

/** The size of the whole body a flat face is on (Enter, or the card's "Whole part"). */
function measureWhole(s: ReturnType<typeof useNiulang>): boolean {
  const f = st.last, v = s.viewer.current;
  const body = f && "body" in f.hit ? f.hit.body : undefined;
  const box = body ? v?.bodyBox(body) : undefined, spec = body ? v?.bodySpec(body) : undefined;
  if (!box || !spec || f!.target.kind !== "face") return false;
  const x: Shown = { id: `m${++seq}`, m: sizeOf(box, `${spec.view.body.title} is`), between: [spec.view.body.title], a: { body: spec.view.body.id, ...(spec.instance === "self" ? {} : { instance: spec.instance }) } };
  set({ ...none, last: undefined, open: x.id, mine: [...lasting(), x] });
  return true;
}

/** Where a dimension's words go on screen: the middle of its line; a size: the middle of each of its three edges. */
export function dimLabels(m: Pick<Measurement, "from" | "to" | "box" | "via" | "text" | "kind" | "value" | "unit" | "size">): { at: Vec3; text: string }[] {
  if (m.box) {
    const [lo, hi] = m.box;
    return [0, 1, 2].map((k) => {
      const at = [...lo] as Vec3;
      at[k] = (lo[k]! + hi[k]!) / 2;
      return { at, text: `${mm(hi[k]! - lo[k]!)} mm` };
    });
  }
  const mid: Vec3 = [(m.from[0] + m.to[0]) / 2, (m.from[1] + m.to[1]) / 2, (m.from[2] + m.to[2]) / 2];
  // A three-point angle: its words inside the angle, near the vertex.
  if (m.via) for (let k = 0; k < 3; k++) mid[k] = m.via[k]! * 0.6 + mid[k]! * 0.4;
  return [{ at: mid, text: short(m) }];
}

/** The words of every dimension on the view, placed where the camera puts them (inside the 3D canvas). */
export function DimLabels({ cam }: { cam: number }) {
  const s = useNiulang();
  const t = useTools();
  const v = s.viewer.current;
  if (!v) return null;
  const all = [...t.kept.filter((k) => !k.hidden).map((k) => ({ id: k.id, m: k, agent: k.writer === "agent", label: k.label })), ...t.mine.map((x) => ({ id: x.id, m: x.m, agent: false, label: undefined as string | undefined }))];
  void cam;
  return (
    // While measuring, clicks go through the words to the part (and a kept line is picked in 3D); otherwise a click opens its card.
    <div className={`nl-dims${t.tool?.kind === "measure" ? " measuring" : ""}`} data-testid="dims" data-count={all.length}>
      {all.flatMap(({ id, m, agent, label }) => dimLabels(m).map((l, i) => {
        const p = v.project(l.at);
        if (!p) return null;
        return (
          <span key={`${id}:${i}`} role="button" tabIndex={-1} className={`nl-dim${agent ? " agent" : ""}${t.open === id || t.sel?.includes(id) ? " on" : ""}`} style={{ left: p.x, top: p.y }} title={`${m.text} (click for its card)`} data-testid="dim" data-id={id}
            onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { s.setCard(undefined); selectDimension(id, e.shiftKey); }}>
            {i === 0 && label ? `${label}: ` : ""}{l.text}{i === 0 && agent ? <span className="ai-tag">AI</span> : null}
          </span>
        );
      }))}
    </div>
  );
}

// ── The fillet / chamfer tool ─────────────────────────────────────────────────

function edgeClick(s: ReturnType<typeof useNiulang>, hit: Hit | undefined) {
  const v = s.viewer.current;
  if (!v || !hit || (hit.kind !== "edge" && hit.kind !== "face")) return;
  if (st.picks.length && st.picks[0]!.body !== hit.body) return s.setError("Fillet and chamfer work on one body at a time: these edges are on another");
  let sel: EdgeSel;
  if (hit.kind === "edge") {
    const [a, b] = hit.refs;
    sel = { body: hit.body, key: `e${hit.edge.index}`, edge: hit.edge.index, words: a && b ? `${a.name} | ${b.name}` : "an edge of unnamed faces", ...(a && b ? { pick: { between: [a.id, b.id] } } : {}) };
  } else {
    // A face: every edge around it (FreeCAD's way, D0032 `of`).
    sel = { body: hit.body, key: `f${hit.face}`, face: hit.face, words: `around ${hit.ref?.name ?? `face ${hit.face}`}`, ...(hit.ref ? { pick: { of: hit.ref.id } } : {}) };
  }
  const has = st.picks.some((p) => p.key === sel.key);
  set({ picks: has ? st.picks.filter((p) => p.key !== sel.key) : [...st.picks, sel] });
}

// ── Clicks in the view, given to the tool that's on (ViewPanel asks first) ───────────────────────────

/**
 * An edge clicked for a sketch's external geometry (D0125): sent as "between" its two faces' refs (D0032, as the
 * fillet tool's), so it holds through rebuilds; the engine projects it on the sketch plane (D0095).
 */
function sketchEdgeClick(s: ReturnType<typeof useNiulang>, hit: Hit | undefined) {
  const f = st.edgeFor;
  if (!f || !hit) return;
  const other = notItsPart(f, s.model);
  if (other) return s.setError(other);
  if (hit.kind !== "edge") return s.setError("Click an edge of the part (it lights up under the pointer), not a face; Esc stops picking");
  const [a, b] = hit.refs;
  if (!a || !b) return s.setError("This edge's faces have no names yet, so the sketch couldn't follow it; pick another edge");
  s.setError(undefined);
  f.take({ between: [a.id, b.id] }, `${a.name} | ${b.name}`);
}

/** Measure from a corner (its card's "Measure from here", batch 18 item 5): Measure on, the corner already picked first. */
export function measureFrom(s: ReturnType<typeof useNiulang>, hit: Hit): void {
  startTool({ kind: "measure" }, s.model?.id);
  if (st.tool?.kind === "measure") measureClick(s, hit);
}

/** True when a tool took the click. */
export function toolClick(s: ReturnType<typeof useNiulang>, hit: Hit | undefined, more = false): boolean {
  if (st.edgeFor) { sketchEdgeClick(s, hit); return true; }
  const on = hit && toolPicksIn();
  if (on && on !== s.model?.id) {
    s.setError(clickThere(s, st.tool!.kind === "edges" ? (st.tool!.feature === "fillet" ? "Fillet" : "Chamfer") : "Measure", on));
    return true;
  }
  if (st.tool?.kind === "measure") { measureClick(s, hit, more); return true; }
  if (st.tool?.kind === "edges") { edgeClick(s, hit); return true; }
  if (walkClick(s, hit)) return true; // a walkthrough's step takes the part (Niulang 0260)
  // A feature form waiting for its axis or plane (Niulang 0240).
  return takePick(s, hit);
}

// ── The view's part: viewer sync, commands, the tool row and the strip ──────────────────────────────

const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } as const;

/** Keeps the viewer in step with the tool: what picking finds, the lit edges, the dimensions. */
export function useToolView() {
  const s = useNiulang();
  const t = useTools();
  const ff = useFeatureForms();
  const hover = useValue(s.hover);
  const v = s.viewer.current;
  const item = s.model?.id;
  // The measurements and tools held here are of the window in front.
  const front = s.slot.front;
  // The dimensions kept with the item: read on open and when its measurements.json changes.
  const left = useRef<string>(undefined);
  useEffect(() => {
    const from = left.current;
    left.current = item;
    if (!front) return;
    // What picks goes on when a window comes to the front; it ends when this window leaves the part it picks in (Qixi Q0105).
    const on = st.tool?.kind !== "direct" && st.toolItem, goesOn = !!on && (on === item || on !== from);
    set({ kept: [], mine: [], open: undefined, ...(goesOn ? {} : { first: undefined, second: undefined, picks: [], tool: undefined }) });
    if (!item) return;
    let live = true;
    const load = () => s.call("measurements.get", { item }).then((k) => live && set({ kept: k }), () => undefined);
    void load();
    const off = s.client.on("kbChanged", (c) => { if (c.paths.some((p) => p.endsWith("/measurements.json") || p.endsWith("/knowledge.jsonl") || p.endsWith("/knowledge/notes.jsonl"))) void load(); /* kept measurements are knowledge lines (Qixi Q0012), in notes.jsonl since Q0042 */ });
    return () => { live = false; off(); };
  }, [item, front]);
  // Kept ones are re-measured on the server after every change to the part (D0123): read them again when a tree changes.
  useEffect(() => {
    if (!item || !front) return;
    let live = true;
    void s.call("measurements.get", { item }).then((k) => live && set({ kept: k }), () => undefined);
    return () => { live = false; };
  }, [s.trees, s.loaded]);
  useEffect(() => { v?.setPickMode(t.edgeFor ? "edges" : t.tool?.kind === "measure" ? "measure" : t.tool?.kind === "edges" ? "edges" : s.model?.kind === "item" ? "edges" : "faces"); }, [t.tool, t.edgeFor, v, s.loaded, s.model?.kind]);
  // Corners outside Measure (batch 18 item 5): not while Fillet / Chamfer or a direct edit wants edges and faces.
  useEffect(() => { v?.setCornerPick(t.tool?.kind !== "edges" && t.tool?.kind !== "direct" && !pickWanted(ff)); }, [t.tool, v, s.loaded, ff]);
  useEffect(() => { v?.setCornersFirst(t.tool?.kind === "measure" && !t.tool.three && (!t.first || !!t.from)); }, [t.tool, t.first, t.from, v, s.loaded]);
  useEffect(() => { v?.setCornerDots(s.corners.map((c) => c.at)); }, [s.corners, v, s.loaded]);
  // Lit edges: the one under the pointer, and the fillet tool's.
  useEffect(() => {
    if (!v) return;
    const marks: EdgeMark[] = [];
    for (const p of t.picks) {
      if (p.edge !== undefined) marks.push({ body: p.body, edge: p.edge, tone: "picked" });
      else if (p.face !== undefined) for (const e of v.edgesOfFace(p.body, p.face)) marks.push({ body: p.body, edge: e.index, tone: "picked" });
    }
    // The edge picked as a form's axis (Niulang 0240).
    const axis = ff.form?.pick;
    if (axis?.index !== undefined && ff.form!.v.axis === "pick") marks.push({ body: axis.body, edge: axis.index, tone: "picked" });
    const h = hover?.hit;
    if (h?.kind === "edge") marks.push({ body: h.body, edge: h.edge.index, tone: "hover" });
    if (t.first?.hit.kind === "edge") marks.push({ body: t.first.hit.body, edge: t.first.hit.edge.index, tone: "picked" });
    v.paintEdges(marks);
  }, [t.picks, t.first, ff.form, hover, v, s.loaded]);
  // The first pick's dot, when it was a snap point (batch 17 item 5).
  useEffect(() => { v?.setSnapDot("picked", t.first?.hit.kind === "vertex" && (!t.toolItem || t.toolItem === item) ? t.first.hit.at : undefined); }, [t.first, v, s.loaded]);
  useEffect(() => {
    if (!v) return;
    const dims: DimSpec[] = !front ? [] : [
      ...t.kept.filter((k) => !k.hidden).map((k) => ({ id: k.id, from: k.from, to: k.to, ...(k.box ? { box: k.box } : {}), ...(k.via ? { via: k.via } : {}), agent: k.writer === "agent", pickable: k.state === "ok" && k.unit === "mm", pending: k.state !== "ok" })),
      ...t.mine.map((x) => ({ id: x.id, from: x.m.from, to: x.m.to, ...(x.m.box ? { box: x.m.box } : {}), ...(x.m.via ? { via: x.m.via } : {}) })),
    ];
    v.setDimensions(dims);
  }, [t.kept, t.mine, v, s.loaded, front]);
}

/** Strips that show `kind: "view"` commands only (Niulang D0189, narrowing D0103 / D0104; Ben, 2026-12-01: AI drafts, people review). */
export const LOOK_ONLY_STRIPS = ["niulang.idle", "niulang.assembly"];

/** The commands of the 3D view: in the strip by situation, in find-a-command always (keys shown, not listened to). */
export function useViewCommands(): string {
  const s = useNiulang();
  const t = useTools();
  const keys = useKeymap();
  const drawing = useDrawing();
  const k = (a: keyof typeof keys) => keys[a]?.[0];
  const sNow = useRef(s);
  sNow.current = s;
  const picked = !!s.picked?.faces.length;
  const asm = s.model?.kind === "assembly";
  // Batch 20 item A (Niulang D0154): a feature form open, a feature or a sketch selected in Items have their own strips.
  const ff = useFeatureForms();
  const mf = useMoreForms(); // batch 20 item D: a form of forms.tsx open
  const sf = useSurfaceForms(); // batch 21 item F: a form of forms.tsx open
  const tf = useToleranceForm(); // batch 43 n4: a size's tolerance (tolerance-form.tsx)
  const xf = useExactForm(); // batch 43 m2: make exact (exact-form.tsx)
  const shf = useSheetForms(); // batch 21 item G: a sheet metal form (forms.tsx)
  // An open surface picked in 3D, or a surface feature selected in Items: the surface tools' strip (Niulang D0182).
  const onSurface = !asm && !!pickedSurface(s);
  // The review lens on (Niulang D0194): its own strip (Before, See through, Measure, Fit view, Done) until I or Esc.
  const lens = useLens();
  const situation = t.tool?.kind === "measure" ? "niulang.measure" : t.tool?.kind === "edges" ? "niulang.edges" : ff.form || mf.form || sf.form || shf.form || tf || xf ? "niulang.form" : lens.on ? "niulang.review" : asm && s.mate.draft ? "niulang.mate" : onSurface ? "niulang.surface" : picked ? "niulang.picked" : asm ? "niulang.assembly" : s.feature ? "niulang.feature" : ff.sketch ? "niulang.sketch" : "niulang.idle";
  // Two 3D windows (batch 26 N3): the one in front owns the strip's situation and the commands (the keys act on it).
  const front = s.slot.front;
  const keysHere = front && s.slot.keys !== false;
  useEffect(() => { if (s.model && keysHere) setSituation(situation); }, [situation, !!s.model, keysHere]);
  const defs = useMemo<CommandDef[]>(() => {
    const S = () => sNow.current;
    const noFaces = () => (S().picked?.faces.length ? meshPicked(S()) : "Click a face first (Shift+click for more)");
    const noPart = () => (S().model?.kind === "item" ? false : S().model ? "Open the part to fillet it (an assembly's parts are filleted in the part)" : "Open a part first") || meshPicked(S());
    const direct = (op: Exclude<FaceOp, "delete-faces">, id: string, key: string | undefined, short: string): CommandDef => ({ id: `view.${id}`, title: `${DIRECT_TITLES[op]} the picked faces`, short, where: "3D view", kind: "build", ...(key ? { key } : {}), strip: ["niulang.picked"], disabled: noFaces, active: () => st.tool?.kind === "direct" && st.tool.op === op, run: () => startTool({ kind: "direct", op }) });
    return [
      { id: "view.seeThrough", title: "See through on/off", short: "See through", where: "3D view", kind: "view", words: ["transparent", "x-ray"], ...(k("seeThrough") ? { key: k("seeThrough") } : {}), strip: ["niulang.idle", "niulang.assembly", "niulang.review"], active: () => S().seeThrough, run: () => S().setSeeThrough((x) => !x) },
      // Draw from the 3D window's own strip: the same Draw as the top bar's and D since Qixi Q0088 (a stroke started on this
      // window is in 3D whichever is on). While drawing, Shift+D switches in 3D / flat (outside Draw it is Draft).
      { id: "view.draw", draws: true, title: "Ink on the part: strokes started on the 3D window are in 3D, as with Draw (D); while drawing, Shift+D makes them flat", short: "Ink", where: "3D view", kind: "view", words: ["ink", "sketch", "pen", "draw", "faces"], strip: ["niulang.idle", "niulang.assembly"], active: () => drawMode.on && drawMode.scope === "in3d", run: () => (drawMode.on && drawMode.scope === "in3d" ? drawMode.set(false) : drawMode.set(true, "in3d")) },
      { id: "view.measure", title: "Measure: click an edge, a hole or a face for its size; two corners for a distance, a third for the angle", short: "Measure", where: "3D view", kind: "view", words: ["dimension", "distance", "size", "diameter", "length", "ruler"], ...(k("measure") ? { key: k("measure") } : {}), strip: ["niulang.idle", "niulang.assembly", "niulang.measure", "niulang.review"], disabled: () => (S().model ? false : "Open a cell first"), active: () => st.tool?.kind === "measure", run: () => startTool({ kind: "measure" }, S().model?.id) },
      { id: "view.measureAngle", title: "Angle from three points: click a point, the vertex, then another point", short: "3-point angle", where: "3D view", words: ["angle", "vertex", "degrees", "three points"], ...(k("measureAngle") ? { key: k("measureAngle") } : {}), strip: ["niulang.measure"], disabled: () => (S().model ? false : "Open a cell first"), active: () => st.tool?.kind === "measure" && !!st.tool.three, run: () => startTool(st.tool?.kind === "measure" && st.tool.three ? { kind: "measure" } : { kind: "measure", three: true }, S().model?.id) },
      { id: "view.mate", title: "Draw a mate (an arrow from the part that moves onto where it goes)", short: "Mate", where: "3D view", kind: "build", words: ["joint", "constraint", "assembly"], ...(k("mate") ? { key: k("mate") } : {}), disabled: () => (S().model?.kind === "assembly" ? false : "Assemblies only"), active: () => S().mate.drawing, run: () => S().mate.setDrawing((x) => !x) },
      direct("push-pull", "pushPull", k("pushPull"), "Push/pull"),
      direct("move", "moveFaces", k("moveFaces"), "Move faces"),
      direct("rotate", "rotateFaces", k("rotateFaces"), "Rotate"),
      toleranceCommand(S, k("tolerance"), leaveForms),
      exactCommand(S, leaveForms),
      strengthCommand(S),
      slicerCommand(S),
      walkCommand(S),
      motionCommand(S),
      vibrationCommand(S),
      heatCommand(S),
      { id: "view.deleteFaces", title: "Delete the picked faces and heal the hole", short: "Delete face", where: "3D view", kind: "build", words: ["remove", "heal"], ...(k("deleteSelected") ? { key: k("deleteSelected") } : {}), strip: ["niulang.picked"], disabled: noFaces, run: () => runDeleteFaces(S()) },
      { id: "view.fillet", title: "Fillet: click edges (or a face: every edge around it), type the radius, Enter", short: "Fillet", where: "3D view", kind: "build", words: ["round", "blend", "radius"], ...(k("fillet") ? { key: k("fillet") } : {}), strip: ["niulang.picked", "niulang.edges"], disabled: noPart, active: () => st.tool?.kind === "edges" && st.tool.feature === "fillet", run: () => startEdges(S(), "fillet") },
      { id: "view.chamfer", title: "Chamfer: click edges (or a face: every edge around it), type the size, Enter", short: "Chamfer", where: "3D view", kind: "build", words: ["bevel"], ...(k("chamfer") ? { key: k("chamfer") } : {}), strip: ["niulang.picked", "niulang.edges"], disabled: noPart, active: () => st.tool?.kind === "edges" && st.tool.feature === "chamfer", run: () => startEdges(S(), "chamfer") },
      // Driving a joint (Niulang D0088, D0089): Play / Pause the Drive row's joint, Y; the row itself sits above this strip.
      { id: "view.play", title: "Play / pause the driven joint (the Drive row above; the first joint if none is picked)", short: "Play", where: "3D view", kind: "view", words: ["drive", "animate", "motion", "joint"], ...(k("play") ? { key: k("play") } : {}), strip: ["niulang.assembly"], disabled: () => (S().model?.kind !== "assembly" ? "Assemblies only" : S().drive.choices.length ? false : "Nothing to drive yet: mate the parts first"), active: () => S().drive.playing, run: () => void S().drive.play() },
      // Check clashes (Niulang D0090, key D0118): the answer goes on the card and the 3D view (problems() in cards.tsx) and Details' Clashes.
      { id: "view.clash", title: "Check clashes: where the parts overlap now (touching is not a clash)", short: "Clashes", where: "3D view", kind: "view", words: ["clash", "interference", "overlap", "collision"], ...(k("clash") ? { key: k("clash") } : {}), disabled: () => (S().model?.kind === "assembly" ? false : "Assemblies only"), run: () => { const s = S(), asm = s.model?.id; if (s.model?.kind === "assembly" && asm) void s.run("Checking clashes…", async () => s.setClash(await s.call("clash.check", { assembly: asm }))); } },
      // Can it be made? (Niulang 0250): the answer is on the part's card (click its name over the features) and lit in 3D.
      { id: "view.make", title: "Can it be made? Check the part for 3D printing or CNC milling, as its card says", short: "Can it be made", where: "3D view", kind: "view", words: ["printing", "milling", "cnc", "manufacture", "dfm", "overhang", "thin wall"], disabled: () => (S().model?.kind === "item" ? false : "Parts only"), run: () => { const s = S(); if (s.model?.kind === "item") { s.setFeature(undefined); s.setCard({ kind: "item" }); runMakeCheck(s); } } },
      // A mate proposal on an assembly (Niulang D0041; was the assembly's own strip in mates-panel.tsx).
      { id: "view.mateKeep", title: "Keep the proposed mate", short: "Keep", where: "3D view", ...(k("keepProposal") ? { key: k("keepProposal") } : {}), strip: ["niulang.mate"], run: () => void S().mate.keep() },
      { id: "view.mateDrop", title: "Drop the proposed mate", short: "Drop", where: "3D view", ...(k("dropProposal") ? { key: k("dropProposal") } : {}), strip: ["niulang.mate"], run: () => void S().mate.drop() },
      { id: "view.mateFlip", title: "Flip the proposed mate", short: "Flip mate", again: true, where: "3D view", ...(k("flipMate") ? { key: k("flipMate") } : {}), strip: ["niulang.mate"], run: () => void S().mate.flip() },
      { id: "view.mateNext", title: "The proposed mate's next reading", short: "Next reading", again: true, where: "3D view", ...(k("nextReading") ? { key: k("nextReading") } : {}), strip: ["niulang.mate"], disabled: () => ((S().mate.draft?.proposal.readings.length ?? 0) > 1 ? false : "Only one reading"), run: () => void S().mate.nextReading() },
      { id: "view.clearMeasurements", title: "Clear measurements (yours on this view; kept ones stay until removed in Workspace › Measurements)", short: "Clear measurements", where: "3D view", words: ["remove", "dimensions"], strip: ["niulang.measure"], disabled: () => (st.mine.length || st.first ? false : "No measurements of yours on the view"), run: () => clearMeasurements() },
      { id: "view.done", title: "Done: leave the tool", short: "Done", where: "3D view", key: "escape", strip: ["niulang.measure", "niulang.edges", "niulang.form"], run: () => { if (!cancelToleranceForm() && !cancelExactForm() && !cancelFeatureForm() && !cancelMoreForm() && !cancelSurfaceForm() && !cancelSheetForm()) cancelTool(); } },
      { id: "view.fit", title: "Fit everything in view", short: "Fit view", where: "3D view", kind: "view", words: ["zoom", "home", "frame"], ...(k("fit") ? { key: k("fit") } : {}), strip: ["niulang.idle", "niulang.assembly", "niulang.measure", "niulang.edges", "niulang.form", "niulang.feature", "niulang.sketch", "niulang.surface", "niulang.review"], run: () => S().viewer.current?.frameAll() },
      // Batch 19's features by hand (batch 20 item A, feature-tools.tsx).
      ...featureFormCommands(S, (a) => k(a as keyof typeof keys)),
      // Batch 20 item D (forms.tsx): rib, thicken, face fillet, curve / table patterns, the exploded view.
      ...moreCommands(S, (a) => k(a as keyof typeof keys)),
      // Batch 21 item F (forms.tsx): Surface from a sketch; Fill, Trim, Knit with a surface picked.
      ...surfaceCommands(S, (a) => k(a as keyof typeof keys), () => featureFormState().sketch),
      // Batch 21 item G (forms.tsx): base flange, edge flange, flat pattern.
      ...sheetCommands(S, (a) => k(a as keyof typeof keys)),
    ];
  }, [keys]);
  // The idle and assembly strips are look-and-check only (Niulang D0189): add-ons can't put build commands back.
  useEffect(() => { if (!front) return; setLookOnlyStrips(LOOK_ONLY_STRIPS); return registerCommands(defs); }, [defs, front]);
  void drawing;
  return situation;
}

/** Start Fillet or Chamfer; picked faces carry over as faces picked with the tool (every edge around each). */
export function startEdges(s: ReturnType<typeof useNiulang>, feature: "fillet" | "chamfer") {
  if (s.model?.kind !== "item") return s.setError(s.model ? "Open the part to fillet it: an assembly's parts are filleted in the part" : "Open a part first");
  const wasOn = st.tool?.kind === "edges" && st.toolItem === s.model.id;
  startTool({ kind: "edges", feature }, s.model.id);
  if (st.tool?.kind !== "edges" || wasOn) return;
  const p = s.picked, v = s.viewer.current;
  if (p?.faces.length && v) {
    const picks: EdgeSel[] = p.faces.map((f) => {
      const ref = v.refOfFace(p.body, f);
      return { body: p.body, key: `f${f}`, face: f, words: `around ${ref?.name ?? `face ${f}`}`, ...(ref ? { pick: { of: ref.id } } : {}) };
    });
    // Several faces: all of their edges (FreeCAD's way); the shared ones once (`between` the two faces' refs is the same edge as `of` each).
    set({ picks });
    s.setPicked(undefined);
  }
}

/** The shape a shown body's face numbers are of, sent with them: refused when the part has another by then (Qixi Q0105). */
export const shapeOf = (spec: BodySpec | undefined): { shape?: string } => (spec?.view.body.stepHash ? { shape: spec.view.body.stepHash } : {});

/**
 * The part was rebuilt under what is picked (Qixi Q0105): face numbers are of one shape only, so what is picked goes on
 * to where it is in the new one, and is let go when it isn't surely there. A Delete took another face before.
 * It goes on from the latest pick (`setPicked((p) => …)`), not from what is on screen, which may be a round behind.
 */
export function followPicks(s: ReturnType<typeof useNiulang>, v: Pick<Viewer, "cornersOf" | "edgesOfFace" | "facesOfRefOn">, reshaped: readonly Reshaped[]): void {
  for (const { key, shape, follow } of reshaped) {
    s.setPicked((p) => {
      if (p?.body !== key || !p.faces.length) return p;
      const faces = follow(p.faces);
      return faces && { body: key, faces, shape };
    });
    if (s.picked?.body === key && s.picked.faces.length) {
      if (!follow(s.picked.faces) && s.slot.front && st.tool?.kind === "direct") s.setError(`The part changed, and ${s.picked.faces.length === 1 ? "the picked face isn't" : "not all the picked faces are"} there as before: pick again`);
    }
    if (s.corners.some((c) => c.body === key)) {
      const now = v.cornersOf(key);
      s.setCorners((all) => all.flatMap((c) => {
        if (c.body !== key) return [c];
        const corner = now.find((x) => x.at.every((n, i) => Math.abs(n - c.corner.at[i]!) < 1e-6));
        return corner ? [{ ...c, corner }] : [];
      }));
    }
    s.setCard((c) => {
      if ((c?.kind !== "face" && c?.kind !== "edge") || c.body !== key) return c;
      const f = c.kind === "face" ? follow([c.face]) : undefined;
      return f && { ...(c as Extract<Card, { kind: "face" }>), face: f[0]! };
    });
    // The fillet's picks go by the faces' names; their numbers are only what is lit. Two windows may show the part: the names
    // give both the same answer; one with no name is followed by the window in front.
    if (s.model?.id === st.toolItem && st.picks.some((p) => p.body === key)) {
      set({ picks: st.picks.flatMap((p): EdgeSel[] => {
        if (p.body !== key) return [p];
        if (p.face !== undefined) {
          const f = p.pick && "of" in p.pick ? v.facesOfRefOn(key, p.pick.of)[0] : s.slot.front ? follow([p.face])?.[0] : p.face;
          return f === undefined ? [] : [{ ...p, key: `f${f}`, face: f }];
        }
        if (!p.pick || !("between" in p.pick)) return [];
        const [a, b] = p.pick.between.map((r) => v.facesOfRefOn(key, r));
        const e = a!.flatMap((f) => v.edgesOfFace(key, f)).find((x) => b!.some((f) => x.faces.includes(f)));
        return e ? [{ ...p, key: `e${e.index}`, edge: e.index }] : [];
      }) });
    }
  }
}

/** Delete and heal the picked faces of this window (its number goes with it: every 3D window of the page hears it). */
export function runDeleteFaces(s: ReturnType<typeof useNiulang>) {
  const p = s.picked;
  if (!p?.faces.length) return s.setError("Click a face in 3D first (Shift+click for more)");
  window.dispatchEvent(new CustomEvent("niulang-direct-run", { detail: { op: "delete-faces", window: s.slot.index } }));
}

/** Leave whatever row or tool is open (before another takes its place). */
export function leaveForms(): void {
  cancelFeatureForm(); cancelMoreForm(); cancelSurfaceForm(); cancelSheetForm(); startTool(undefined);
}

/** The tool's own row (its number), and the strip, under the view. */
export function ViewTools() {
  const s = useNiulang();
  // The tool and the forms are one page's, on the part of the window in front: another window neither shows them (its
  // Apply would act on its own part) nor closes them when its cell changes.
  const front = s.slot.front;
  const t = useTools();
  const situation = useViewCommands();
  useToolView();
  const go = useFeatureCall();
  // Opened once, the strength rows stay mounted (they draw nothing while closed): what was typed is still there.
  const strengthOpened = useRef(false);
  if (useStrength("strength")) strengthOpened.current = true;
  const walk = useWalk();
  const motionOpened = useRef(false);
  if (useMotion()) motionOpened.current = true;
  const vibration = !!useStrength("vibration"), heat = !!useStrength("heat");
  const box = useRef<HTMLInputElement>(null);
  const ffl = useFeatureForms();
  const mfl = useMoreForms();
  const sfl = useSurfaceForms();
  const shfl = useSheetForms();
  const tfl = useToleranceForm();
  const label = situation === "niulang.review" ? reviewLabel() : situation === "niulang.form" ? (ffl.form ? FORM_WORDS[ffl.form.kind] : mfl.form ? MORE_WORDS[mfl.form.kind] : sfl.form ? SURFACE_WORDS[sfl.form.kind] : shfl.form ? SHEET_WORDS[shfl.form.kind] : tfl ? "Tolerance" : undefined) : situation === "niulang.surface" ? `Surface: ${pickedSurface(s)?.title ?? ""}` : situation === "niulang.assembly" && explodeLabel(s) ? explodeLabel(s) : situation === "niulang.feature" ? "Feature selected" : situation === "niulang.sketch" ? "Sketch selected" : situation === "niulang.mate" ? "Mate proposal" : situation === "niulang.assembly" ? (s.mate.drawing ? "Drawing a mate" : "Assembly") : situation === "niulang.picked" ? `${s.picked?.faces.length ?? 0} face${s.picked?.faces.length === 1 ? "" : "s"} picked` : situation === "niulang.measure" ? (t.tool?.kind === "measure" && t.tool.three ? "Measure: angle from 3 points" : "Measure") : situation === "niulang.edges" ? (t.tool?.kind === "edges" && t.tool.feature === "chamfer" ? "Chamfer" : "Fillet") : undefined;

  // Direct edits on the picked faces (D0049, D0050): faces already named go by ref, else by number (named for you).
  const runDirect = (op: FaceOp) => {
    const p = s.picked, v = s.viewer.current;
    if (!p?.faces.length || !v) return s.setError("Click a face in 3D first (Shift+click for more)");
    const spec = v.bodySpec(p.body);
    if (!spec) return;
    // The view has the new shape, but the page isn't drawn again yet and the pick is still the old one's: its numbers are
    // other faces here, with other names. A Delete took the hole beside.
    if (p.shape && p.shape !== spec.view.body.stepHash) return s.setError("The part has just changed: look at what is picked, and try again");
    const refs = [...new Set(p.faces.map((f) => v.refOfFace(p.body, f)).filter((r) => !!r))];
    const their = new Set(refs.flatMap((r) => v.facesOfRef(r!.id).filter((x) => x.body === p.body).flatMap((x) => x.faces)));
    const covered = refs.length > 0 && p.faces.every((i) => their.has(i)) && [...their].every((i) => p.faces.includes(i));
    const by = Number(t.amount);
    const shape = shapeOf(spec);
    if (op !== "delete-faces" && !Number.isFinite(by)) return s.setError("Type a number first");
    const which = covered ? { faces: refs.map((r) => r!.id) } : { pick: p.faces, ...shape };
    const nums = op === "push-pull" ? { distance: by } : op === "move" ? { move: AXES[t.axis].map((x) => x * by) as [number, number, number] } : op === "rotate" ? { axis: { dir: [...AXES[t.axis]] as [number, number, number] }, angle: by } : {};
    const body = spec.view.body.id;
    // Push/pull moves one flat face (the engine's rule, occt-worker.ts), so several selected faces are pushed one by
    // one, each its own feature (Niulang D0127: E acts on the whole selection). Each goes by its name, so face numbers
    // that change with the first push can't send the second astray: an unnamed face is named first.
    if (op === "push-pull" && p.faces.length > 1) {
      void go(`${DIRECT_TITLES[op]}…`, async () => {
        const ids: string[] = [];
        for (const f of p.faces) {
          const r = v.refOfFace(p.body, f);
          const own = r && v.facesOfRefOn(p.body, r.id).length === 1 ? r : undefined;
          ids.push(own ? own.id : (await s.call("ref.name", { body, name: `${spec.view.body.title} face ${f}`, role: "other", faces: [f], ...shape })).id);
        }
        let a: BodyAnswer | undefined;
        for (const id of ids) a = await s.call("direct", { op, body, faces: [id], ...nums });
        s.setPicked(undefined);
        set({ tool: undefined });
        s.setFeature(a!.changed.at(-1));
        return a!;
      });
      return;
    }
    void go(`${DIRECT_TITLES[op]}…`, async () => {
      const a = await s.call("direct", { op, body, ...which, ...nums });
      s.setPicked(undefined);
      set({ tool: undefined });
      s.setFeature(a.changed.at(-1));
      return a;
    });
  };
  const runRef = useRef(runDirect);
  runRef.current = runDirect;
  // Another 3D window's Delete isn't this one's: it has its own part and its own picked faces.
  const index = s.slot.index;
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<{ op: FaceOp; window: number }>).detail; if (d.window === index) runRef.current(d.op); };
    window.addEventListener("niulang-direct-run", on);
    return () => window.removeEventListener("niulang-direct-run", on);
  }, [index]);
  // Enter with a flat face measured: the whole part.
  const sRef = useRef(s);
  sRef.current = s;
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "Enter" && !typingIn(e.target) && sRef.current.slot.front && sRef.current.slot.keys !== false && measureEnter(sRef.current)) e.preventDefault(); };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  // Faces unpicked: the direct tool has nothing to work on.
  useEffect(() => { if (front && t.tool?.kind === "direct" && !s.picked?.faces.length) set({ tool: undefined }); }, [s.picked, t.tool, front]);

  const applyEdges = () => {
    if (t.tool?.kind !== "edges") return;
    const v = Number(t.amount);
    if (!(v > 0)) return s.setError("Give a size above 0 mm");
    // A second radius makes the fillet variable along each edge (Niulang D0169); empty: the same all along.
    const v2 = t.amount2?.trim() ? Number(t.amount2) : 0;
    if (t.amount2?.trim() && !(v2 > 0)) return s.setError("Give the other end's radius above 0 mm, or leave it empty");
    if (!t.picks.length) return s.setError("Click the edges first (or a face: every edge around it)");
    const unnamed = t.picks.filter((p) => !p.pick);
    if (unnamed.length) return s.setError(`Name ${unnamed.length === 1 ? "that face" : "those faces"} first (pick several faces → Name…), or ask the chat: fillets keep their edges by the faces' names`);
    const spec = s.viewer.current?.bodySpec(t.picks[0]!.body);
    const tree = spec && Object.values(s.trees).find((x) => x.body.id === spec.view.body.id);
    if (!spec || !tree || !s.model) return s.setError("This body has no feature tree to add to");
    const edges = t.picks.map((p) => p.pick!);
    const feature = t.tool.feature;
    void go(`Adding a ${feature}…`, async () => {
      const a = await s.call("feature.add", { item: s.model!.id, body: tree.body.id, feature: feature === "fillet" ? { feature, radius: v, edges, ...(v2 > 0 ? { radius2: v2 } : {}) } : { feature, size: v, edges } });
      set({ tool: undefined, picks: [] });
      s.setFeature(a.changed[0]);
      return a;
    });
  };

  const tool = t.tool;
  return (
    <>
      {front && tool && tool.kind !== "measure" && (!t.toolItem || t.toolItem === s.model?.id) && (
        <div className="nl-tool-row" data-testid="tool-row" data-picks role="group" aria-label="The tool's numbers">
          {tool.kind === "edges" && (
            <>
              <span className="nl-small">{t.picks.length ? `${tool.feature === "fillet" ? "Fillet" : "Chamfer"} ${t.picks.length === 1 ? t.picks[0]!.words : `${t.picks.length} picks`}:` : "Click edges, or a face for every edge around it."}</span>
              <input ref={box} className="field-input nl-num" type="number" step="any" min="0" value={t.amount} aria-label={tool.feature === "fillet" ? "Radius (mm)" : "Size (mm)"}
                onChange={(e) => set({ amount: e.target.value })}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") applyEdges(); if (e.key === "Escape") cancelTool(); }} /> mm
              {tool.feature === "fillet" && <>
                <span className="nl-small">to</span>
                <input className="field-input nl-num" type="number" step="any" min="0" placeholder="same" value={t.amount2 ?? ""} aria-label="Radius at the other end (mm)"
                  onChange={(e) => set({ amount2: e.target.value })}
                  onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") applyEdges(); if (e.key === "Escape") cancelTool(); }} /> mm
              </>}
              <button type="button" className="primary" disabled={!t.picks.length} onClick={applyEdges}>{tool.feature === "fillet" ? "Fillet" : "Chamfer"} <kbd>Enter</kbd></button>
            </>
          )}
          {tool.kind === "direct" && (
            <>
              <span className="nl-small">{tool.op === "push-pull" ? "Push/pull: distance (+ out, − in)" : tool.op === "move" ? "Move faces along" : "Rotate about"}</span>
              {tool.op !== "push-pull" && <span className="nl-chips">{(Object.keys(AXES) as (keyof typeof AXES)[]).map((a) => <button key={a} type="button" className={`chip${t.axis === a ? " on" : ""}`} onClick={() => set({ axis: a })}>{a}</button>)}</span>}
              <input ref={box} className="field-input nl-num" type="number" step="any" value={t.amount} aria-label={tool.op === "rotate" ? "Angle (°)" : "Distance (mm)"}
                onChange={(e) => set({ amount: e.target.value })}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") runDirect(tool.op); if (e.key === "Escape") cancelTool(); }} /> {tool.op === "rotate" ? "°" : "mm"}
              {tool.op !== "push-pull" && <button type="button" className="chip" title="Move, turn, scale or mirror the whole body instead of these faces" onClick={() => { startTool(undefined); startFeatureForm(s, "body"); }}>Whole body</button>}
              <button type="button" className="primary" onClick={() => runDirect(tool.op)}>{DIRECT_TITLES[tool.op]} <kbd>Enter</kbd></button>
            </>
          )}
        </div>
      )}
      {s.slot.front && strengthOpened.current && <StrengthForm />}
      {s.slot.front && walk && <WalkthroughForm />}
      {s.slot.front && motionOpened.current && <MotionForm />}
      {s.slot.front && vibration && <VibrationForm />}
      {s.slot.front && heat && <HeatForm />}
      {front && <><ToleranceForm /><ExactForm /><FeatureForm /><MoreForm /><SurfaceForm /><SheetForm /></>}
      {s.model && <div data-testid="key-strip" className="nl-key-strip"><KeyStrip situation={situation} held={/\.(measure|edges|form|mate|surface|picked)$/.test(situation)} {...(label ? { label } : {})} /></div>}
    </>
  );
}

/** Enter while a flat face is measured: the size of the whole part (the view's keys call this). */
export function measureEnter(s: ReturnType<typeof useNiulang>): boolean {
  if (st.tool?.kind !== "measure" || !st.last || st.tool.three || (st.toolItem && st.toolItem !== s.model?.id)) return false;
  return measureWhole(s);
}

// ── Details: the measurements, as information ──────────────────────────────────

/** Details lists the dimensions on the view with their values: kept ones (who measured), yours (Keep puts them on the item). */
export function MeasurementsSection() {
  const s = useNiulang();
  const t = useTools();
  const [busy, setBusy] = useState(false);
  if (!s.model || (!t.kept.length && !t.mine.length)) return null;
  const item = s.model.id;
  const keep = (x: Shown) => {
    setBusy(true);
    void s.run("Keeping the measurement…", async () => {
      await s.call("measure", { item, a: x.a, ...(x.b ? { b: x.b } : {}), show: true });
      set({ mine: st.mine.filter((y) => y.id !== x.id), kept: await s.call("measurements.get", { item }) });
    }).finally(() => setBusy(false));
  };
  const remove = (id?: string) => void s.run("Removing…", async () => set({ kept: await s.call("measurements.clear", { item, ...(id ? { id } : {}) }) }));
  return (
    <section data-testid="measurements">
      <h3>Measurements</h3>
      {t.kept.map((k) => (
        <div key={k.id} className="row nl-measure" data-writer={k.writer}>
          {k.label ? <b>{k.label}: </b> : null}{k.text}
          {k.writer === "agent" && <span className="ai-tag">AI</span>}
          <div className="muted nl-small">by {k.by}{k.at ? `, ${k.at.slice(0, 16).replace("T", " ")}` : ""} · kept with the cell <button type="button" className="mini" aria-label={`Remove ${k.text}`} onClick={() => remove(k.id)}>×</button></div>
        </div>
      ))}
      {t.mine.map((x) => (
        <div key={x.id} className="row nl-measure" data-writer="mine">
          {x.m.text}
          <div className="muted nl-small">yours, on this view <button type="button" className="mini" disabled={busy} onClick={() => keep(x)} title="Keep it with the cell, so it's there next time (and the chat sees it)">Keep</button> <button type="button" className="mini" aria-label={`Remove ${x.m.text}`} onClick={() => set({ mine: st.mine.filter((y) => y.id !== x.id) })}>×</button></div>
        </div>
      ))}
      {t.kept.length > 1 && <button type="button" className="mini" onClick={() => remove()}>Remove all kept</button>}
    </section>
  );
}

// ── The measure card (batch 17 items 9.1 and 9.4): in the view's top-right corner ─────────────────────────

const short = (m: Pick<Measurement, "unit" | "value" | "kind" | "size">) => (m.size ? `${mm(m.size[0])} × ${mm(m.size[1])} mm` : m.unit === "°" ? `${m.value.toFixed(1)}°` : m.kind === "diameter" ? `Ø${mm(m.value)} mm` : m.unit === "mm²" ? `${m.value.toFixed(1)} mm²` : `${mm(m.value)} mm`);

/** The card's lines for a dimension: what it's between, ΔX / ΔY / ΔZ, a pair of holes' centres and rims. */
export function dimensionLines(m: Measurement, between: string[]): string[] {
  const out: string[] = [];
  if (between.length === 3) out.push(`${between[0]}, at ${between[1]}, to ${between[2]}`);
  else if (between.length > 1) out.push(between.join(" to "));
  else out.push(m.text); // one thing: its own words ("Cube top: Ø6.00 mm circle", "… is 20 × 20 × 20 mm")
  if (m.delta && (m.kind === "distance" || m.kind === "gap" || m.kind === "axes")) out.push(`ΔX ${mm(m.delta[0])} · ΔY ${mm(m.delta[1])} · ΔZ ${mm(m.delta[2])} mm`);
  if (m.round) out.push(`Centre to centre ${mm(m.round.centres)} · nearest rims ${mm(m.round.min)} · farthest ${mm(m.round.max)} mm`);
  if (m.box) { const d = [0, 1, 2].map((k) => m.box![1][k]! - m.box![0][k]!); out.push(`X ${mm(d[0]!)} · Y ${mm(d[1]!)} · Z ${mm(d[2]!)} mm`); }
  return out;
}

/** The first pick's card while Measure waits for the next click, or the open dimension's card. */
export function MeasureCard({ host }: { host: React.RefObject<HTMLDivElement | null> }) {
  const s = useNiulang();
  const t = useTools();
  const [busy, setBusy] = useState(false), phone = usePhoneLayout();
  // Another card opening (a face, the item) closes this one.
  useEffect(() => { if (s.card && st.open) set({ open: undefined }); }, [s.card]);
  if (!s.model) return null;
  const el = host.current;
  const item = s.model.id;
  const here = t.tool?.kind === "measure" && (!t.toolItem || t.toolItem === item), three = t.tool?.kind === "measure" && !!t.tool.three;
  if (here && t.first && !t.from) {
    return (
      <CardShell testid="measure-card" type={three ? "Angle from three points" : "Measuring"} title={t.second ? `${t.first.words}, at ${t.second.words}` : t.first.words} host={el} onClose={() => cancelTool()}
        lines={[three ? (t.second ? "Click the third point." : "Click the vertex next (the middle point of the angle).") : t.first.hit.kind === "vertex" ? "Now another corner: the distance." : "Now the other thing: the distance from here."]} />
    );
  }
  if (!t.open) return null;
  const mine = t.mine.find((x) => x.id === t.open);
  const kept = mine ? undefined : t.kept.find((k) => k.id === t.open);
  if (!mine && !kept) return null;
  const m: Measurement = mine ? mine.m : kept!;
  const between = mine ? mine.between : kept!.between;
  const close = () => set({ open: undefined, ...(t.from ? none : {}) });
  const keep = () => {
    if (!mine) return;
    setBusy(true);
    void s.run("Keeping the measurement…", async () => {
      const a = await s.call("measure", { item, a: mine.a, ...(mine.b ? { b: mine.b } : {}), ...(mine.c ? { c: mine.c } : {}), show: true });
      const k = await s.call("measurements.get", { item });
      set({ mine: st.mine.filter((y) => y.id !== mine.id), kept: k, open: a.kept?.id });
    }).finally(() => setBusy(false));
  };
  const remove = () => {
    if (mine) return set({ mine: st.mine.filter((y) => y.id !== mine.id), open: undefined });
    void s.run("Removing…", async () => set({ kept: await s.call("measurements.clear", { item, id: kept!.id }), open: undefined }));
  };
  const lines = dimensionLines(m, between);
  const tapped = here && !three && !!mine?.tap && !!t.last;
  if (here && t.from && mine) lines.push("A third corner gives the angle here.");
  const where = mine?.tap ? undefined : mine ? "Yours, on this view (measured on the view's mesh: edges FITTED). Keep it to follow the part" : `${kept!.name} · kept with the cell, re-measured on the server after every change · by ${kept!.by}${kept!.at ? `, ${kept!.at.slice(0, 16).replace("T", " ")}` : ""}`;
  const status = kept && kept.state !== "ok" ? [`${kept.state === "lost" ? "Lost" : "Not available"}: ${kept.why ?? ""} (the last numbers)`] : [];
  if (kept?.fixed) lines.push([kept.uses.a, kept.uses.b, kept.uses.c].some((x) => x && "point" in x) ? "A picked point stays where it was: that end doesn't follow the part" : kept.why ?? "");
  const setHidden = (hidden: boolean) => void s.run(hidden ? "Hiding…" : "Showing…", async () => set({ kept: await s.call("measurements.set", { item, id: kept!.id, hidden }) }));
  return (
    <CardShell testid="measure-card" type={m.unit === "°" ? "Angle" : m.kind === "size" ? "Size" : "Dimension"} title={<>{kept?.label ? `${kept.label}: ` : ""}{short(m)}{kept?.writer === "agent" ? <span className="ai-tag">AI</span> : null}</>} host={el} onClose={close}
      lines={[...lines, where]} status={status}
      {...(phone ? {} : { ask: { label: "Ask about this measurement", run: () => void askInChat(s, `the measurement ${short(m)}`, [m.text, ...lines.slice(1)]) } })}>
      <div className="info-line" data-testid="measure-actions">
        {tapped && <button type="button" className="mini" onClick={() => set({ first: t.last, last: undefined, open: undefined, mine: lasting() })} title="Then click another edge, hole or face (Shift+click does the same)">Distance from here</button>}{" "}
        {tapped && t.last!.target.kind === "face" && t.last!.target.face.surface === "plane" && <button type="button" className="mini" onClick={() => measureWhole(s)} title="How big the whole part is (Enter)">Whole part</button>}{" "}
        {mine && <button type="button" className="mini" disabled={busy} onClick={keep} title="Keep it with the cell, so it's there next time (and the chat sees it)">Keep</button>}{" "}
        {kept && <button type="button" className={`chip${kept.hidden ? "" : " on"}`} aria-pressed={!kept.hidden} onClick={() => setHidden(!kept.hidden)} title="Show or hide it on the 3D view (it stays in Workspace › Measurements)">{kept.hidden ? "Hidden" : "Shown"}</button>}{" "}
        <button type="button" className="mini" onClick={remove}>Remove</button>
      </div>
    </CardShell>
  );
}

// ── Items › Measurements (batch 17 item 9.3, Niulang D0123): the kept ones, after the build ─────────────

/** The kept measurements of the open item, after its feature tree (they don't change the solid, so they aren't in the timeline). */
export function MeasurementsGroup() {
  const s = useNiulang();
  const t = useTools();
  if (!s.model || !t.kept.length) return null;
  const item = s.model.id;
  const setHidden = (id: string, hidden: boolean) => void s.run(hidden ? "Hiding…" : "Showing…", async () => set({ kept: await s.call("measurements.set", { item, id, hidden }) }));
  const remove = (id: string) => void s.run("Removing…", async () => set({ kept: await s.call("measurements.clear", { item, id }), ...(st.open === id ? { open: undefined } : {}) }));
  return (
    <div className="nl-tree nl-measurements" data-testid="measurements-group" role="tree" aria-label="Measurements">
      <div className="muted nl-small nl-named-h">Measurements</div>
      {t.kept.map((k) => (
        <div key={k.id} className={`nl-trow${t.open === k.id || t.sel?.includes(k.id) ? " sel" : ""}${k.hidden ? " off" : ""}`} role="treeitem" aria-selected={t.open === k.id || !!t.sel?.includes(k.id)} tabIndex={0} data-testid="measurement-row" data-id={k.id} data-state={k.state} data-hidden={k.hidden ? "1" : "0"} title={k.why ?? k.text}
          onClick={(e) => { s.setCard(undefined); selectDimension(k.id, e.shiftKey); }} onKeyDown={(e) => { if (e.key === "Enter") { s.setCard(undefined); openDimension(k.id); } }}>
          <span>{k.name}</span>
          <span className="muted nl-small">{short(k)}</span>
          {k.state !== "ok" && <span className="badge warn" data-testid="measurement-state">{k.state === "lost" ? "lost" : "not available"}</span>}
          {k.writer === "agent" && <span className="ai-tag">AI</span>}
          <span style={{ flex: 1 }} />
          <button type="button" className={`chip${k.hidden ? "" : " on"}`} aria-pressed={!k.hidden} aria-label={`${k.hidden ? "Show" : "Hide"} ${k.name}`} onClick={(e) => { e.stopPropagation(); setHidden(k.id, !k.hidden); }}>{k.hidden ? "Show" : "Hide"}</button>
          <button type="button" className="mini" aria-label={`Remove ${k.name}`} onClick={(e) => { e.stopPropagation(); remove(k.id); }}>×</button>
        </div>
      ))}
    </div>
  );
}
