/**
 * Tolerances by hand (batch 43 n4, Niulang 0246): with a round face, two parallel flat faces or a feature selected, O
 * opens one row in the tool's place: None, ±, Limits, Fit, with the limits in mm beside it; Enter applies, Esc leaves.
 * With nothing selected the row is the part's general tolerance ("Unless noted"). The selected size shows its tolerance
 * on the 3D view only while it is selected. No window, no button elsewhere (Zhinü D0352); the drawing shows it by itself.
 * Goes through `tolerance.get` / `tolerance.set` (the agent's niulang_tolerance) and `params.set`.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CommandDef } from "@qixi/workbench";
import { deviationsOf, featureRefId, GENERAL_CLASSES, limitWords, parseTolerance, type SizeAnswer, sizeWords, toleranceProblem, type ToleranceValue, type Vec3 } from "@niulang/core";
import { useFeatureCall } from "./features-panel.tsx";
import { useNiulang } from "./state.tsx";

type S = ReturnType<typeof useNiulang>;
type Target = { refs: string[] } | { feature: string };
type Mode = "none" | "plusminus" | "limits" | "fit";
interface Form { target?: Target; sizes: SizeAnswer[]; i: number; mode: Mode; pm: string; upper: string; lower: string; fit: string; /** The general tolerance's row. */ general?: string; error?: string }

let st: { form?: Form } = {};
const subs = new Set<() => void>();
const put = (form: Form | undefined) => { st = form ? { form } : {}; for (const f of subs) f(); };
export const useToleranceForm = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => st).form;
const patch = (p: Partial<Form>) => { if (st.form) put({ ...st.form, error: undefined, ...p }); };

export function cancelToleranceForm(): boolean {
  if (!st.form) return false;
  put(undefined);
  return true;
}

/** What is selected, as `tolerance.get` takes it: the picked faces by their names, else the selected feature. */
function targetOf(s: S): Target | string | undefined {
  const p = s.picked, v = s.viewer.current;
  if (p?.faces.length && v) {
    const refs = p.faces.map((f) => v.refOfFace(p.body, f)?.id);
    if (refs.some((r) => !r)) return "Name the picked face first (Name… on its card): the tolerance is kept by its name";
    return { refs: [...new Set(refs as string[])] };
  }
  return s.feature ? { feature: s.feature } : undefined;
}

/** The row's values from the size's tolerance now. */
function valuesOf(z: SizeAnswer | undefined): Pick<Form, "mode" | "pm" | "upper" | "lower" | "fit"> {
  const none = { mode: "none" as Mode, pm: "", upper: "", lower: "", fit: "" };
  if (!z?.tolerance) return none;
  const t = parseTolerance(z.tolerance.text);
  if (t.type === "fit") return { ...none, mode: "fit", fit: t.class };
  return t.upper === -t.lower ? { ...none, mode: "plusminus", pm: String(t.upper) } : { ...none, mode: "limits", upper: String(t.upper), lower: String(t.lower) };
}

const focusRow = () => requestAnimationFrame(() => requestAnimationFrame(() => { const b = document.querySelector<HTMLElement>("[data-testid=tolerance-form] input") ?? document.querySelector<HTMLElement>("[data-testid=tolerance-form] .chip.on"); b?.focus(); if (b instanceof HTMLInputElement) b.select(); }));

/** O, the strip, the hotkey index. Again: closes. `before`: leaves the other tools' rows. */
export function startToleranceForm(s: S, before?: () => void): void {
  if (cancelToleranceForm()) return;
  if (s.model?.kind !== "item") return s.setError(s.model ? "Open the part: its sizes keep their tolerances" : "Open a part first");
  const item = s.model.id, target = targetOf(s);
  if (typeof target === "string") return s.setError(target);
  s.setError(undefined);
  void s.call("tolerance.get", target ?? { item }).then((r) => {
    if (target && !r.sizes.length) return s.setError("This feature has no size of its own to put a tolerance on: pick a round face, or two flat parallel ones");
    before?.();
    put({ ...(target ? { target } : { general: r.general ?? "" }), sizes: target ? r.sizes : [], i: 0, ...valuesOf(target ? r.sizes[0] : undefined) });
    window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "view" }));
    focusRow();
  }, (e: Error) => s.setError(e.message));
}

export function toleranceCommand(S: () => S, key: string | undefined, before: () => void): CommandDef {
  return {
    id: "view.tolerance", action: "tolerance", title: "Tolerance of the selected size: ±, limits or a fit such as H7 (nothing selected: the part's general tolerance)", short: "Tolerance", where: "3D view", kind: "build",
    words: ["fit", "H7", "iso 286", "limits", "plus minus", "iso 2768"], ...(key ? { key } : {}), strip: ["niulang.picked", "niulang.feature"],
    disabled: () => (S().model?.kind === "item" ? false : "Open a part first"), active: () => !!st.form, run: () => startToleranceForm(S(), before),
  };
}

/** The row's text as `tolerance.set` takes it (null: none), or why not yet. */
function typed(f: Form): { text: string | null; value?: ToleranceValue } | { why: string } {
  const z = f.sizes[f.i]!;
  if (f.mode === "none") return { text: null };
  const signed = (x: string) => (Number(x) >= 0 ? `+${Number(x)}` : String(Number(x)));
  if (f.mode === "fit" ? !f.fit.trim() : f.mode === "plusminus" ? !f.pm.trim() : !f.upper.trim() || !f.lower.trim()) return { why: "" };
  try {
    const text = f.mode === "fit" ? f.fit.trim() : f.mode === "plusminus" ? `±${Number(f.pm)}` : `${signed(f.upper)}/${signed(f.lower)}`;
    const value = parseTolerance(text), bad = toleranceProblem(value, z.nominal, z.side);
    return bad ? { why: bad } : { text, value };
  } catch (e) {
    return { why: (e as Error).message };
  }
}

export function ToleranceForm() {
  const s = useNiulang(), f = useToleranceForm(), go = useFeatureCall();
  const picked = JSON.stringify([s.model?.id, s.picked, s.feature]);
  const was = useRef(picked);
  // Another selection (or part) under the row: it closes.
  useEffect(() => { if (was.current !== picked) { was.current = picked; put(undefined); } }, [picked]);
  if (!f || s.model?.kind !== "item") return null;
  const item = s.model.id;
  const chip = (on: boolean, words: string, run: () => void, off?: string) => <button key={words} type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} disabled={!!off} {...(off ? { title: off } : {})} onClick={run}>{words}</button>;
  const box = (k: "pm" | "upper" | "lower" | "fit", label: string, placeholder = "") => (
    <input className="field-input nl-num" type="text" inputMode={k === "fit" ? "text" : "decimal"} spellCheck={false} value={f[k]} aria-label={label} placeholder={placeholder} onChange={(e) => patch({ [k]: e.target.value })} />
  );
  const row = (name: string, apply: () => void, inside: React.ReactNode) => (
    <div className="nl-tool-row" data-testid="tolerance-form" data-picks role="group" aria-label={name}
      onKeyDownCapture={(e) => {
        if (e.key === "Enter" && !(e.target as HTMLElement).dataset.own) { e.preventDefault(); e.stopPropagation(); apply(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelToleranceForm(); }
      }}>
      {inside}
    </div>
  );

  if (f.general !== undefined) {
    const now = f.general;
    const apply = () => void s.run("Setting the general tolerance…", async () => { await s.call("params.set", { item, generalTolerance: now || null }); put(undefined); });
    return row("The part's general tolerance", apply, <>
      <span className="nl-small"><b>Unless noted</b> {now || "none stated"}:</span>
      <span className="nl-chips">
        {chip(!now, "None", () => patch({ general: "" }))}
        {Object.entries(GENERAL_CLASSES).map(([k, w]) => chip(now === `ISO 2768-${k}`, `${k} ${w}`, () => patch({ general: `ISO 2768-${k}` })))}
      </span>
      <span className="muted nl-small">every size without its own, on the drawing's note</span>
      <button type="button" className="primary" onClick={apply}>Apply <kbd>Enter</kbd></button>
    </>);
  }

  const z = f.sizes[f.i]!, t = typed(f);
  const proposal = Object.values(s.trees).flatMap((x) => x.features).find((x) => x.feature.id === z.feature)?.feature;
  const apply = () => {
    if ("why" in t) return s.setError(t.why || "Type the tolerance first");
    if (t.text === null && !z.tolerance) return void put(undefined);
    void go("Setting the tolerance…", async () => {
      const a = await s.call("tolerance.set", { ...(f.target && "refs" in f.target ? f.target : { feature: z.feature, size: z.key }), tolerance: t.text });
      put(undefined);
      return a;
    });
  };
  const mode = (m: Mode) => { patch({ mode: m }); focusRow(); };
  const limits = !("why" in t) && t.value ? limitWords(t.value, z.nominal) : undefined;
  const decide = (keep: boolean) => { put(undefined); void s.decide(proposal!.body, { feature: z.feature, keep, marks: [z.feature] }); };
  return row(`${z.words}: its tolerance`, apply, <>
    <span className="nl-small"><b>{z.words}</b></span>
    {f.sizes.length > 1 && <span className="nl-chips">{f.sizes.map((x, i) => chip(i === f.i, x.words, () => patch({ i, ...valuesOf(x) })))}</span>}
    <span className="nl-chips">
      {chip(f.mode === "none", "None", () => mode("none"))}
      {chip(f.mode === "plusminus", "±", () => mode("plusminus"))}
      {chip(f.mode === "limits", "Limits", () => mode("limits"))}
      {chip(f.mode === "fit", "Fit", () => mode("fit"), z.side === "step" ? "A fit is for a hole and a shaft (or a slot and a width); this is a depth or a height" : undefined)}
    </span>
    {f.mode === "plusminus" && <>± {box("pm", "Plus or minus (mm)")} mm</>}
    {f.mode === "limits" && <>upper {box("upper", "Upper limit (mm)", "+")} lower {box("lower", "Lower limit (mm)", "−")} mm</>}
    {f.mode === "fit" && box("fit", "Fit (ISO 286 class)", z.side === "shaft" ? "g6" : "H7")}
    <span className="nl-small" data-testid="tolerance-limits" role="status">{limits ?? ("why" in t ? t.why : "")}</span>
    {z.tolerance?.proposed && proposal?.proposal?.fields && <span className="nl-small">
      <span className="ai-tag">AI</span> proposed {z.tolerance.text}{z.tolerance.reason ? `: ${z.tolerance.reason}` : ""}{" "}
      <button type="button" className="mini" data-own="1" onClick={() => decide(true)}>Keep</button> <button type="button" className="mini" data-own="1" onClick={() => decide(false)}>Drop</button>
    </span>}
    <button type="button" className="primary" onClick={apply}>Apply <kbd>Enter</kbd></button>
  </>);
}

/** The selected size with its tolerance, on the 3D view while it is selected (or while its row is open, as typed so far). */
export function ToleranceLabel({ cam }: { cam: number }) {
  const s = useNiulang(), f = useToleranceForm(), v = s.viewer.current;
  const [now, setNow] = useState<{ key: string; size?: SizeAnswer }>();
  const any = Object.values(s.trees).some((t) => t.features.some((x) => x.feature.tolerances));
  const target = s.model?.kind === "item" ? targetOf(s) : undefined;
  const key = any && target && typeof target !== "string" ? JSON.stringify(target) : "";
  useEffect(() => {
    if (!key) return setNow(undefined);
    let live = true;
    // A selection with no size of its own (one flat face, a fillet) has no label: not an error to show.
    void s.call("tolerance.get", JSON.parse(key) as Target).then((r) => { if (live) setNow({ key, ...(r.sizes.find((x) => x.tolerance) ? { size: r.sizes.find((x) => x.tolerance)! } : {}) }); }, () => { if (live) setNow({ key }); });
    return () => { live = false; };
  }, [key, s.trees]);
  void cam;
  const z = f?.sizes[f.i] ?? (now?.key === key ? now?.size : undefined);
  if (!z || !v) return null;
  let text = z.label, limits = z.tolerance?.limits;
  if (f?.sizes.length) {
    const t = typed(f);
    if ("why" in t) { text = sizeWords(z.nominal, z.round); limits = undefined; }
    else if (!t.value) { text = sizeWords(z.nominal, z.round); limits = undefined; }
    else { text = `${sizeWords(z.nominal, z.round)} ${f.mode === "fit" ? f.fit.trim() : t.text}`; const d = deviationsOf(t.value, z.nominal); limits = "why" in d ? undefined : limitWords(t.value, z.nominal); }
  }
  const at = placeOf(s, z);
  const p = at && v.project(at);
  if (!p) return null;
  const agent = !!z.tolerance?.proposed && !f;
  return (
    <div className="nl-dims" data-testid="tolerance-label">
      <span className={`nl-dim nl-tol${agent ? " agent" : ""}`} style={{ left: p.x, top: p.y }} title={limits ?? text}>{text}{agent ? <span className="ai-tag">AI</span> : null}</span>
    </div>
  );
}

/** Where the label points: the picked face, else the feature's own (a hole's wall, a pad's end). */
function placeOf(s: S, z: SizeAnswer): Vec3 | undefined {
  const v = s.viewer.current!;
  let body = s.picked?.body, face = s.picked?.faces.at(-1);
  if (face === undefined) {
    const row = Object.values(s.trees).flatMap((t) => t.features).find((x) => x.feature.id === z.feature);
    const want = z.key === "length" ? featureRefId(z.feature, "end") : row?.refs.find((r) => r.endsWith(z.key === "counterbore" ? "-cbore" : "-wall"));
    const hit = [want, ...(row?.refs ?? [])].flatMap((r) => (r ? v.facesOfRef(r) : []))[0];
    body = hit?.body;
    face = hit?.faces[0];
  }
  const fit = body !== undefined && face !== undefined ? v.faceFit(body, face) : undefined;
  if (!fit) return undefined;
  if (fit.surface !== "cylinder" || !fit.axis || !fit.axisPoint || !fit.span) return fit.centroid;
  const end = fit.span[1];
  return fit.axisPoint.map((x, k) => x + fit.axis![k]! * end) as unknown as Vec3;
}
