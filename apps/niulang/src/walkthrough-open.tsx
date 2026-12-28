/**
 * What other windows call of an assembly's walkthroughs (walkthrough-form.tsx, Niulang 0260): opening and closing them,
 * the command, the link on the assembly's card, an agent playing one. Apart from the rows, so that their code loads when
 * they first open.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { CommandDef } from "@qixi/workbench";
import { topOf, type WalkthroughAnswer } from "@niulang/core";
import { leaveExploded } from "./forms.tsx";
import { cancelMotion } from "./motion-open.tsx";
import { useNiulang } from "./state.tsx";
import type { Hit } from "@qixi/view3d/viewer";

type S = ReturnType<typeof useNiulang>;
export interface WalkOpen {
  /** The assembly's cell. */
  item: string;
  /** Which walkthrough; none yet: the first there is. */
  id?: string;
  /** 0 = the first. */
  step: number;
  editing: boolean;
  answer?: WalkthroughAnswer;
  /** The parts shown away from their places now (instance ids): what joins them is not there either. */
  out?: string[];
}

let st: { open?: WalkOpen } = {};
const subs = new Set<() => void>();
const put = (open: WalkOpen | undefined) => { st = open ? { open } : {}; for (const f of subs) f(); };
export const patchWalk = (p: Partial<WalkOpen>) => { if (st.open) put({ ...st.open, ...p }); };
export const walkOut = (out: string[]) => { if (st.open && (st.open.out ?? []).join("|") !== out.join("|")) put({ ...st.open, out }); };
export const useWalk = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => st).open;
export const walkNow = () => st.open;

export function cancelWalk(): boolean {
  if (!st.open) return false;
  put(undefined);
  return true;
}

/** Open the assembly's walkthroughs. What else moves its parts for show ends: a driven joint, a motion, the exploded view. */
export function openWalk(s: S, at: { id?: string; step?: number; editing?: boolean } = {}): void {
  if (s.model?.kind !== "assembly") return s.setError("Walkthroughs are for assemblies: open one first");
  s.setError(undefined);
  s.drive.close(); // also a joint that waits for the assembly to be read again
  cancelMotion();
  leaveExploded();
  const same = st.open?.item === s.model.id ? st.open : undefined;
  put({ item: s.model.id, step: Math.max(0, at.step ?? 0), editing: at.editing ?? false, ...(at.id ? { id: at.id } : {}), ...(same?.answer ? { answer: same.answer } : {}) });
  window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "view" }));
}

export function walkCommand(S: () => S): CommandDef {
  return {
    id: "view.walkthrough", title: "Walkthrough: the assembly step by step in 3D, how its parts go together", short: "Walkthrough", where: "3D view", kind: "view",
    words: ["assembly instructions", "steps", "slides", "tour", "how to build", "explain"],
    disabled: () => (S().model?.kind === "assembly" ? false : "Assemblies only"), active: () => !!st.open, run: () => void (cancelWalk() || openWalk(S())),
  };
}

/** On the assembly's card. */
export function WalkthroughLink() {
  const s = useNiulang(), open = useWalk();
  if (s.model?.kind !== "assembly" || !s.model.instances.length) return null;
  return (
    <section data-testid="walkthrough-link">
      <h3>Walkthrough <button type="button" className="mini" aria-pressed={!!open} onClick={() => void (cancelWalk() || openWalk(s))}>{open ? "Close" : "Open…"}</button></h3>
    </section>
  );
}

/** What a click on a part does while a step is edited (walkthrough-form.tsx sets it). */
export const walkPart: { toggle?: ((instance: string) => void) | undefined } = {};
/** A click in the view while a walkthrough is open: in its editor the part goes in or out of the step; nothing is selected. */
export function walkClick(s: S, hit: Hit | undefined): boolean {
  if (!st.open || !s.slot.front || s.model?.id !== st.open.item) return false;
  const inst = !hit ? undefined : "body" in hit ? s.bodies.find((b) => b.key === hit.body)?.instance : hit.kind === "hole" ? hit.hole.key.slice(0, hit.hole.key.lastIndexOf("/")) : undefined;
  if (inst && st.open.editing) walkPart.toggle?.(topOf(s.model.instances, inst));
  return true;
}

/** An agent plays one here (the session sends it to this one window, Zhinü D0193). */
export function useWalkPlay(s: S): void {
  const now = useRef(s);
  now.current = s;
  useEffect(() => s.client.on("play", ({ item, walkthrough, step }) => {
    if (item && now.current.model?.id === item) openWalk(now.current, { id: walkthrough, step });
  }), [s.client]);
}
