/**
 * Small stores for what changes many times a second over the 3D view (batch 41 r1, F22; Ben: "rotating or zooming is
 * ok, but could be better"). Each was React state high up (the view panel's, the page's), so every change re-rendered
 * everything under it (the feature tree, the drive and route rows, the parameters, every window), which cost more
 * than drawing the frame: up to a second for TPS-24-360W's tree in the dev build. Now only what subscribes re-renders.
 *
 * - **The camera's tick:** a counter that goes up each time the camera moves (orbit, zoom, Fit view, a restored
 *   view), for what is drawn over the view and follows it (the view's ink, the measurement labels).
 * - **The hover:** what's under the pointer in the 3D view (its tip, its highlight, the lit edge).
 */
import { useSyncExternalStore } from "react";

/** A value and who wants to know when it changes. */
export interface ValueStore<T> {
  get(): T;
  set(v: T): void;
  subscribe(f: () => void): () => void;
}

export function valueStore<T>(first: T): ValueStore<T> {
  let v = first;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set(x) {
      if (Object.is(x, v)) return;
      v = x;
      for (const f of [...subs]) f();
    },
    subscribe(f) { subs.add(f); return () => { subs.delete(f); }; },
  };
}

/** The value now; re-renders the caller, and only it, when it changes. */
export function useValue<T>(s: ValueStore<T>): T {
  return useSyncExternalStore(s.subscribe, s.get, s.get);
}

export interface CamTick extends ValueStore<number> {
  bump(): void;
}

export function camTick(): CamTick {
  const s = valueStore(0);
  return { ...s, bump: () => s.set(s.get() + 1) };
}

/** The camera's tick now (re-renders the caller, and only it, when the camera moves). */
export const useCamTick = (t: CamTick): number => useValue(t);
