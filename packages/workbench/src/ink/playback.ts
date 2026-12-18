/**
 * Agents sketch too (D0128 §3): an agent's new ink is drawn stroke by stroke at about hand
 * speed, in the order it arrives, so it builds up while the agent's reply goes on in the chat.
 * The person can skip to the end (and choose "instant" in their preferences). Ink that was
 * already there when the design opened is never animated; only the drawing of it is, the
 * stored ink is complete from the start.
 *
 * Also the person's view settings for agent ink (rough look, hidden), read by drawStroke.
 */
import { type InkSpace, type Overlay, type Project, strokeDrawTime } from "@zhinu/core";
import { useSyncExternalStore } from "react";

/** How agent ink is shown to this person (their prefs, D0128). */
export const agentInkView = { rough: true, hidden: false, live: true };

type Slot = { start: number; dur: number };
const slots = new Map<string, Slot>();
const known = new Set<string>();
let primed = false;
let lastEnd = 0;
let frame = 0;
let raf = 0;
const fns = new Set<() => void>();
const emit = () => {
  frame++;
  fns.forEach((f) => f());
};

const now = () => performance.now();
const PAUSE = 120;

function loop() {
  raf = 0;
  const t = now();
  for (const [id, s] of slots) if (t >= s.start + s.dur) slots.delete(id);
  emit();
  if (slots.size) raf = requestAnimationFrame(loop);
}

export const inkPlayback = {
  /**
   * See the design's overlays: agent ink not seen before is queued to play. The first call (a
   * design just opened or reloaded) only remembers what's there.
   */
  note(project: Pick<Project, "overlays" | "provenance"> | undefined, designId?: string): void {
    if (!project) return;
    const ink = Object.values(project.overlays).filter((o): o is Overlay & { ink: NonNullable<Overlay["ink"]> } => o.kind === "ink" && !!o.ink);
    if (!primed || designId !== lastDesign) {
      primed = true;
      lastDesign = designId;
      known.clear();
      for (const o of ink) known.add(o.uuid);
      return;
    }
    let added = false;
    const fresh = ink.filter((o) => !known.has(o.uuid)).sort((a, b) => ((project.provenance[a.uuid]?.createdAt ?? "") < (project.provenance[b.uuid]?.createdAt ?? "") ? -1 : 1));
    for (const o of fresh) {
      known.add(o.uuid);
      if (!agentInkView.live || project.provenance[o.uuid]?.createdBy.kind !== "agent") continue;
      let t = Math.max(now(), lastEnd);
      for (const s of o.ink.strokes) {
        const dur = strokeDrawTime(s, o.ink.space as InkSpace);
        slots.set(s.id, { start: t, dur });
        t += dur + PAUSE;
        added = true;
      }
      lastEnd = t;
    }
    if (added && !raf) raf = requestAnimationFrame(loop);
  },
  /** 0…1 for a stroke being played; 1 when it isn't (drawn in full). */
  progress(strokeId: string): number {
    const s = slots.get(strokeId);
    if (!s) return 1;
    return Math.max(0, Math.min(1, (now() - s.start) / s.dur));
  },
  playing: () => slots.size > 0,
  /** Draw everything at once. */
  skip() {
    slots.clear();
    lastEnd = 0;
    emit();
  },
  subscribe(f: () => void) {
    fns.add(f);
    return () => void fns.delete(f);
  },
  /** The person changed how agent ink is shown: redraw. */
  changed() {
    if (!agentInkView.live) slots.clear();
    emit();
  },
  /** For tests: forget everything. */
  reset() {
    slots.clear();
    known.clear();
    primed = false;
    lastEnd = 0;
  },
};
let lastDesign: string | undefined;

/** A number that changes on every playback frame: views that draw ink put it in their redraw dependencies. */
export const usePlaybackFrame = () => useSyncExternalStore(inkPlayback.subscribe, () => frame, () => 0);
/** Is an agent's sketch being drawn now (re-renders when that changes). */
export const usePlaying = () => useSyncExternalStore(inkPlayback.subscribe, () => slots.size > 0, () => false);
