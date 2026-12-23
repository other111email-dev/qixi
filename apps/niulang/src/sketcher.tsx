/**
 * The sketcher (Niulang D0038; batch 12 item 10, "Sketch on a face" in docs/mockups/modelling.html): a 2D
 * window beside the 3D view where a sketch on a datum plane or a picked face is drawn and constrained.
 * Keys first, words not glyphs (batch-12 UI guidance): L line, B box, C circle, A arc, P point, K dimension,
 * ? every key and constraint (the hotkey index, Zhinü D0373, Niulang D0120: its tools and constraints first), Enter finish, Esc cancel; a hideable strip of word + key. The status and the degrees
 * of freedom are said in words; conflicts are named; an agent's values are dashed in teal until kept
 * (Ctrl+Enter) or dropped (Ctrl+⌫).
 *
 * Every change is `niulang.sketch.edit` ops (the one command API, Zhinü D0004); the app only previews a
 * drag with the same portable solver (D0036) before sending it. Shared look: @qixi/ui's .chip, .mini,
 * primary, theme variables.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { constraintLabel, DIMENSIONAL, ellipsePoint, splineControl, splinePoint, type ExternalSource, type Sketch, type SketchAnswer, type SketchConstraint, type SketchOp, type SketchSupport, solveSketch, type SolveReport, sketchPoints, sourceWords, type Vec2 } from "@niulang/core";
import { fitView, freedomOf, okView, type SketchView, sketchLines3d } from "./sketch-view.ts";
import { useNiulang } from "./state.tsx";
import { type CommandDef, currentSituation, openHotkeyIndex, registerCommands, setSituation } from "@qixi/workbench";
import { pickEdgesFor, toolState, useTools } from "./tools.tsx";

export const SKETCH_PANEL_EVENT = "niulang-panel";
/** Ask the app to put a window beside the 3D view, so both show (detail: the window's id; Niulang D0125). */
export const BESIDE_VIEW_EVENT = "niulang-beside-view";

/** Open the sketch window for a sketch (a new id makes one on `support` when the first thing is drawn). */
export function openSketch(p: { sketch: string; item: string; support?: SketchSupport; title?: string }) {
  window.dispatchEvent(new CustomEvent(SKETCH_PANEL_EVENT, { detail: { id: `sketch:${p.sketch}`, params: p } }));
}

type Tool = "select" | "line" | "box" | "circle" | "arc" | "point" | "dimension" | "ellipse" | "text" | "slot" | "polygon" | "trim" | "extend" | "fillet" | "chamfer";
// Batch 20 item B (Niulang D0161): E ellipse, W words (text), T trim, X extend, R round (fillet), H chamfer; with a
// selection O offset, M mirror, N pattern (asked in place); G picks a body edge in 3D to project (D0125).
const TOOL_KEYS: Record<string, Tool> = { l: "line", b: "box", c: "circle", a: "arc", p: "point", k: "dimension", e: "ellipse", w: "text", t: "trim", x: "extend", r: "fillet", h: "chamfer", s: "slot", y: "polygon" };
const TOOL_WORDS: Record<Tool, string> = { select: "Select", line: "Line", box: "Box", circle: "Circle", arc: "Arc", point: "Point", dimension: "Dimension", ellipse: "Ellipse", text: "Text", trim: "Trim", extend: "Extend", fillet: "Fillet", chamfer: "Chamfer", slot: "Slot", polygon: "Polygon" };
/** The drawing tools first in the strip; the editing tools after them. */
const DRAW_TOOLS: Tool[] = ["line", "box", "circle", "arc", "slot", "polygon", "ellipse", "point", "text", "dimension"];
const EDIT_TOOLS: Tool[] = ["trim", "extend", "fillet", "chamfer"];
const TOOL_HELP: Record<Tool, string> = {
  select: "Click to select (Shift adds), drag a point to move it; ? constrains what's selected",
  line: "Click where the line starts, then each next corner; Esc ends the chain",
  box: "Click one corner, then the opposite one",
  circle: "Click the centre, then a point on the circle",
  arc: "Click the centre, the start, then the end (counter-clockwise)",
  slot: "Click the centre of one round end, the centre of the other, then a point on its side",
  polygon: "Click the centre, then a corner, then type how many sides",
  point: "Click to place a point",
  dimension: "Click a line (length), a circle (diameter), an arc (radius), or two points (distance)",
  ellipse: "Click the centre, the end of the long axis, then a point the short side passes",
  text: "Click where the text's baseline starts, then type the words and their size (a capital's height); click a text to change it",
  trim: "Click the piece of a line, arc or circle to cut away, back to where other lines cross it",
  extend: "Click near the end of a line or arc: it grows to the next line it meets",
  fillet: "Click a corner where two lines meet, then give the radius",
  chamfer: "Click a corner where two lines meet, then say how far back along each line to cut it",
};

/** A constraint as a command of the hotkey index (?, D0373; was the sketcher's own / finder): words, the type, and whether the selection fits. */
interface Cmd { words: string; also: string; run(sel: string[]): SketchOp[] | "value" | undefined; type?: SketchConstraint["type"]; /** Whether the selection fits, without running (a valued one's run asks for the value). Default: run gives ops. */ fits?(sel: string[]): boolean }

const PX_SNAP = 8;

export function SketchPanel({ sketch: id, item, support, title, onTitle, onClose }: { sketch: string; item: string; support?: SketchSupport; title?: string; onTitle(t: string): void; onClose(): void }) {
  const s = useNiulang();
  const [answer, setAnswer] = useState<SketchAnswer>();
  const [preview, setPreview] = useState<Sketch>();
  const [tool, setTool] = useState<Tool>("select");
  const [clicks, setClicks] = useState<Vec2[]>([]);
  const [cursor, setCursor] = useState<{ at: Vec2; snap?: string; hint?: string }>();
  const [sel, setSel] = useState<string[]>([]);
  const [ask, setAsk] = useState<{ words: string; value: string; make(v: number): SketchOp[]; unit?: string; /** A dimension: `make` also takes an expression of the part's parameters, as a string (D0196). */ expr?: boolean; parse?: (v: string) => number[] | undefined; makeMany?(v: number[]): SketchOp[] }>();
  /** Text (W): the words and size, typed in place (Niulang D0161). */
  const [askText, setAskText] = useState<{ at: Vec2; id?: string; text: string; size: string }>();
  const [view, setViewRaw] = useState<SketchView>({ cx: 30, cy: 20, scale: 6 });
  /** Never a zoom of 0 or not a number (item 8: a 0 × 0 first fit drew nothing, grid included). */
  const setView = (v: SketchView | ((old: SketchView) => SketchView)) => setViewRaw((old) => okView(typeof v === "function" ? v(old) : v) ?? old);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [strip, setStrip] = useState(() => { try { return localStorage.getItem("niulang.sketch.strip") !== "off"; } catch { return true; } });
  const [padLen, setPadLen] = useState("8");
  const [cutIn, setCutIn] = useState(false); // a pocket instead of a pad
  const [error, setError] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ point: string; moved: boolean } | undefined>(undefined);
  const pan = useRef<{ x: number; y: number; cx: number; cy: number } | undefined>(undefined);

  const sk = preview ?? answer?.sketch;
  const t3 = useTools();
  const report = answer?.report;

  // Load the sketch, if it exists yet. Each load asks for a fit (done once the window has a real size).
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    let live = true;
    s.client.call("niulang.sketch.get", { sketch: id }).then((a) => { if (!live) return; setAnswer(a); onTitle(`Sketch · ${a.sketch.title}`); setLoads((n) => n + 1); }, () => onTitle(`Sketch · ${title ?? "new"}`));
    return () => { live = false; };
  }, [id]);

  // An outside change (an agent constraining this sketch, another window, the CLI: niulang-live's `rev`, Niulang
  // D0052) reads it again, as Items' badges do. Not while a point is dragged; no refit, so the view stays put.
  const seenRev = useRef(s.rev);
  useEffect(() => {
    if (s.rev === seenRev.current) return;
    seenRev.current = s.rev;
    if (drag.current) return;
    let live = true;
    // The re-read keeps what this window's own pad said ("volume …"): the pad's kbChanged can arrive after its answer,
    // and the server's usedBy has no result, so the line went back to "pads this sketch" (batch 15, seen in sketch-free).
    s.client.call("niulang.sketch.get", { sketch: id }).then((a) => { if (live && !drag.current) { setAnswer((prev) => keepResults(prev, a)); setPreview(undefined); } }, () => undefined);
    return () => { live = false; };
  }, [s.rev, id]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fitted (Niulang D0055): when the window first has a real size, on every resize, and when the sketch loads,
  // until the person zooms or pans themselves (then F fits again and hands it back). Not after the person's own
  // edits, so the view doesn't jump while drawing: once they have drawn here, a resize keeps the view (centre and
  // zoom) and only a load or F fits again. (A resize comes with every edit: the bar's "Solving…" can wrap and take
  // the window 14 px for a moment; refitting then moved the drawing under the mouse, and the next corner of a chain
  // landed off the canvas, batch 15.) An empty sketch shows 80 × 60 mm around the origin.
  const userView = useRef(false);
  const drewHere = useRef(false);
  const fittedLoads = useRef(0);
  useEffect(() => {
    const loaded = loads !== fittedLoads.current;
    fittedLoads.current = loads;
    if (loaded) drewHere.current = false;
    if (userView.current || drewHere.current) return;
    const v = fitView(answer?.sketch, size.w, size.h);
    if (v) setView(v);
  }, [size.w, size.h, loads]);

  /** Fit the sketch in the window (F): and refit on resize again. */
  function frame(k: Sketch | undefined = sk) {
    const el = box.current;
    const v = fitView(k, el?.clientWidth || size.w, el?.clientHeight || size.h);
    if (!v) return;
    userView.current = false;
    drewHere.current = false;
    setView(v);
  }

  // The sketch on its plane in the 3D view while its window is open (as FreeCAD shows a sketch in edit mode), coloured by freedom.
  useEffect(() => {
    const v = s.viewer.current;
    if (!v || !sk) return;
    v.setSketchLines(id, sketchLines3d(sk.plane, sk.elements, report, sk.external));
  }, [sk, report, s.viewer.current]);
  useEffect(() => () => s.viewer.current?.setSketchLines(id, undefined), [id]);

  /** Send ops; the answer replaces what is shown. */
  async function edit(ops: SketchOp[], label = "Solving…") {
    setError(undefined);
    drewHere.current = true;
    const fresh = !answer;
    const r = await s.run(label, () => s.client.call("niulang.sketch.edit", { sketch: id, ops, ...(fresh ? { item, ...(support ? { support } : {}), ...(title ? { title } : {}) } : {}) }));
    setPreview(undefined);
    if (!r) return undefined;
    setAnswer(r);
    if (fresh) onTitle(`Sketch · ${r.sketch.title}`);
    if (r.usedBy.some((u) => u.result)) void s.reload(item);
    return r;
  }

  // Screen ↔ sketch (mm, y up).
  const toSk = (px: number, py: number): Vec2 => [(px - size.w / 2) / view.scale + view.cx, -(py - size.h / 2) / view.scale + view.cy];
  const toPx = (p: Vec2): [number, number] => [(p[0] - view.cx) * view.scale + size.w / 2, -(p[1] - view.cy) * view.scale + size.h / 2];
  const local = (e: { clientX: number; clientY: number }): [number, number] => { const r = svg.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  const points = useMemo(() => (sk ? sketchPoints(sk) : [{ ref: "origin", at: [0, 0] as Vec2, element: "origin" }]), [sk]);

  /** What is under the mouse: a point first, then an element (within a few pixels). */
  function hit(px: number, py: number): string | undefined {
    const near = points.map((p) => ({ p, d: Math.hypot(toPx(p.at)[0] - px, toPx(p.at)[1] - py) })).filter((x) => x.d <= PX_SNAP).sort((a, b) => a.d - b.d)[0];
    if (near) return near.p.ref;
    const m = toSk(px, py), tol = PX_SNAP / view.scale;
    // The sketch's own elements, then its external geometry (D0094): picked for constraints like the rest.
    for (const e of [...(sk?.elements ?? []), ...(sk?.external ?? [])]) {
      if (e.type === "line") { if (segDist(m, e.from, e.to) <= tol) return e.id; }
      else if (e.type === "circle") { if (Math.abs(Math.hypot(m[0] - e.center[0], m[1] - e.center[1]) - e.radius) <= tol) return e.id; }
      else if (e.type === "arc") { const r = Math.hypot(e.from[0] - e.center[0], e.from[1] - e.center[1]); if (Math.abs(Math.hypot(m[0] - e.center[0], m[1] - e.center[1]) - r) <= tol) return e.id; }
      else if (e.type === "ellipse") { for (let k = 0; k < 64; k++) if (dist(m, ellipsePoint(e, (k * Math.PI) / 32)) <= tol + (e.major * Math.PI) / 64) { let best = Infinity; for (let j = 0; j < 256; j++) best = Math.min(best, dist(m, ellipsePoint(e, (j * Math.PI) / 128))); if (best <= tol) return e.id; break; } }
      else if (e.type === "spline" && "text" in e && e.text) { for (let k = 0; k <= 8; k++) if (dist(m, splinePoint(e, k / 8)) <= tol * 2) return e.text; }
    }
    // Inside a text's outline box: the text (its id), so a click picks the words, not one piece of a letter.
    for (const t of sk?.texts ?? []) {
      const pts = sk!.elements.filter((e) => (e.type === "line" || e.type === "spline") && e.text === t.id).flatMap((e) => [(e as { from: Vec2 }).from, (e as { to: Vec2 }).to]);
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      if (pts.length && m[0] >= Math.min(...xs) && m[0] <= Math.max(...xs) && m[1] >= Math.min(...ys) && m[1] <= Math.max(...ys)) return t.id;
    }
    if (Math.abs(m[1]) <= tol) return "x-axis";
    if (Math.abs(m[0]) <= tol) return "y-axis";
    return undefined;
  }

  /** The cursor, snapped to a point, or level / upright with the last click (said in words). */
  function snapped(px: number, py: number): { at: Vec2; snap?: string; hint?: string } {
    const near = points.map((p) => ({ p, d: Math.hypot(toPx(p.at)[0] - px, toPx(p.at)[1] - py) })).filter((x) => x.d <= PX_SNAP).sort((a, b) => a.d - b.d)[0];
    if (near) return { at: near.p.at, snap: near.p.ref, hint: `on ${near.p.ref}` };
    let at = toSk(px, py);
    const last = clicks.at(-1);
    if (last && (tool === "line")) {
      const dx = at[0] - last[0], dy = at[1] - last[1];
      const ang = Math.abs(Math.atan2(Math.abs(dy), Math.abs(dx)) * (180 / Math.PI));
      if (ang < 2) return { at: [at[0], last[1]], hint: "horizontal" };
      if (ang > 88) return { at: [last[0], at[1]], hint: "vertical" };
    }
    // Round to a tidy step for the zoom (1 mm at normal zoom).
    const step = view.scale > 20 ? 0.1 : view.scale > 2 ? 1 : 5;
    at = [Math.round(at[0] / step) * step, Math.round(at[1] / step) * step];
    return { at };
  }

  async function place(c: { at: Vec2; snap?: string }) {
    const pts = [...clicks, c.at];
    if (tool === "point") { await edit([{ op: "add", element: { type: "point", at: c.at } }]); return; }
    if (tool === "line") {
      if (pts.length < 2) return setClicks(pts);
      const r = await edit([{ op: "add", element: { type: "line", from: pts[0]!, to: pts[1]! } }]);
      // The chain continues from the end the solver left it at, until Esc or a click back on a point.
      const end = r?.sketch.elements.at(-1);
      setClicks(c.snap || !end || end.type !== "line" ? [] : [end.to]);
      return;
    }
    if (tool === "box") {
      if (pts.length < 2) return setClicks(pts);
      setClicks([]);
      await edit([{ op: "box", from: pts[0]!, to: pts[1]! }]);
      return;
    }
    if (tool === "circle") {
      if (pts.length < 2) return setClicks(pts);
      setClicks([]);
      await edit([{ op: "add", element: { type: "circle", center: pts[0]!, radius: Math.max(dist(pts[0]!, pts[1]!), 0.01) } }]);
      return;
    }
    if (tool === "slot") {
      if (pts.length < 3) return setClicks(pts);
      setClicks([]);
      const [a, b, side] = pts as [Vec2, Vec2, Vec2];
      await edit([{ op: "slot", from: a, to: b, width: Math.max(2 * segDist(side, a, b, true), 0.01) }]);
      return;
    }
    if (tool === "polygon") {
      if (pts.length < 2) return setClicks(pts);
      setClicks([]);
      const [center, to] = pts as [Vec2, Vec2];
      setAsk({ words: "Polygon: how many sides", value: "6", unit: "", make: (v) => [{ op: "polygon", center, to, sides: v }] });
      return;
    }
    if (tool === "ellipse") {
      // Centre, end of the long axis, then a point the short side passes through (its distance across the axis).
      if (pts.length < 3) return setClicks(pts);
      setClicks([]);
      const [cen, a, b] = pts as [Vec2, Vec2, Vec2];
      const major = Math.max(dist(cen, a), 0.01), ang = Math.atan2(a[1] - cen[1], a[0] - cen[0]);
      const across = Math.abs(-(b[0] - cen[0]) * Math.sin(ang) + (b[1] - cen[1]) * Math.cos(ang));
      const minor = Math.min(Math.max(across, 0.01), major);
      await edit([{ op: "add", element: { type: "ellipse", center: cen, major, minor, angle: (ang * 180) / Math.PI } }]);
      return;
    }
    if (tool === "text") { setAskText({ at: c.at, text: "", size: "5" }); return; }
    if (tool === "arc") {
      if (pts.length < 3) return setClicks(pts);
      setClicks([]);
      const [cen, a, b] = pts as [Vec2, Vec2, Vec2];
      const r = dist(cen, a);
      const ang = Math.atan2(b[1] - cen[1], b[0] - cen[0]);
      await edit([{ op: "add", element: { type: "arc", center: cen, from: a, to: [cen[0] + r * Math.cos(ang), cen[1] + r * Math.sin(ang)] } }]);
    }
  }

  /** Dimension (K) on what was clicked: asks for the number, with the current one filled in. */
  function dimension(target: string) {
    if (!sk) return;
    const e = sk.elements.find((x) => x.id === target);
    const prev = sel.find((x) => points.some((p) => p.ref === x));
    const isPt = points.some((p) => p.ref === target);
    if (isPt && prev && prev !== target) {
      const a = points.find((p) => p.ref === prev)!.at, b = points.find((p) => p.ref === target)!.at;
      setSel([]);
      return setAsk({ words: `Distance ${prev} – ${target}`, value: fmt(dist(a, b)), expr: true, make: (v) => [{ op: "constrain", constraint: { type: "distance", refs: [prev, target], value: v } }] });
    }
    if (isPt) return setSel([target]);
    if (prev && e?.type === "line") {
      setSel([]);
      return setAsk({ words: `Distance ${prev} – ${e.id}`, value: fmt(segDist(points.find((p) => p.ref === prev)!.at, e.from, e.to, true)), expr: true, make: (v) => [{ op: "constrain", constraint: { type: "distance", refs: [prev, e.id], value: v } }] });
    }
    if (e?.type === "line") return setAsk({ words: `Length of ${e.id}`, value: fmt(dist(e.from, e.to)), expr: true, make: (v) => [{ op: "constrain", constraint: { type: "distance", refs: [e.id], value: v } }] });
    if (e?.type === "circle") return setAsk({ words: `Diameter of ${e.id}`, value: fmt(2 * e.radius), expr: true, make: (v) => [{ op: "constrain", constraint: { type: "diameter", refs: [e.id], value: v } }] });
    if (e?.type === "arc") return setAsk({ words: `Radius of ${e.id}`, value: fmt(dist(e.from, e.center)), expr: true, make: (v) => [{ op: "constrain", constraint: { type: "radius", refs: [e.id], value: v } }] });
  }

  const elementOf = (r: string) => sk?.elements.find((e) => e.id === r) ?? sk?.external.find((e) => e.id === r);
  const kindOf = (r: string) => (points.some((p) => p.ref === r) ? "point" : r.endsWith("axis") ? "line" : elementOf(r)?.type ?? "?");
  const cmds: Cmd[] = useMemo(() => {
    const one = (type: SketchConstraint["type"], ok: (k: string[]) => boolean, words: string, also = ""): Cmd => ({ words, also, type, run: (s) => (ok(s.map(kindOf)) ? [{ op: "constrain", constraint: { type, refs: s } }] : undefined) });
    const lines = (k: string[]) => k.length > 0 && k.every((x) => x === "line");
    const curve = (x: string) => x === "circle" || x === "arc";
    const valued = (type: SketchConstraint["type"], ok: (k: string[]) => boolean, words: string, cur: (s: string[]) => number, also = ""): Cmd => ({ words, also, type, fits: (s) => ok(s.map(kindOf)), run: (s) => {
      if (!ok(s.map(kindOf))) return undefined;
      setAsk({ words: `${words} (${s.join(", ")})`, value: fmt(cur(s)), expr: true, make: (v) => [{ op: "constrain", constraint: { type, refs: s, value: v } }] });
      return "value";
    } });
    const P = (r: string) => points.find((p) => p.ref === r)?.at ?? [0, 0];
    const L = (r: string) => elementOf(r) as { from: Vec2; to: Vec2; center: Vec2; radius: number } | undefined;
    return [
      one("coincident", (k) => k.length === 2 && k.every((x) => x === "point"), "Coincident", "join points same"),
      { words: "Horizontal", also: "level flat", type: "horizontal", run: (s) => { const k = s.map(kindOf); if (lines(k)) return s.map((x) => ({ op: "constrain" as const, constraint: { type: "horizontal" as const, refs: [x] } })); return k.length === 2 && k.every((x) => x === "point") ? [{ op: "constrain", constraint: { type: "horizontal", refs: s } }] : undefined; } },
      { words: "Vertical", also: "upright plumb", type: "vertical", run: (s) => { const k = s.map(kindOf); if (lines(k)) return s.map((x) => ({ op: "constrain" as const, constraint: { type: "vertical" as const, refs: [x] } })); return k.length === 2 && k.every((x) => x === "point") ? [{ op: "constrain", constraint: { type: "vertical", refs: s } }] : undefined; } },
      one("parallel", (k) => k.length === 2 && lines(k), "Parallel"),
      one("perpendicular", (k) => k.length === 2 && lines(k), "Perpendicular", "square right angle 90"),
      one("tangent", (k) => k.length === 2 && curve(k[1]!) && (k[0] === "line" || curve(k[0]!)), "Tangent", "touch"),
      one("equal", (k) => k.length === 2 && (lines(k) || k.every(curve)), "Equal", "same length same radius"),
      one("symmetric", (k) => k.length === 3 && k[0] === "point" && k[1] === "point" && (k[2] === "line" || k[2] === "point"), "Symmetric", "mirror"),
      { words: "Fix", also: "lock pin hold", type: "fix", run: (s) => (s.length && s.every((x) => kindOf(x) === "point") ? s.map((x) => ({ op: "constrain" as const, constraint: { type: "fix" as const, refs: [x] } })) : undefined) },
      one("pointOn", (k) => k.length === 2 && k[0] === "point" && (k[1] === "line" || curve(k[1]!)), "Point on", "on edge on curve"),
      valued("distance", (k) => (k.length === 1 && k[0] === "line") || (k.length === 2 && k[0] === "point" && (k[1] === "point" || k[1] === "line")), "Distance", (s) => (s.length === 1 ? dist(L(s[0]!)!.from, L(s[0]!)!.to) : kindOf(s[1]!) === "point" ? dist(P(s[0]!), P(s[1]!)) : segDist(P(s[0]!), L(s[1]!)!.from, L(s[1]!)!.to, true)), "length dimension"),
      valued("distanceX", (k) => (k.length === 1 && k[0] === "line") || (k.length === 2 && k.every((x) => x === "point")), "Distance X", (s) => (s.length === 1 ? L(s[0]!)!.to[0] - L(s[0]!)!.from[0] : P(s[1]!)[0] - P(s[0]!)[0]), "horizontal distance"),
      valued("distanceY", (k) => (k.length === 1 && k[0] === "line") || (k.length === 2 && k.every((x) => x === "point")), "Distance Y", (s) => (s.length === 1 ? L(s[0]!)!.to[1] - L(s[0]!)!.from[1] : P(s[1]!)[1] - P(s[0]!)[1]), "vertical distance height"),
      valued("radius", (k) => k.length === 1 && curve(k[0]!), "Radius", (s) => { const e = L(s[0]!)!; return e.radius ?? dist(e.from, e.center); }),
      valued("diameter", (k) => k.length === 1 && curve(k[0]!), "Diameter", (s) => { const e = L(s[0]!)!; return 2 * (e.radius ?? dist(e.from, e.center)); }, "hole size"),
      valued("angle", (k) => (k.length === 1 || k.length === 2) && lines(k), "Angle", (s) => { const a = s.length === 1 ? { from: [0, 0] as Vec2, to: [1, 0] as Vec2 } : L(s[0]!)!, b = L(s.at(-1)!)!; const da = [a.to[0] - a.from[0], a.to[1] - a.from[1]], db = [b.to[0] - b.from[0], b.to[1] - b.from[1]]; return (Math.atan2(da[0]! * db[1]! - da[1]! * db[0]!, da[0]! * db[0]! + da[1]! * db[1]!) * 180) / Math.PI; }, "degrees"),
      { words: "Construction", also: "reference helper", run: (s) => { const els = s.filter((x) => sk?.elements.some((e) => e.id === x)); return els.length ? els.map((x) => ({ op: "construction" as const, element: x, on: !sk!.elements.find((e) => e.id === x)!.construction })) : undefined; } },
      { words: "Delete", also: "remove", run: (s) => (s.filter((x) => !x.includes(".") && !x.endsWith("axis") && x !== "origin").length ? [{ op: "remove", ids: s.filter((x) => !x.includes(".") && !x.endsWith("axis") && x !== "origin") }] : undefined) },
      { words: "Keep the agent's values", also: "accept proposals", run: () => (sk?.constraints.some((c) => c.proposed) ? [{ op: "accept" }] : undefined) },
    ];
  }, [sk, points]);

  // The sketcher's tools and constraints in the hotkey index (?), first while the sketch is in use (situation
  // "sketch", like the strip); a constraint chosen there applies to the selection as the / finder did (D0373).
  const live = useRef({ sel, cmds, runCmd: (_c: Cmd) => {}, setTool, setClicks, setSel });
  live.current = { sel, cmds, runCmd, setTool, setClicks, setSel };
  useEffect(() => {
    const L = () => live.current;
    const tools: CommandDef[] = [...DRAW_TOOLS, ...EDIT_TOOLS].map((t) => ({
      id: `sketch.tool.${t}`, title: `${TOOL_WORDS[t]}: ${TOOL_HELP[t]}`, short: TOOL_WORDS[t], where: "Sketch", key: Object.entries(TOOL_KEYS).find(([, v]) => v === t)![0],
      run: () => { L().setTool(t); L().setClicks([]); L().setSel([]); box.current?.focus(); },
    }));
    const constraints: CommandDef[] = cmds.map((c) => ({
      id: `sketch.constrain.${c.words}`, title: c.type ? `Constrain: ${c.words}` : c.words, words: c.also.split(/\s+/), where: "Sketch",
      disabled: () => { const x = L().cmds.find((y) => y.words === c.words); return x && (x.fits ? x.fits(L().sel) : !!x.run(L().sel)) ? false : `Select ${c.type ? hintFor(c.type) : "something"} first`; },
      run: () => { const x = L().cmds.find((y) => y.words === c.words); if (x) L().runCmd(x); box.current?.focus(); },
    }));
    return registerCommands([...tools, ...constraints]);
  }, [cmds]);
  useEffect(() => {
    const before = currentSituation();
    setSituation("sketch");
    return () => setSituation(before === "sketch" ? "" : before);
  }, []);

  function runCmd(c: Cmd) {
    const r = c.run(sel);
    if (!r) { setError(`${c.words} needs ${c.type ? hintFor(c.type) : "a selection"} selected (have: ${sel.join(", ") || "nothing"})`); return; }
    if (r === "value") return;
    void edit(r).then(() => setSel([]));
  }

  const proposed = sk?.constraints.filter((c) => c.proposed) ?? [];
  const selConstraints = sel.filter((x) => sk?.constraints.some((c) => c.id === x));

  function onKey(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); if (proposed.length) void edit([{ op: "accept", constraints: proposed.map((c) => c.id) }]); return; }
    if ((e.ctrlKey || e.metaKey) && e.key === "Backspace") { e.preventDefault(); if (proposed.length) void edit([{ op: "remove", ids: proposed.map((c) => c.id) }]); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") { e.preventDefault(); if (toolState().edgeFor?.sketch === id) pickEdgesFor(undefined, id); else if (ask) setAsk(undefined); else if (clicks.length) setClicks([]); else if (tool !== "select") setTool("select"); else if (sel.length) setSel([]); else onClose(); return; }
    if (e.key === "Enter") { e.preventDefault(); if (tool !== "select" || clicks.length) { setClicks([]); setTool("select"); } else onClose(); return; }
    // `?`: the hotkey index, the sketcher's tools and constraints first (the canvas keeps plain keys, data-own-keys).
    if (e.key === "?") { e.preventDefault(); openHotkeyIndex(); return; }
    if (e.key === "Delete" || e.key === "Backspace") {
      const ids = sel.filter((x) => !x.includes(".") && !x.endsWith("axis") && x !== "origin");
      if (ids.length) { e.preventDefault(); void edit([{ op: "remove", ids }]).then(() => setSel([])); }
      return;
    }
    if (e.key === "f") { frame(); return; }
    // With elements selected: O offset, M mirror, N pattern, each asked in place (Niulang D0161).
    const picked = sel.filter((x) => sk?.elements.some((el) => el.id === x));
    if ((k === "o" || k === "m" || k === "n") && picked.length) { e.preventDefault(); selectionTool(k, picked); return; }
    if (k === "g" && sideRef.current) { e.preventDefault(); sideRef.current(); return; }
    if (TOOL_KEYS[k]) { e.preventDefault(); setTool(TOOL_KEYS[k]!); setClicks([]); setSel([]); }
  }

  /** Offset, mirror or pattern the selected elements: the numbers typed in place. */
  function selectionTool(k: string, picked: string[]) {
    if (k === "o") return setAsk({ words: `Offset ${picked.join(", ")} by (+ outward)`, value: "2", make: (v) => [{ op: "offset", elements: picked, distance: v }] });
    if (k === "m") {
      // The last selected line is the mirror line when more is selected; else about the y axis (typed: x or y).
      const last = picked.at(-1)!, about = picked.length > 1 && sk?.elements.find((e) => e.id === last)?.type === "line" ? last : undefined;
      if (about) { void edit([{ op: "mirror", elements: picked.slice(0, -1), about }], "Mirroring…").then(() => setSel([])); return; }
      return setAsk({ words: `Mirror ${picked.join(", ")} about the axis (x or y)`, value: "y", unit: "", make: () => [], parse: (v) => (/^[xy]$/i.test(v.trim()) ? [v.trim().toLowerCase() === "x" ? 0 : 1] : undefined), makeMany: ([w]) => [{ op: "mirror", elements: picked, about: w === 0 ? "x-axis" : "y-axis" }] });
    }
    return setAsk({ words: `Pattern ${picked.join(", ")}: count and step x y (mm), or count and "around" for a circle about the origin`, value: "3 10 0", unit: "", make: () => [],
      parse: (v) => { const w = v.trim().split(/[\s,]+/); if (w[1] === "around") return [Number(w[0]), NaN]; const n = w.map(Number); return n.length === 3 && n.every(Number.isFinite) ? n : undefined; },
      makeMany: ([n, dx, dy]) => [Number.isNaN(dx) ? { op: "pattern", elements: picked, kind: "polar", center: "origin", count: n! } : { op: "pattern", elements: picked, kind: "linear", step: [dx!, dy!], count: n! }] });
  }
  /** The side panel's "Pick edges in 3D" toggle, for G. */
  const sideRef = useRef<(() => void) | undefined>(undefined);

  function onDown(e: React.MouseEvent) {
    box.current?.focus();
    const [px, py] = local(e);
    if (e.button === 1 || e.button === 2) { pan.current = { x: px, y: py, cx: view.cx, cy: view.cy }; e.preventDefault(); return; }
    if (tool === "select") {
      const h = hit(px, py);
      if (h && points.some((p) => p.ref === h) && h !== "origin") drag.current = { point: h, moved: false };
      if (!h) return setSel([]);
      setSel(e.shiftKey ? (sel.includes(h) ? sel.filter((x) => x !== h) : [...sel, h]) : [h]);
      return;
    }
    if (tool === "dimension") { const h = hit(px, py); if (h) dimension(h); return; }
    if (tool === "trim" || tool === "extend" || tool === "fillet" || tool === "chamfer" || tool === "text") {
      const h = hit(px, py), at = toSk(px, py);
      const t = h ? sk?.texts.find((x) => x.id === h) : undefined;
      if (tool === "text" && t) { setAskText({ at: t.at, id: t.id, text: t.text, size: fmt(t.size) }); return; }
      if (tool === "text") { void place(snapped(px, py)); return; }
      if (!h) return;
      if (tool === "trim") { if (sk?.elements.some((e) => e.id === h)) void edit([{ op: "trim", element: h, at }], "Trimming…"); return; }
      if (tool === "extend") {
        const e = sk?.elements.find((x) => x.id === h.split(".")[0]);
        if (!e || (e.type !== "line" && e.type !== "arc")) return;
        void edit([{ op: "extend", element: e.id, end: dist(at, e.from) < dist(at, e.to) ? "start" : "end" }], "Extending…");
        return;
      }
      // Fillet / chamfer: a corner is a line's end where another line ends.
      const corner = h.includes(".") ? h : undefined;
      if (!corner || !/\.(start|end)$/.test(corner)) return setError(`${TOOL_WORDS[tool]}: click a corner where two lines meet`);
      const lines = sk!.elements.filter((e): e is Extract<typeof e, { type: "line" }> => e.type === "line");
      const a = lines.find((l) => l.id === corner.split(".")[0]);
      const atPt = a && (corner.endsWith(".start") ? a.from : a.to);
      const b = atPt && lines.find((l) => l.id !== a!.id && (dist(l.from, atPt) < 1e-6 || dist(l.to, atPt) < 1e-6));
      // FreeCAD's guess for the size (DrawSketchHandlerFillet, point form): 0.2 × the shorter line × sin(half the angle).
      let guess = 2;
      if (a && b && atPt) {
        const far = (l: typeof a) => (dist(l.from, atPt) < 1e-6 ? l.to : l.from);
        const u = [far(a)[0] - atPt[0], far(a)[1] - atPt[1]], v = [far(b)[0] - atPt[0], far(b)[1] - atPt[1]];
        const half = Math.acos(Math.max(-1, Math.min(1, (u[0]! * v[0]! + u[1]! * v[1]!) / (Math.hypot(u[0]!, u[1]!) * Math.hypot(v[0]!, v[1]!))))) / 2;
        guess = +(0.2 * Math.min(dist(a.from, a.to), dist(b.from, b.to)) * Math.sin(half)).toPrecision(2);
      }
      if (tool === "fillet") setAsk({ words: `Fillet radius at ${corner}`, value: fmt(guess), make: (v) => [{ op: "fillet", corner, radius: v }] });
      else setAsk({ words: `Chamfer at ${corner}`, value: fmt(guess), make: (v) => [{ op: "chamfer", corner, distance: v }] });
      return;
    }
    void place(snapped(px, py));
  }

  function onMove(e: React.MouseEvent) {
    const [px, py] = local(e);
    if (pan.current) { userView.current = true; setView((v) => ({ ...v, cx: pan.current!.cx - (px - pan.current!.x) / v.scale, cy: pan.current!.cy + (py - pan.current!.y) / v.scale })); return; }
    if (drag.current && sk && answer) {
      drag.current.moved = true;
      try { setPreview(solveSketch(answer.sketch, { drag: [{ point: drag.current.point, to: toSk(px, py) }] }).sketch); } catch { /* shown on release */ }
      return;
    }
    setCursor(tool === "select" || tool === "dimension" ? { at: toSk(px, py) } : snapped(px, py));
  }

  function onUp(e: React.MouseEvent) {
    pan.current = undefined;
    const d = drag.current;
    drag.current = undefined;
    if (d?.moved) { const [px, py] = local(e); void edit([{ op: "drag", point: d.point, to: toSk(px, py) }], "Moving…"); }
  }

  function onWheel(e: React.WheelEvent) {
    const [px, py] = local(e);
    const at = toSk(px, py);
    const f = Math.exp(-e.deltaY * 0.0015);
    userView.current = true;
    setView((v) => { const scale = Math.min(Math.max(v.scale * f, 0.05), 2000); return { scale, cx: at[0] - (px - size.w / 2) / scale, cy: at[1] + (py - size.h / 2) / scale }; });
  }

  // The pad this sketch already makes: its users can be anything made from it (a loft, a sweep, a pocket).
  const madeOf = (kind: "pad" | "pocket") => answer?.usedBy.map((u) => Object.values(s.trees).flatMap((t) => t.features).find((f) => f.feature.id === u.feature)?.feature).find((f) => f?.feature === kind);
  const padOf = madeOf("pad"), pocketOf = madeOf("pocket");

  async function pocket() {
    const len = Number(padLen);
    if (!answer || !(len > 0)) return setError("Cut: give a depth in mm");
    const r = await s.run("Cutting…", () => pocketOf ? s.call("feature.edit", { feature: pocketOf.id, set: { type: "length", length: len } }) : s.call("feature.add", { item, feature: { feature: "pocket", sketch: answer.sketch.id, length: len } }));
    if (!r) return;
    const row = r.features.find((f) => f.feature.id === r.changed[0]);
    if (row) setAnswer({ ...answer, usedBy: [...answer.usedBy.filter((u) => u.feature !== row.feature.id), { feature: row.feature.id, title: row.feature.title, ...(row.status.error ? { error: row.status.error } : { result: `volume ${r.tree.result?.volume?.toFixed(3) ?? "?"} mm³` }) }] });
    await s.loadItems();
    await s.reload(item);
  }

  async function pad() {
    const len = Number(padLen);
    if (!answer || !(len > 0)) return setError("Pad: give a length in mm");
    const user = padOf;
    const r = await s.run("Padding…", () => s.call("pad", user ? { item, feature: user.id, sketch: answer.sketch, length: len } : { item, sketch: answer.sketch, length: len }));
    if (!r) return;
    setAnswer({ ...answer, usedBy: [{ feature: r.feature.id, title: r.feature.title, result: `volume ${r.props.volume.toFixed(3)} mm³, ${r.props.faces} faces` }] });
    await s.loadItems();
    if (s.selected === item) await s.reload(item); else s.open(item);
  }

  const status = report?.status;
  const badge = !report ? "" : status === "fully" ? "Fully constrained" : status === "under" ? `${report.dof} free` : status === "over" ? "Over-constrained" : "Doesn't solve";
  const badgeClass = status === "fully" ? "good" : status === "under" ? "warn" : "bad";
  const conflicts = new Set(report?.conflicting.flatMap((c) => [c.constraint, ...c.with]) ?? []);
  const lit = new Set(sel.flatMap((x) => { const c = sk?.constraints.find((k) => k.id === x); return c ? c.refs.map((r) => r.split(".")[0]!) : [x.split(".")[0]!]; }));
  const sup = sk?.support ?? support;
  // A datum plane says how it was made from its base (Niulang D0151): "XY turned 30° about x, 10 mm out".
  const datumWords = (x: SketchSupport) => `${x.angle ? ` turned ${x.angle}° about ${x.about ?? "y"}` : ""}${x.offset ? `${x.angle ? "," : ""} ${x.offset} mm out` : ""}`;
  const onWhat = sup?.kind === "face" ? `face ${sup.ref}${datumWords(sup)}` : sup?.kind === "datum" ? `${sup.plane}${datumWords(sup)}` : "XY";

  return (
    <div className="nl-sketch" data-testid="sketcher">
      <div className="nl-sketch-main">
        <div ref={box} className="nl-sketch-canvas" tabIndex={0} data-own-keys onKeyDown={onKey} aria-label={`Sketch on ${onWhat}: ${TOOL_WORDS[tool]}. ${TOOL_HELP[tool]}`}>
          <svg ref={svg} width={size.w} height={size.h} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={() => setCursor(undefined)} onWheel={onWheel} onContextMenu={(e) => e.preventDefault()} data-scale={view.scale} data-cx={view.cx} data-cy={view.cy}>
            <Grid view={view} size={size} toPx={toPx} />
            {sk && <Geometry sk={sk} toPx={toPx} lit={lit} conflicts={conflicts} scale={view.scale} report={preview ? undefined : report} />}
            {sk && <Dimensions sk={sk} toPx={toPx} lit={lit} conflicts={conflicts} onEdit={(c) => setAsk({ words: constraintLabel(c), value: c.expr ?? fmt(c.value ?? 0), expr: true, make: (v) => [{ op: "set", constraint: c.id, value: v }] })} />}
            {points.map((p) => { const [x, y] = toPx(p.at); return <circle key={p.ref} cx={x} cy={y} r={sel.includes(p.ref) ? 4.5 : 2.6} className={`nl-sk-pt ${p.element === "origin" ? "full" : freedomOf(preview ? undefined : report, p.element)}${sel.includes(p.ref) ? " sel" : ""}`} data-ref={p.ref} />; })}
            <Rubber tool={tool} clicks={clicks} cursor={cursor} toPx={toPx} />
          </svg>
          <div className="nl-sketch-hud" role="status" aria-live="polite">
            <span data-testid="sketch-status">{report ? `Sketch: ${report.text}` : "Sketch: nothing drawn yet. Press L, B, C or A and click."}</span>
            {report && <span>{status === "fully" || status === "under" ? "solver ✓" : "solver ✕"}</span>}
            <span>{TOOL_WORDS[tool]}{clicks.length ? ` · ${clicks.length} click${clicks.length > 1 ? "s" : ""}` : ""}{cursor?.hint ? ` · ${cursor.hint}` : ""}</span>
          </div>
          {proposed.length > 0 && (
            <div className="nl-sketch-callout" role="note">
              The agent proposes {proposed.map((c) => `${constraintLabel(c)}${c.reason ? ` (${c.reason})` : ""}`).join("; ")}. Ctrl+Enter keeps, Ctrl+⌫ drops, or click a number to change it.
            </div>
          )}
          {ask && (
            <form className="nl-sketch-ask" onSubmit={(e) => {
              e.preventDefault();
              let ops: SketchOp[];
              if (ask.parse && ask.makeMany) { const n = ask.parse(ask.value); if (!n) return; ops = ask.makeMany(n); }
              else {
                // A number, or for a dimension an expression of the part's parameters ("plate_w", "wall * 3"), bound (D0196).
                const v = ask.value.trim() === "" ? NaN : Number(ask.value);
                if (Number.isFinite(v)) ops = ask.make(v); else if (ask.expr && ask.value.trim()) ops = (ask.make as (x: number | string) => SketchOp[])(ask.value.trim()); else return;
              }
              setAsk(undefined); setSel([]); void edit(ops); box.current?.focus();
            }}>
              <label>{ask.words} <input className="field-input" autoFocus size={7} value={ask.value} onChange={(e) => setAsk({ ...ask, value: e.target.value })} aria-label={ask.words}
                onKeyDown={(e) => { if (e.key === "Escape") { setAsk(undefined); box.current?.focus(); } }} /> {ask.unit ?? (ask.words.startsWith("Angle") ? "°" : "mm")}</label>
              <button type="submit" className="primary">Set</button>
            </form>
          )}
          {askText && (
            <form className="nl-sketch-ask" data-testid="sketch-text-ask" onSubmit={(e) => {
              e.preventDefault();
              const size = Number(askText.size);
              if (!askText.text.trim() || !(size > 0)) return;
              const op: SketchOp = askText.id ? { op: "text", id: askText.id, text: askText.text, size } : { op: "text", text: askText.text, size, at: askText.at };
              setAskText(undefined); void edit([op], "Writing…"); box.current?.focus();
            }} onKeyDown={(e) => { if (e.key === "Escape") { setAskText(undefined); box.current?.focus(); } }}>
              <label>Text <input className="field-input" autoFocus size={14} value={askText.text} onChange={(e) => setAskText({ ...askText, text: e.target.value })} aria-label="Text" /></label>
              <label>size <input className="field-input" size={4} value={askText.size} onChange={(e) => setAskText({ ...askText, size: e.target.value })} aria-label="Text size" /> mm</label>
              <button type="submit" className="primary">{askText.id ? "Change" : "Write"}</button>
            </form>
          )}
        </div>
        {strip && (
          <div className="nl-sk-strip" aria-label="Sketch keys">
            <span className="muted">Sketch:</span>
            {[...DRAW_TOOLS, ...EDIT_TOOLS].map((t) => (
              <button key={t} type="button" className={`chip${tool === t ? " on" : ""}`} onClick={() => { setTool(t); setClicks([]); box.current?.focus(); }} title={TOOL_HELP[t]} data-tool={t}>{TOOL_WORDS[t]} <kbd>{Object.entries(TOOL_KEYS).find(([, v]) => v === t)![0].toUpperCase()}</kbd></button>
            ))}
            {/* What the selection can do now (the strip is context-sensitive, D0352): offset, mirror, pattern. */}
            {sel.some((x) => sk?.elements.some((el) => el.id === x)) && ([["o", "Offset"], ["m", "Mirror"], ["n", "Pattern"]] as const).map(([k, w]) => (
              <button key={k} type="button" className="chip" data-tool={w.toLowerCase()} onClick={() => selectionTool(k, sel.filter((x) => sk?.elements.some((el) => el.id === x)))}>{w} <kbd>{k.toUpperCase()}</kbd></button>
            ))}
            {s.model?.kind === "item" && s.model.id === item && (
              <button type="button" className={`chip${t3.edgeFor?.sketch === id ? " on" : ""}`} data-tool="edge" onClick={() => sideRef.current?.()} title="Click edges of the part in the 3D view: each is projected into this sketch (a circle at an angle as an ellipse) and follows the body">Edge from 3D <kbd>G</kbd></button>
            )}
            <button type="button" className="chip" onClick={() => openHotkeyIndex()} title="Every key and constraint, by its words: the selection gets the one you pick">Constrain… <kbd>?</kbd></button>
            <button type="button" className="chip" onClick={onClose}>Finish <kbd>Enter</kbd></button>
            <span className="chip ghost">Cancel <kbd>Esc</kbd></span>
            <button type="button" className="mini nl-sk-strip-hide" onClick={() => { setStrip(false); try { localStorage.setItem("niulang.sketch.strip", "off"); } catch { /* per viewer */ } }} aria-label="Hide the key strip">Hide strip ✕</button>
          </div>
        )}
      </div>
      <aside className="nl-sketch-side" aria-label="Sketch details">
        <h3>{sk?.title ?? title ?? "Sketch"} {report && <span className={`badge ${badgeClass}`} data-testid="sketch-badge">{badge}</span>}</h3>
        <div className="kv nl-small">
          <span className="muted">On</span><span>{onWhat}</span>
          <span className="muted">Shapes</span><span>{sk ? shapeWords(sk) : "none yet"}</span>
          <span className="muted">Constraints</span><span>{sk ? `${sk.constraints.length}${sk.constraints.some((c) => c.source === "snap") ? ` (${sk.constraints.filter((c) => c.source === "snap").length} inferred while drawing)` : ""}` : 0}</span>
          {report && report.dof > 0 && <><span className="muted">Free</span><span data-testid="sketch-free" title="Drawn in the plain colour: still free. Green: fixed (FreeCAD's colours).">{freeWords(report)}{report.free.length > 0 && <> <button type="button" className="mini" onClick={() => { setSel(report.free.map((f) => f.element)); box.current?.focus(); }}>Select free</button></>}</span></>}
        </div>
        {report && (report.conflicting.length > 0 || report.redundant.length > 0) && (
          <>
            <h3>{report.conflicting.length ? "Over-constrained" : "Redundant"}</h3>
            {[...report.conflicting, ...report.redundant].map((c) => (
              <p key={c.constraint} className={`nl-small ${c.kind === "conflicting" ? "level-fail" : "muted"}`} role={c.kind === "conflicting" ? "alert" : undefined}>
                {c.text} <button type="button" className="mini" onClick={() => void edit([{ op: "remove", ids: [c.constraint] }])}>Remove {sk?.constraints.find((k) => k.id === c.constraint)?.name ?? c.constraint}</button>
              </p>
            ))}
          </>
        )}
        <h3>Constraints</h3>
        <div className="nl-sk-list" role="list">
          {(sk?.constraints ?? []).map((c) => (
            <div key={c.id} role="listitem" className={`nl-sk-row${sel.includes(c.id) ? " sel" : ""}${c.proposed ? " prop" : ""}${conflicts.has(c.id) ? " bad" : ""}`} onClick={(e) => setSel(e.shiftKey ? [...sel, c.id] : [c.id])} data-constraint={c.id}>
              <span className="g">{constraintWords(c)}</span>
              {DIMENSIONAL.includes(c.type) && (
                <input className={`field-input${c.proposed ? " inf" : ""}`} size={5} defaultValue={c.expr ?? fmt(c.value ?? 0)} key={`${c.id}:${c.value}:${c.expr ?? ""}`} aria-label={`${constraintLabel(c)} value`}
                  title={c.expr ? `${c.expr} = ${fmt(c.value ?? 0)}${c.type === "angle" ? "°" : " mm"}: follows the part's parameters (=); a plain number unbinds it` : "A number, or a parameter's name or an expression (wall * 3) to bind it"}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    // A number sets it; anything else is an expression of the part's parameters, bound (D0196).
                    const t = (e.target as HTMLInputElement).value.trim(), v = t === "" ? NaN : Number(t);
                    if (Number.isFinite(v)) void edit([{ op: "set", constraint: c.id, value: v }]); else if (t) void edit([{ op: "set", constraint: c.id, value: t }]);
                  }} />
              )}
              {c.source === "snap" && <span className="v" title={c.reason}>inferred</span>}
              {c.proposed && <span className="badge ai" title={c.reason}>agent</span>}
            </div>
          ))}
          {!sk?.constraints.length && <p className="muted nl-small">None yet. Drawing adds the obvious ones (joined ends, level and upright lines); K adds dimensions; / the rest, by name.</p>}
        </div>
        {selConstraints.length > 0 && <p className="muted nl-small">Del removes the selected constraint{selConstraints.length > 1 ? "s" : ""}.</p>}
        <ExternalSection sk={sk} item={item} sketchId={id} lit={new Set(sel)} onUse={(source) => void edit([{ op: "external", source }])} onRemove={(x) => void edit([{ op: "remove", ids: [x] }])} onSelect={(x) => { setSel([x]); box.current?.focus(); }} pickRef={sideRef} />
        <h3>Pad</h3>
        <div className="nl-actions">
          <input className="field-input" size={4} value={padLen} onChange={(e) => setPadLen(e.target.value)} aria-label="Pad length (mm)" /> mm
          <button type="button" className={`chip${cutIn ? " on" : ""}`} aria-pressed={cutIn} title="Cut the sketch into the part (a pocket), instead of padding it" onClick={() => setCutIn(!cutIn)}>Cut</button>
          <button type="button" className="primary" disabled={!answer || status === "over" || status === "failed" || !!s.busy} onClick={() => void (cutIn ? pocket() : pad())}>{cutIn ? (pocketOf ? "Cut again" : "Cut in") : padOf ? "Pad again" : "Pad"}</button>
        </div>
        {answer?.usedBy.map((u) => <p key={u.feature} className="muted nl-small" data-testid="sketch-pad">{u.title}: {u.error ?? u.result ?? "pads this sketch"}</p>)}
        {error && <p className="nl-error nl-small" role="alert">{error}</p>}
      </aside>
    </div>
  );
}

// ── drawing ──────────────────────────────────────────────────────────────────

type ToPx = (p: Vec2) => [number, number];

function Grid({ view, size, toPx }: { view: { cx: number; cy: number; scale: number }; size: { w: number; h: number }; toPx: ToPx }) {
  if (!(view.scale > 0) || !(size.w > 0 && size.h > 0)) return null;
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => s * view.scale >= 24) ?? 1000;
  const x0 = view.cx - size.w / 2 / view.scale, x1 = view.cx + size.w / 2 / view.scale, y0 = view.cy - size.h / 2 / view.scale, y1 = view.cy + size.h / 2 / view.scale;
  const lines: React.ReactNode[] = [];
  for (let x = Math.ceil(x0 / step) * step; x <= x1 && lines.length < 400; x += step) { const [px] = toPx([x, 0]); lines.push(<line key={`x${x}`} x1={px} x2={px} y1={0} y2={size.h} />); }
  for (let y = Math.ceil(y0 / step) * step; y <= y1 && lines.length < 800; y += step) { const [, py] = toPx([0, y]); lines.push(<line key={`y${y}`} x1={0} x2={size.w} y1={py} y2={py} />); }
  const [ox, oy] = toPx([0, 0]);
  return (
    <g>
      <g className="nl-sk-grid">{lines}</g>
      <g className="nl-sk-axis"><line x1={0} x2={size.w} y1={oy} y2={oy} /><line x1={ox} x2={ox} y1={0} y2={size.h} /></g>
      <text x={size.w - 6} y={size.h - 6} textAnchor="end" className="nl-sk-scale">grid {step} mm</text>
    </g>
  );
}

/**
 * The geometry, coloured by what is still free, as FreeCAD 1.1.4's Sketcher does (read, not copied:
 * src/Mod/Sketcher/Gui/EditModeGeometryCoinManager.cpp, `updateGeometryColor`): the whole sketch fully
 * constrained → FullyConstrainedColor; else each element fully constrained on its own →
 * FullyConstraintElementColor, and the rest (still free) → CurveColor. Ours: `full` and `fixed` are the
 * theme's --good (fixed lighter), `free` the plain --fg. An under-constrained sketch always draws (Niulang D0055).
 */
function Geometry({ sk, toPx, lit, conflicts, scale, report }: { sk: Sketch; toPx: ToPx; lit: Set<string>; conflicts: Set<string>; scale: number; report?: SolveReport }) {
  const bad = new Set(sk.constraints.filter((c) => conflicts.has(c.id)).flatMap((c) => c.refs.map((r) => r.split(".")[0]!)));
  return (
    <g>
      {sk.elements.map((e) => {
        const cls = `nl-sk-el ${freedomOf(report, e.id)}${e.construction ? " cons" : ""}${lit.has(e.id) ? " sel" : ""}${bad.has(e.id) ? " bad" : ""}`;
        if (e.type === "line") { const [a, b] = [toPx(e.from), toPx(e.to)]; return <line key={e.id} data-element={e.id} {...(e.text ? { "data-text": e.text } : {})} className={`${cls}${e.text && lit.has(e.text) ? " sel" : ""}`} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />; }
        if (e.type === "circle") { const c = toPx(e.center); return <circle key={e.id} data-element={e.id} className={cls} cx={c[0]} cy={c[1]} r={e.radius * scale} />; }
        if (e.type === "arc") {
          const r = Math.hypot(e.from[0] - e.center[0], e.from[1] - e.center[1]) * scale;
          const a0 = Math.atan2(e.from[1] - e.center[1], e.from[0] - e.center[0]), a1 = Math.atan2(e.to[1] - e.center[1], e.to[0] - e.center[0]);
          let sw = a1 - a0;
          if (e.ccw) { while (sw <= 0) sw += 2 * Math.PI; } else { while (sw >= 0) sw -= 2 * Math.PI; }
          const [fx, fy] = toPx(e.from), [tx, ty] = toPx(e.to);
          // Screen y is down, so counter-clockwise in the sketch is sweep-flag 0 on screen.
          return <path key={e.id} data-element={e.id} className={cls} d={`M${fx} ${fy} A${r} ${r} 0 ${Math.abs(sw) > Math.PI ? 1 : 0} ${e.ccw ? 0 : 1} ${tx} ${ty}`} />;
        }
        if (e.type === "ellipse") {
          // Screen y is down: the major axis turns the other way on screen (D0160).
          const c = toPx(e.center);
          return <ellipse key={e.id} data-element={e.id} className={cls} cx={c[0]} cy={c[1]} rx={e.major * scale} ry={e.minor * scale} transform={`rotate(${-e.angle} ${c[0]} ${c[1]})`} />;
        }
        if (e.type === "spline" && e.text) {
          // A text's piece (D0162): just the curve, few samples, no control polygon.
          const curve = Array.from({ length: 9 }, (_, i) => toPx(splinePoint(e, i / 8)));
          return <polyline key={e.id} data-element={e.id} data-text={e.text} className={`${cls}${lit.has(e.text) ? " sel" : ""}`} fill="none" points={curve.map((p) => p.join(",")).join(" ")} />;
        }
        if (e.type === "spline") {
          // The curve (Niulang D0153), and its control polygon as a construction line.
          const curve = Array.from({ length: 49 }, (_, i) => toPx(splinePoint(e, i / 48)));
          const ctrl = splineControl(e).map(toPx);
          return (
            <g key={e.id}>
              <polyline data-element={e.id} className={cls} fill="none" points={curve.map((p) => p.join(",")).join(" ")} />
              <polyline className="nl-sk-el cons" fill="none" points={ctrl.map((p) => p.join(",")).join(" ")} />
            </g>
          );
        }
        return null;
      })}
      {/* External geometry (D0094): read-only, dashed in its own colour (FreeCAD draws it purple); missing in red. */}
      {sk.external.map((e) => {
        const cls = `nl-sk-el ext${e.missing ? " missing" : ""}${lit.has(e.id) ? " sel" : ""}`;
        const title = `${e.id}: from ${sourceWords(e.source)}${e.missing ? ` (missing: ${e.missing})` : ""}`;
        if (e.type === "line") { const [a, b] = [toPx(e.from), toPx(e.to)]; return <line key={e.id} data-external={e.id} className={cls} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]}><title>{title}</title></line>; }
        if (e.type === "circle") { const c = toPx(e.center); return <circle key={e.id} data-external={e.id} className={cls} cx={c[0]} cy={c[1]} r={e.radius * scale}><title>{title}</title></circle>; }
        if (e.type === "arc") {
          const r = Math.hypot(e.from[0] - e.center[0], e.from[1] - e.center[1]) * scale;
          const a0 = Math.atan2(e.from[1] - e.center[1], e.from[0] - e.center[0]), a1 = Math.atan2(e.to[1] - e.center[1], e.to[0] - e.center[0]);
          let sw = a1 - a0;
          if (e.ccw) { while (sw <= 0) sw += 2 * Math.PI; } else { while (sw >= 0) sw -= 2 * Math.PI; }
          const [fx, fy] = toPx(e.from), [tx, ty] = toPx(e.to);
          return <path key={e.id} data-external={e.id} className={cls} d={`M${fx} ${fy} A${r} ${r} 0 ${Math.abs(sw) > Math.PI ? 1 : 0} ${e.ccw ? 0 : 1} ${tx} ${ty}`}><title>{title}</title></path>;
        }
        if (e.type === "ellipse") {
          // A circle at an angle, seen square on (D0160).
          const c = toPx(e.center);
          return <ellipse key={e.id} data-external={e.id} className={cls} cx={c[0]} cy={c[1]} rx={e.major * scale} ry={e.minor * scale} transform={`rotate(${-e.angle} ${c[0]} ${c[1]})`}><title>{title}</title></ellipse>;
        }
        const [x, y] = toPx(e.at);
        return <circle key={e.id} data-external={e.id} className={`nl-sk-pt ext${lit.has(e.id) ? " sel" : ""}`} cx={x} cy={y} r={3.5}><title>{title}</title></circle>;
      })}
    </g>
  );
}

/**
 * External geometry in the side panel (D0094, D0095): what this sketch uses from elsewhere, and a way to use more:
 * an element of another sketch of the same part, or an edge of the body (between two named faces).
 */
function ExternalSection({ sk, item, sketchId, lit, onUse, onRemove, onSelect, pickRef }: { sk?: Sketch; item: string; sketchId: string; lit: Set<string>; onUse(s: ExternalSource): void; onRemove(id: string): void; onSelect(id: string): void; pickRef?: { current: (() => void) | undefined } }) {
  const s = useNiulang();
  const [others, setOthers] = useState<{ id: string; title: string; elements: { id: string; type: string; construction?: boolean }[] }[]>();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  // Other sketches of the part and their elements, read once the list is opened.
  const load = () => {
    if (others) return;
    s.call("sketch.list", { item }).then(async (rows) => {
      const got = await Promise.all(rows.filter((r) => r.id !== sketchId).map((r) => s.client.call("niulang.sketch.get", { sketch: r.id }).then((x) => ({ id: r.id, title: r.title, elements: x.sketch.elements })).catch(() => undefined)));
      setOthers(got.filter((x): x is NonNullable<typeof x> => !!x));
    }, () => setOthers([]));
  };
  const faces = s.refs.filter((r) => !r.ref.lost).map((r) => r.ref); // the open part's named faces
  const title = (id: string) => others?.find((o) => o.id === id)?.title;
  // Body edges picked by clicking them in the 3D view (Niulang D0125), as FreeCAD's External geometry tool picks
  // edges in its 3D view: it stays on, each click adds one, Esc ends (FITTED: FreeCAD's behaviour as used, its source,
  // Sketcher's `CmdSketcherExternal`, not read in this session). Only when this sketch's part is open in the view.
  const t = useTools();
  const picking = t.edgeFor?.sketch === sketchId;
  const partOpen = s.model?.kind === "item" && s.model.id === item;
  const [took, setTook] = useState<string>();
  const use = useRef(onUse);
  use.current = onUse;
  useEffect(() => () => pickEdgesFor(undefined, sketchId), [sketchId]);
  useEffect(() => { if (!partOpen) pickEdgesFor(undefined, sketchId); }, [partOpen, sketchId]);
  const togglePick = () => {
    setTook(undefined);
    if (!picking) window.dispatchEvent(new CustomEvent(BESIDE_VIEW_EVENT, { detail: `sketch:${sketchId}` }));
    pickEdgesFor(picking ? undefined : { sketch: sketchId, take: (edge, words) => { setTook(words); use.current({ kind: "edge", edge }); } }, sketchId);
  };
  // G in the sketch toggles the same picking (Niulang D0161: the key strip's "Edge from 3D").
  if (pickRef) pickRef.current = partOpen ? togglePick : undefined;
  return (
    <>
      <h3>External geometry</h3>
      <div className="nl-sk-list" role="list" aria-label="External geometry">
        {(sk?.external ?? []).map((x) => (
          <div key={x.id} role="listitem" className={`nl-sk-row${lit.has(x.id) ? " sel" : ""}${x.missing ? " bad" : ""}`} onClick={() => onSelect(x.id)} data-external-row={x.id}>
            <span className="g">{x.id} {x.type}, from {sourceWords(x.source, title)}</span>
            {x.missing && <span className="v" title={x.missing}>missing</span>}
            <button type="button" className="mini" onClick={(e) => { e.stopPropagation(); onRemove(x.id); }} aria-label={`Stop using ${x.id}`}>×</button>
          </div>
        ))}
        {!sk?.external.length && <p className="muted nl-small">None. Use a line of another sketch (a shared midline) or an edge of the body: it moves when they do.</p>}
      </div>
      <div className="nl-actions">
        <select className="field-input" aria-label="Use an element of another sketch" value="" onFocus={load} onMouseDown={load}
          onChange={(e) => { if (e.target.value) onUse(JSON.parse(e.target.value) as ExternalSource); }}>
          <option value="">{others && !others.length ? "No other sketches" : "Use from a sketch…"}</option>
          {others?.map((o) => (
            <optgroup key={o.id} label={o.title}>
              {o.elements.map((el) => <option key={el.id} value={JSON.stringify({ kind: "sketch", sketch: o.id, element: el.id })}>{el.id} ({el.type}{el.construction ? ", construction" : ""})</option>)}
            </optgroup>
          ))}
        </select>
      </div>
      {partOpen && (
        <div className="nl-actions">
          <button type="button" className={`chip${picking ? " on" : ""}`} aria-pressed={picking} data-testid="sketch-pick-edges" onClick={togglePick}
            title="Click edges of the part in the 3D view: each one is projected into this sketch and follows the body">
            {picking ? "Picking edges in 3D… (Esc stops)" : "Pick edges in 3D"}
          </button>
          {picking && took && <span className="muted nl-small" data-testid="sketch-picked-edge">Using {took}</span>}
        </div>
      )}
      {faces.length > 1 && (
        <div className="nl-actions">
          <select className="field-input" aria-label="Edge between this face" value={a} onChange={(e) => setA(e.target.value)}><option value="">Edge between…</option>{faces.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
          <select className="field-input" aria-label="and this face" value={b} onChange={(e) => setB(e.target.value)}><option value="">and…</option>{faces.filter((f) => f.id !== a).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
          <button type="button" className="mini" disabled={!a || !b} onClick={() => { onUse({ kind: "edge", edge: { between: [a, b] } }); setA(""); setB(""); }}>Use edge</button>
        </div>
      )}
    </>
  );
}

/** Dimensions as numbers on the drawing (an agent's dashed in teal with a "?"), click to change. */
function Dimensions({ sk, toPx, lit, conflicts, onEdit }: { sk: Sketch; toPx: ToPx; lit: Set<string>; conflicts: Set<string>; onEdit(c: SketchConstraint): void }) {
  const P = (r: string): Vec2 | undefined => sketchPoints(sk).find((p) => p.ref === r)?.at ?? (() => { const e = sk.elements.find((x) => x.id === r); return e && "center" in e ? e.center : undefined; })();
  const out: React.ReactNode[] = [];
  for (const c of sk.constraints) {
    if (!DIMENSIONAL.includes(c.type) || c.value === undefined) continue;
    const e = sk.elements.find((x) => x.id === c.refs[0]);
    let a: Vec2 | undefined, b: Vec2 | undefined;
    if (c.refs.length === 1 && e?.type === "line") [a, b] = [e.from, e.to];
    else if (c.refs.length === 1 && (e?.type === "circle" || e?.type === "arc")) { const r = e.type === "circle" ? e.radius : Math.hypot(e.from[0] - e.center[0], e.from[1] - e.center[1]); a = e.center; b = [e.center[0] + r * Math.SQRT1_2, e.center[1] + r * Math.SQRT1_2]; }
    else if (c.refs.length === 2) { a = P(c.refs[0]!); b = P(c.refs[1]!); const l = sk.elements.find((x) => x.id === c.refs[1]) ?? sk.external.find((x) => x.id === c.refs[1]); if (!b && l?.type === "line") b = [(l.from[0] + l.to[0]) / 2, (l.from[1] + l.to[1]) / 2]; }
    if (c.type === "angle" && e?.type === "line") { a = e.from; b = e.to; }
    if (!a || !b) continue;
    // Horizontal and vertical distances are drawn along their axis, level with the first point.
    if (c.type === "distanceX") b = [b[0], a[1]];
    if (c.type === "distanceY") b = [a[0], b[1]];
    const [ax, ay] = toPx(a), [bx, by] = toPx(b);
    const nx = -(by - ay), ny = bx - ax, nl = Math.hypot(nx, ny) || 1;
    const off = c.type === "radius" || c.type === "diameter" ? 0 : 14;
    const ox = (nx / nl) * off, oy = (ny / nl) * off;
    const unit = c.type === "angle" ? "°" : "";
    const word = c.type === "diameter" ? "⌀" : c.type === "radius" ? "R" : "";
    const cls = `nl-sk-dim${c.proposed ? " prop" : ""}${conflicts.has(c.id) ? " bad" : ""}${lit.has(c.id) ? " sel" : ""}`;
    out.push(
      <g key={c.id} className={cls} data-dim={c.id} onMouseDown={(ev) => { ev.stopPropagation(); onEdit(c); }}>
        <line x1={ax + ox} y1={ay + oy} x2={bx + ox} y2={by + oy} />
        <text x={(ax + bx) / 2 + ox * 1.6} y={(ay + by) / 2 + oy * 1.6 + 4} textAnchor="middle">{c.expr ? `${c.expr.length > 16 ? `${c.expr.slice(0, 15)}…` : c.expr} = ` : ""}{word}{fmt(c.value)}{unit}{c.proposed ? "?" : ""}</text>
      </g>,
    );
  }
  return <g>{out}</g>;
}

function Rubber({ tool, clicks, cursor, toPx }: { tool: Tool; clicks: Vec2[]; cursor?: { at: Vec2; hint?: string }; toPx: ToPx }) {
  if (!cursor) return null;
  const [cx, cy] = toPx(cursor.at);
  const first = clicks[0] ? toPx(clicks[0]) : undefined;
  let shape: React.ReactNode = null;
  if (first && tool === "line") shape = <line x1={toPx(clicks.at(-1)!)[0]} y1={toPx(clicks.at(-1)!)[1]} x2={cx} y2={cy} />;
  if (first && tool === "box") shape = <rect x={Math.min(first[0], cx)} y={Math.min(first[1], cy)} width={Math.abs(cx - first[0])} height={Math.abs(cy - first[1])} />;
  if (first && tool === "circle") shape = <circle cx={first[0]} cy={first[1]} r={Math.hypot(cx - first[0], cy - first[1])} />;
  if (first && tool === "slot") {
    const e = clicks[1] ? toPx(clicks[1]) : ([cx, cy] as [number, number]);
    const half = clicks[1] ? segDist([cx, cy], first, e, true) : 0;
    shape = half < 0.5 ? <line x1={first[0]} y1={first[1]} x2={e[0]} y2={e[1]} />
      : <><line x1={first[0]} y1={first[1]} x2={e[0]} y2={e[1]} /><circle cx={first[0]} cy={first[1]} r={half} /><circle cx={e[0]} cy={e[1]} r={half} /></>;
  }
  if (first && tool === "polygon") shape = <><circle cx={first[0]} cy={first[1]} r={Math.hypot(cx - first[0], cy - first[1])} /><line x1={first[0]} y1={first[1]} x2={cx} y2={cy} /></>;
  if (first && tool === "ellipse") {
    const r = clicks[1] ? Math.hypot(toPx(clicks[1])[0] - first[0], toPx(clicks[1])[1] - first[1]) : Math.hypot(cx - first[0], cy - first[1]);
    const ang = clicks[1] ? Math.atan2(toPx(clicks[1])[1] - first[1], toPx(clicks[1])[0] - first[0]) : Math.atan2(cy - first[1], cx - first[0]);
    const across = clicks[1] ? Math.min(r, Math.abs(-(cx - first[0]) * Math.sin(ang) + (cy - first[1]) * Math.cos(ang))) : r / 2;
    shape = <ellipse cx={first[0]} cy={first[1]} rx={r} ry={Math.max(across, 1)} transform={`rotate(${(ang * 180) / Math.PI} ${first[0]} ${first[1]})`} />;
  }
  if (first && tool === "arc") shape = clicks.length === 1 ? <circle cx={first[0]} cy={first[1]} r={Math.hypot(cx - first[0], cy - first[1])} /> : <line x1={first[0]} y1={first[1]} x2={cx} y2={cy} />;
  return (
    <g className="nl-sk-rubber">
      {shape}
      {tool !== "select" && <circle cx={cx} cy={cy} r={3} />}
      {cursor.hint && <text x={cx + 10} y={cy - 10}>{cursor.hint}</text>}
    </g>
  );
}

// ── words ────────────────────────────────────────────────────────────────────

const fmt = (v: number) => String(+v.toFixed(3));
const dist = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function segDist(p: Vec2, a: Vec2, b: Vec2, infinite = false): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
  if (!infinite) t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

const TYPE_WORDS: Record<SketchConstraint["type"], string> = {
  coincident: "joined", horizontal: "horizontal", vertical: "vertical", parallel: "parallel", perpendicular: "perpendicular", tangent: "tangent",
  equal: "equal", symmetric: "symmetric", fix: "fixed", distance: "distance", distanceX: "horizontal distance", distanceY: "vertical distance",
  radius: "radius", diameter: "diameter", angle: "angle", pointOn: "on",
};
function constraintWords(c: SketchConstraint): string {
  const refs = c.refs.join(c.type === "pointOn" ? " on " : " · ");
  return c.name ? `${c.name} (${TYPE_WORDS[c.type]} ${refs})` : `${TYPE_WORDS[c.type]} ${refs}`;
}
function hintFor(t: SketchConstraint["type"]): string {
  return ({ coincident: "two points", horizontal: "a line or two points", vertical: "a line or two points", parallel: "two lines", perpendicular: "two lines", tangent: "a line or circle, then a circle or arc", equal: "two lines or two circles", symmetric: "two points, then a line or point", fix: "a point", pointOn: "a point, then a line or circle", distance: "a line, two points, or a point and a line", distanceX: "a line or two points", distanceY: "a line or two points", radius: "a circle or arc", diameter: "a circle or arc", angle: "one or two lines" } as Record<string, string>)[t] ?? "a selection";
}
function shapeWords(sk: Sketch): string {
  const n: Record<string, number> = {};
  for (const e of sk.elements) n[e.type] = (n[e.type] ?? 0) + 1;
  return Object.entries(n).map(([k, v]) => `${v} ${k}${v === 1 ? "" : "s"}`).join(", ") || "none yet";
}
function freeWords(r: SolveReport): string {
  return [...r.rigid.map((x) => `the whole sketch can ${x}`), ...r.free.slice(0, 4).map((f) => `${f.element}: ${f.free.join(", ")}`)].join("; ") + (r.free.length > 4 ? "; …" : "");
}

// ── the list in Items ────────────────────────────────────────────────────────

/** An item's sketches with their status in words, and "Sketch on …" (Items window, under the pad form). */
/** A sketch read again, with the results this window's pads gave for the same features kept. */
function keepResults(prev: SketchAnswer | undefined, next: SketchAnswer): SketchAnswer {
  const had = new Map((prev?.usedBy ?? []).filter((u) => u.result).map((u) => [u.feature, u.result!] as const));
  if (!had.size) return next;
  return { ...next, usedBy: next.usedBy.map((u) => (u.result || u.error || !had.has(u.feature) ? u : { ...u, result: had.get(u.feature)! })) };
}

export function SketchList({ filter = "", rows: showRows = true, onRows }: { filter?: string; rows?: boolean; onRows?(rows: { id: string; title: string; text: string; status: string; dof: number }[]): void }) {
  const s = useNiulang();
  const item = s.items.find((i) => i.id === s.selected && i.cellKind === "mechanical");
  const [rows, setRows] = useState<{ id: string; title: string; text: string; status: string; dof: number }[]>([]);
  const [open, setOpen] = useState(false);
  const [newItem, setNewItem] = useState("");
  // A datum plane (Niulang D0151): the chosen plane or face turned and moved; empty = as it is.
  const [angle, setAngle] = useState("");
  const [about, setAbout] = useState<"x" | "y">("x");
  const [offset, setOffset] = useState("");
  useEffect(() => {
    if (!item) { onRows?.([]); return setRows([]); }
    let live = true;
    s.call("sketch.list", { item: item.id }).then((r) => { if (live) { setRows(r); onRows?.(r); } }, () => undefined);
    return () => { live = false; };
    // `s.rev`: an outside change to the item (an agent constraining a sketch, Niulang D0052) reads the badges again.
  }, [item?.id, s.loaded, s.model, s.rev]);
  const face = s.focusRef ? s.refs.find((r) => r.ref.id === s.focusRef && r.ref.geometry.type === "plane")?.ref : undefined;
  const start = (sup0: SketchSupport) => {
    const a = Number(angle), o = Number(offset);
    const sup: SketchSupport = { ...sup0, ...(angle.trim() && a ? { angle: a, about } : {}), ...(offset.trim() && o ? { offset: o } : {}) };
    const target = item?.id ?? (newItem.trim() || "new-part");
    const n = rows.length + 1;
    openSketch({ sketch: `${target}-sketch-${n}${Date.now().toString(36).slice(-3)}`, item: target, support: sup, title: `Sketch ${n}` });
    setOpen(false);
  };
  return (
    <div className="nl-sketches" aria-label="Sketches">
      {showRows && rows.filter((r) => !filter || `${r.title} ${r.id}`.toLowerCase().includes(filter)).map((r) => (
        <button key={r.id} type="button" className="nl-sk-item" onClick={() => openSketch({ sketch: r.id, item: item!.id })} title={r.text}>
          <span className="ic sk">✎</span> {r.title} <span className={`badge ${r.status === "fully" ? "good" : r.status === "under" ? "warn" : "bad"}`}>{r.status === "fully" ? "fully constrained" : r.status === "under" ? `${r.dof} free` : "over"}</span>
        </button>
      ))}
      {!open ? (
        <button type="button" className="mini" onClick={() => setOpen(true)} title="Draw a sketch with constraints on a datum plane or the picked face">New sketch…</button>
      ) : (
        <div className="nl-chips" role="group" aria-label="Sketch on">
          {!item && <input className="field-input" placeholder="Part id (new part)" value={newItem} onChange={(e) => setNewItem(e.target.value)} aria-label="Part for the sketch" />}
          <span className="muted nl-small">Sketch on</span>
          <span className="nl-small" title="A datum plane: the plane or face below turned by an angle about its own x or y axis, then moved along its normal (leave empty for the plane as it is)">
            <input className="field-input nl-num" type="number" placeholder="0" value={angle} onChange={(e) => setAngle(e.target.value)} aria-label="Datum angle (°)" />° about
            <select value={about} onChange={(e) => setAbout(e.target.value as "x" | "y")} aria-label="Turned about">
              <option value="x">x</option>
              <option value="y">y</option>
            </select>
            , out <input className="field-input nl-num" type="number" placeholder="0" value={offset} onChange={(e) => setOffset(e.target.value)} aria-label="Datum offset (mm)" /> mm
          </span>
          {(["XY", "XZ", "YZ"] as const).map((p) => <button key={p} type="button" className="chip" onClick={() => start({ kind: "datum", plane: p })}>{p} plane</button>)}
          {face && <button type="button" className="chip" onClick={() => start({ kind: "face", ref: face.id })}>{face.name}</button>}
          <button type="button" className="mini" onClick={() => setOpen(false)}>×</button>
        </div>
      )}
    </div>
  );
}
