/**
 * Batch 19's features by hand (batch 20 item A, Niulang D0154; Zhinü D0352, Niulang D0103, D0104, D0127): AI first,
 * the hand way is the backup. Each feature is a key that shows in the strip under the 3D view when it applies, and
 * opens a small form in place (the tool's row: values typed, Enter applies, Esc leaves), the way Fillet and the direct
 * edits do. No panels, no new buttons elsewhere.
 *
 *  - A sketch selected in Items (a click on its row; `selectSketch`): Revolve V, Groove Shift+V, Hole H, Sweep W, Loft L.
 *  - Faces picked in 3D: Shell S (they stay open), Draft Shift+D, Split K (by a flat face's plane).
 *  - A feature selected in Items: Pattern P, Polar pattern Shift+P, Mirror Shift+M.
 *  - Several bodies in the part: Boolean U.
 *  - The whole body (batch 43 n9, Niulang 0240): Move and Rotate's "Whole body" (G or R with a feature selected goes
 *    straight there) opens the body form: move, turn, scale, mirror, in place or as a new body.
 *  - A mesh (batch 43 m1b, Niulang 0249): Mend mesh says what it found and would do before Enter does it; Fewer triangles
 *    within a distance. Find a command, or right-click the body or one of its steps.
 *
 * While a form wants an axis or a plane, a click in the 3D view gives it: a flat face, a round face, an edge (`takePick`).
 *
 * Every form ends in `niulang.feature.add` (the one command API, Zhinü D0004), as the agent's `niulang_feature_add`.
 * Editing afterwards is the feature's card (FeatureDetails in features-panel.tsx; double-click its row).
 * Shared look (@qixi/ui): .chip / .chip.on, .mini, primary, .field-input.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type CommandDef } from "@qixi/workbench";
import { alongOf, badSnap, type BodyTreeView, type DirectCommand, type EdgePick, type FeatureDraft, type FrameCorner, MATERIALS, type MeshLook, type SketchSummary, snapEstimate, snapFrame, type SnapNumbers } from "@niulang/core";
import { FRAME_PROFILES, sizeWords } from "@zhinu/core";
import type { NiulangAction } from "@zhinu/core";
import { useFeatureCall } from "./features-panel.tsx";
import { focusFirst } from "./focus-first.ts";
import { useNiulang } from "./state.tsx";
import type { Hit } from "@qixi/view3d/viewer";

type S = ReturnType<typeof useNiulang>;
type V3 = [number, number, number];

export type FormKind = "revolve" | "groove" | "hole" | "sweep" | "loft" | "shell" | "draft" | "split" | "pattern" | "polar" | "mirror" | "boolean" | "body" | "mend" | "thin" | "snap" | "frame";

/** Which key opens which form (App.tsx's key routing). */
export const FORM_OF: Partial<Record<NiulangAction, FormKind>> = { revolve: "revolve", groove: "groove", hole: "hole", sweep: "sweep", loft: "loft", shell: "shell", draft: "draft", split: "split", pattern: "pattern", polarPattern: "polar", mirror: "mirror", booleanBodies: "boolean" };

export const FORM_WORDS: Record<FormKind, string> = { frame: "Frame", snap: "Snap fit", revolve: "Revolve", groove: "Groove", hole: "Hole", sweep: "Sweep", loft: "Loft", shell: "Shell", draft: "Draft", split: "Split", pattern: "Pattern", polar: "Polar pattern", mirror: "Mirror", boolean: "Boolean", body: "Whole body", mend: "Mend mesh", thin: "Fewer triangles" };

const BODY_WORDS: Record<string, string> = { move: "Move", turn: "Turn", scale: "Scale", mirror: "Mirror" };

/** A form's values, as typed (strings) or chosen (chips). */
type Vals = Record<string, string>;
interface Form {
  kind: FormKind;
  /** The part (or assembly) it was opened on: it is that one's in every window, and no other's (Qixi Q0105). */
  item: string;
  v: Vals;
  /** The body it adds to, and what it works on (the sketch, the faces' refs, the feature). */
  body: string;
  faces?: string[];
  feature?: string;
  /** The face or edge clicked for its axis or plane (Niulang 0240). */
  pick?: FormPick;
}
/** A face (by ref) or an edge (by its two faces), and what it can be: a plane, an axis. */
export interface FormPick { words: string; body: string; /** In an assembly: the instance the face is on. */ instance?: string; ref?: string; edge?: EdgePick; index?: number; is: "plane" | "axis" }
/** A feature's card waiting for the face it should end at, or be laid on (its "Up to face" and "Onto a curved face" chips): the next face clicked. */
interface EndPick { feature: string; item: string; onto?: boolean; take(ref: string): void }
interface FState { form?: Form; end?: EndPick; sketch?: string; /** The part it was selected in: a page may show several (Qixi Q0089). */ sketchItem?: string; sketches: SketchSummary[] }

let st: FState = { sketches: [] };
const subs = new Set<() => void>();
const put = (p: Partial<FState>) => { st = { ...st, ...p }; for (const f of subs) f(); };
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
/** As this window sees it: a sketch selected in another part, or a form opened on one, isn't its own. */
export function useFeatureForms(): FState {
  const s = useNiulang(), x = useSyncExternalStore(subscribe, () => st), id = s.model?.id;
  return (x.sketch && x.sketchItem !== id) || (x.form && x.form.item !== id) ? { ...x, sketch: x.sketchItem === id ? x.sketch : undefined, form: x.form?.item === id ? x.form : undefined } : x;
}
export const featureFormState = () => st;

/** A sketch row clicked in Items (it also opens in the sketcher): the sketch tools apply to it, in the part it is in. */
export function selectSketch(id: string | undefined, item: string | undefined): void {
  if (!id && st.sketchItem !== item) return; // another part's selection stays
  if (st.sketch !== id || st.sketchItem !== item) put({ sketch: id, sketchItem: id && item });
}
/** The selected sketch, when it is one of the part this window shows: a form never works on another part's. */
export const sketchOf = (s: Pick<S, "model">): string | undefined => (st.sketch && st.sketchItem === s.model?.id ? st.sketch : undefined);

/** "Up to face" in a feature's card waits for a click, or stops waiting (undefined, only its own). */
export function waitForEnd(end: EndPick | undefined, feature?: string): void { if (end || (st.end && (!feature || st.end.feature === feature))) put({ end }); }

/** True while a click in the 3D view goes to a form or a card (a face, or an edge), not to the selection. */
export const pickWanted = (x: Pick<FState, "end" | "form">): boolean => !!x.end || !!wants(x.form);

/** The part a form or a card waits for a click on, if one does. */
export const formPicksIn = (): string | undefined => st.end?.item ?? (wants(st.form) ? st.form!.item : undefined);

/** Esc: the open form leaves (or a card stops waiting for its face). True when there was one. */
export function cancelFeatureForm(): boolean {
  if (st.end) { put({ end: undefined }); return true; }
  if (!st.form) return false;
  put({ form: undefined });
  return true;
}

const setV = (patch: Vals) => st.form && put({ form: { ...st.form, v: { ...st.form.v, ...patch } } });

const SKETCH_KINDS: FormKind[] = ["revolve", "groove", "hole", "sweep", "loft", "frame"];
const FACE_KINDS: FormKind[] = ["shell", "draft", "split"];
const FEATURE_KINDS: FormKind[] = ["pattern", "polar", "mirror"];
const refAt = (s: S, id: string | undefined) => s.refs.find((x) => x.ref.id === id)?.ref;
/** The faces a snap fit can take: flat, there, and for the wall on another body and square to the clip's face. */
function snapFaces(s: S, face?: string) {
  const foot = refAt(s, face);
  return s.refs.map((x) => x.ref).filter((r) => {
    if (r.lost || r.geometry.type !== "plane") return false;
    if (!foot) return !face;
    try { return r.body !== foot.body && !!snapFrame(foot.geometry, r.geometry, 0); } catch { return false; }
  });
}
/** A face for the clip or its wall, clicked or chosen by name; why not, in words. */
function pickSnap(s: S, what: "face" | "wall", id: string, at?: V3): string | undefined {
  const r = refAt(s, id), v = st.form!.v;
  if (!r || r.geometry.type !== "plane") return `${r?.name ?? "That face"} isn't flat: a snap fit takes two flat faces`;
  const [face, wall] = what === "face" ? [r, refAt(s, v.wall)] : [refAt(s, v.face)!, r];
  let along = v.along ?? "";
  try {
    if (wall) along = String(Math.round(alongOf(snapFrame(face.geometry, wall.geometry, 0), what === "wall" ? at ?? wall.faces[0]!.centroid : wall.faces[0]!.centroid) * 10) / 10);
  } catch (e) {
    if (what === "wall") return `${r.name}: ${(e as Error).message}`;
    return void setV({ face: id, wall: "", along: "" });
  }
  setV({ [what]: id, along });
  return undefined;
}

/** What a click can give the open form: its mirror plane, its axis, or nothing. */
const wants = (f: Form | undefined): "plane" | "axis" | "snap" | undefined =>
  !f ? undefined : f.kind === "snap" ? "snap" : f.kind === "mirror" || (f.kind === "body" && f.v.do === "mirror") ? "plane" : f.kind === "revolve" || f.kind === "groove" || f.kind === "polar" || (f.kind === "body" && f.v.do === "turn") ? "axis" : undefined;

/** Said for a click in a window that shows another cell than what waits for it (Qixi Q0105). */
export const clickThere = (s: Pick<S, "items">, what: string, item: string): string =>
  `${what} is in ${s.items.find((i) => i.id === item)?.title ?? item}: click in the 3D window that shows it; Esc stops picking`;

/** A click in the 3D view while a form wants an axis or a plane (tools.tsx asks before the usual click). True: taken. */
export function takePick(s: S, hit: Hit | undefined): boolean {
  const on = hit && formPicksIn();
  if (on && on !== s.model?.id) {
    s.setError(clickThere(s, st.end ? "The feature" : `The form ${FORM_WORDS[st.form!.kind]}`, on));
    return true;
  }
  if (st.end) {
    if (!hit) return false;
    const r = hit.kind === "face" ? hit.ref : undefined;
    s.setError(r ? undefined : hit.kind === "face" ? "That face has no name yet: name it first, or pick another" : "Click a face, away from its edges");
    if (r) { const { take } = st.end; put({ end: undefined }); take(r.id); }
    return true;
  }
  const want = wants(st.form);
  if (!want || !hit || (hit.kind !== "face" && hit.kind !== "edge")) return false;
  const no = (why: string) => (s.setError(why), true);
  let pick: FormPick;
  if (want === "snap") {
    // The clip's face first, then the other body's wall (Niulang 0252); where the wall is clicked is where the clip goes.
    const r = hit.kind === "face" ? hit.ref : undefined;
    if (hit.kind === "edge") return no("Click the face itself, away from its edges");
    if (!r) return no("This face has no name yet, so the snap fit couldn't follow it; name it first, or pick another");
    const why = pickSnap(s, !st.form!.v.face || refAt(s, st.form!.v.face)?.body === r.body ? "face" : "wall", r.id, s.viewer.current?.lastFacePoint);
    if (why) return no(why);
    s.setError(undefined);
    return true;
  }
  if (hit.kind === "edge") {
    if (want === "plane") return no("Click a flat face to mirror across (an edge can't be a plane)");
    const [a, b] = hit.refs;
    if (!a || !b) return no("This edge's faces have no names yet, so the feature couldn't follow it; pick another edge");
    pick = { is: "axis", body: hit.body, index: hit.edge.index, edge: { between: [a.id, b.id] }, words: `the edge ${a.name} | ${b.name}` };
  } else {
    const r = hit.ref;
    if (!r) return no("This face has no name yet, so the feature couldn't follow it; name it first, or pick another");
    if (want === "plane" && r.geometry.type !== "plane") return no(`${r.name} isn't flat: click a flat face to mirror across`);
    if (want === "axis" && r.geometry.type !== "axis") return no(`${r.name} has no axis: click a round face (a hole's wall) or an edge`);
    const inst = s.model?.kind === "assembly" ? s.viewer.current?.bodySpec(hit.body)?.instance : undefined;
    if (inst && inst === st.form!.v.instance) return false; // a click on the part itself picks its face, as ever
    pick = { is: want, body: hit.body, ref: r.id, words: r.name, ...(inst ? { instance: inst } : {}) };
  }
  s.setError(undefined);
  put({ form: { ...st.form!, pick, v: { ...st.form!.v, [want]: "pick" } } });
  return true;
}

const PATTERNABLE = new Set(["pad", "pocket", "revolve", "groove", "loft", "sweep", "hole"]);

const firstTree = (s: S): BodyTreeView | undefined => Object.values(s.trees)[0];
const treeOfFeature = (s: S, id: string | undefined) => (id ? Object.values(s.trees).find((t) => t.features.some((f) => f.feature.id === id)) : undefined);

/** The bodies two of which can be combined: the ones with features, and a mesh as it came (its history starts with the first cut, Niulang 0247). */
function combinable(s: S): { id: string; title: string; mesh: boolean }[] {
  const own = Object.values(s.trees).map((t) => ({ id: t.body.id, title: t.body.title, mesh: t.tree.bodyKind === "mesh" }));
  const bare = s.model?.kind === "item" ? s.model.instances.flatMap((i) => i.view.bodies).filter((b) => b.body.mesh && !own.some((o) => o.id === b.body.id)) : [];
  return [...own, ...bare.map((b) => ({ id: b.body.id, title: b.body.title, mesh: true }))];
}

/** A face of a mesh is picked: what the server refuses there is greyed with this (Niulang 0247), or false. */
export function meshPicked(s: S): string | false {
  const b = s.picked && s.viewer.current?.bodySpec(s.picked.body)?.view.body;
  return b?.mesh ? `${b.title} is a mesh: this needs an exact shape. Pad, pocket, hole, split, boolean and the whole-body moves work on it` : false;
}

/** The mesh body the forms work on: the picked one, the selected feature's, else the part's first. */
function meshAt(s: S): string | undefined {
  const all = combinable(s).filter((b) => b.mesh), on = (s.picked && s.viewer.current?.bodySpec(s.picked.body)?.view.body.id) ?? treeOfFeature(s, s.feature)?.body.id;
  return on ? all.find((b) => b.id === on)?.id : all[0]?.id;
}

/** A frame's corners as its chips say them (Niulang 0254). */
export const FRAME_CORNERS: [FrameCorner, string][] = [["mitre", "Mitred"], ["butt", "Butted"], ["open", "Open"]];
/** A profile chosen, with the size its table starts from. */
const frameChoice = (cell: string): Vals => ({ cell, size: FRAME_PROFILES.find((p) => p.cell === cell)?.dflt ?? "" });

/** Why a form can't open now, in words (the strip greys it with this), or false. */
export function formBlocked(s: S, kind: FormKind): string | false {
  // In an assembly: the part whose face is picked, across a plane or another part's face (Niulang 0240).
  if (s.model?.kind === "assembly" && kind === "mirror") return s.picked?.faces.length ? false : "Click the part to mirror first";
  if (s.model?.kind !== "item") return s.model ? "Open the part (features are added in the part)" : "Open a part first";
  if (SKETCH_KINDS.includes(kind)) return !sketchOf(s) && kind !== "hole" ? "Click a sketch in the Workspace first" : !sketchOf(s) ? "Click a sketch (its points or circles) in the Workspace first" : false;
  if (FACE_KINDS.includes(kind)) {
    if (!s.picked?.faces.length) return "Click a face first (Shift+click for more)";
    const mesh = kind !== "split" && meshPicked(s);
    if (mesh) return mesh;
    if (kind === "split" && s.picked.faces.length !== 1) return "Pick one flat face: the body is split by its plane";
    return false;
  }
  if (kind === "snap") return new Set(s.model.instances.flatMap((i) => i.view.bodies.map((b) => b.body.id))).size > 1 ? false : "A snap fit joins two bodies of one part, drawn closed: this part has one";
  if (kind === "body") return combinable(s).length ? false : "This part has no body yet";
  if (kind === "mend" || kind === "thin") return meshAt(s) ? false : "This is for a mesh (an STL, OBJ or 3MF brought in): this part has none";
  if (kind === "mirror" && s.picked?.faces.length) return meshPicked(s) ? "This is a mesh: mirror it with Whole body (G), in place or as a new body, then Boolean joins the two" : false; // the whole body, across the face picked
  if (FEATURE_KINDS.includes(kind)) {
    const f = Object.values(s.trees).flatMap((t) => t.features).find((x) => x.feature.id === s.feature);
    if (!f) return "Click a feature in the Workspace first (a pad, pocket, hole, revolve…)";
    if (!PATTERNABLE.has(f.feature.feature)) return `A ${f.feature.feature} can't be patterned: pads, pockets, holes, revolves, grooves, lofts and sweeps can`;
    return false;
  }
  if (kind === "boolean") return combinable(s).length > 1 ? false : "Needs a second body in the part (a pad with “new body”, or ask the chat)";
  return false;
}

/** Open a form (a key, the strip, the hotkey index). The same one again closes it. */
export function startFeatureForm(s: S, kind: FormKind, onBody?: string): void {
  if (st.form?.kind === kind && st.form.item === s.model?.id && !onBody) return void put({ form: undefined });
  const why = !onBody && formBlocked(s, kind);
  if (why) return s.setError(why);
  s.setError(undefined);
  let body = firstTree(s)?.body.id ?? combinable(s)[0]?.id ?? "";
  let faces: string[] | undefined;
  let feature: string | undefined;
  const v: Vals = {};
  if (s.model?.kind === "assembly") {
    const spec = s.viewer.current?.bodySpec(s.picked!.body);
    if (!spec) return s.setError("That part isn't shown");
    put({ form: { kind, item: s.model.id, body: spec.view.body.id, v: { plane: "x", instance: spec.instance, hand: "" } } });
    return;
  }
  if (FACE_KINDS.includes(kind)) {
    const p = s.picked!, vw = s.viewer.current;
    const spec = vw?.bodySpec(p.body);
    if (!vw || !spec) return s.setError("That face's body isn't shown");
    body = spec.view.body.id;
    const refs = p.faces.map((f) => vw.refOfFace(p.body, f));
    if (refs.some((r) => !r)) return s.setError("Name the picked faces first (several faces → Name…), or ask the chat: the feature keeps them by their names");
    faces = [...new Set(refs.map((r) => r!.id))];
    if (kind === "split" && refs[0]!.geometry.type !== "plane") return s.setError(`${refs[0]!.name} isn't flat: a split goes by a flat face's plane`);
    if (kind === "shell") Object.assign(v, { thickness: "2", outward: "" });
    if (kind === "draft") Object.assign(v, { angle: "3", pull: "z", flip: "" });
    if (kind === "split") Object.assign(v, { offset: "0", keep: "back", other: "on" });
  } else if (kind === "snap") {
    const p = s.picked, foot = p?.faces.length === 1 ? s.viewer.current?.refOfFace(p.body, p.faces[0]!) : undefined;
    Object.assign(v, { face: foot?.geometry.type === "plane" ? foot.id : "", wall: "", along: "", through: "", ...Object.fromEntries(SNAP_BOXES.map(([k]) => [k, ""])) }); // the person's own sizes: none is right for every part
  } else if (kind === "mend" || kind === "thin") {
    body = onBody ?? meshAt(s)!;
    Object.assign(v, kind === "mend" ? { hole: "", join: "" } : { within: "" }); // the person states the distances
  } else if (kind === "body" || (kind === "mirror" && s.picked?.faces.length)) {
    const spec = s.picked && s.viewer.current?.bodySpec(s.picked.body);
    feature = s.feature;
    body = onBody ?? spec?.view.body.id ?? treeOfFeature(s, feature)?.body.id ?? body;
    if (kind === "body") Object.assign(v, { do: "move", dir: "x", by: "10", axis: "z", angle: "90", factor: "2", plane: "x", copy: "" });
    else Object.assign(v, { plane: "x", of: "body" });
  } else if (FEATURE_KINDS.includes(kind)) {
    feature = s.feature;
    body = treeOfFeature(s, feature)?.body.id ?? body;
    if (kind === "pattern") Object.assign(v, { count: "3", dir: "x", flip: "", length: "20" });
    if (kind === "polar") Object.assign(v, { count: "6", axis: "z", angle: "360" });
    if (kind === "mirror") Object.assign(v, { plane: "x", of: "feature" });
  } else if (kind === "boolean") {
    feature = s.feature;
    // The body picked in 3D or the selected feature's; else a mesh first (an exact body can't take a mesh, a mesh takes either).
    const all = combinable(s), on = s.picked && s.viewer.current?.bodySpec(s.picked.body)?.view.body.id;
    body = all.find((b) => b.id === on)?.id ?? treeOfFeature(s, feature)?.body.id ?? all.find((b) => b.mesh)?.id ?? body;
    Object.assign(v, { op: "subtract", other: all.find((b) => b.id !== body)?.id ?? "" });
  } else {
    Object.assign(v, { sketch: sketchOf(s) ?? "" });
    if (kind === "revolve" || kind === "groove") Object.assign(v, { axis: "v", angle: "360" });
    if (kind === "hole") body = ""; // the body its sketch is on, else the part's first: the server knows (Niulang 0247)
    if (kind === "hole") Object.assign(v, { size: "M3", hole: "simple", depth: "" });
    if (kind === "sweep") Object.assign(v, { path: "", cut: "", twist: "", scale: "", guide: "" });
    if (kind === "frame") { body = ""; Object.assign(v, { ...frameChoice(FRAME_PROFILES[0]!.cell), more: "", corner: "mitre", swap: "", turn: "" }); } // a body of its own
    if (kind === "loft") Object.assign(v, { more: "", ruled: "", cut: "", guides: "", squareStart: "", squareEnd: "" });
  }
  put({ form: { kind, item: s.model!.id, v, body, ...(faces ? { faces } : {}), ...(feature ? { feature } : {}) } });
  offerPicked(s);
  // The form is under the 3D view: bring it to the front (a sketch clicked in Items opened the sketcher's tab over it).
  window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "view" }));
  // The part's sketches, for the choices (the profile, the path, the sections).
  if (SKETCH_KINDS.includes(kind) && s.model) void s.call("sketch.list", { item: s.model.id }).then((r) => put({ sketches: r }), () => undefined);
  focusFirst("[data-testid=feature-form] input[type=number]");
}

/** The one face already picked, when it suits what the form wants: it's the plane or the axis. */
function offerPicked(s: S): void {
  const want = wants(st.form), p = s.picked, vw = s.viewer.current;
  if (!want || want === "snap" || st.form!.pick?.is === want || p?.faces.length !== 1 || !vw) return;
  const r = vw.refOfFace(p.body, p.faces[0]!);
  if (r?.geometry.type === want) put({ form: { ...st.form!, pick: { is: want, body: p.body, ref: r.id, words: r.name }, v: { ...st.form!.v, [want]: "pick" } } });
}

const AXIS: Record<string, V3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const num = (x: string | undefined) => (x === undefined || x.trim() === "" ? Number.NaN : Number(x));

const CLICK_AXIS = "Click the round face or the edge to turn about, in the 3D view";
const CLICK_PLANE = "Click the flat face to mirror across, in the 3D view";
const planeOf = (f: Form): { planeRef: string } | { plane: { origin: V3; normal: V3 } } | string =>
  f.v.plane !== "pick" ? { plane: { origin: [0, 0, 0], normal: AXIS[f.v.plane ?? "x"]! } } : f.pick?.is === "plane" ? { planeRef: f.pick.ref! } : CLICK_PLANE;
const axisOf = (f: Form): { axisRef: string } | { axisEdge: EdgePick } | { axis: { origin: V3; dir: V3 } } | string =>
  f.v.axis !== "pick" ? { axis: { origin: [0, 0, 0], dir: AXIS[f.v.axis ?? "z"]! } } : f.pick?.is !== "axis" ? CLICK_AXIS : f.pick.edge ? { axisEdge: f.pick.edge } : { axisRef: f.pick.ref! };

/** The snap fit's boxes, in the order they are drawn on it (Niulang 0252). */
const SNAP_BOXES = [["length", "Length (mm)", "mm long"], ["thickness", "Thickness (mm)", "thick"], ["width", "Width (mm)", "wide"], ["hook", "Hook depth (mm)", "hook"], ["gap", "Gap (mm)", "gap"], ["leadIn", "Lead-in angle (°)", "° lead-in"], ["along", "Along the wall (mm)", "along the wall"]] as const;
const snapNumbers = (v: Vals) => Object.fromEntries(SNAP_BOXES.map(([k]) => [k, num(v[k])])) as unknown as SnapNumbers;

/** The body form's values as `niulang.direct` takes them, or why not (in words). */
export function bodyEditOf(f: Form): Omit<DirectCommand, "by"> | string {
  const v = f.v;
  const base = { body: f.body, ...(v.copy ? { copy: true } : {}) };
  if (f.kind === "mend") {
    const hole = v.hole?.trim() ? num(v.hole) : 0, join = v.join?.trim() ? num(v.join) : 0;
    return hole >= 0 && join >= 0 ? { body: f.body, op: "mend-body", hole, ...(join ? { join } : {}) } : "Give distances of 0 mm or more";
  }
  if (f.kind === "thin") {
    const within = num(v.within);
    return within > 0 ? { body: f.body, op: "thin-body", within } : "Give how far the surface may move, above 0 mm";
  }
  if (v.do === "turn") {
    const angle = num(v.angle), axis = axisOf(f);
    if (!Number.isFinite(angle)) return "Give an angle in degrees";
    return typeof axis === "string" ? axis : { ...base, op: "rotate-body", angle, ...axis };
  }
  if (v.do === "scale") {
    const factor = num(v.factor);
    return factor > 0 ? { ...base, op: "scale-body", factor } : "Give a factor above 0 (2: twice the size, 0.5: half)";
  }
  if (v.do === "mirror") {
    const plane = planeOf(f);
    return typeof plane === "string" ? plane : { ...base, op: "mirror-body", ...plane };
  }
  const by = num(v.by);
  return Number.isFinite(by) ? { ...base, op: "move-body", move: AXIS[v.dir ?? "x"]!.map((x) => x * by) as V3 } : "Give a distance in mm";
}

/** The form's values as the feature `niulang.feature.add` takes, or why not (in words). */
export function draftOf(f: Form, box?: [V3, V3]): FeatureDraft | string {
  const v = f.v;
  switch (f.kind) {
    case "revolve":
    case "groove": {
      const angle = num(v.angle);
      if (!(angle > 0 && angle <= 360)) return "Give an angle above 0°, up to 360°";
      if (v.axis === "pick") {
        if (f.pick?.is !== "axis") return CLICK_AXIS;
        return { feature: f.kind, sketch: v.sketch!, axis: f.pick.edge ? { edge: f.pick.edge } : { ref: f.pick.ref! }, angle };
      }
      return { feature: f.kind, sketch: v.sketch!, axis: { sketchAxis: v.axis === "h" ? "h" : "v" }, angle };
    }
    case "hole": {
      const depth = num(v.depth);
      if (v.depth?.trim() && !(depth > 0)) return "Give a depth above 0 mm, or leave it empty for through all";
      return { feature: "hole", sketch: v.sketch!, size: v.size as "M3", hole: v.hole as "simple", ...(depth > 0 ? { depth } : {}) };
    }
    case "sweep": {
      // The path: one sketch, or several in their own planes joined end to end; twist, end size and guide (Niulang 0241).
      const [path, ...paths] = (v.path ?? "").split(",").filter(Boolean);
      if (!path) return "Choose the path sketch (open lines and arcs, end to end)";
      if ([path, ...paths].includes(v.sketch!)) return "The path is another sketch than the profile";
      const twist = num(v.twist), scale = num(v.scale);
      if (v.twist?.trim() && !Number.isFinite(twist)) return "Give the twist in degrees (empty: none)";
      if (v.scale?.trim() && !(scale > 0)) return "Give the size at the end above 0 (0.5: half, 2: twice; empty: the same)";
      return { feature: "sweep", profile: v.sketch!, path, ...(paths.length ? { paths } : {}), ...(twist ? { twist } : {}), ...(scale > 0 && scale !== 1 ? { endScale: scale } : {}), ...(v.guide ? { guide: v.guide } : {}), ...(v.cut ? { subtractive: true } : {}) };
    }
    case "frame": {
      const turn = num(v.turn);
      if (v.turn?.trim() && !Number.isFinite(turn)) return "Give the turn in degrees (empty: none)";
      return { feature: "frame", sketches: [v.sketch!, ...(v.more ?? "").split(",").filter(Boolean)], profile: { cell: v.cell!, size: v.size! }, corner: v.corner as "mitre", ...(turn ? { turn } : {}), ...(v.corner === "butt" && v.swap ? { swap: true } : {}) };
    }
    case "loft": {
      const more = (v.more ?? "").split(",").filter(Boolean);
      if (!more.length) return "Choose one or more sketches to loft through, in order";
      const guides = (v.guides ?? "").split(",").filter(Boolean);
      return { feature: "loft", sections: [v.sketch!, ...more], ...(guides.length ? { guides } : {}), ...(v.squareStart ? { squareStart: 1 } : {}), ...(v.squareEnd ? { squareEnd: 1 } : {}), ...(v.ruled ? { ruled: true } : {}), ...(v.cut ? { subtractive: true } : {}) };
    }
    case "shell": {
      const t = num(v.thickness);
      if (!(t > 0)) return "Give a wall above 0 mm";
      return { feature: "shell", faces: f.faces!, thickness: t, ...(v.outward ? { outward: true } : {}) };
    }
    case "draft": {
      const a = num(v.angle);
      if (!(a > 0 && a < 90)) return "Give an angle between 0° and 90°";
      const k = v.pull === "x" ? 0 : v.pull === "y" ? 1 : 2;
      const pull = AXIS[v.pull ?? "z"]!.map((x) => (v.flip ? -x : x)) as V3;
      // The neutral plane at the body's end the pull starts from (FreeCAD's NeutralPlane, often the parting face).
      const origin: V3 = [0, 0, 0];
      if (box) origin[k] = v.flip ? box[1][k] : box[0][k];
      return { feature: "draft", faces: f.faces!, angle: a, pull, neutral: { origin, normal: pull } };
    }
    case "split": {
      const o = num(v.offset);
      if (!Number.isFinite(o)) return "Give an offset in mm (0: the face's own plane)";
      return { feature: "split", face: f.faces![0]!, offset: o, keep: v.keep === "front" ? "front" : "back", ...(v.other ? { otherSide: true } : {}) };
    }
    case "snap": {
      if (!v.face) return "Choose the flat face the clip stands on";
      if (!v.wall) return "Choose the other body's wall it hooks into";
      const n = snapNumbers(v), blank = SNAP_BOXES.find(([k]) => !Number.isFinite(n[k]));
      if (blank) return `Give the ${blank[1].replace(/ \(.*/, "").toLowerCase()}`;
      const why = badSnap(n);
      return why ? `${why[0]!.toUpperCase()}${why.slice(1)}` : { feature: "snap-clip", face: v.face, wall: v.wall, ...n, ...(v.through ? { through: true } : {}) };
    }
    case "pattern": {
      const n = num(v.count), l = num(v.length);
      if (!(Number.isInteger(n) && n >= 2)) return "Give a count of 2 or more";
      if (!(l > 0)) return "Give the length above 0 mm (first to last)";
      return { feature: "pattern", pattern: "linear", features: [f.feature!], occurrences: n, direction: AXIS[v.dir ?? "x"]!.map((x) => (v.flip ? -x : x)) as V3, length: l };
    }
    case "polar": {
      const n = num(v.count), a = num(v.angle);
      if (!(Number.isInteger(n) && n >= 2)) return "Give a count of 2 or more";
      if (!(a > 0 && a <= 360)) return "Give an angle above 0°, up to 360° (360: evenly round)";
      const axis = axisOf(f);
      if (typeof axis === "string") return axis;
      return { feature: "pattern", pattern: "polar", features: [f.feature!], occurrences: n, ...axis, angle: a };
    }
    case "mirror": {
      const plane = planeOf(f);
      if (typeof plane === "string") return plane;
      return { feature: "pattern", pattern: "mirror", ...(v.of === "body" ? { whole: true } : { features: [f.feature!] }), ...plane };
    }
    case "body":
    case "mend":
    case "thin":
      return "The body form is a direct edit"; // bodyEditOf
    case "boolean":
      if (!v.other) return "Choose the other body";
      return { feature: "boolean", operation: v.op as "join", bodies: [v.other] };
  }
}

/** The strip's entries and the hotkey index's (tools.tsx adds them to the view's commands). */
export function featureFormCommands(S: () => S, key: (a: NiulangAction) => string | undefined): CommandDef[] {
  const cmd = (kind: FormKind, action: NiulangAction, strip: string[], title: string, words: string[]): CommandDef => {
    const k = key(action);
    return { id: `view.${action}`, action, title, short: FORM_WORDS[kind], where: "3D view", kind: "build", words, ...(k ? { key: k } : {}), strip, disabled: () => formBlocked(S(), kind), active: () => st.form?.kind === kind, run: () => startFeatureForm(S(), kind) };
  };
  // No key of their own (Niulang 0249): find a command, and the right-click menus.
  const plain = (kind: FormKind, title: string, words: string[]): CommandDef => ({ id: `view.${kind}`, title, short: FORM_WORDS[kind], where: "3D view", kind: "build", words, disabled: () => formBlocked(S(), kind), active: () => st.form?.kind === kind, run: () => startFeatureForm(S(), kind) });
  return [
    plain("body", "Move, turn, scale or mirror the whole body", ["copy", "resize", "rotate", "place", "mesh"]),
    plain("mend", "Mend a mesh: fill holes, join points, turn triangles the right way", ["repair", "fix", "heal", "close", "stl", "watertight"]),
    plain("thin", "Fewer triangles in a mesh, within a distance", ["reduce", "simplify", "decimate", "lighter", "stl"]),
    cmd("revolve", "revolve", ["niulang.sketch"], "Revolve the selected sketch about its axis", ["turn", "lathe", "revolution"]),
    cmd("groove", "groove", ["niulang.sketch"], "Groove: revolve the selected sketch and cut", ["turn", "cut", "o-ring"]),
    cmd("hole", "hole", ["niulang.sketch"], "Holes at the selected sketch's points (size, kind, depth)", ["drill", "screw", "counterbore", "countersink", "tapped", "insert"]),
    cmd("sweep", "sweep", ["niulang.sketch"], "Sweep the selected sketch along a path sketch", ["pipe", "path", "tube"]),
    cmd("loft", "loft", ["niulang.sketch"], "Loft through the selected sketch and more", ["sections", "transition", "duct"]),
    { ...plain("frame", "Frame: bars of one profile along the selected sketch's lines, with a cut list", ["weldment", "tube", "beam", "extrusion", "t-slot", "angle", "aluminium", "steel", "cut list", "mitre"]), strip: ["niulang.sketch"] },
    cmd("shell", "shell", ["niulang.picked"], "Shell the body, the picked faces open", ["hollow", "thickness", "wall"]),
    cmd("draft", "draft", ["niulang.picked"], "Draft the picked faces (taper for moulding)", ["taper", "mould", "angle"]),
    cmd("split", "split", ["niulang.picked"], "Split the body by the picked flat face's plane", ["cut", "slice", "knife", "halve"]),
    { ...plain("snap", "Snap fit: a clip on one body and its catch in the other", ["clip", "catch", "latch", "hook", "lid", "cantilever", "click"]), strip: ["niulang.picked"] },
    cmd("pattern", "pattern", ["niulang.feature"], "Linear pattern of the selected feature", ["array", "copies", "row"]),
    cmd("polar", "polarPattern", ["niulang.feature"], "Polar pattern of the selected feature (round an axis)", ["circular", "array", "round"]),
    cmd("mirror", "mirror", ["niulang.feature", "niulang.picked"], "Mirror the selected feature, or the whole body, across a plane or a picked flat face", ["symmetry", "reflect", "half", "body"]),
    cmd("boolean", "booleanBodies", ["niulang.feature"], "Boolean with another body: join, subtract, intersect", ["union", "subtract", "intersect", "combine"]),
  ];
}

/** The whole body's edits on a right-click menu (Niulang 0249): each opens its form under the 3D view. */
export function BodyMenuItems({ body, mesh, act }: { body: string; mesh: boolean; act(fn: () => void): () => void }) {
  const s = useNiulang();
  const open = (k: "body" | "mend" | "thin") => act(() => startFeatureForm(s, k, body));
  return <>
    <button role="menuitem" onClick={open("body")}>Whole body…</button>
    {mesh && <><button role="menuitem" onClick={open("mend")}>Mend mesh…</button><button role="menuitem" onClick={open("thin")}>Fewer triangles…</button></>}
  </>;
}

// ── The form row ───────────────────────────────────────────────────────────────

function Chips({ k, opts }: { k: string; opts: [string, string][] }) {
  const f = useFeatureForms().form;
  return <span className="nl-chips">{opts.map(([val, w]) => <button key={val} type="button" className={`chip${f?.v[k] === val ? " on" : ""}`} aria-pressed={f?.v[k] === val} onClick={() => setV({ [k]: val })}>{w}</button>)}</span>;
}
function Toggle({ k, words }: { k: string; words: string }) {
  const f = useFeatureForms().form;
  const on = !!f?.v[k];
  return <button type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => setV({ [k]: on ? "" : "on" })}>{words}</button>;
}

/** What a mend would find and do with the numbers typed, before it is done (Niulang 0249). */
function MeshSays({ body, hole, join }: { body: string; hole: string; join: string }) {
  const s = useNiulang();
  const [look, setLook] = useState<MeshLook | string>();
  const h = hole.trim() ? Number(hole) : 0, j = join.trim() ? Number(join) : 0;
  useEffect(() => {
    if (!(h >= 0 && j >= 0)) return setLook("Give distances of 0 mm or more");
    let live = true;
    const wait = setTimeout(() => void s.call("mesh.look", { body, hole: h, ...(j ? { join: j } : {}) }).then((r) => live && setLook(r), (e: Error) => live && setLook(e.message)), 300);
    return () => { live = false; clearTimeout(wait); };
  }, [body, h, j]);
  const text = typeof look === "string" ? look : look?.text;
  return <span className="nl-small" role="status" data-testid="mesh-look" style={{ flexBasis: "100%", whiteSpace: "pre-line" }}>{text ?? "Looking at the mesh…"}</span>;
}

/** What the numbers typed would strain the clip to, before it is made (Niulang 0252): the same sum the card shows after. */
function SnapSays({ v, item }: { v: Vals; item: string }) {
  const s = useNiulang();
  const [material, setMaterial] = useState<string>();
  useEffect(() => { let live = true; void s.call("params.get", { item }).then((r) => live && setMaterial(r.table.material), () => undefined); return () => { live = false; }; }, [item]);
  const n = snapNumbers(v), sized = [n.length, n.thickness, n.hook, n.gap].every((x) => x > 0) && n.hook > n.gap;
  return <span className="nl-small" role="status" data-testid="snap-says" style={{ flexBasis: "100%" }}>{sized ? snapEstimate(n, material ? MATERIALS[material] : undefined).text : "Two flat faces square to each other, one of each body. Where you click the wall is where the clip goes. Its strain is estimated as you type."}</span>;
}

/** The open form, between the view and the strip (as the fillet tool's row). */
export function FeatureForm() {
  const s = useNiulang();
  const t = useFeatureForms();
  const go = useFeatureCall();
  const sRef = useRef(s);
  sRef.current = s;
  // The part changed under the form (another item opened): it closes. One of another window's part isn't this window's to close.
  const left = useRef<string>(undefined);
  useEffect(() => { const from = left.current; left.current = s.model?.id; put({ sketch: undefined, ...(from === st.form?.item ? { form: undefined } : {}) }); }, [s.model?.id]);
  const f = t.form;
  if (!f || !s.model) return null;
  const apply = () => {
    const form = st.form;
    if (!form) return;
    const vw = s.viewer.current;
    const key = form.kind === "draft" && s.picked ? s.picked.body : undefined;
    const box = key ? vw?.bodyBox(key) : undefined;
    const item = s.model!.id;
    if (s.model!.kind === "assembly") {
      const p = planeOf(form);
      if (typeof p === "string") return s.setError(p);
      return void (async () => {
        const plane = "plane" in p ? p.plane : { instance: form.pick!.instance!, ref: p.planeRef };
        const a = await s.run("Mirroring the part…", () => s.call("assembly.mirror", { assembly: item, instances: [form.v.instance!], plane, ...(form.v.hand ? { copy: form.v.hand as "same" } : {}) }));
        if (!a) return;
        put({ form: undefined });
        s.setPicked(undefined);
        await s.loadItems();
        await s.reload(item);
      })();
    }
    if (form.kind === "body" || form.kind === "mend" || form.kind === "thin") {
      const c = bodyEditOf(form);
      if (typeof c === "string") return s.setError(c);
      return void go(form.kind === "mend" ? "Mending the mesh…" : form.kind === "thin" ? "Making the triangles fewer…" : `${BODY_WORDS[form.v.do ?? "move"]} the body…`, async () => {
        const a = await s.call("direct", c);
        put({ form: undefined });
        s.setPicked(undefined);
        s.setFeature(a.changed.at(-1));
        return a;
      });
    }
    const d = draftOf(form, box as [V3, V3] | undefined);
    if (typeof d === "string") return s.setError(d);
    void go(`Adding a ${FORM_WORDS[form.kind].toLowerCase()}…`, async () => {
      const a = await s.call("feature.add", { item, ...(form.kind === "snap" || form.kind === "frame" ? {} : { body: form.body }), feature: d });
      put({ form: undefined });
      if (FACE_KINDS.includes(form.kind) || wants(form)) s.setPicked(undefined);
      if (form.kind === "snap") s.setCard(undefined); // the snap fit's own card, with its strain, over whatever was open
      s.setFeature(a.changed[0]);
      return a;
    });
  };
  const numBox = (k: string, label: string, unit: string, opts: { min?: number; step?: string; placeholder?: string } = {}) => (
    <><input className="field-input nl-num" type="number" step={opts.step ?? "any"} {...(opts.min !== undefined ? { min: opts.min } : {})} {...(opts.placeholder ? { placeholder: opts.placeholder } : {})} value={f.v[k] ?? ""} aria-label={label}
      onChange={(e) => setV({ [k]: e.target.value })} /> {unit}</>
  );
  // The face or edge clicked in the view (Niulang 0240): a chip like the axes', saying which.
  const picks = (k: "axis" | "plane") => (
    <button type="button" className={`chip${f.v[k] === "pick" ? " on" : ""}`} aria-pressed={f.v[k] === "pick"} data-testid="form-pick"
      title={k === "axis" ? "Click a round face (its axis) or an edge in the 3D view" : "Click a flat face in the 3D view"} onClick={() => setV({ [k]: "pick" })}>
      {f.pick?.is === k ? f.pick.words : k === "axis" ? "Click a face or edge" : "Click a face"}
    </button>
  );
  const planes: [string, string][] = [["x", "YZ plane"], ["y", "XZ plane"], ["z", "XY plane"]];
  const instance = s.model.kind === "assembly" ? s.model.instances.find((i) => i.id === f.v.instance) : undefined;
  const bodyName = instance?.alias ?? combinable(s).find((x) => x.id === f.body)?.title;
  const sketchName = (id: string | undefined) => t.sketches.find((x) => x.id === id)?.title ?? id ?? "?";
  const pickSketch = (k: string, label: string, not?: string) => (
    <select className="field-input" aria-label={label} value={f.v[k] ?? ""} onChange={(e) => setV({ [k]: e.target.value })}>
      <option value="">{label}…</option>
      {t.sketches.filter((x) => x.id !== not).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
    </select>
  );
  /** Sketches chosen one after another, kept as a comma list: a chip each (a click takes it off), and a choice of the next. */
  const addSketch = (k: string, label: string, next: string, not: (string | undefined)[]) => {
    const on = (f.v[k] ?? "").split(",").filter(Boolean);
    const words = on.length ? next : label;
    return <>
      {on.length > 0 && <span className="nl-chips" aria-label={`${label}: chosen, in order`}>{on.map((id) => <button key={id} type="button" className="chip on" aria-pressed title="Take it off" onClick={() => setV({ [k]: on.filter((y) => y !== id).join(",") })}>{sketchName(id)}</button>)}</span>}
      <select className="field-input" aria-label={words} value="" onChange={(e) => e.target.value && setV({ [k]: [...on, e.target.value].join(",") })}>
        <option value="">{words}…</option>
        {t.sketches.filter((x) => !on.includes(x.id) && !not.includes(x.id)).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
      </select>
    </>;
  };
  /** A snap fit's face by name: a closed lid hides both of them in the 3D view. */
  const snapPick = (k: "face" | "wall", label: string, empty: string, refs: { id: string; name: string; body: string }[]) => (
    <select className="field-input" aria-label={label} value={f.v[k] ?? ""} onChange={(e) => { const why = e.target.value ? pickSnap(s, k, e.target.value) : undefined; s.setError(why); }}>
      <option value="">{empty}…</option>
      {refs.map((r) => <option key={r.id} value={r.id}>{combinable(s).find((b) => b.id === r.body)?.title ?? r.body}: {r.name}</option>)}
    </select>
  );
  const feature = Object.values(s.trees).flatMap((x) => x.features).find((x) => x.feature.id === f.feature)?.feature;
  const faceWords = f.faces?.map((r) => s.refs.find((x) => x.ref.id === r)?.ref.name ?? r).join(", ");
  const more = (f.v.more ?? "").split(",").filter(Boolean);
  return (
    // Enter applies and Esc leaves from anywhere in the row (a chip clicked keeps the focus in it); letters typed stay here.
    <div className="nl-tool-row" data-testid="feature-form" data-picks data-kind={f.kind} role="group" aria-label={`${FORM_WORDS[f.kind]}: its values`}
      onKeyDownCapture={(e) => {
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); apply(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelFeatureForm(); }
      }}>
      <span className="nl-small"><b>{FORM_WORDS[f.kind]}</b>{" "}
        {instance ? bodyName : SKETCH_KINDS.includes(f.kind) ? sketchName(f.v.sketch) : f.kind === "snap" ? "a clip and its catch" : FACE_KINDS.includes(f.kind) ? faceWords : FEATURE_KINDS.includes(f.kind) && f.v.of !== "body" ? feature?.title : bodyName}:</span>
      {(f.kind === "revolve" || f.kind === "groove") && <>
        <span className="nl-small">about</span><Chips k="axis" opts={[["v", "Sketch V axis"], ["h", "Sketch H axis"]]} />{picks("axis")}
        {numBox("angle", "Angle (°)", "°", { min: 0 })}
      </>}
      {f.kind === "hole" && <>
        <select className="field-input" aria-label="Size" value={f.v.size} onChange={(e) => setV({ size: e.target.value })}>{["M2", "M2.5", "M3", "M4", "M5", "M6", "M8", "M10"].map((x) => <option key={x}>{x}</option>)}</select>
        <Chips k="hole" opts={[["simple", "Clearance"], ["counterbore", "Counterbore"], ["countersink", "Countersink"], ["tapped", "Tapped"], ["insert", "Insert"]]} />
        {numBox("depth", "Depth (mm)", "mm deep", { min: 0, placeholder: "through" })}
      </>}
      {f.kind === "sweep" && <>
        {addSketch("path", "Path sketch", "Next path sketch", [f.v.sketch, f.v.guide])}
        {numBox("twist", "Twist (°)", "° twist", { placeholder: "0" })}{numBox("scale", "Size at the end (×)", "× at the end", { min: 0, placeholder: "1" })}
        {pickSketch("guide", "Guide", f.v.sketch)}<Toggle k="cut" words="Cut" />
      </>}
      {f.kind === "loft" && <>
        <span className="nl-small">then</span>
        <span className="nl-chips" aria-label="Sections after it, in order">
          {t.sketches.filter((x) => x.id !== f.v.sketch && !(f.v.guides ?? "").split(",").includes(x.id)).map((x) => {
            const at = more.indexOf(x.id);
            return <button key={x.id} type="button" className={`chip${at >= 0 ? " on" : ""}`} aria-pressed={at >= 0} onClick={() => setV({ more: (at >= 0 ? more.filter((y) => y !== x.id) : [...more, x.id]).join(",") })}>{at >= 0 ? `${at + 2}. ` : ""}{x.title}</button>;
          })}
        </span>
        {addSketch("guides", "Guide curve", "Another guide", [f.v.sketch, ...more])}
        <Toggle k="squareStart" words="Square start" /><Toggle k="squareEnd" words="Square end" />
        <Toggle k="ruled" words="Ruled" /><Toggle k="cut" words="Cut" />
      </>}
      {f.kind === "frame" && <>
        <select className="field-input" aria-label="Profile" value={f.v.cell} onChange={(e) => setV(frameChoice(e.target.value))}>{FRAME_PROFILES.map((p) => <option key={p.cell} value={p.cell}>{p.title}</option>)}</select>
        <select className="field-input" aria-label="Size (mm)" value={f.v.size} onChange={(e) => setV({ size: e.target.value })}>{FRAME_PROFILES.find((p) => p.cell === f.v.cell)?.sizes.map((x) => <option key={x.size} value={x.size}>{sizeWords(x.size)}</option>)}</select>
        {addSketch("more", "Also along", "And along", [f.v.sketch])}
        <span className="nl-small">corners</span><Chips k="corner" opts={FRAME_CORNERS} />
        {f.v.corner === "butt" && <Toggle k="swap" words="Other bar through" />}
        {numBox("turn", "Turn (°)", "° turned", { placeholder: "0" })}
      </>}
      {f.kind === "shell" && <>{numBox("thickness", "Wall (mm)", "mm wall", { min: 0 })}<Toggle k="outward" words="Outward" /></>}
      {f.kind === "draft" && <>{numBox("angle", "Angle (°)", "°", { min: 0 })}<span className="nl-small">pull</span><Chips k="pull" opts={[["x", "X"], ["y", "Y"], ["z", "Z"]]} /><Toggle k="flip" words="Reverse" /></>}
      {f.kind === "split" && <>{numBox("offset", "Offset (mm)", "mm along it")}<span className="nl-small">keep</span><Chips k="keep" opts={[["back", "Behind the face"], ["front", "In front"]]} /><Toggle k="other" words="Other side as a body" /></>}
      {f.kind === "snap" && <>
        {snapPick("face", "Clip on", "Clip on: click a face, or choose", snapFaces(s))}
        {f.v.face && snapPick("wall", "Hooks into", "Hooks into: click a wall, or choose", snapFaces(s, f.v.face))}
        {SNAP_BOXES.map(([k, label, unit]) => <span key={k}>{numBox(k, label, unit, k === "along" ? {} : { min: 0 })}</span>)}
        <Toggle k="through" words="Through the wall" />
        <SnapSays v={f.v} item={s.model.id} />
      </>}
      {f.kind === "pattern" && <>{numBox("count", "Count", "×", { min: 2, step: "1" })}<span className="nl-small">along</span><Chips k="dir" opts={[["x", "X"], ["y", "Y"], ["z", "Z"]]} /><Toggle k="flip" words="Reverse" />{numBox("length", "Length (mm)", "mm first to last", { min: 0 })}</>}
      {f.kind === "polar" && <>{numBox("count", "Count", "×", { min: 2, step: "1" })}<span className="nl-small">about</span><Chips k="axis" opts={[["z", "Z"], ["x", "X"], ["y", "Y"]]} />{picks("axis")}{numBox("angle", "Angle (°)", "° (360: evenly round)", { min: 0 })}</>}
      {f.kind === "mirror" && <>
        {feature && PATTERNABLE.has(feature.feature) && <Chips k="of" opts={[["feature", "This feature"], ["body", "Whole body"]]} />}
        <span className="nl-small">across</span><Chips k="plane" opts={planes} />{picks("plane")}
        {instance && <Chips k="hand" opts={[["", "As the part suits"], ["opposite", "Opposite hand"], ["same", "Same part"]]} />}
      </>}
      {f.kind === "body" && <>
        <Chips k="do" opts={[["move", "Move"], ["turn", "Turn"], ["scale", "Scale"], ["mirror", "Mirror"]]} />
        {f.v.do === "move" && <><span className="nl-small">along</span><Chips k="dir" opts={[["x", "X"], ["y", "Y"], ["z", "Z"]]} />{numBox("by", "Distance (mm)", "mm")}</>}
        {f.v.do === "turn" && <><span className="nl-small">about</span><Chips k="axis" opts={[["z", "Z"], ["x", "X"], ["y", "Y"]]} />{picks("axis")}{numBox("angle", "Angle (°)", "°")}</>}
        {f.v.do === "scale" && numBox("factor", "Factor", "× the size", { min: 0 })}
        {f.v.do === "mirror" && <><span className="nl-small">across</span><Chips k="plane" opts={planes} />{picks("plane")}</>}
        <Toggle k="copy" words="As a new body" />
      </>}
      {f.kind === "mend" && <>
        <span className="nl-small">fill holes up to</span>{numBox("hole", "Fill holes up to (mm)", "mm", { min: 0, placeholder: "none" })}
        <span className="nl-small">join open edges within</span>{numBox("join", "Join edges nearer than (mm)", "mm", { min: 0, placeholder: "0" })}
        <MeshSays body={f.body} hole={f.v.hole ?? ""} join={f.v.join ?? ""} />
      </>}
      {f.kind === "thin" && <><span className="nl-small">the surface may move at most</span>{numBox("within", "The surface may move (mm)", "mm", { min: 0 })}</>}
      {f.kind === "boolean" && <>
        <Chips k="op" opts={[["join", "Join"], ["subtract", "Subtract"], ["intersect", "Intersect"]]} />
        <select className="field-input" aria-label="Other body" value={f.v.other} onChange={(e) => setV({ other: e.target.value })}>
          {combinable(s).filter((x) => x.id !== f.body).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
        </select>
      </>}
      <button type="button" className="primary" onClick={apply}>{f.kind === "body" ? BODY_WORDS[f.v.do ?? "move"] : FORM_WORDS[f.kind]} <kbd>Enter</kbd></button>
    </div>
  );
}
