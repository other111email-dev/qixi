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
 *
 * Every form ends in `niulang.feature.add` (the one command API, Zhinü D0004), as the agent's `niulang_feature_add`.
 * Editing afterwards is the feature's card (FeatureDetails in features-panel.tsx; double-click its row).
 * Shared look (@qixi/ui): .chip / .chip.on, .mini, primary, .field-input.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { type CommandDef } from "@qixi/workbench";
import type { BodyTreeView, FeatureDraft, SketchSummary } from "@niulang/core";
import type { NiulangAction } from "@zhinu/core";
import { useFeatureCall } from "./features-panel.tsx";
import { useNiulang } from "./state.tsx";

type S = ReturnType<typeof useNiulang>;
type V3 = [number, number, number];

export type FormKind = "revolve" | "groove" | "hole" | "sweep" | "loft" | "shell" | "draft" | "split" | "pattern" | "polar" | "mirror" | "boolean";

/** Which key opens which form (App.tsx's key routing). */
export const FORM_OF: Partial<Record<NiulangAction, FormKind>> = { revolve: "revolve", groove: "groove", hole: "hole", sweep: "sweep", loft: "loft", shell: "shell", draft: "draft", split: "split", pattern: "pattern", polarPattern: "polar", mirror: "mirror", booleanBodies: "boolean" };

export const FORM_WORDS: Record<FormKind, string> = { revolve: "Revolve", groove: "Groove", hole: "Hole", sweep: "Sweep", loft: "Loft", shell: "Shell", draft: "Draft", split: "Split", pattern: "Pattern", polar: "Polar pattern", mirror: "Mirror", boolean: "Boolean" };

/** A form's values, as typed (strings) or chosen (chips). */
type Vals = Record<string, string>;
interface Form {
  kind: FormKind;
  v: Vals;
  /** The body it adds to, and what it works on (the sketch, the faces' refs, the feature). */
  body: string;
  faces?: string[];
  feature?: string;
}
interface FState { form?: Form; sketch?: string; sketches: SketchSummary[] }

let st: FState = { sketches: [] };
const subs = new Set<() => void>();
const put = (p: Partial<FState>) => { st = { ...st, ...p }; for (const f of subs) f(); };
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useFeatureForms = () => useSyncExternalStore(subscribe, () => st);
export const featureFormState = () => st;

/** A sketch row clicked in Items (it also opens in the sketcher): the sketch tools apply to it. */
export function selectSketch(id: string | undefined): void { if (st.sketch !== id) put({ sketch: id }); }

/** Esc: the open form leaves. True when there was one. */
export function cancelFeatureForm(): boolean {
  if (!st.form) return false;
  put({ form: undefined });
  return true;
}

const setV = (patch: Vals) => st.form && put({ form: { ...st.form, v: { ...st.form.v, ...patch } } });

const SKETCH_KINDS: FormKind[] = ["revolve", "groove", "hole", "sweep", "loft"];
const FACE_KINDS: FormKind[] = ["shell", "draft", "split"];
const FEATURE_KINDS: FormKind[] = ["pattern", "polar", "mirror"];
const PATTERNABLE = new Set(["pad", "pocket", "revolve", "groove", "loft", "sweep", "hole"]);

const firstTree = (s: S): BodyTreeView | undefined => Object.values(s.trees)[0];
const treeOfFeature = (s: S, id: string | undefined) => (id ? Object.values(s.trees).find((t) => t.features.some((f) => f.feature.id === id)) : undefined);

/** Why a form can't open now, in words (the strip greys it with this), or false. */
export function formBlocked(s: S, kind: FormKind): string | false {
  if (s.model?.kind !== "item") return s.model ? "Open the part (features are added in the part)" : "Open a part first";
  if (SKETCH_KINDS.includes(kind)) return !st.sketch && kind !== "hole" ? "Click a sketch in the Workspace first" : !st.sketch ? "Click a sketch (its points or circles) in the Workspace first" : false;
  if (FACE_KINDS.includes(kind)) {
    if (!s.picked?.faces.length) return "Click a face first (Shift+click for more)";
    if (kind === "split" && s.picked.faces.length !== 1) return "Pick one flat face: the body is split by its plane";
    return false;
  }
  if (FEATURE_KINDS.includes(kind)) {
    const f = Object.values(s.trees).flatMap((t) => t.features).find((x) => x.feature.id === s.feature);
    if (!f) return "Click a feature in the Workspace first (a pad, pocket, hole, revolve…)";
    if (!PATTERNABLE.has(f.feature.feature)) return `A ${f.feature.feature} can't be patterned: pads, pockets, holes, revolves, grooves, lofts and sweeps can`;
    return false;
  }
  if (kind === "boolean") return Object.keys(s.trees).length > 1 ? false : "Needs a second body in the part (a pad with “new body”, or ask the chat)";
  return false;
}

/** Open a form (a key, the strip, the hotkey index). The same one again closes it. */
export function startFeatureForm(s: S, kind: FormKind): void {
  if (st.form?.kind === kind) return void put({ form: undefined });
  const why = formBlocked(s, kind);
  if (why) return s.setError(why);
  s.setError(undefined);
  let body = firstTree(s)?.body.id ?? "";
  let faces: string[] | undefined;
  let feature: string | undefined;
  const v: Vals = {};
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
  } else if (FEATURE_KINDS.includes(kind)) {
    feature = s.feature;
    body = treeOfFeature(s, feature)?.body.id ?? body;
    if (kind === "pattern") Object.assign(v, { count: "3", dir: "x", flip: "", length: "20" });
    if (kind === "polar") Object.assign(v, { count: "6", axis: "z", angle: "360" });
    if (kind === "mirror") Object.assign(v, { plane: "x" });
  } else if (kind === "boolean") {
    feature = s.feature;
    body = treeOfFeature(s, feature)?.body.id ?? body;
    const other = Object.values(s.trees).find((t) => t.body.id !== body);
    Object.assign(v, { op: "subtract", other: other?.body.id ?? "" });
  } else {
    Object.assign(v, { sketch: st.sketch ?? "" });
    if (kind === "revolve" || kind === "groove") Object.assign(v, { axis: "v", angle: "360" });
    if (kind === "hole") Object.assign(v, { size: "M3", hole: "simple", depth: "" });
    if (kind === "sweep") Object.assign(v, { path: "", cut: "" });
    if (kind === "loft") Object.assign(v, { more: "", ruled: "", cut: "" });
  }
  put({ form: { kind, v, body, ...(faces ? { faces } : {}), ...(feature ? { feature } : {}) } });
  // The form is under the 3D view: bring it to the front (a sketch clicked in Items opened the sketcher's tab over it).
  window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "view" }));
  // The part's sketches, for the choices (the profile, the path, the sections).
  if (SKETCH_KINDS.includes(kind) && s.model) void s.call("sketch.list", { item: s.model.id }).then((r) => put({ sketches: r }), () => undefined);
  requestAnimationFrame(() => requestAnimationFrame(() => { const b = document.querySelector<HTMLInputElement>("[data-testid=feature-form] input[type=number]"); b?.focus(); b?.select(); }));
}

const AXIS: Record<string, V3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const num = (x: string | undefined) => (x === undefined || x.trim() === "" ? Number.NaN : Number(x));

/** The form's values as the feature `niulang.feature.add` takes, or why not (in words). */
export function draftOf(f: Form, box?: [V3, V3]): FeatureDraft | string {
  const v = f.v;
  switch (f.kind) {
    case "revolve":
    case "groove": {
      const angle = num(v.angle);
      if (!(angle > 0 && angle <= 360)) return "Give an angle above 0°, up to 360°";
      return { feature: f.kind, sketch: v.sketch!, axis: { sketchAxis: v.axis === "h" ? "h" : "v" }, angle };
    }
    case "hole": {
      const depth = num(v.depth);
      if (v.depth?.trim() && !(depth > 0)) return "Give a depth above 0 mm, or leave it empty for through all";
      return { feature: "hole", sketch: v.sketch!, size: v.size as "M3", hole: v.hole as "simple", ...(depth > 0 ? { depth } : {}) };
    }
    case "sweep":
      if (!v.path) return "Choose the path sketch (open lines and arcs, end to end)";
      if (v.path === v.sketch) return "The path is another sketch than the profile";
      return { feature: "sweep", profile: v.sketch!, path: v.path, ...(v.cut ? { subtractive: true } : {}) };
    case "loft": {
      const more = (v.more ?? "").split(",").filter(Boolean);
      if (!more.length) return "Choose one or more sketches to loft through, in order";
      return { feature: "loft", sections: [v.sketch!, ...more], ...(v.ruled ? { ruled: true } : {}), ...(v.cut ? { subtractive: true } : {}) };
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
      return { feature: "pattern", pattern: "polar", features: [f.feature!], occurrences: n, axis: { origin: [0, 0, 0], dir: AXIS[v.axis ?? "z"]! }, angle: a };
    }
    case "mirror":
      return { feature: "pattern", pattern: "mirror", features: [f.feature!], plane: { origin: [0, 0, 0], normal: AXIS[v.plane ?? "x"]! } };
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
  return [
    cmd("revolve", "revolve", ["niulang.sketch"], "Revolve the selected sketch about its axis", ["turn", "lathe", "revolution"]),
    cmd("groove", "groove", ["niulang.sketch"], "Groove: revolve the selected sketch and cut", ["turn", "cut", "o-ring"]),
    cmd("hole", "hole", ["niulang.sketch"], "Holes at the selected sketch's points (size, kind, depth)", ["drill", "screw", "counterbore", "countersink", "tapped", "insert"]),
    cmd("sweep", "sweep", ["niulang.sketch"], "Sweep the selected sketch along a path sketch", ["pipe", "path", "tube"]),
    cmd("loft", "loft", ["niulang.sketch"], "Loft through the selected sketch and more", ["sections", "transition", "duct"]),
    cmd("shell", "shell", ["niulang.picked"], "Shell the body, the picked faces open", ["hollow", "thickness", "wall"]),
    cmd("draft", "draft", ["niulang.picked"], "Draft the picked faces (taper for moulding)", ["taper", "mould", "angle"]),
    cmd("split", "split", ["niulang.picked"], "Split the body by the picked flat face's plane", ["cut", "slice", "knife", "halve"]),
    cmd("pattern", "pattern", ["niulang.feature"], "Linear pattern of the selected feature", ["array", "copies", "row"]),
    cmd("polar", "polarPattern", ["niulang.feature"], "Polar pattern of the selected feature (round an axis)", ["circular", "array", "round"]),
    cmd("mirror", "mirror", ["niulang.feature"], "Mirror the selected feature across a plane", ["symmetry", "reflect"]),
    cmd("boolean", "booleanBodies", ["niulang.feature"], "Boolean with another body: join, subtract, intersect", ["union", "subtract", "intersect", "combine"]),
  ];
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

/** The open form, between the view and the strip (as the fillet tool's row). */
export function FeatureForm() {
  const s = useNiulang();
  const t = useFeatureForms();
  const go = useFeatureCall();
  const sRef = useRef(s);
  sRef.current = s;
  // The part changed under the form (another item opened): it closes.
  useEffect(() => { put({ form: undefined, sketch: undefined }); }, [s.model?.id]);
  const f = t.form;
  if (!f || !s.model) return null;
  const apply = () => {
    const form = st.form;
    if (!form) return;
    const vw = s.viewer.current;
    const key = form.kind === "draft" && s.picked ? s.picked.body : undefined;
    const box = key ? vw?.bodyBox(key) : undefined;
    const d = draftOf(form, box as [V3, V3] | undefined);
    if (typeof d === "string") return s.setError(d);
    const item = s.model!.id;
    void go(`Adding a ${FORM_WORDS[form.kind].toLowerCase()}…`, async () => {
      const a = await s.call("feature.add", { item, body: form.body, feature: d });
      put({ form: undefined });
      if (FACE_KINDS.includes(form.kind)) s.setPicked(undefined);
      s.setFeature(a.changed[0]);
      return a;
    });
  };
  const numBox = (k: string, label: string, unit: string, opts: { min?: number; step?: string; placeholder?: string } = {}) => (
    <><input className="field-input nl-num" type="number" step={opts.step ?? "any"} {...(opts.min !== undefined ? { min: opts.min } : {})} {...(opts.placeholder ? { placeholder: opts.placeholder } : {})} value={f.v[k] ?? ""} aria-label={label}
      onChange={(e) => setV({ [k]: e.target.value })} /> {unit}</>
  );
  const sketchName = (id: string | undefined) => t.sketches.find((x) => x.id === id)?.title ?? id ?? "?";
  const pickSketch = (k: string, label: string, not?: string) => (
    <select className="field-input" aria-label={label} value={f.v[k] ?? ""} onChange={(e) => setV({ [k]: e.target.value })}>
      <option value="">{label}…</option>
      {t.sketches.filter((x) => x.id !== not).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
    </select>
  );
  const feature = Object.values(s.trees).flatMap((x) => x.features).find((x) => x.feature.id === f.feature)?.feature;
  const faceWords = f.faces?.map((r) => s.refs.find((x) => x.ref.id === r)?.ref.name ?? r).join(", ");
  const more = (f.v.more ?? "").split(",").filter(Boolean);
  return (
    // Enter applies and Esc leaves from anywhere in the row (a chip clicked keeps the focus in it); letters typed stay here.
    <div className="nl-tool-row" data-testid="feature-form" data-kind={f.kind} role="group" aria-label={`${FORM_WORDS[f.kind]}: its values`}
      onKeyDownCapture={(e) => {
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); apply(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelFeatureForm(); }
      }}>
      <span className="nl-small"><b>{FORM_WORDS[f.kind]}</b>{" "}
        {SKETCH_KINDS.includes(f.kind) ? sketchName(f.v.sketch) : FACE_KINDS.includes(f.kind) ? faceWords : FEATURE_KINDS.includes(f.kind) ? feature?.title : Object.values(s.trees).find((x) => x.body.id === f.body)?.body.title}:</span>
      {(f.kind === "revolve" || f.kind === "groove") && <>
        <span className="nl-small">about</span><Chips k="axis" opts={[["v", "Sketch V axis"], ["h", "Sketch H axis"]]} />
        {numBox("angle", "Angle (°)", "°", { min: 0 })}
      </>}
      {f.kind === "hole" && <>
        <select className="field-input" aria-label="Size" value={f.v.size} onChange={(e) => setV({ size: e.target.value })}>{["M2", "M2.5", "M3", "M4", "M5", "M6", "M8", "M10"].map((x) => <option key={x}>{x}</option>)}</select>
        <Chips k="hole" opts={[["simple", "Clearance"], ["counterbore", "Counterbore"], ["countersink", "Countersink"], ["tapped", "Tapped"], ["insert", "Insert"]]} />
        {numBox("depth", "Depth (mm)", "mm deep", { min: 0, placeholder: "through" })}
      </>}
      {f.kind === "sweep" && <>{pickSketch("path", "Path sketch", f.v.sketch)}<Toggle k="cut" words="Cut" /></>}
      {f.kind === "loft" && <>
        <span className="nl-small">then</span>
        <span className="nl-chips" aria-label="Sections after it, in order">
          {t.sketches.filter((x) => x.id !== f.v.sketch).map((x) => {
            const at = more.indexOf(x.id);
            return <button key={x.id} type="button" className={`chip${at >= 0 ? " on" : ""}`} aria-pressed={at >= 0} onClick={() => setV({ more: (at >= 0 ? more.filter((y) => y !== x.id) : [...more, x.id]).join(",") })}>{at >= 0 ? `${at + 2}. ` : ""}{x.title}</button>;
          })}
        </span>
        <Toggle k="ruled" words="Ruled" /><Toggle k="cut" words="Cut" />
      </>}
      {f.kind === "shell" && <>{numBox("thickness", "Wall (mm)", "mm wall", { min: 0 })}<Toggle k="outward" words="Outward" /></>}
      {f.kind === "draft" && <>{numBox("angle", "Angle (°)", "°", { min: 0 })}<span className="nl-small">pull</span><Chips k="pull" opts={[["x", "X"], ["y", "Y"], ["z", "Z"]]} /><Toggle k="flip" words="Reverse" /></>}
      {f.kind === "split" && <>{numBox("offset", "Offset (mm)", "mm along it")}<span className="nl-small">keep</span><Chips k="keep" opts={[["back", "Behind the face"], ["front", "In front"]]} /><Toggle k="other" words="Other side as a body" /></>}
      {f.kind === "pattern" && <>{numBox("count", "Count", "×", { min: 2, step: "1" })}<span className="nl-small">along</span><Chips k="dir" opts={[["x", "X"], ["y", "Y"], ["z", "Z"]]} /><Toggle k="flip" words="Reverse" />{numBox("length", "Length (mm)", "mm first to last", { min: 0 })}</>}
      {f.kind === "polar" && <>{numBox("count", "Count", "×", { min: 2, step: "1" })}<span className="nl-small">about</span><Chips k="axis" opts={[["z", "Z"], ["x", "X"], ["y", "Y"]]} />{numBox("angle", "Angle (°)", "° (360: evenly round)", { min: 0 })}</>}
      {f.kind === "mirror" && <><span className="nl-small">across</span><Chips k="plane" opts={[["x", "YZ plane"], ["y", "XZ plane"], ["z", "XY plane"]]} /></>}
      {f.kind === "boolean" && <>
        <Chips k="op" opts={[["join", "Join"], ["subtract", "Subtract"], ["intersect", "Intersect"]]} />
        <select className="field-input" aria-label="Other body" value={f.v.other} onChange={(e) => setV({ other: e.target.value })}>
          {Object.values(s.trees).filter((x) => x.body.id !== f.body).map((x) => <option key={x.body.id} value={x.body.id}>{x.body.title}</option>)}
        </select>
      </>}
      <button type="button" className="primary" onClick={apply}>{FORM_WORDS[f.kind]} <kbd>Enter</kbd></button>
    </div>
  );
}
