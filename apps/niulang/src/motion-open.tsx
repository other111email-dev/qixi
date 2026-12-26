/**
 * What other windows call of Motion (motion-form.tsx, Niulang 0258): opening and closing its rows, the command, the link
 * on the assembly's card, Play. Apart from the rows, so that their code loads when they first open.
 */
import { useSyncExternalStore } from "react";
import type { CommandDef } from "@qixi/workbench";
import type { MotionFrames, MotionView } from "@niulang/core";
import { useNiulang } from "./state.tsx";
import { cancelWalk } from "./walkthrough-open.tsx";
import { useValue, valueStore } from "./view-stores.ts";

type S = ReturnType<typeof useNiulang>;
export interface MotionOpen {
  item: string;
  view?: MotionView;
  frames?: MotionFrames;
  /** Where it is, s. */
  t: number;
  playing: boolean;
  speed: number;
  /** The rows that set it up are shown. */
  setting: boolean;
}

let st: { open?: MotionOpen } = {};
const subs = new Set<() => void>();
export const putMotion = (open: MotionOpen | undefined) => { st = open ? { open } : {}; for (const f of subs) f(); };
export const patchMotion = (p: Partial<MotionOpen>) => { if (st.open) putMotion({ ...st.open, ...p }); };
export const useMotion = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => st).open;
export const motionNow = () => st.open;
/** Whether the add-on is on in this workspace (App.tsx, from features.list). */
export const motionAddon = valueStore(false);

export function cancelMotion(): boolean {
  if (!st.open) return false;
  putMotion(undefined);
  return true;
}
/** How long the last run is, s. */
export const lengthOf = (f: MotionFrames | undefined) => (f ? (f.count - 1) / f.fps : 0);

/** Play or pause; from the end, again from the start. False when there is nothing to play. */
export function playMotion(): boolean {
  const o = st.open;
  if (!o?.frames) return false;
  patchMotion({ playing: !o.playing, ...(!o.playing && o.t >= lengthOf(o.frames) - 1e-6 ? { t: 0 } : {}) });
  return true;
}

export function startMotion(s: S): void {
  if (cancelMotion()) return;
  if (s.model?.kind !== "assembly") return s.setError("Motion is for assemblies: open one first");
  s.setError(undefined);
  cancelWalk(); // a walkthrough too (Niulang 0260)
  s.drive.close(); // both would move the same parts
  putMotion({ item: s.model.id, t: 0, playing: false, speed: 1, setting: true });
  window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "view" }));
}

export function motionCommand(S: () => S): CommandDef {
  return {
    id: "view.motion", title: "Motion: the assembly moves by itself, with gravity, motors, springs and parts that hit each other", short: "Motion", where: "3D view", kind: "view",
    words: ["simulation", "physics", "dynamics", "gravity", "motor", "torque", "spring", "pendulum", "mujoco", "motion study"],
    disabled: () => (!motionAddon.get() ? "The Motion add-on is off" : S().model?.kind === "assembly" ? false : "Assemblies only"),
    active: () => !!st.open, run: () => startMotion(S()),
  };
}

/** Beside Drive, where one looks for what moves it, on a cell that comes with a motion setup (batch 49). */
export function MotionHere() {
  const s = useNiulang();
  return (
    <span className="nl-small" data-testid="motion-here">
      <span className="muted">Motion</span> <button type="button" className="mini" title="It moves by itself, as it is set up: gravity, motors, springs" onClick={() => startMotion(s)}>Simulate…</button>
    </span>
  );
}

/** On the assembly's card. */
export function MotionLink() {
  const s = useNiulang(), on = useValue(motionAddon), open = useMotion();
  if (!on || s.model?.kind !== "assembly" || !s.model.instances.length) return null;
  return (
    <section data-testid="motion-link">
      <h3>Motion <button type="button" className="mini" aria-pressed={!!open} onClick={() => startMotion(s)}>{open ? "Close" : "Simulate…"}</button></h3>
    </section>
  );
}
