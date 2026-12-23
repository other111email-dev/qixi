/**
 * Editing a sketch by operations (Niulang D0037, D0038): the one way the app,
 * the CLI and agents change a sketch (Zhinü D0004). Each op is plain JSON; a
 * list of ops is applied in order, then the sketch is solved once (D0036) and
 * the result and its report in words come back. Portable.
 *
 * Inference while drawing (`infer`): a new element snaps to points and edges
 * near it and gets the constraints a person would add by hand: coincident
 * ends, horizontal and vertical lines, a point on an edge, concentric circles.
 * These are marked `source: "snap"` so they can be listed and removed like
 * any other. FreeCAD does the same with its auto-constraints while drawing
 * (src/Mod/Sketcher/Gui/DrawSketchHandler.cpp, `seekAutoConstraint`, read for
 * what it infers; FITTED: our tolerances are our own).
 *
 * Agents' numbers are proposals: a dimensional constraint added or changed by
 * an agent is `proposed` (drawn dashed in teal) until a person keeps it
 * (`accept`, Ctrl+Enter) or drops it (`remove`, Ctrl+⌫). Batch-12 UI guidance:
 * "agent proposes exact features with inferred values dashed".
 */
import { z } from "zod";
import { DIMENSIONAL, type ExternalElement, SketchText, type ExternalGeometry, type ExternalSource, parseSketch, type Sketch, type SketchConstraint, SketchElement, type Vec2 } from "./sketch.ts";
import { type SolveResult, solveSketch } from "./sketch-solve.ts";
import type { Font } from "./font.ts";
import { CJK_FONT, textElements } from "./sketch-text.ts";
import { bindValue, applySketchExprs } from "./sketch-params.ts";
import type { Quantity } from "./expr.ts";
import { cornerElement, extendElement, type ModifyResult, mirrorElements, offsetChain, patternElements, trimElement } from "./sketch-modify.ts";

type ElementIn = z.input<typeof SketchElement>;
type ElementDraft = ElementIn extends infer E ? (E extends { id: string } ? Omit<E, "id"> & { id?: string } : never) : never;
/** `value` may be an expression of the part's parameters ("plate_w", "wall * 3"): the dimension is bound (D0196). */
type ConstraintDraft = Omit<SketchConstraint, "id" | "value"> & { id?: string; value?: number | string };

export type SketchOp =
  /** Add a line, arc, circle or point; `infer` adds the constraints its snaps imply (default true for people, false for agents). */
  | { op: "add"; element: ElementDraft; infer?: boolean }
  /** A rectangle (key B): four lines joined at the corners, two horizontal, two vertical. */
  | { op: "box"; from: Vec2; to: Vec2; id?: string; infer?: boolean }
  /** A slot (key S, Niulang 0240): two sides and two round ends `width` across, `from` and `to` the centres of its ends. */
  | { op: "slot"; from: Vec2; to: Vec2; width: number; id?: string; infer?: boolean }
  /** A regular polygon (key Y, Niulang 0240): `sides` equal lines with their corners on a construction circle; `to` is a corner. */
  | { op: "polygon"; center: Vec2; to: Vec2; sides: number; id?: string; infer?: boolean }
  | { op: "constrain"; constraint: ConstraintDraft }
  /**
   * Change a dimension's value (mm, or degrees for an angle). A string is an expression of the part's parameters
   * ("plate_w", "wall * 3 + 1 mm"): the dimension is bound to it and follows them (D0196); a number unbinds it.
   */
  | { op: "set"; constraint: string; value: number | string }
  /** Remove elements or constraints by id (an element takes its constraints with it). */
  | { op: "remove"; ids: string[] }
  /** Pull a point toward a place; it gives way to the constraints. */
  | { op: "drag"; point: string; to: Vec2 }
  /** Keep an agent's proposed values (all of them when `constraints` is left out). */
  | { op: "accept"; constraints?: string[] }
  | { op: "construction"; element: string; on: boolean }
  | { op: "rename"; constraint: string; name: string }
  /**
   * Use another sketch's element or a body edge as read-only reference geometry (v3, Niulang D0094; FreeCAD's
   * external geometry). The caller's `resolve` projects it into this sketch; its id (default x1, x2, …) is what
   * constraints use: `pointOn [c1.center, x1]`, `distance [x1, c1.center]`.
   */
  | { op: "external"; source: ExternalSource; id?: string }
  /** Trim the piece of an element around `at` back to the nearest crossings (Niulang D0159; FreeCAD's trim). */
  | { op: "trim"; element: string; at: Vec2 }
  /** Extend a line or arc end to the next curve it meets (or `to` one, or by `length` mm). */
  | { op: "extend"; element: string; end: "start" | "end"; to?: string; length?: number }
  /** Round a corner where two lines meet (`l1.end`) with an arc of `radius` mm; the corner is kept as a construction point. */
  | { op: "fillet"; corner: string; radius: number }
  /** Cut a corner with a line `distance` mm back along each line (or `distance` and `distance2`). */
  | { op: "chamfer"; corner: string; distance: number; distance2?: number }
  /** Offset a chain of lines and arcs (or circles) by `distance` mm: outward for a closed loop, left of an open chain. */
  | { op: "offset"; elements: string[]; distance: number }
  /** Mirror elements about a line (an id, x-axis, y-axis) or a point; the copies stay symmetric. */
  | { op: "mirror"; elements: string[]; about: string }
  /** Copies in a row (`step` [dx, dy]) or around a point (`center`, `angle`° in all, 360 by default); `count` includes the original. */
  | { op: "pattern"; elements: string[]; kind: "linear"; step: Vec2; count: number }
  | { op: "pattern"; elements: string[]; kind: "polar"; center: Vec2 | string; count: number; angle?: number }
  /**
   * Text as closed outlines (Niulang D0162): `size` is a capital's height in mm, `at` where the baseline starts.
   * An existing text's id changes it (left-out fields keep their values); its anchor is a point (the id) for constraints.
   */
  | { op: "text"; text?: string; size?: number; at?: Vec2; font?: string; angle?: number; spacing?: number; id?: string };

export interface EditOptions {
  /** Who is editing: an agent's dimensional constraints become proposals. */
  writer?: "human" | "agent";
  /** Whether an agent's dimensional constraints wait as proposals (Zhinü D0380: only in Manual mode); default: an agent's do. */
  propose?: boolean;
  /** Snap distance in mm (default 2 % of the sketch's size, at least 0.01 mm). */
  snap?: number;
  /** Projects an external source into this sketch (the knowledge base does: other sketches, body edges). Throws with the reason. */
  resolve?: (source: ExternalSource, sketch: Sketch) => ExternalGeometry;
  /** A font by family name, for text (D0162): the knowledge base reads the bundled files. Throws with the reason. */
  font?: (family: string) => Font;
  /**
   * The part's parameters' values (D0164), for dimensions written as expressions (D0196). Without it only
   * expressions with no names work ("2 * 15 mm"); a name is refused in words.
   */
  params?: ReadonlyMap<string, Quantity>;
}

export interface EditResult extends SolveResult {
  /** Ids made by the ops, in order (elements and constraints), so a caller can refer to them next. */
  made: string[];
  /** What the editing tools did, in words (trim, fillet, offset, …), one line each. */
  did?: string[];
}

const PREFIX: Record<string, string> = { line: "l", arc: "a", circle: "c", point: "p", external: "x" };

function freshId(taken: Set<string>, prefix: string): string {
  for (let i = 1; ; i++) { const id = `${prefix}${i}`; if (!taken.has(id)) { taken.add(id); return id; } }
}

/** Every point a sketch has, by ref, where it is now. */
export function sketchPoints(sk: Sketch): { ref: string; at: Vec2; element: string }[] {
  const out: { ref: string; at: Vec2; element: string }[] = [{ ref: "origin", at: [0, 0], element: "origin" }];
  // A text's anchor is its one point (D0162); its outlines' hundreds of points aren't offered.
  for (const t of sk.texts ?? []) out.push({ ref: t.id, at: t.at, element: t.id });
  for (const e of sk.elements) {
    if ((e.type === "line" || e.type === "spline") && e.text) continue;
    if (e.type === "ellipse") out.push({ ref: `${e.id}.center`, at: e.center, element: e.id });
    if (e.type === "line" || e.type === "arc") out.push({ ref: `${e.id}.start`, at: e.from, element: e.id }, { ref: `${e.id}.end`, at: e.to, element: e.id });
    if (e.type === "arc" || e.type === "circle") out.push({ ref: `${e.id}.center`, at: e.center, element: e.id });
    if (e.type === "point") out.push({ ref: e.id, at: e.at, element: e.id });
    if (e.type === "spline") out.push({ ref: `${e.id}.start`, at: e.from, element: e.id }, ...e.poles.map((q, k) => ({ ref: `${e.id}.p${k + 1}`, at: q, element: e.id })), { ref: `${e.id}.end`, at: e.to, element: e.id });
  }
  // External geometry (v3): its points snap and take constraints like the sketch's own.
  for (const e of sk.external ?? []) {
    if (e.type === "line" || e.type === "arc") out.push({ ref: `${e.id}.start`, at: e.from, element: e.id }, { ref: `${e.id}.end`, at: e.to, element: e.id });
    if (e.type === "arc" || e.type === "circle") out.push({ ref: `${e.id}.center`, at: e.center, element: e.id });
    if (e.type === "point") out.push({ ref: e.id, at: e.at, element: e.id });
  }
  return out;
}

const dist = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Distance from p to the segment a–b, and where along it (0..1). */
function toSegment(p: Vec2, a: Vec2, b: Vec2): { d: number; t: number } {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return { d: Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy), t };
}

/** The size of a sketch (its bounding box's larger side), for a snap distance that scales. */
function sizeOf(sk: Sketch): number {
  const pts = sketchPoints(sk).map((p) => p.at);
  for (const e of sk.elements) if (e.type === "circle") pts.push([e.center[0] + e.radius, e.center[1] + e.radius], [e.center[0] - e.radius, e.center[1] - e.radius]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
}

/**
 * The constraints a new element's snaps imply, against the sketch it joins
 * (its own id already in `sk`). Snapped points are moved onto what they snap to.
 */
export function inferConstraints(sk: Sketch, elementId: string, snap: number): { element: SketchElement; constraints: Omit<SketchConstraint, "id">[] } {
  let e = sk.elements.find((x) => x.id === elementId)!;
  const others = sketchPoints(sk).filter((p) => p.element !== elementId);
  const out: Omit<SketchConstraint, "id">[] = [];
  const snapPoint = (ref: string, at: Vec2): Vec2 => {
    const near = others.map((p) => ({ p, d: dist(p.at, at) })).filter((x) => x.d <= snap).sort((a, b) => a.d - b.d)[0];
    if (near) {
      out.push({ type: "coincident", refs: [ref, near.p.ref], source: "snap", reason: `drawn onto ${near.p.ref}` });
      return near.p.at;
    }
    // On an edge (not near its ends): a point on that line or circle.
    // Own construction geometry is skipped; external geometry (a shared midline, D0094) is what one snaps to.
    for (const o of [...sk.elements, ...(sk.external ?? [])]) {
      if (o.id === elementId || ("construction" in o && o.construction) || ("text" in o && o.text)) continue;
      if (o.type === "line") {
        const s = toSegment(at, o.from, o.to);
        if (s.d <= snap && s.t > 0.02 && s.t < 0.98) {
          out.push({ type: "pointOn", refs: [ref, o.id], source: "snap", reason: `drawn onto ${o.id}` });
          return [o.from[0] + s.t * (o.to[0] - o.from[0]), o.from[1] + s.t * (o.to[1] - o.from[1])];
        }
      } else if (o.type === "circle") {
        const d = dist(at, o.center);
        if (Math.abs(d - o.radius) <= snap && d > 1e-9) {
          out.push({ type: "pointOn", refs: [ref, o.id], source: "snap", reason: `drawn onto ${o.id}` });
          return [o.center[0] + ((at[0] - o.center[0]) * o.radius) / d, o.center[1] + ((at[1] - o.center[1]) * o.radius) / d];
        }
      }
    }
    return at;
  };
  if (e.type === "line") {
    const from = snapPoint(`${e.id}.start`, e.from), to = snapPoint(`${e.id}.end`, e.to);
    e = { ...e, from, to };
    const dx = Math.abs(to[0] - from[0]), dy = Math.abs(to[1] - from[1]);
    const ang = Math.atan2(dy, dx) * (180 / Math.PI);
    // Horizontal/vertical within 2°, unless both ends already snapped to points that fix it.
    if (ang < 2) { out.push({ type: "horizontal", refs: [e.id], source: "snap", reason: "drawn level (within 2°)" }); e = { ...e, to: [to[0], from[1]] }; }
    else if (ang > 88) { out.push({ type: "vertical", refs: [e.id], source: "snap", reason: "drawn upright (within 2°)" }); e = { ...e, to: [from[0], to[1]] }; }
  } else if (e.type === "circle" || e.type === "ellipse") {
    e = { ...e, center: snapPoint(`${e.id}.center`, e.center) };
  } else if (e.type === "arc") {
    const center = snapPoint(`${e.id}.center`, e.center);
    const from = snapPoint(`${e.id}.start`, e.from);
    const to = snapPoint(`${e.id}.end`, e.to);
    e = { ...e, center, from, to };
  } else if (e.type === "spline") {
    e = { ...e, from: snapPoint(`${e.id}.start`, e.from), to: snapPoint(`${e.id}.end`, e.to) };
  } else {
    e = { ...e, at: snapPoint(e.id, e.at) };
  }
  // Two snaps of one element to the same point would make a zero-length line: drop the second.
  const seen = new Set<string>();
  const kept = out.filter((c) => { if (c.type !== "coincident") return true; const k = c.refs[1]!; if (seen.has(k)) return false; seen.add(k); return true; });
  return { element: e, constraints: kept };
}

/** Apply ops to a sketch, then solve it. Throws with a readable reason for an op that doesn't fit. */
export function editSketch(input: Sketch, ops: SketchOp[], opts: EditOptions = {}): EditResult {
  let sk = parseSketch(input);
  const agent = opts.writer === "agent";
  const taken = new Set<string>([...sk.elements.map((e) => e.id), ...sk.external.map((e) => e.id), ...sk.texts.map((t) => t.id), ...sk.constraints.map((c) => c.id)]);
  const made: string[] = [];
  const drags: { point: string; to: Vec2 }[] = [];
  const snap = () => opts.snap ?? Math.max(0.01, 0.02 * sizeOf(sk));
  const params = opts.params ?? new Map<string, Quantity>();
  const addConstraint = (c0: ConstraintDraft) => {
    const id = c0.id ?? freshId(taken, "k");
    if (c0.id) { if (sk.constraints.some((x) => x.id === c0.id)) throw new Error(`constraint id ${c0.id} is used already`); taken.add(c0.id); }
    const dim = DIMENSIONAL.includes(c0.type);
    if (typeof c0.value === "string" && !dim) throw new Error(`${c0.type} has no value to write as an expression`);
    const { value: v0, expr: _e, ...rest } = c0;
    const c = { ...rest, ...(v0 === undefined ? {} : typeof v0 === "string" ? bindValue(c0.type, v0, params, c0.name ?? id) : { value: v0 }) };
    const full: SketchConstraint = { ...c, id, ...(c.source ? {} : { source: agent ? "agent" : "user" }), ...((opts.propose ?? agent) && dim && c.proposed !== false ? { proposed: true } : {}) };
    if (full.type === "fix" && !full.at) {
      const p = sketchPoints(sk).find((x) => x.ref === full.refs[0]);
      if (p) full.at = p.at;
    }
    sk = { ...sk, constraints: [...sk.constraints, full] };
    made.push(id);
    return id;
  };
  const addElement = (draft: ElementDraft, infer: boolean) => {
    const id = draft.id ?? freshId(taken, PREFIX[draft.type]!);
    if (draft.id) { if (sk.elements.some((x) => x.id === draft.id)) throw new Error(`element id ${draft.id} is used already`); taken.add(draft.id); }
    let el: SketchElement = SketchElement.parse({ ...draft, id }); // defaults (an arc is counter-clockwise) and checks
    sk = { ...sk, elements: [...sk.elements, el] };
    made.push(id);
    if (infer) {
      const r = inferConstraints(sk, id, snap());
      el = r.element;
      sk = { ...sk, elements: sk.elements.map((x) => (x.id === id ? el : x)) };
      for (const c of r.constraints) addConstraint(c);
    }
    return id;
  };
  const did: string[] = [];
  const fresh = (prefix: string) => freshId(taken, prefix);
  const textOf = (id: string) => { const e = sk.elements.find((x) => x.id === id); return e && (e.type === "line" || e.type === "spline") ? e.text : undefined; };
  const notText = (ids: string[]) => { for (const i of ids) { const t = textOf(i); if (t) throw new Error(`${i} is part of text ${t}: change the text (op text, id ${t}) or remove it whole`); } };
  const tool = (r: ModifyResult) => {
    sk = r.sketch;
    made.push(...r.made);
    // A tool's dimensions (a fillet's radius, an offset's distance) are the writer's numbers: an agent's are proposals.
    for (const c of r.add) addConstraint(c.source === "user" && agent ? { ...c, source: "agent" } : c);
    did.push(r.text);
  };
  for (const op of ops) {
    switch (op.op) {
      case "text": {
        if (!opts.font) throw new Error("text needs the fonts, which the knowledge base has: use sketch.edit (niulang_sketch_edit), not a dry run");
        const old = op.id ? sk.texts.find((t) => t.id === op.id) : undefined;
        if (op.id && !old && taken.has(op.id)) throw new Error(`${op.id} is used already`);
        const id = old?.id ?? op.id ?? freshId(taken, "t");
        if (op.id && !old) taken.add(op.id);
        const t = SketchText.parse({ ...old, ...Object.fromEntries(Object.entries(op).filter(([k, v]) => k !== "op" && v !== undefined)), id, ...(old || op.at ? {} : { at: [0, 0] }) });
        if (!old && (op.text === undefined || op.size === undefined)) throw new Error("new text needs its text and size (mm, a capital's height)");
        // Letters the font hasn't got (Chinese in Liberation Sans) come from the CJK font when it is there (D0200).
        let fallback: Font | undefined;
        try { fallback = t.font.toLowerCase() === CJK_FONT.toLowerCase() ? undefined : opts.font(CJK_FONT); } catch { fallback = undefined; }
        const { elements: els, missing, fallback: borrowed } = textElements(opts.font(t.font), t, fallback);
        for (const e of els) { if (taken.has(e.id) && !(old && textOf(e.id) === id)) throw new Error(`text ${id}'s outline id ${e.id} is used already`); taken.add(e.id); }
        sk = { ...sk, elements: [...sk.elements.filter((e) => textOf(e.id) !== id), ...els], texts: old ? sk.texts.map((x) => (x.id === id ? t : x)) : [...sk.texts, t] };
        made.push(id);
        did.push(`${old ? "changed" : "wrote"} text ${id}: "${t.text}", ${t.size} mm ${t.font}, ${els.length} outline pieces${borrowed.length ? `; ${borrowed.join("")} from ${CJK_FONT}` : ""}${missing.length ? `; ${t.font}${fallback ? ` and ${CJK_FONT}` : ""} haven't got ${missing.join(" ")}, left as space` : ""}`);
        break;
      }
      case "trim": notText([op.element]); tool(trimElement(sk, op.element, op.at, fresh)); break;
      case "extend": notText([op.element]); tool(extendElement(sk, op.element, op.end, { ...(op.to ? { to: op.to } : {}), ...(op.length !== undefined ? { length: op.length } : {}) })); break;
      case "fillet": tool(cornerElement(sk, op.corner, "fillet", op.radius, undefined, fresh)); break;
      case "chamfer": tool(cornerElement(sk, op.corner, "chamfer", op.distance, op.distance2, fresh)); break;
      case "offset": notText(op.elements); tool(offsetChain(sk, op.elements, op.distance, fresh)); break;
      case "mirror": notText(op.elements); tool(mirrorElements(sk, op.elements, op.about, fresh)); break;
      case "pattern": notText(op.elements); tool(patternElements(sk, op.elements, op.kind === "linear" ? { kind: "linear", step: op.step, count: op.count } : { kind: "polar", center: op.center, count: op.count, ...(op.angle !== undefined ? { angle: op.angle } : {}) }, fresh)); break;
      case "add":
        addElement(op.element, op.infer ?? !agent);
        break;
      case "box": {
        const [x0, y0] = op.from, [x1, y1] = op.to;
        if (Math.abs(x1 - x0) < 1e-9 || Math.abs(y1 - y0) < 1e-9) throw new Error("a box needs a width and a height");
        const base = op.id ?? freshId(taken, "box");
        taken.add(base);
        const c: Vec2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        const sides = ["bottom", "right", "top", "left"].map((s, i) => addElement({ id: `${base}-${s}`, type: "line", from: c[i]!, to: c[(i + 1) % 4]! }, false));
        for (let i = 0; i < 4; i++) addConstraint({ type: "coincident", refs: [`${sides[i]}.end`, `${sides[(i + 1) % 4]}.start`], source: "snap", reason: "box corner" });
        addConstraint({ type: "horizontal", refs: [sides[0]!], source: "snap", reason: "box" });
        addConstraint({ type: "horizontal", refs: [sides[2]!], source: "snap", reason: "box" });
        addConstraint({ type: "vertical", refs: [sides[1]!], source: "snap", reason: "box" });
        addConstraint({ type: "vertical", refs: [sides[3]!], source: "snap", reason: "box" });
        if (op.infer ?? !agent) {
          // The first corner may snap onto an existing point (e.g. the origin).
          const near = sketchPoints(sk).filter((p) => !sides.includes(p.element)).find((p) => dist(p.at, c[0]!) <= snap());
          if (near) addConstraint({ type: "coincident", refs: [`${sides[0]}.start`, near.ref], source: "snap", reason: `drawn onto ${near.ref}` });
        }
        break;
      }
      case "slot": {
        // Two lines and two arcs, tangent where they join, the arcs equal. FITTED: what FreeCAD's slot tool draws, not read from its source.
        const [a, b] = [op.from, op.to], l = dist(a, b), r = op.width / 2;
        if (!(l > 1e-9)) throw new Error("a slot needs its two ends' centres apart (for a round hole draw a circle)");
        if (!(r > 1e-9)) throw new Error("a slot needs a width above 0 mm");
        const base = op.id ?? freshId(taken, "slot");
        taken.add(base);
        const n: Vec2 = [(-(b[1] - a[1]) / l) * r, ((b[0] - a[0]) / l) * r];
        const at = (p: Vec2, k: 1 | -1): Vec2 => [p[0] + k * n[0], p[1] + k * n[1]];
        // Counter-clockwise round it: the side on the right of from → to, the end at `to`, the other side, the end at `from`.
        const s1 = addElement({ id: `${base}-side1`, type: "line", from: at(a, -1), to: at(b, -1) }, false);
        const e2 = addElement({ id: `${base}-end2`, type: "arc", center: b, from: at(b, -1), to: at(b, 1) }, false);
        const s2 = addElement({ id: `${base}-side2`, type: "line", from: at(b, 1), to: at(a, 1) }, false);
        const e1 = addElement({ id: `${base}-end1`, type: "arc", center: a, from: at(a, 1), to: at(a, -1) }, false);
        for (const [x, y] of [[s1, e2], [e2, s2], [s2, e1], [e1, s1]] as const) {
          addConstraint({ type: "coincident", refs: [`${x}.end`, `${y}.start`], source: "snap", reason: "slot" });
          const line = x === s1 || x === s2 ? x : y;
          addConstraint({ type: "tangent", refs: [line, line === x ? y : x, `${x}.end`], source: "snap", reason: "slot" });
        }
        addConstraint({ type: "equal", refs: [e1, e2], source: "snap", reason: "slot" });
        if (op.infer ?? !agent) {
          const own = new Set([s1, s2, e1, e2]);
          const others = sketchPoints(sk).filter((p) => !own.has(p.element));
          for (const [e, c] of [[e1, a], [e2, b]] as const) {
            const near = others.find((p) => dist(p.at, c) <= snap());
            if (near) addConstraint({ type: "coincident", refs: [`${e}.center`, near.ref], source: "snap", reason: `drawn onto ${near.ref}` });
          }
          if (Math.abs(a[1] - b[1]) < 1e-9) addConstraint({ type: "horizontal", refs: [s1], source: "snap", reason: "drawn level" });
          else if (Math.abs(a[0] - b[0]) < 1e-9) addConstraint({ type: "vertical", refs: [s1], source: "snap", reason: "drawn upright" });
        }
        break;
      }
      case "polygon": {
        // As FreeCAD 26.3.0 Mod/Sketcher/ProfileLib/RegularPolygon.py `makeRegularPolygon`: equal lines, corners on a construction circle.
        const r = dist(op.center, op.to);
        if (!Number.isInteger(op.sides) || op.sides < 3 || op.sides > 100) throw new Error(`a polygon has 3 to 100 sides (got ${op.sides}); for more, draw a circle`);
        if (!(r > 1e-9)) throw new Error("a polygon needs its corner away from its centre");
        const base = op.id ?? freshId(taken, "poly");
        taken.add(base);
        const a0 = Math.atan2(op.to[1] - op.center[1], op.to[0] - op.center[0]);
        const corner = (i: number): Vec2 => (i % op.sides === 0 ? op.to : [op.center[0] + r * Math.cos(a0 + (2 * Math.PI * i) / op.sides), op.center[1] + r * Math.sin(a0 + (2 * Math.PI * i) / op.sides)]);
        const round = addElement({ id: `${base}-circle`, type: "circle", center: op.center, radius: r, construction: true }, false);
        const lines = Array.from({ length: op.sides }, (_, i) => addElement({ id: `${base}-${i + 1}`, type: "line", from: corner(i), to: corner(i + 1) }, false));
        lines.forEach((l, i) => addConstraint({ type: "coincident", refs: [`${l}.end`, `${lines[(i + 1) % lines.length]}.start`], source: "snap", reason: "polygon corner" }));
        for (const l of lines) addConstraint({ type: "pointOn", refs: [`${l}.start`, round], source: "snap", reason: "polygon" });
        for (const l of lines.slice(1)) addConstraint({ type: "equal", refs: [lines[0]!, l], source: "snap", reason: "polygon" });
        if (op.infer ?? !agent) {
          const own = new Set([round, ...lines]);
          const near = sketchPoints(sk).filter((p) => !own.has(p.element)).find((p) => dist(p.at, op.center) <= snap());
          if (near) addConstraint({ type: "coincident", refs: [`${round}.center`, near.ref], source: "snap", reason: `drawn onto ${near.ref}` });
        }
        break;
      }
      case "constrain":
        addConstraint(op.constraint);
        break;
      case "set": {
        const c = sk.constraints.find((x) => x.id === op.constraint || x.name === op.constraint);
        if (!c) throw new Error(`there is no constraint ${op.constraint}`);
        if (!DIMENSIONAL.includes(c.type)) throw new Error(`${op.constraint} (${c.type}) has no value to set`);
        // A string binds it to the parameters (D0196); a number unbinds it (as a feature's value, D0164).
        const b = typeof op.value === "string" ? bindValue(c.type, op.value, params, c.name ?? c.id) : { value: op.value, expr: undefined };
        sk = { ...sk, constraints: sk.constraints.map((x) => (x === c ? { ...x, ...b, ...(agent ? { proposed: true, source: "agent" as const } : { proposed: undefined }) } : x)) };
        break;
      }
      case "remove": {
        const gone = new Set(op.ids);
        for (const id of op.ids) if (!sk.elements.some((e) => e.id === id) && !sk.external.some((e) => e.id === id) && !sk.texts.some((t) => t.id === id) && !sk.constraints.some((c) => c.id === id)) throw new Error(`there is nothing called ${id} in the sketch`);
        // A text goes whole (its outlines with it); a piece of one on its own is refused.
        notText(op.ids.filter((i) => !gone.has(textOf(i) ?? "")));
        for (const t of sk.texts) if (gone.has(t.id)) for (const e of sk.elements) if (textOf(e.id) === t.id) gone.add(e.id);
        sk = { ...sk, texts: sk.texts.filter((t) => !gone.has(t.id)) };
        const usesGone = (c: SketchConstraint) => c.refs.some((r) => gone.has(r.split(".")[0]!));
        sk = { ...sk, elements: sk.elements.filter((e) => !gone.has(e.id)), external: sk.external.filter((e) => !gone.has(e.id)), constraints: sk.constraints.filter((c) => !gone.has(c.id) && !usesGone(c)) };
        break;
      }
      case "drag":
        drags.push({ point: op.point, to: op.to });
        break;
      case "accept": {
        const which = op.constraints ? new Set(op.constraints) : undefined;
        sk = { ...sk, constraints: sk.constraints.map((c) => (c.proposed && (!which || which.has(c.id)) ? { ...c, proposed: undefined } : c)) };
        break;
      }
      case "construction":
        if (!sk.elements.some((e) => e.id === op.element)) throw new Error(`there is no element ${op.element}`);
        sk = { ...sk, elements: sk.elements.map((e) => (e.id === op.element ? { ...e, construction: op.on || undefined } : e)) };
        break;
      case "rename":
        if (!sk.constraints.some((c) => c.id === op.constraint)) throw new Error(`there is no constraint ${op.constraint}`);
        sk = { ...sk, constraints: sk.constraints.map((c) => (c.id === op.constraint ? { ...c, name: op.name } : c)) };
        break;
      case "external": {
        if (!opts.resolve) throw new Error("external geometry is resolved by the knowledge base: use sketch.edit (niulang_sketch_edit), not a dry run");
        const same = sk.external.find((x) => JSON.stringify(x.source) === JSON.stringify(op.source));
        if (same) { made.push(same.id); break; } // FreeCAD warns "Duplicated external reference"; here the one there is is reused
        const id = op.id ?? freshId(taken, PREFIX.external!);
        if (op.id) { if (taken.has(op.id)) throw new Error(`element id ${op.id} is used already`); taken.add(op.id); }
        const geo = opts.resolve(op.source, sk);
        sk = { ...sk, external: [...sk.external, { ...geo, id, source: op.source } as ExternalElement] };
        made.push(id);
        break;
      }
    }
  }
  // Bound dimensions follow the parameters as they are now (D0196): a refused expression refuses the edit, in words.
  // With no parameters given (a dry run, sketch.solve) they keep the numbers last worked out (review b22).
  if (opts.params) {
    const bound = applySketchExprs(sk, opts.params);
    if (bound.errors.length) throw new Error(bound.errors.join("; "));
    sk = bound.sketch;
  }
  // Strip undefined fields so the stored JSON stays clean.
  sk = JSON.parse(JSON.stringify(sk)) as Sketch;
  const r = solveSketch(sk, { drag: drags });
  return { ...r, made, ...(did.length ? { did } : {}) };
}

/** A fresh, empty sketch on a plane or support, ready for ops (v2 allows an empty sketch while it is drawn). */
export function newSketch(o: { id: string; title?: string; plane?: Sketch["plane"]; support?: Sketch["support"] }): Sketch {
  return parseSketch({ id: o.id, title: o.title ?? "Sketch", ...(o.plane ? { plane: o.plane } : {}), ...(o.support ? { support: o.support } : {}), elements: [], constraints: [] });
}
