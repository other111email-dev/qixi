/**
 * Make exact (batch 43 m2, Niulang 0248): an exact body from a mesh, from the mesh's right-click menu or find a command.
 * One row in the tool's place: how close the exact shape is, with the shape itself drawn in the mesh's place, before
 * anything is kept. Areas that aren't recognised stay as triangles (Niulang 0256): their share is said and they are coloured
 * before it is kept. A mesh that can't be made exact says why, with the areas that weren't recognised coloured on it.
 * Goes through `body.exact` (the agent's niulang_make_exact); `try` keeps nothing.
 */
import { focusFirst } from "./focus-first.ts";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { CommandDef } from "@qixi/workbench";
import type { OcctResult } from "@qixi/step";
import type { ExactAnswer } from "@niulang/core";
import { useFeatureCall } from "./features-panel.tsx";
import { useNiulang } from "./state.tsx";
import type { Highlight } from "@qixi/view3d/viewer";

type S = ReturnType<typeof useNiulang>;
interface Form { item: string; key: string; body: string; title: string; /** The distance as typed, and as last tried. */ within: string; tried?: string; busy: boolean; answer?: ExactAnswer }

let st: { form?: Form } = {};
const subs = new Set<() => void>();
const put = (form: Form | undefined) => { st = form ? { form } : {}; for (const f of subs) f(); };
export const useExactForm = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => st).form;

export const exactNow = () => st.form;
export function cancelExactForm(): boolean {
  if (!st.form) return false;
  put(undefined);
  return true;
}

/** The mesh that would be made exact: the picked face's, else the part's only one; or why there is none. */
function meshOf(s: S, key?: string): { key: string; id: string; title: string } | string {
  if (s.model?.kind !== "item") return s.model ? "Open the part itself first" : "Open a part first";
  const want = key ?? s.picked?.body;
  const meshes = s.bodies.filter((b) => b.view.body.mesh && (!want || b.key === want));
  if (want && !meshes.length) return "This body is exact already";
  if (!meshes.length) return "There is no mesh in this part";
  if (meshes.length > 1) return "Click the mesh first: there are several";
  const b = meshes[0]!;
  return { key: b.key, id: b.view.body.id, title: b.view.body.title };
}

const mm = (x: number | undefined) => (x === undefined ? "?" : x < 0.0005 ? "under 0.001" : String(+x.toPrecision(2)));
/** The row's few words; the whole answer is its tooltip. */
const share = (x: number) => (x < 0.01 ? "under 1 %" : `${Math.round(100 * x)} %`);
/** What isn't recognised, before anything else: the person decides on it. */
const keptShort = (a: ExactAnswer) => (a.kept ? ` ${share(a.kept.share)} of the surface isn't exact: it stays as ${a.kept.triangles} flat triangle${a.kept.triangles === 1 ? "" : "s"}, marked on the part.` : "");
const short = (a: ExactAnswer) => `${a.text.split(". ")[0]}.${keptShort(a)} At most ${mm(a.max)} mm from the mesh, ${mm(a.usual)} mm typically.${a.careful ? ` ${a.careful}` : " Sizes stay as measured."}`;

/** The shape to look at, its kept triangles in the warning colour. */
function shapeOf(a: ExactAnswer): OcctResult {
  const m = a.mesh!, on = new Set(a.keptFaces);
  const part = (faces: { first: number; last: number }[], tone?: "warn") => ({ name: "", attributes: { position: { array: m.position }, ...(m.normal ? { normal: { array: m.normal } } : {}) }, index: { array: faces.length === m.faces.length ? m.index : faces.flatMap((f) => m.index.slice(3 * f.first, 3 * f.last + 3)) }, brep_faces: [], ...(tone ? { tone } : {}) });
  const meshes = on.size ? [part(m.faces.filter((_, i) => !on.has(i))), part(m.faces.filter((_, i) => on.has(i)), "warn")] : [part(m.faces)];
  return { success: true, root: { name: "", meshes: meshes.map((_, i) => i), children: [] }, meshes } as unknown as OcctResult;
}

function attempt(s: S): void {
  const f = st.form;
  if (!f) return;
  const within = f.within.trim();
  if (within && !(Number(within) > 0)) return s.setError("The distance allowed is a length above 0, in mm");
  s.setError(undefined);
  const now: Form = { ...f, tried: within, busy: true };
  delete now.answer;
  put(now);
  s.call("body.exact", { body: f.body, try: true, ...(within ? { within: Number(within) } : {}) }).then(
    (answer) => { if (st.form === now) put({ ...now, busy: false, answer }); },
    (e: Error) => { if (st.form === now) { put(undefined); s.setError(e.message); } },
  );
}

/** From the menu (`key`: the body clicked) or find a command. */
export function startExactForm(s: S, before?: () => void, key?: string): void {
  const b = meshOf(s, key);
  if (typeof b === "string") return s.setError(b);
  before?.();
  put({ item: s.model!.id, key: b.key, body: b.id, title: b.title, within: "", busy: false });
  window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "view" }));
  attempt(s);
  focusFirst("[data-testid=exact-form] input");
}

export function exactCommand(S: () => S, before: () => void): CommandDef {
  return {
    id: "view.makeExact", title: "Make exact: an exact body from this mesh, beside it", short: "Make exact", where: "3D view", kind: "build",
    words: ["mesh", "brep", "b-rep", "solid", "convert", "stl", "step", "reverse"],
    disabled: () => { const b = meshOf(S()); return typeof b === "string" ? b : false; }, active: () => !!st.form, run: () => startExactForm(S(), before),
  };
}

/** The mesh's areas that weren't recognised, for the 3D view. */
export const exactHighlights = (f: Form | undefined): Highlight[] => (f?.answer?.areas ? [{ body: f.key, faces: f.answer.areas.faces, tone: f.answer.ok ? "warn" : "fail" }] : []);

export function ExactForm() {
  const s = useNiulang(), f = useExactForm(), go = useFeatureCall();
  const item = s.model?.id;
  // Another part opened, or this mesh gone: the row closes.
  useEffect(() => { if (st.form && (st.form.item !== item || !s.bodies.some((b) => b.key === st.form!.key))) put(undefined); }, [item, s.bodies]);
  // The exact shape in the mesh's place until it's kept or left.
  const shown = useRef(false);
  useEffect(() => {
    const v = s.viewer.current;
    if (f?.answer?.ok && f.answer.mesh) { v?.setBefore(new Map([[f.key, shapeOf(f.answer)]])); shown.current = true; }
    else if (shown.current) { v?.setBefore(undefined); shown.current = false; }
  }, [f?.answer, f?.key, s.loaded]);
  useEffect(() => () => { if (shown.current) s.viewer.current?.setBefore(undefined); }, []);
  if (!f || !s.model) return null;
  const a = f.answer, changed = f.within.trim() !== (f.tried ?? "");
  const apply = () => {
    if (f.busy) return;
    if (changed || !a?.ok) return attempt(s);
    void go("Making it exact…", async () => {
      const r = await s.call("body.exact", { body: f.body, ...(f.tried ? { within: Number(f.tried) } : {}) });
      put(undefined);
      s.setHidden((h) => (h.includes(f.key) ? h : [...h, f.key])); // the two lie on each other: the mesh's chip shows it again
      return r.made!;
    });
  };
  return (
    <div className="nl-tool-row" data-testid="exact-form" role="group" aria-label={`Make ${f.title} exact`}
      onKeyDownCapture={(e) => {
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); apply(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelExactForm(); }
      }}>
      <span className="nl-small"><b>Make exact</b></span>
      <span className="nl-small" role="status" data-testid="exact-words" title={a?.text}>{f.busy ? "Working it out and measuring it against the mesh…" : a?.ok ? short(a) : a?.text ?? ""}</span>
      <span className="nl-small">at most</span>
      <input className="field-input nl-num" type="text" inputMode="decimal" spellCheck={false} value={f.within} aria-label="The most it may be from the mesh (mm)" placeholder={a?.within ? String(+a.within.toPrecision(2)) : "auto"} title="Left empty: what the mesh's own points and triangles allow" onChange={(e) => { if (st.form) put({ ...st.form, within: e.target.value }); }} />
      <span className="nl-small">mm from the mesh</span>
      {(a?.ok || changed) && <button type="button" className="primary" disabled={f.busy} onClick={apply}>{changed ? "Try" : "Keep"} <kbd>Enter</kbd></button>}
      <button type="button" className="mini" onClick={() => cancelExactForm()}>{a && !a.ok ? "Close" : "Cancel"}</button>
    </div>
  );
}
