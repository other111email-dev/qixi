/**
 * The hand-way modelling forms of Niulang's 3D view, in one module (batch 22 item C; folds more-feature-tools.tsx,
 * surface-tools.tsx and sheet-tools.tsx; no behaviour change). AI first, the hand way is the backup (Zhinü D0352,
 * Niulang D0103, D0104, D0189): a key opens a small form in place under the 3D view (values typed, Enter applies, Esc
 * leaves); no panels, no new buttons. Every form ends in `niulang.feature.add` (the one command API, Zhinü D0004), the
 * same call as the agent's `niulang_feature_add`. Shared look (@qixi/ui): .chip / .chip.on, primary, .field-input.
 *
 * Families (each a section below, with its own store, `useXForms()`, `cancelXForm()`, command list and `<XForm />`):
 *  - More features (D0169–D0173): Rib Shift+R, Thicken Shift+T, Face fillet Shift+B, Pattern along a curve Shift+W,
 *    Pattern from a table Shift+H; the exploded view Shift+E, [ and ].
 *  - Surfaces (D0182, D0206): Surface Q (extrude / revolve / ruled / boundary), Fill Shift+Q (a fill, tangent or not, or a
 *    Coons / stretched / curved boundary), Trim Shift+K (by a surface or a body's solid), Knit N.
 *  - Sheet metal (D0184–D0188, D0207–D0211): Base flange Shift+N, Edge flange Shift+L (bend type, mitre), Hem Shift+G,
 *    Jog Shift+J, Flat pattern Shift+X.
 *
 * ── Adding a form to a family (or a family) ───────────────────────────────────────────────────────────────────────
 *  1. Kind: add it to the family's `XKind`, its `X_FORM_OF` (action → kind, App.tsx routes the key), `X_WORDS` (its name).
 *  2. Start values: a branch in `startXForm` (v: Record<string,string>, strings only; "" is off, "on" is on).
 *  3. Draft: a `case` in `xDraftOf(form)`: the values as a `FeatureDraft`, or a sentence saying what's missing.
 *  4. When it can't start: a line in `xBlocked(s, kind)` (the strip greys it with that sentence).
 *  5. Strip / key index: one `cmd(kind, strip, title, words)` line in `xCommands`. `kind: "build"` is set by `cmd`,
 *     and its strip lists only contextual situations (never niulang.idle / niulang.assembly, D0189).
 *  6. Row: a `{f.kind === "…" && <>…</>}` in `<XForm />` using `Chips`, `Toggle`, `Many`, `numBox`, `<select>`.
 *  A new family: `formStore<State>({ sketches: [] })`, `useXForms = X.use`, a `<FormRow store={X} …>` component, and its
 *  `cancelXForm` into tools.tsx's "Done" entry, its command list into the view's commands, its component beside the others.
 */
import { kbAddress } from "@zhinu/core";
import { focusFirst } from "./focus-first.ts";
import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { type CommandDef } from "@qixi/workbench";
import { explodedTransforms, type BodyAnswer, type CurveDraft, type ExplodedView, type FeatureDraft, type SheetFlatAnswer, type SketchSummary } from "@niulang/core";
import type { NiulangAction } from "@zhinu/core";
import { meshPicked, sketchOf } from "./feature-tools.tsx";
import { useFeatureCall } from "./features-panel.tsx";
import { useNiulang } from "./state.tsx";

type S = ReturnType<typeof useNiulang>;
type V3 = [number, number, number];
type Vals = Record<string, string>;

// ── Shared: the store, the row, the chips ─────────────────────────────────────────────────────────────────────────

/** A family's state (an open form with its string values, and whatever else the family shows), readable by React. */
export interface FormStore<St extends { form?: { v: Vals } }> {
  /** The current state. */
  readonly st: St;
  put(p: Partial<St>): void;
  /** Change values of the open form. */
  setV(patch: Vals): void;
  use(): St;
}
function formStore<St extends { form?: { v: Vals } }>(init: St): FormStore<St> {
  let st = init;
  const subs = new Set<() => void>();
  const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
  const put = (p: Partial<St>) => { st = { ...st, ...p }; for (const f of subs) f(); };
  return {
    get st() { return st; },
    put,
    setV: (patch) => { if (st.form) put({ form: { ...st.form, v: { ...st.form.v, ...patch } } } as Partial<St>); },
    use: () => useSyncExternalStore(subscribe, () => st),
  };
}

const FormCtx = createContext<FormStore<{ form?: { v: Vals } }> | undefined>(undefined);
const useForm = () => {
  const M = useContext(FormCtx)!;
  return { M, f: M.use().form };
};

/** The row of an open form: Enter applies, Esc leaves, other keys stay in the form (letters typed here stay here). */
function FormRow({ store, testid, kind, label, onApply, onCancel, children }: { store: FormStore<any>; testid: string; kind: string; label: string; onApply: () => void; onCancel: () => void; children: ReactNode }) {
  return (
    <FormCtx.Provider value={store}>
      <div className="nl-tool-row" data-testid={testid} data-picks data-kind={kind} role="group" aria-label={label}
        onKeyDownCapture={(e) => {
          if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); onApply(); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); }
          else e.stopPropagation();
        }}>
        {children}
      </div>
    </FormCtx.Provider>
  );
}

function Chips({ k, opts }: { k: string; opts: [string, string][] }) {
  const { M, f } = useForm();
  return <span className="nl-chips">{opts.map(([val, w]) => <button key={val} type="button" className={`chip${f?.v[k] === val ? " on" : ""}`} aria-pressed={f?.v[k] === val} onClick={() => M.setV({ [k]: val })}>{w}</button>)}</span>;
}
function Toggle({ k, words }: { k: string; words: string }) {
  const { M, f } = useForm();
  const on = !!f?.v[k];
  return <button type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => M.setV({ [k]: on ? "" : "on" })}>{words}</button>;
}
/** Several choices on or off, kept as a comma list in `k`. */
function Many({ k, opts, label }: { k: string; opts: [string, string][]; label: string }) {
  const { M, f } = useForm();
  const on = list(f?.v[k]);
  return <span className="nl-chips" aria-label={label}>{opts.map(([val, w]) => {
    const yes = on.includes(val);
    return <button key={val} type="button" className={`chip${yes ? " on" : ""}`} aria-pressed={yes} onClick={() => M.setV({ [k]: (yes ? on.filter((x) => x !== val) : [...on, val]).join(",") })}>{w}</button>;
  })}</span>;
}
/** A number box with its unit after it. */
function NumBox({ k, label, unit, placeholder, min = 0 }: { k: string; label: string; unit: string; placeholder?: string; min?: number }) {
  const { M, f } = useForm();
  return <><input className="field-input nl-num" type="number" step="any" min={min} value={f?.v[k] ?? ""} aria-label={label} {...(placeholder ? { placeholder } : {})} onChange={(e) => M.setV({ [k]: e.target.value })} /> {unit}</>;
}

const numBox = (k: string, label: string, unit: string, placeholder?: string) => <NumBox k={k} label={label} unit={unit} placeholder={placeholder} />;
const num = (x: string | undefined) => (x === undefined || x.trim() === "" ? Number.NaN : Number(x));
const list = (x: string | undefined) => (x ?? "").split(",").filter(Boolean);

// The three families' stores.
const M = formStore<MState>({ sketches: [] });
const SF = formStore<SurfState>({ sketches: [] });
const SH = formStore<SheetState>({ sketches: [] });
export const useMoreForms = M.use;
export const useSurfaceForms = SF.use;
export const useSheetForms = SH.use;
/** The open form of these three families, in words, if there is one. */
export const openFormWords = (): string | undefined => (M.st.form ? MORE_WORDS[M.st.form.kind] : SF.st.form ? SURFACE_WORDS[SF.st.form.kind] : SH.st.form ? SHEET_WORDS[SH.st.form.kind] : undefined);

// ══ More: batch 20 item D (Niulang D0169–D0173): rib, thicken, face fillet, curve and table patterns, the exploded view ══

export type MoreKind = "rib" | "thicken" | "faceFillet" | "curvePattern" | "tablePattern";

/** Which key opens which form (App.tsx's key routing). */
export const MORE_FORM_OF: Partial<Record<NiulangAction, MoreKind>> = { rib: "rib", thicken: "thicken", faceFillet: "faceFillet", curvePattern: "curvePattern", tablePattern: "tablePattern" };
export const MORE_WORDS: Record<MoreKind, string> = { rib: "Rib", thicken: "Thicken", faceFillet: "Face fillet", curvePattern: "Pattern along a curve", tablePattern: "Pattern from a table" };

interface MoreFormV { kind: MoreKind; v: Vals; body: string; faces?: string[]; feature?: string; /** Thicken: the loose surface picked (Niulang 0241). */ surface?: string }
interface MState { form?: MoreFormV; sketches: SketchSummary[]; explode?: { on: boolean; step: number; assembly: string; view?: ExplodedView } }


/** Esc: the open form leaves. True when there was one. */
export function cancelMoreForm(): boolean {
  if (!M.st.form) return false;
  M.put({ form: undefined });
  return true;
}

const FACE_KINDS: MoreKind[] = ["thicken", "faceFillet"];
const FEATURE_KINDS: MoreKind[] = ["curvePattern", "tablePattern"];
const PATTERNABLE = new Set(["pad", "pocket", "revolve", "groove", "loft", "sweep", "hole", "rib"]);

/** Why a form can't open now, in words (the strip greys it with this), or false. */
export function moreBlocked(s: S, kind: MoreKind): string | false {
  if (s.model?.kind !== "item") return s.model ? "Open the part (features are added in the part)" : "Open a part first";
  if (!Object.keys(s.trees).length) return "The part has no features yet: pad something first";
  if (FACE_KINDS.includes(kind)) {
    if (kind === "thicken" && pickedSurface(s)) return false; // a loose surface (Niulang 0241)
    const n = s.picked?.faces.length ?? 0;
    if (kind === "faceFillet" && n !== 2) return "Pick two faces (click one, Shift+click the other)";
    if (!n) return "Click a face first (Shift+click for more)";
    return meshPicked(s);
  }
  if (FEATURE_KINDS.includes(kind)) {
    const f = Object.values(s.trees).flatMap((t) => t.features).find((x) => x.feature.id === s.feature);
    if (!f) return "Click a feature in the Workspace first (a pad, pocket, hole…)";
    if (!PATTERNABLE.has(f.feature.feature)) return `A ${f.feature.feature} can't be patterned: pads, pockets, holes, revolves, grooves, lofts, sweeps and ribs can`;
    return false;
  }
  return false;
}

/** Open a form (a key, the strip). The same one again closes it. */
export function startMoreForm(s: S, kind: MoreKind): void {
  if (M.st.form?.kind === kind) return void M.put({ form: undefined });
  const why = moreBlocked(s, kind);
  if (why) return s.setError(why);
  s.setError(undefined);
  let body = Object.values(s.trees)[0]?.body.id ?? "";
  let faces: string[] | undefined;
  let feature: string | undefined;
  const v: Vals = {};
  const loose = kind === "thicken" ? pickedSurface(s) : undefined;
  if (loose) {
    body = loose.body;
    Object.assign(v, { thickness: "2", side: "out", result: "solid" });
  } else if (FACE_KINDS.includes(kind)) {
    const p = s.picked!, vw = s.viewer.current;
    const spec = vw?.bodySpec(p.body);
    if (!vw || !spec) return s.setError("That face's body isn't shown");
    body = spec.view.body.id;
    const refs = p.faces.map((f) => vw.refOfFace(p.body, f));
    if (refs.some((r) => !r)) return s.setError("Name the picked faces first (several faces → Name…), or ask the chat: the feature keeps them by their names");
    faces = [...new Set(refs.map((r) => r!.id))];
    if (kind === "faceFillet" && faces.length !== 2) return s.setError("The two picked faces have one name: pick two faces with names of their own");
    Object.assign(v, kind === "thicken" ? { thickness: "2", side: "out", result: "solid" } : { radius: "2" });
  } else if (FEATURE_KINDS.includes(kind)) {
    feature = s.feature;
    body = Object.values(s.trees).find((t) => t.features.some((f) => f.feature.id === feature))?.body.id ?? body;
    Object.assign(v, kind === "curvePattern" ? { path: "", count: "3", align: "on" } : { rows: "20 0 0" });
  } else Object.assign(v, { sketch: "", thickness: "2", side: "both", flip: "" });
  M.put({ form: { kind, v, body, ...(faces ? { faces } : {}), ...(feature ? { feature } : {}), ...(loose ? { surface: loose.id } : {}) } });
  if ((kind === "rib" || kind === "curvePattern") && s.model) void s.call("sketch.list", { item: s.model.id }).then((r) => M.put({ sketches: r }), () => undefined);
  focusFirst("[data-testid=more-form] input");
}


/** The form's values as `niulang.feature.add` takes them, or why not (in words). */
export function moreDraftOf(f: MoreFormV): FeatureDraft | string {
  const v = f.v;
  switch (f.kind) {
    case "rib": {
      const t = num(v.thickness);
      if (!v.sketch) return "Choose the sketch with the rib's open line";
      if (!(t > 0)) return "Give a thickness above 0 mm";
      return { feature: "rib", sketch: v.sketch, thickness: t, side: (v.side as "both") || "both", ...(v.flip ? { flip: true } : {}) };
    }
    case "thicken": {
      const t = num(v.thickness);
      if (!(t > 0)) return "Give a thickness above 0 mm";
      const offset = v.result === "surface";
      const side = v.side === "in" ? "in" : v.side === "both" && f.surface && !offset ? "both" : "out";
      return { feature: "thicken", ...(f.surface ? { surface: f.surface } : { faces: f.faces! }), thickness: t, side, ...(offset ? { result: "surface" } : {}) };
    }
    case "faceFillet": {
      const r = num(v.radius);
      if (!(r > 0)) return "Give a radius above 0 mm";
      return { feature: "face-fillet", faces: [f.faces![0]!, f.faces![1]!], radius: r };
    }
    case "curvePattern": {
      const n = num(v.count);
      if (!v.path) return "Choose the path sketch (lines, arcs, splines end to end)";
      if (!(Number.isInteger(n) && n >= 2)) return "Give a count of 2 or more";
      return { feature: "pattern", pattern: "curve", features: [f.feature!], path: v.path, occurrences: n, align: !!v.align };
    }
    case "tablePattern": {
      const rows = (v.rows ?? "").split(/[;\n]/).map((r) => r.trim()).filter(Boolean).map((r) => r.split(/[\s,]+/).map(Number));
      if (!rows.length) return "Give one row per copy: its offset x y z in mm (rows split by ;)";
      if (rows.some((r) => r.length !== 3 || r.some((x) => !Number.isFinite(x)))) return "Each row is three numbers, x y z in mm (rows split by ;)";
      return { feature: "pattern", pattern: "table", features: [f.feature!], positions: rows as V3[] };
    }
  }
}

// ── Exploded views (Niulang D0172) ────────────────────────────────────────────────────────────────────────────────

let anim = 0;
/** Show the open assembly exploded up to `step` (all its steps: n), moving there over a short while; off: as assembled. */
function showExplode(s: S, view: ExplodedView | undefined, from: number, to: number) {
  const vw = s.viewer.current;
  const m = s.model;
  if (!vw || !m || m.kind !== "assembly") return;
  cancelAnimationFrame(anim);
  if (!view) return void vw.setPose(undefined);
  const t0 = performance.now(), ms = 300;
  const frame = () => {
    const k = Math.min(1, (performance.now() - t0) / ms);
    const at = from + (to - from) * k; // in steps
    const whole = Math.floor(at);
    vw.setPose(explodedTransforms(m.instances, view, whole, at - whole));
    if (k < 1) anim = requestAnimationFrame(frame);
  };
  frame();
}

/** Shift+E, [ and ]: the exploded view on / off, a step back / on. */
export function explodeKey(s: S, a: "exploded" | "explodeBack" | "explodeOn"): void {
  const m = s.model;
  if (m?.kind !== "assembly") return void s.setError("Open an assembly first: its exploded view shows with Shift+E");
  const cur = M.st.explode?.assembly === m.id ? M.st.explode : undefined;
  const view = m.exploded?.[0] ?? cur?.view;
  if (a === "exploded") {
    if (cur?.on) {
      M.put({ explode: { ...cur, on: false } });
      return showExplode(s, view, cur.step, 0);
    }
    if (!view) {
      // None yet: one made from the parts' places, through the command API (the agent's niulang_explode auto).
      const extent = m.instances.reduce((r, i) => Math.max(r, Math.hypot(...i.transform.translate)), 0);
      const auto = Math.max(20, Math.round(extent * 0.5));
      void s.run("Making an exploded view…", async () => {
        const r = await s.call("explode", { assembly: m.id, auto });
        const v = r.view;
        M.put({ explode: { on: true, step: v?.steps.length ?? 0, assembly: m.id, ...(v ? { view: v } : {}) } });
        showExplode(s, v, 0, v?.steps.length ?? 0);
      });
      return;
    }
    M.put({ explode: { on: true, step: view.steps.length, assembly: m.id } });
    return showExplode(s, view, 0, view.steps.length);
  }
  if (!view || !cur?.on) return void s.setError("Shift+E shows the exploded view first; then [ and ] step through it");
  const step = Math.max(0, Math.min(view.steps.length, cur.step + (a === "explodeOn" ? 1 : -1)));
  M.put({ explode: { ...cur, step } });
  showExplode(s, view, cur.step, step);
}

/** The exploded view off without moving the parts back: a walkthrough moves them now (Niulang 0260). */
export function leaveExploded(): void {
  cancelAnimationFrame(anim);
  if (M.st.explode?.on) M.put({ explode: { ...M.st.explode, on: false } });
}

/** The strip's words while exploded: "Exploded: step 2 of 3". */
export function explodeLabel(s: S): string | undefined {
  const m = s.model;
  const e = M.st.explode;
  if (m?.kind !== "assembly" || !e?.on || e.assembly !== m.id) return undefined;
  return `Exploded: step ${e.step} of ${(m.exploded?.[0] ?? e.view)?.steps.length ?? 0}`;
}

/** The strip's entries and the hotkey index's (tools.tsx adds them to the view's commands). */
export function moreCommands(S: () => S, key: (a: NiulangAction) => string | undefined): CommandDef[] {
  const cmd = (kind: MoreKind, strip: string[], title: string, words: string[]): CommandDef => {
    const k = key(kind);
    return { id: `view.${kind}`, action: kind, title, short: MORE_WORDS[kind], where: "3D view", kind: "build", words, ...(k ? { key: k } : {}), strip, disabled: () => moreBlocked(S(), kind), active: () => M.st.form?.kind === kind, run: () => startMoreForm(S(), kind) };
  };
  const ex = (action: "exploded" | "explodeBack" | "explodeOn", title: string, short: string): CommandDef => {
    const k = key(action);
    return { id: `view.${action}`, action, title, short, where: "3D view", kind: "view", words: ["explode", "exploded", "steps"], ...(k ? { key: k } : {}), ...(action === "exploded" ? { strip: ["niulang.assembly"] } : {}),
      disabled: () => (action === "exploded" ? false : M.st.explode?.on ? false : "Shift+E shows the exploded view first"), ...(action === "exploded" ? { active: () => !!M.st.explode?.on } : {}), run: () => explodeKey(S(), action) };
  };
  // A's situations (niulang.feature, niulang.sketch) are listed too, so the keys show there once both are in.
  return [
    cmd("rib", ["niulang.sketch"], "Rib / web from an open sketch line, grown to the body", ["web", "stiffener", "gusset"]),
    cmd("thicken", ["niulang.picked", "niulang.surface"], "Thicken the picked faces into a layer (out joins, in cuts) or a loose surface into a solid; or offset either as a new surface", ["offset", "layer", "solid"]),
    cmd("faceFillet", ["niulang.picked"], "Round between the two picked faces (face-to-face fillet)", ["fillet", "round", "blend"]),
    cmd("curvePattern", ["niulang.feature"], "Pattern the selected feature along a curve (a path sketch)", ["array", "path", "along"]),
    cmd("tablePattern", ["niulang.feature"], "Pattern the selected feature at listed offsets", ["array", "table", "positions"]),
    ex("exploded", "Exploded view shown / hidden", "Exploded"),
    ex("explodeBack", "Exploded view: one step back", "Step back"),
    ex("explodeOn", "Exploded view: one step on", "Step on"),
  ];
}



/** The open form, between the view and the strip (as the fillet tool's row). */
export function MoreForm() {
  const s = useNiulang();
  const t = useMoreForms();
  const go = useFeatureCall();
  const sRef = useRef(s);
  sRef.current = s;
  // Another item opened: the form closes and the exploded view is off.
  useEffect(() => { M.put({ form: undefined, explode: undefined }); cancelAnimationFrame(anim); }, [s.model?.id]);
  // Drawn again while exploded (a change saved, here or by anyone): the bodies came in at their assembled places, so
  // they go back to the step the strip says (batch 43).
  useEffect(() => {
    const e = M.st.explode;
    if (!e?.on || e.assembly !== sRef.current.model?.id) return;
    showExplode(sRef.current, sRef.current.model.exploded?.[0] ?? e.view, e.step, e.step);
  }, [s.loaded]);
  const f = t.form;
  if (!f || !s.model) return null;
  const apply = () => {
    const form = M.st.form;
    if (!form) return;
    const d = moreDraftOf(form);
    if (typeof d === "string") return s.setError(d);
    const item = s.model!.id;
    void go(`Adding a ${MORE_WORDS[form.kind].toLowerCase()}…`, async () => {
      const a = await s.call("feature.add", { item, body: form.body, feature: d });
      M.put({ form: undefined });
      if (FACE_KINDS.includes(form.kind)) s.setPicked(undefined);
      s.setFeature(a.changed[0]);
      return a;
    });
  };
  const pickSketch = (k: string, label: string) => (
    <select className="field-input" aria-label={label} value={f.v[k] ?? ""} onChange={(e) => M.setV({ [k]: e.target.value })}>
      <option value="">{label}…</option>
      {t.sketches.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
    </select>
  );
  const feature = Object.values(s.trees).flatMap((x) => x.features).find((x) => x.feature.id === f.feature)?.feature;
  const faceWords = f.faces?.map((r) => s.refs.find((x) => x.ref.id === r)?.ref.name ?? r).join(" and ");
  return (
    <FormRow store={M} testid="more-form" kind={f.kind} label={`${MORE_WORDS[f.kind]}: its values`} onApply={apply} onCancel={cancelMoreForm}>
      <span className="nl-small"><b>{MORE_WORDS[f.kind]}</b>{f.surface ? ` ${openSurfaces(s).find((x) => x.id === f.surface)?.title ?? f.surface}` : FACE_KINDS.includes(f.kind) ? ` ${faceWords}` : FEATURE_KINDS.includes(f.kind) ? ` ${feature?.title ?? ""}` : ""}:</span>
      {f.kind === "rib" && <>{pickSketch("sketch", "Sketch with the open line")}{numBox("thickness", "Thickness (mm)", "mm thick")}<Chips k="side" opts={[["both", "Both sides"], ["first", "One side"], ["second", "Other side"]]} /><Toggle k="flip" words="Flip" /></>}
      {f.kind === "thicken" && <>{numBox("thickness", "Thickness (mm)", "mm")}<Chips k="side" opts={f.surface || f.v.result === "surface" ? [["out", "Out"], ["in", "In"], ...(f.surface && f.v.result !== "surface" ? [["both", "Both ways"] as [string, string]] : [])] : [["out", "Out (join)"], ["in", "In (cut)"]]} /><Chips k="result" opts={[["solid", "Solid"], ["surface", "Offset surface"]]} /></>}
      {f.kind === "faceFillet" && numBox("radius", "Radius (mm)", "mm radius")}
      {f.kind === "curvePattern" && <>{pickSketch("path", "Path sketch")}<input className="field-input nl-num" type="number" step="1" min={2} value={f.v.count ?? ""} aria-label="Count" onChange={(e) => M.setV({ count: e.target.value })} /> ×<Toggle k="align" words="Turn with the path" /></>}
      {f.kind === "tablePattern" && <><input className="field-input" style={{ minWidth: 220 }} value={f.v.rows ?? ""} aria-label="Offsets x y z mm, rows split by ;" placeholder="20 0 0; 40 10 0" onChange={(e) => M.setV({ rows: e.target.value })} /><span className="nl-small">x y z mm per copy, rows split by ;</span></>}
      <button type="button" className="primary" onClick={apply}>{MORE_WORDS[f.kind]} <kbd>Enter</kbd></button>
    </FormRow>
  );
}


// ══ Surface: batch 21 item F (Niulang D0182): surface, fill, trim, knit; batch 22 item K (D0206): boundary, G1, by a solid ══

export type SurfaceKind = "surface" | "fill" | "trim" | "knit";
export const SURFACE_FORM_OF: Partial<Record<NiulangAction, SurfaceKind>> = { surface: "surface", fillSurface: "fill", trimSurface: "trim", knit: "knit" };
export const SURFACE_WORDS: Record<SurfaceKind, string> = { surface: "Surface", fill: "Fill", trim: "Trim", knit: "Knit" };

interface SurfaceFormV { kind: SurfaceKind; v: Vals; body: string; surface?: string; at?: V3 }
interface SurfState { form?: SurfaceFormV; sketches: SketchSummary[] }


/** Esc: the open form leaves. True when there was one. */
export function cancelSurfaceForm(): boolean {
  if (!SF.st.form) return false;
  SF.put({ form: undefined });
  return true;
}

/** The open surfaces of the part's bodies (their last build): body, the id the sheet is kept under, its title. */
export function openSurfaces(s: S): { body: string; id: string; title: string; faces: number }[] {
  return Object.values(s.trees).flatMap((t) => (t.tree.result?.surfaces ?? []).map((x) => ({ body: t.body.id, id: x.feature, faces: x.faces, title: t.features.find((f) => f.feature.id === x.feature)?.feature.title ?? x.feature })));
}

/** The open surface a ref is on (`ref-<surface>-…`), if any. */
const surfaceOfRef = (s: S, ref: string | undefined) => (ref ? openSurfaces(s).find((x) => ref.startsWith(`ref-${x.id}-`)) : undefined);

/** The surface picked in 3D (every picked face on one open surface), or the surface feature selected in Items. */
export function pickedSurface(s: S): { body: string; id: string; title: string } | undefined {
  const p = s.picked, vw = s.viewer.current;
  if (p?.faces.length && vw) {
    const on = p.faces.map((f) => surfaceOfRef(s, vw.refOfFace(p.body, f)?.id));
    if (on[0] && on.every((x) => x?.id === on[0]!.id)) return on[0];
    return undefined;
  }
  return s.feature ? openSurfaces(s).find((x) => x.id === s.feature) : undefined;
}

/** Why a form can't open now, in words (the strip greys it with this), or false. */
export function surfaceBlocked(s: S, kind: SurfaceKind, sketch?: string): string | false {
  if (s.model?.kind !== "item") return s.model ? "Open the part (surfaces are made in the part)" : "Open a part first";
  if (kind === "surface") return sketch && sketch === sketchOf(s) ? false : "Click a sketch in the Workspace first (open lines are fine)";
  if (!openSurfaces(s).length) return "No open surfaces in this part (Q makes one from a sketch)";
  if (kind === "trim") {
    const p = pickedSurface(s);
    if (!p || !s.picked?.faces.length) return "Click the piece of a surface to keep in 3D first";
  }
  return false;
}

/** Open a form (a key, the strip). The same one again closes it. `sketch`: the sketch selected in Items. */
export function startSurfaceForm(s: S, kind: SurfaceKind, sketch?: string): void {
  if (SF.st.form?.kind === kind) return void SF.put({ form: undefined });
  const why = surfaceBlocked(s, kind, sketch);
  if (why) return s.setError(why);
  s.setError(undefined);
  const open = openSurfaces(s);
  const p = pickedSurface(s);
  const body = p?.body ?? open[0]?.body ?? Object.values(s.trees)[0]?.body.id ?? "";
  const at = s.picked?.faces.length ? s.viewer.current?.lastFacePoint : undefined;
  const mine = open.filter((x) => x.body === body);
  const v: Vals = {};
  // Trim by: another surface of the body, else the body's own solid (Niulang D0205): `solid:<body>`.
  if (kind === "surface") Object.assign(v, { sketch: sketch ?? "", how: "extrude", length: "10", axis: "v", angle: "360", other: "" });
  if (kind === "fill") Object.assign(v, { surfaces: p?.id ?? (mine.length === 1 ? mine[0]!.id : ""), sketches: "", shape: "fill", continuity: "C0" });
  if (kind === "trim") Object.assign(v, { by: mine.find((x) => x.id !== p?.id)?.id ?? `solid:${body}`, remove: "", by_mm: "5", all: "" });
  if (kind === "knit") Object.assign(v, { surfaces: mine.map((x) => x.id).join(","), solid: "on", cut: "" });
  SF.put({ form: { kind, v, body, ...(p ? { surface: p.id } : {}), ...(at ? { at: at as V3 } : {}) } });
  window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "view" }));
  if ((kind === "surface" || kind === "fill") && s.model) void s.call("sketch.list", { item: s.model.id }).then((r) => SF.put({ sketches: r }), () => undefined);
  focusFirst("[data-testid=surface-form] input[type=number]");
}


/** The form's values as `niulang.feature.add` takes them, or why not (in words). */
export function surfaceDraftOf(f: SurfaceFormV): FeatureDraft | string {
  const v = f.v;
  switch (f.kind) {
    case "surface": {
      if (!v.sketch) return "Choose the sketch";
      if (v.how === "revolve") {
        const a = num(v.angle);
        if (!(a > 0 && a <= 360)) return "Give an angle above 0°, up to 360°";
        return { feature: "surface-revolve", sketch: v.sketch, axis: { sketchAxis: v.axis === "h" ? "h" : "v" }, angle: a };
      }
      if (v.how === "ruled") {
        if (!v.other) return "Choose the other sketch to rule to";
        return { feature: "ruled", curves: [{ sketch: v.sketch }, { sketch: v.other }] };
      }
      if (v.how === "boundary") return { feature: "boundary", curves: [{ sketch: v.sketch }], style: "coons" }; // its 3 or 4 edges (D0203)
      const l = num(v.length);
      if (!(l > 0)) return "Give a length above 0 mm";
      return { feature: "surface-extrude", sketch: v.sketch, length: l };
    }
    case "fill": {
      const boundary = v.shape === "coons" || v.shape === "stretched" || v.shape === "curved";
      const cont: "G1" | "G2" | undefined = !boundary && (v.continuity === "G1" || v.continuity === "G2") ? v.continuity : undefined;
      const edges: CurveDraft[] = [...list(v.surfaces).map((x) => ({ surface: x, ...(f.at && x === f.surface ? { near: f.at } : {}), ...(cont ? { continuity: cont } : {}) })), ...list(v.sketches).map((x) => ({ sketch: x }))];
      if (!edges.length) return "Choose the surfaces (their open edges) or sketches that bound the fill";
      if (boundary) return { feature: "boundary", curves: edges, style: v.shape as "coons" | "stretched" | "curved" };
      return { feature: "fill", edges };
    }
    case "trim":
      if (!f.surface || !f.at) return "Click the piece of a surface to keep in 3D first";
      if (!v.by) return "Choose the surface or body to trim by";
      if (v.by === "extend") {
        const mm = num(v.by_mm); // larger instead (Niulang 0241)
        if (!(mm > 0)) return "Give how far to extend, above 0 mm";
        return { feature: "trim", surface: f.surface, extend: mm, ...(v.all ? {} : { at: f.at }) };
      }
      if (v.by.startsWith("solid:")) return { feature: "trim", surface: f.surface, byBody: v.by.slice(6), at: f.at, ...(v.remove ? { remove: true } : {}) };
      return { feature: "trim", surface: f.surface, by: v.by, at: f.at, ...(v.remove ? { remove: true } : {}) };
    case "knit": {
      const ss = list(v.surfaces);
      if (!ss.length) return "Choose the surfaces to knit";
      return { feature: "knit", surfaces: ss, ...(v.solid ? {} : { solid: false }), ...(v.cut ? { operation: "cut" } : {}) };
    }
  }
}

/** The strip's entries and the hotkey index's. `sketch()`: the sketch selected in Items (feature-tools.tsx keeps it). */
export function surfaceCommands(S: () => S, key: (a: NiulangAction) => string | undefined, sketch: () => string | undefined): CommandDef[] {
  const cmd = (kind: SurfaceKind, action: NiulangAction, strip: string[], title: string, words: string[]): CommandDef => {
    const k = key(action);
    return { id: `view.${action}`, action, title, short: SURFACE_WORDS[kind], where: "3D view", kind: "build", words, ...(k ? { key: k } : {}), strip, disabled: () => surfaceBlocked(S(), kind, sketch()), active: () => SF.st.form?.kind === kind, run: () => startSurfaceForm(S(), kind, sketch()) };
  };
  return [
    cmd("surface", "surface", ["niulang.sketch"], "Surface from the selected sketch: extrude, revolve, ruled to another sketch, or a boundary on its 3 or 4 edges (no caps)", ["surface", "sheet", "extrude", "revolve", "ruled", "boundary", "coons"]),
    cmd("fill", "fillSurface", ["niulang.surface"], "Fill: a surface bounded by open edges (the loop nearest the click) or sketches; tangent to the surface (G1) or a Coons boundary", ["fill", "boundary", "patch", "cap", "coons", "tangent", "g1", "blend"]),
    cmd("trim", "trimSurface", ["niulang.surface"], "Trim the clicked surface by another, or by a body's solid: keep (or remove) the clicked piece; or extend it past an open edge", ["trim", "cut", "split", "solid", "extend", "larger"]),
    cmd("knit", "knit", ["niulang.surface"], "Knit the open surfaces into a solid (sew), joined to the body or cut from it", ["knit", "sew", "solid", "close"]),
  ];
}


/** Several choices on or off, kept as a comma list in `k`. */

/** The open form, between the view and the strip (as the fillet tool's row). */
export function SurfaceForm() {
  const s = useNiulang();
  const t = useSurfaceForms();
  const go = useFeatureCall();
  const sRef = useRef(s);
  sRef.current = s;
  useEffect(() => { SF.put({ form: undefined }); }, [s.model?.id]);
  const f = t.form;
  if (!f || !s.model) return null;
  const apply = () => {
    const form = SF.st.form;
    if (!form) return;
    const d = surfaceDraftOf(form);
    if (typeof d === "string") return s.setError(d);
    const item = s.model!.id;
    void go(`Adding a ${SURFACE_WORDS[form.kind].toLowerCase()}…`, async () => {
      const a = await s.call("feature.add", { item, body: form.body, feature: d });
      SF.put({ form: undefined });
      if (form.kind !== "surface") s.setPicked(undefined);
      s.setFeature(a.changed[0]);
      return a;
    });
  };
  const mine = openSurfaces(s).filter((x) => x.body === f.body);
  const title = (id: string | undefined) => mine.find((x) => x.id === id)?.title ?? t.sketches.find((x) => x.id === id)?.title ?? id ?? "";
  return (
    <FormRow store={SF} testid="surface-form" kind={f.kind} label={`${SURFACE_WORDS[f.kind]}: its values`} onApply={apply} onCancel={cancelSurfaceForm}>
      <span className="nl-small"><b>{SURFACE_WORDS[f.kind]}</b> {f.kind === "surface" ? title(f.v.sketch) : f.kind === "trim" ? title(f.surface) : ""}:</span>
      {f.kind === "surface" && <>
        <Chips k="how" opts={[["extrude", "Extrude"], ["revolve", "Revolve"], ["ruled", "Ruled to"], ["boundary", "Boundary"]]} />
        {f.v.how === "extrude" && numBox("length", "Length (mm)", "mm")}
        {f.v.how === "revolve" && <><span className="nl-small">about</span><Chips k="axis" opts={[["v", "Sketch V axis"], ["h", "Sketch H axis"]]} />{numBox("angle", "Angle (°)", "°")}</>}
        {f.v.how === "ruled" && <select className="field-input" aria-label="Other sketch" value={f.v.other ?? ""} onChange={(e) => SF.setV({ other: e.target.value })}>
          <option value="">Other sketch…</option>
          {t.sketches.filter((x) => x.id !== f.v.sketch).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
        </select>}
      </>}
      {f.kind === "fill" && <>
        <span className="nl-small">open edges of</span><Many k="surfaces" label="Surfaces whose open edges bound it" opts={mine.map((x) => [x.id, x.title])} />
        {t.sketches.length > 0 && <><span className="nl-small">sketches</span><Many k="sketches" label="Sketches that bound it" opts={t.sketches.map((x) => [x.id, x.title])} /></>}
        <Chips k="shape" opts={[["fill", "Fill"], ["coons", "Coons"], ["stretched", "Stretched"], ["curved", "Curved"]]} />
        {f.v.shape === "fill" && <Chips k="continuity" opts={[["C0", "Touching"], ["G1", "Tangent G1"], ["G2", "Curvature G2"]]} />}
      </>}
      {f.kind === "trim" && <>
        <span className="nl-small">by</span>
        <select className="field-input" aria-label="Surface to trim by" value={f.v.by ?? ""} onChange={(e) => SF.setV({ by: e.target.value })}>
          {mine.filter((x) => x.id !== f.surface).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
          <option value="extend">Nothing: extend it</option>
          {Object.values(s.trees).map((x) => <option key={`solid:${x.body.id}`} value={`solid:${x.body.id}`}>{x.body.id === f.body ? "This body's solid" : `Solid of ${x.body.title ?? x.body.id}`}</option>)}
        </select>
        {f.v.by === "extend" ? <>{numBox("by_mm", "Extend by (mm)", "mm")}<Chips k="all" opts={[["", "Edge nearest the click"], ["on", "All open edges"]]} /></>
          : <Chips k="remove" opts={[["", "Keep the clicked piece"], ["on", "Remove it"]]} />}
      </>}
      {f.kind === "knit" && <>
        <Many k="surfaces" label="Surfaces to knit" opts={mine.map((x) => [x.id, x.title])} />
        <Toggle k="solid" words="Solid" />{f.v.solid && <Toggle k="cut" words="Cut from the body" />}
      </>}
      <button type="button" className="primary" onClick={apply}>{SURFACE_WORDS[f.kind]} <kbd>Enter</kbd></button>
    </FormRow>
  );
}


// ══ Sheet: batch 21 item G (Niulang D0184–D0188): base flange, edge flange, flat pattern; batch 22 item L (D0207–D0211):
// bend types and mitres on the edge flange, hems, jogs ══

export type SheetKind = "baseFlange" | "edgeFlange" | "hem" | "jog";
export const SHEET_FORM_OF: Partial<Record<NiulangAction, SheetKind>> = { baseFlange: "baseFlange", edgeFlange: "edgeFlange", hem: "hem", jog: "jog" };
export const SHEET_WORDS: Record<SheetKind | "flatPattern", string> = { baseFlange: "Base flange", edgeFlange: "Edge flange", hem: "Hem", jog: "Jog", flatPattern: "Flat pattern" };
/** The kinds that go on a picked edge of the sheet. */
const ON_EDGE: readonly SheetKind[] = ["edgeFlange", "hem", "jog"];

interface SheetFormV { kind: SheetKind; v: Vals; body?: string; faces?: string[]; newBody?: boolean }
interface SheetState { form?: SheetFormV; sketches: SketchSummary[]; flat?: SheetFlatAnswer }

/** Whether the sheet-metal add-on is on (App.tsx sets it from the session's add-ons, Niulang D0188). */
let addonOn = false;
/** Is the sheet-metal add-on on (Add a cell's Sheet-metal part, batch 26 d14)? */
export const sheetAddonOn = (): boolean => addonOn;
export function setSheetAddon(on: boolean): void {
  if (on === addonOn) return;
  addonOn = on;
  SH.put(on ? {} : { form: undefined, flat: undefined }); // the strip reads `addonOn`: tell it
}

/** Esc: the open form (or the flat pattern shown) leaves. True when there was one. */
export function cancelSheetForm(): boolean {
  if (SH.st.form) return SH.put({ form: undefined }), true;
  if (SH.st.flat) return SH.put({ flat: undefined }), true;
  return false;
}

/** The open part's sheet body (one that starts with a base flange), if any. */
export function sheetBody(s: S): string | undefined {
  const sheets = Object.values(s.trees).filter((t) => t.features.some((f) => f.feature.feature === "base-flange" && !f.feature.deleted));
  // Several sheet bodies: the one of the feature selected in Items, or of the picked face, else the first.
  const of = (id: string | undefined) => (id ? sheets.find((t) => t.body.id === id) : undefined);
  const sel = sheets.find((t) => t.features.some((f) => f.feature.id === s.feature));
  const picked = s.picked ? of(s.viewer.current?.bodySpec(s.picked.body)?.view.body.id) : undefined;
  return (sel ?? picked ?? sheets[0])?.body.id;
}

/** Why it can't start now, in words (the strip greys it with this), or false. */
export function sheetBlocked(s: S, kind: SheetKind | "flatPattern"): string | false {
  if (!addonOn) return "Sheet metal is an add-on that is off: turn it on in Settings → Add-ons";
  if (s.model?.kind !== "item") return s.model ? "Open the part (sheet metal is made in the part)" : "Open a part first";
  if (kind === "baseFlange") return false;
  if (!sheetBody(s)) return "This part isn't sheet metal: start it with a base flange (Shift+N)";
  if (ON_EDGE.includes(kind as SheetKind) && !s.picked?.faces.length) return "Click the thin face along a straight edge of the sheet first";
  return false;
}

/** Open a form (a key, the strip). The same one again closes it. */
export function startSheetForm(s: S, kind: SheetKind): void {
  if (SH.st.form?.kind === kind) return void SH.put({ form: undefined });
  const why = sheetBlocked(s, kind);
  if (why) return s.setError(why);
  s.setError(undefined);
  if (ON_EDGE.includes(kind)) {
    const p = s.picked!, vw = s.viewer.current;
    const spec = vw?.bodySpec(p.body);
    if (!vw || !spec) return s.setError("That face's body isn't shown");
    const refs = p.faces.map((f) => vw.refOfFace(p.body, f));
    if (refs.some((r) => !r)) return s.setError("That face has no name: pick the thin face along an edge of the sheet (a plate's side, a flange's tip)");
    const start: Record<string, Vals> = {
      edgeFlange: { length: "20", angle: "90", dir: "up", spec: "outer", radius: "", gap1: "0", gap2: "0", relief: "rect", bend: "outside", mitre: "on" },
      // FreeCAD SheetMetal's Hem defaults (width 10 with its bend, opening 1), D0210.
      hem: { hemType: "flat", width: "10", opening: "1", dir: "up", gap1: "0", gap2: "0", relief: "rect" },
      jog: { offset: "5", length: "10", angle: "90", dir: "up", radius: "", gap1: "0", gap2: "0", relief: "rect" },
    };
    SH.put({ flat: undefined, form: { kind, body: spec.view.body.id, faces: [...new Set(refs.map((r) => r!.id))], v: { ...start[kind]! } } });
  } else {
    SH.put({ flat: undefined, form: { kind, ...(Object.keys(s.trees).length ? { newBody: true } : {}), v: { sketch: "", thickness: "1", radius: "1", kFactor: "0.4", length: "100", flip: "" } } });
    if (s.model) void s.call("sketch.list", { item: s.model.id }).then((r) => SH.put({ sketches: r }), () => undefined);
  }
  focusFirst("[data-testid=sheet-form] input");
}


/** The form's values as `niulang.feature.add` takes them (one per picked face for edge flanges), or why not. */
export function sheetDraftsOf(f: SheetFormV): FeatureDraft[] | string {
  const v = f.v;
  if (f.kind === "baseFlange") {
    const t = num(v.thickness), r = num(v.radius), k = num(v.kFactor), l = num(v.length);
    if (!v.sketch) return "Choose the sketch: closed makes a plate, open lines make walls with bends";
    if (!(t > 0)) return "Give a thickness above 0 mm";
    if (!(r >= 0)) return "Give a bend radius of 0 mm or more";
    if (!(k >= 0 && k <= 1)) return "Give a K-factor between 0 and 1 (0.4 suits most sheet)";
    if (!(l > 0)) return "Give a wall length above 0 mm (used for an open sketch)";
    return [{ feature: "base-flange", sketch: v.sketch, thickness: t, radius: r, kFactor: k, length: l, ...(v.flip ? { flip: true } : {}) }];
  }
  const g1 = num(v.gap1 || "0"), g2 = num(v.gap2 || "0");
  if (!(g1 >= 0 && g2 >= 0)) return "Gaps can't be negative";
  const edgeBits = { ...(g1 ? { gap1: g1 } : {}), ...(g2 ? { gap2: g2 } : {}), relief: (v.relief as "rect") || "rect", up: v.dir !== "down" };
  if (f.kind === "hem") {
    const w = num(v.width), o = num(v.opening || "0");
    if (!(w > 0)) return "Give the hem's width above 0 mm (with its bend)";
    if (v.hemType === "open" && !(o > 0)) return "Give an open hem's opening above 0 mm";
    return f.faces!.map((edge): FeatureDraft => ({ feature: "hem", edge, hemType: v.hemType === "open" ? "open" : "flat", width: w, ...(v.hemType === "open" ? { opening: o } : {}), ...edgeBits }));
  }
  if (f.kind === "jog") {
    const off = num(v.offset), l = num(v.length), a = num(v.angle);
    const rj = v.radius?.trim() ? num(v.radius) : undefined;
    if (!(off > 0)) return "Give the jog's offset above 0 mm (how far the sheet steps, face to face)";
    if (!(l > 0)) return "Give the stepped part's length above 0 mm";
    if (!(a > 0 && a < 180)) return "Give an angle between 0° and 180° (90° steps straight up)";
    if (rj !== undefined && !(rj >= 0)) return "Give a bend radius of 0 mm or more (empty: the sheet's)";
    return f.faces!.map((edge): FeatureDraft => ({ feature: "jog", edge, offset: off, length: l, angle: a, ...(rj !== undefined ? { radius: rj } : {}), ...edgeBits }));
  }
  const len = num(v.length), ang = num(v.angle);
  const r = v.radius?.trim() ? num(v.radius) : undefined;
  if (!(len > 0)) return "Give the flange's length above 0 mm";
  if (!(ang > 0 && ang < 180)) return "Give an angle between 0° and 180° (90° stands straight up)";
  if (r !== undefined && !(r >= 0)) return "Give a bend radius of 0 mm or more (empty: the sheet's)";
  const bendType = (["inside", "thickness-outside"].includes(v.bend ?? "") ? v.bend : "outside") as "outside";
  return f.faces!.map((edge): FeatureDraft => ({ feature: "edge-flange", edge, length: len, angle: ang, lengthSpec: (v.spec as "outer") || "outer", ...(r !== undefined ? { radius: r } : {}), ...edgeBits, ...(bendType !== "outside" ? { bendType } : {}), ...(v.mitre ? {} : { mitre: false }) }));
}

/** Shift+X: the flat pattern, unfolded and written; shown under the view (the same key or Esc hides it). */
export function flatKey(s: S): void {
  if (SH.st.flat) return void SH.put({ flat: undefined });
  const why = sheetBlocked(s, "flatPattern");
  if (why) return s.setError(why);
  const item = s.model!.id, body = sheetBody(s);
  SH.put({ form: undefined });
  void s.run("Unfolding…", async () => {
    const r = await s.call("sheet.flat", { item, ...(body ? { body } : {}) });
    SH.put({ flat: r });
    return r;
  });
}

/** The strip's entries and the hotkey index's (tools.tsx adds them to the view's commands). */
export function sheetCommands(S: () => S, key: (a: NiulangAction) => string | undefined): CommandDef[] {
  const isSheet = () => addonOn && !!(S().model?.kind === "item" && sheetBody(S()));
  const cmd = (kind: SheetKind, strip: () => string[], title: string, words: string[]): CommandDef => {
    const k = key(kind);
    return { id: `view.${kind}`, action: kind, title, short: SHEET_WORDS[kind], where: "3D view", kind: "build", words, ...(k ? { key: k } : {}), get strip() { return strip(); }, disabled: () => sheetBlocked(S(), kind), active: () => SH.st.form?.kind === kind, run: () => startSheetForm(S(), kind) };
  };
  const k = key("flatPattern");
  return [
    cmd("baseFlange", () => (addonOn ? ["niulang.sketch"] : []), "Base flange: sheet metal from a sketch (closed: a plate; open lines: walls with bends)", ["sheet", "metal", "plate", "bend"]),
    cmd("edgeFlange", () => (isSheet() ? ["niulang.picked"] : []), "Edge flange: bend a wall up from the picked edge of the sheet (bend type, mitred corners)", ["sheet", "metal", "flange", "wall", "bend", "mitre", "miter"]),
    cmd("hem", () => (isSheet() ? ["niulang.picked"] : []), "Hem: fold the picked edge of the sheet back on itself (flat or open)", ["sheet", "metal", "hem", "fold", "edge"]),
    cmd("jog", () => (isSheet() ? ["niulang.picked"] : []), "Jog: step the sheet at the picked edge with two opposite bends (offset, then length)", ["sheet", "metal", "jog", "step", "offset", "z-bend", "joggle"]),
    { id: "view.flatPattern", action: "flatPattern", title: "Flat pattern: unfold the sheet metal part, write its DXF", short: SHEET_WORDS.flatPattern, where: "3D view", words: ["sheet", "metal", "unfold", "flatten", "dxf", "laser"], ...(k ? { key: k } : {}),
      get strip() { return isSheet() ? ["niulang.feature"] : []; }, disabled: () => sheetBlocked(S(), "flatPattern"), active: () => !!SH.st.flat, run: () => flatKey(S()) },
  ];
}



/** The open form, or the flat pattern shown, between the view and the strip (as the other tool rows). */
export function SheetForm() {
  const s = useNiulang();
  const t = useSheetForms();
  const go = useFeatureCall();
  // Another item opened: the form and the flat pattern close.
  useEffect(() => SH.put({ form: undefined, flat: undefined }), [s.model?.id]);
  const f = t.form;
  if (!s.model) return null;
  if (!f && t.flat) {
    const x = t.flat;
    return (
      <div className="nl-tool-row" data-testid="sheet-flat" role="group" aria-label="Flat pattern" onKeyDownCapture={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelSheetForm(); } }}>
        <span className="nl-small"><b>Flat pattern</b>{Object.keys(s.trees).length > 1 ? ` of ${s.trees[x.body]?.body.title ?? x.body}` : ""} {+x.size[0].toFixed(2)} × {+x.size[1].toFixed(2)} mm, {x.bends.length} bend{x.bends.length === 1 ? "" : "s"}{x.file ? `, ${x.file}` : ""}</span>
        <span style={{ display: "inline-block", width: 160, height: 60, color: "var(--fg, currentColor)" }} data-testid="sheet-flat-svg" dangerouslySetInnerHTML={{ __html: x.svg.replace(/width="[^"]*mm" height="[^"]*mm"/, 'width="160" height="60" preserveAspectRatio="xMidYMid meet"') }} />
        {x.outside.length ? <span className="nl-small">{x.cutouts ? `Cut-outs in it: ${x.outside.join(", ")}` : `Not in it: ${x.outside.join(", ")}`}</span> : null}
        {x.file && <a className="mini" href={kbAddress(`/kb-file/${x.file.split("/").map(encodeURIComponent).join("/")}`)} download={x.file.split("/").pop()}>DXF</a>}
      </div>
    );
  }
  if (!f) return null;
  const apply = () => {
    const form = SH.st.form;
    if (!form) return;
    const ds = sheetDraftsOf(form);
    if (typeof ds === "string") return s.setError(ds);
    const item = s.model!.id;
    void go(`Adding ${ds.length > 1 ? `${ds.length} ${SHEET_WORDS[form.kind].toLowerCase()}s` : `a ${SHEET_WORDS[form.kind].toLowerCase()}`}…`, async () => {
      let a: BodyAnswer | undefined;
      for (const d of ds) a = await s.call("feature.add", { item, ...(form.body ? { body: form.body } : form.newBody ? { newBody: true } : {}), feature: d });
      if (!a) throw new Error("nothing to add");
      SH.put({ form: undefined });
      if (ON_EDGE.includes(form.kind)) s.setPicked(undefined);
      s.setFeature(a.changed[0]);
      return a;
    });
  };
  const faceWords = f.faces?.map((r) => s.refs.find((x) => x.ref.id === r)?.ref.name ?? r).join(", ");
  return (
    <FormRow store={SH} testid="sheet-form" kind={f.kind} label={`${SHEET_WORDS[f.kind]}: its values`} onApply={apply} onCancel={cancelSheetForm}>
      <span className="nl-small"><b>{SHEET_WORDS[f.kind]}</b>{ON_EDGE.includes(f.kind) ? ` on ${faceWords}` : ""}:</span>
      {f.kind === "baseFlange" && <>
        <select className="field-input" aria-label="Sketch" value={f.v.sketch ?? ""} onChange={(e) => SH.setV({ sketch: e.target.value })}>
          <option value="">Sketch…</option>
          {t.sketches.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
        </select>
        {numBox("thickness", "Thickness (mm)", "mm thick")}{numBox("radius", "Bend radius (mm)", "mm bends")}{numBox("kFactor", "K-factor", "K")}{numBox("length", "Wall length (mm, open sketch)", "mm walls")}<Toggle k="flip" words="Flip" />
      </>}
      {f.kind === "edgeFlange" && <>
        {numBox("length", "Length (mm)", "mm")}<Chips k="spec" opts={[["outer", "Outside"], ["inner", "Inside"], ["leg", "Straight part"]]} />
        {numBox("angle", "Angle (°)", "°")}<Chips k="dir" opts={[["up", "Up"], ["down", "Down"]]} />
        {numBox("radius", "Bend radius (mm, empty: the sheet's)", "mm R", "sheet's")}
        {numBox("gap1", "Gap at the start (mm)", "")}{numBox("gap2", "Gap at the end (mm)", "mm gaps")}
        <Chips k="relief" opts={[["rect", "Square relief"], ["round", "Round"], ["none", "None"]]} />
        <Chips k="bend" opts={[["outside", "Bend outside"], ["inside", "Inside"], ["thickness-outside", "Thickness outside"]]} />
        <Toggle k="mitre" words="Mitre corners" />
      </>}
      {f.kind === "hem" && <>
        <Chips k="hemType" opts={[["flat", "Flat"], ["open", "Open"]]} />
        {numBox("width", "Width with its bend (mm)", "mm wide")}
        {f.v.hemType === "open" && numBox("opening", "Opening (mm)", "mm open")}
        <Chips k="dir" opts={[["up", "Over the back"], ["down", "Over the front"]]} />
        {numBox("gap1", "Gap at the start (mm)", "")}{numBox("gap2", "Gap at the end (mm)", "mm gaps")}
        <Chips k="relief" opts={[["rect", "Square relief"], ["round", "Round"], ["none", "None"]]} />
      </>}
      {f.kind === "jog" && <>
        {numBox("offset", "Offset, face to face (mm)", "mm step")}{numBox("length", "Length after the step (mm)", "mm on")}
        {numBox("angle", "Angle (°)", "°")}<Chips k="dir" opts={[["up", "Up"], ["down", "Down"]]} />
        {numBox("radius", "Bend radius (mm, empty: the sheet's)", "mm R", "sheet's")}
        {numBox("gap1", "Gap at the start (mm)", "")}{numBox("gap2", "Gap at the end (mm)", "mm gaps")}
        <Chips k="relief" opts={[["rect", "Square relief"], ["round", "Round"], ["none", "None"]]} />
      </>}
      <button type="button" className="primary" onClick={apply}>{SHEET_WORDS[f.kind]} <kbd>Enter</kbd></button>
    </FormRow>
  );
}
