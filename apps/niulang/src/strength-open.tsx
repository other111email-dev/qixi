/**
 * What other windows call of the strength simulation (strength-form.tsx, Niulang 0251): opening and closing its rows,
 * the command, the link on the part's card and the held faces' light. Apart from the rows, so that their code loads when
 * they first open and not with the page (batch 44, after the page checks).
 */
import { useSyncExternalStore } from "react";
import type { CommandDef } from "@qixi/workbench";
import type { StrengthField, StrengthView } from "@niulang/core";
import { useNiulang } from "./state.tsx";
import { useValue, valueStore } from "./view-stores.ts";
import type { Highlight, Viewer } from "./viewer.ts";

type S = ReturnType<typeof useNiulang>;
export type Show = "part" | "stress" | "move";
export interface Open { item: string; key: string; body: string; show: Show; view?: StrengthView; field?: { name: string; data?: StrengthField; why?: string } }

let st: { open?: Open } = {};
const subs = new Set<() => void>();
export const put = (open: Open | undefined) => { st = open ? { open } : {}; for (const f of subs) f(); };
export const patch = (p: Partial<Open>) => { if (st.open) put({ ...st.open, ...p }); };
export const useStrength = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => st).open;
/** What is open now, outside a render. */
export const strengthNow = () => st.open;
/** Whether the add-on is on in this workspace (App.tsx, from features.list). */
export const strengthAddon = valueStore(false);

export function cancelStrength(): boolean {
  if (!st.open) return false;
  put(undefined);
  return true;
}

/** The body it would be about: the picked face's, else the part's only exact one; or why none. */
function bodyOf(s: S): { key: string; id: string } | string {
  if (s.model?.kind !== "item") return s.model ? "Open the part itself first: a strength simulation takes one part" : "Open a part first";
  const all = s.bodies.filter((b) => b.kind === "mechanical"), exact = all.filter((b) => !b.view.body.mesh);
  const b = s.picked ? all.find((x) => x.key === s.picked!.body) : exact.length === 1 ? exact[0] : undefined;
  if (b?.view.body.mesh) return "This body is a mesh: make it exact first";
  if (b) return { key: b.key, id: b.view.body.id };
  return exact.length ? "Click the body first: there are several" : all.length ? "This body is a mesh: make it exact first" : "This part has no body yet";
}

export function startStrength(s: S): void {
  if (cancelStrength()) return;
  const b = bodyOf(s);
  if (typeof b === "string") return s.setError(b);
  s.setError(undefined);
  put({ item: s.model!.id, key: b.key, body: b.id, show: "part" });
  window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "view" }));
}

export function strengthCommand(S: () => S): CommandDef {
  return {
    id: "view.strength", title: "Strength: how far the part bends and how hard it is stressed under a load", short: "Strength", where: "3D view", kind: "view",
    words: ["fem", "fea", "stress", "simulation", "load", "force", "pressure", "bend", "safety factor", "calculix"],
    disabled: () => { if (!strengthAddon.get()) return "The Strength simulation add-on is off"; const b = bodyOf(S()); return typeof b === "string" ? b : false; },
    active: () => !!st.open, run: () => startStrength(S()),
  };
}

/** On the part's card. */
export function StrengthLink() {
  const s = useNiulang(), on = useValue(strengthAddon), open = useStrength();
  if (!on || s.model?.kind !== "item" || !s.bodies.some((b) => b.kind === "mechanical")) return null;
  return (
    <section data-testid="strength-link">
      <h3>Strength <button type="button" className="mini" aria-pressed={!!open} onClick={() => startStrength(s)}>{open ? "Close" : "Simulate…"}</button></h3>
    </section>
  );
}

/** The held faces, lit; the loads have arrows. */
export function strengthHighlights(o: Open | undefined, v: Viewer): Highlight[] {
  if (!o?.view || o.show !== "part") return [];
  const faces = o.view.setup.holds.flatMap((h) => h.refs.flatMap((r) => v.facesOfRefOn(o.key, r)));
  return faces.length ? [{ body: o.key, faces, tone: "other" }] : [];
}
