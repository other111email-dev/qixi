/**
 * What other windows call of the strength simulation (strength-form.tsx, Niulang 0251): opening and closing its rows,
 * the command, the link on the part's card and the held faces' light. Apart from the rows, so that their code loads when
 * they first open and not with the page (batch 44, after the page checks).
 */
import { useSyncExternalStore } from "react";
import type { CommandDef } from "@qixi/workbench";
import type { HeatField, HeatView, StrengthField, StrengthView, Study, VibrationField, VibrationView } from "@niulang/core";
import { useNiulang } from "./state.tsx";
import { useValue, valueStore } from "./view-stores.ts";
import type { Highlight, Viewer } from "@qixi/view3d/viewer";

type S = ReturnType<typeof useNiulang>;
export type Show = "part" | "stress" | "move";
/** What is open: one study of one body. Its rows are strength-form.tsx's, vibration-form.tsx's or heat-form.tsx's (Niulang 0261). */
export interface Open {
  study: Study; item: string; key: string; body: string; show: Show;
  view?: StrengthView; field?: { name: string; data?: StrengthField; why?: string };
  vibration?: VibrationView; shapes?: { name: string; data?: VibrationField; why?: string };
  heat?: HeatView; warmth?: { name: string; data?: HeatField; why?: string };
}

let st: { open?: Open } = {};
const subs = new Set<() => void>();
export const put = (open: Open | undefined) => { st = open ? { open } : {}; for (const f of subs) f(); };
export const patch = (p: Partial<Open>) => { if (st.open) put({ ...st.open, ...p }); };
/** What is open: any study, or only this one. */
export const useStrength = (study?: Study) => {
  const o = useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => st).open;
  return study && o?.study !== study ? undefined : o;
};
/** The same now, outside a render. */
export const strengthNow = (study?: Study) => (study && st.open?.study !== study ? undefined : st.open);
/** The other study of the same body. */
export const switchStudy = (study: Study) => { if (st.open && st.open.study !== study) put({ study, item: st.open.item, key: st.open.key, body: st.open.body, show: "part" }); };
/** Whether the add-on is on in this workspace (App.tsx, from features.list). */
export const strengthAddon = valueStore(false);

export function cancelStrength(): boolean {
  if (!st.open) return false;
  put(undefined);
  return true;
}

/** The body it would be about: the picked face's, else the part's only exact one; or why none. */
function bodyOf(s: S): { key: string; id: string } | string {
  if (s.model?.kind !== "item") return s.model ? "Open the part itself first: a simulation takes one part" : "Open a part first";
  const all = s.bodies.filter((b) => b.kind === "mechanical"), exact = all.filter((b) => !b.view.body.mesh);
  const b = s.picked ? all.find((x) => x.key === s.picked!.body) : exact.length === 1 ? exact[0] : undefined;
  if (b?.view.body.mesh) return "This body is a mesh: make it exact first";
  if (b) return { key: b.key, id: b.view.body.id };
  return exact.length ? "Click the body first: there are several" : all.length ? "This body is a mesh: make it exact first" : "This part has no body yet";
}

export function startStrength(s: S, study: Study = "strength"): void {
  const was = st.open?.study;
  if (was && was !== study) return switchStudy(study);
  if (cancelStrength()) return;
  const b = bodyOf(s);
  if (typeof b === "string") return s.setError(b);
  s.setError(undefined);
  put({ study, item: s.model!.id, key: b.key, body: b.id, show: "part" });
  window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "view" }));
}

export function strengthCommand(S: () => S): CommandDef {
  return {
    id: "view.strength", title: "Strength: how far the part bends and how hard it is stressed under a load", short: "Strength", where: "3D view", kind: "view",
    words: ["fem", "fea", "stress", "simulation", "load", "force", "pressure", "bend", "safety factor", "calculix"],
    disabled: () => { if (!strengthAddon.get()) return "The Strength simulation add-on is off"; const b = bodyOf(S()); return typeof b === "string" ? b : false; },
    active: () => st.open?.study === "strength", run: () => startStrength(S()),
  };
}
export function vibrationCommand(S: () => S): CommandDef {
  return {
    ...strengthCommand(S),
    id: "view.vibration", title: "Natural frequencies: the speeds of shaking a part answers to most, and how it moves at each", short: "Vibration",
    words: ["vibration", "resonance", "natural frequency", "modal", "mode shape", "shake", "hz", "motor", "fan", "calculix"],
    active: () => st.open?.study === "vibration", run: () => startStrength(S(), "vibration"),
  };
}

export function heatCommand(S: () => S): CommandDef {
  return {
    ...strengthCommand(S),
    id: "view.heat", title: "Heat: how hot the part gets, and where, once everything has settled", short: "Heat",
    words: ["thermal", "temperature", "heatsink", "cooling", "watts", "conductivity", "thermal resistance", "fin", "calculix"],
    active: () => st.open?.study === "heat", run: () => startStrength(S(), "heat"),
  };
}

/** On the part's card. */
export function StrengthLink() {
  const s = useNiulang(), on = useValue(strengthAddon), open = useStrength();
  if (!on || s.model?.kind !== "item" || !s.bodies.some((b) => b.kind === "mechanical")) return null;
  return (
    <section data-testid="strength-link">
      <h3>Strength <button type="button" className="mini" aria-pressed={open?.study === "strength"} onClick={() => startStrength(s)}>{open?.study === "strength" ? "Close" : "Simulate…"}</button></h3>
      <h3>Vibration <button type="button" className="mini" aria-pressed={open?.study === "vibration"} onClick={() => startStrength(s, "vibration")}>{open?.study === "vibration" ? "Close" : "Natural frequencies…"}</button></h3>
      <h3>Heat <button type="button" className="mini" aria-pressed={open?.study === "heat"} onClick={() => startStrength(s, "heat")}>{open?.study === "heat" ? "Close" : "Temperatures…"}</button></h3>
    </section>
  );
}

/** The held faces, lit; the loads have arrows. */
export function strengthHighlights(o: Open | undefined, v: Viewer): Highlight[] {
  if (o?.show !== "part") return [];
  if (o.study === "heat") {
    const h = o.heat?.setup, lit = [...(h?.sources ?? []), ...(h?.fixed ?? []), ...(h?.air ?? [])].flatMap((x) => (x.refs ?? []).flatMap((r) => v.facesOfRefOn(o.key, r)));
    return lit.length ? [{ body: o.key, faces: lit, tone: "other" }] : [];
  }
  const holds = o.study === "vibration" ? (o.vibration?.free ? [] : o.vibration?.holds) : o.view?.setup.holds;
  const faces = (holds ?? []).flatMap((h) => h.refs.flatMap((r) => v.facesOfRefOn(o.key, r)));
  return faces.length ? [{ body: o.key, faces, tone: "other" }] : [];
}
