/**
 * The other people's pointers in Niulang's windows (Qixi Q0584): on a cell's 3D, its breadboard, a sketch and a
 * drawing, each in the window's own mm, so everyone sees them on the same spot however their own view is turned.
 */
import type { PointerAt } from "@zhinu/core";
import { type RefObject, useEffect } from "react";
import { PointersOn, usePeopleHere, usePointerOut } from "@qixi/workbench";
import { useNiulang } from "./state.tsx";

/** Over the 3D view; inside what follows its camera, so a turn of the view moves them along. */
export function PointersIn3d({ on, host, built }: { on: string; host: RefObject<HTMLDivElement | null>; built: number }) {
  const s = useNiulang(), people = usePeopleHere(s.client), many = people.length > 0, send = usePointerOut(s.client, many);
  useEffect(() => {
    const el = host.current, v = s.viewer.current;
    if (!many || !el || !v) return;
    // The view's own canvas: the faded notes' comes first in the page and hears no pointer.
    const canvas = el.querySelector<HTMLCanvasElement>("canvas.viewer");
    if (!canvas) return;
    const at = (e: PointerEvent) => send((): PointerAt | undefined => {
      const p = v.placeAt(e.clientX, e.clientY);
      return p && { view: "window", on, x: p.at[0], y: p.at[1], z: p.at[2], ...(p.part === undefined ? {} : { part: p.part }) };
    });
    // While the view is turned the pointer stays where it was: working out the spot each time would slow the turning.
    const move = (e: PointerEvent) => { if (!e.buttons) at(e); };
    const down = (e: PointerEvent) => { if (e.pointerType === "touch" && e.isPrimary) at(e); };
    const leave = () => send(undefined);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointerleave", leave);
    return () => {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointerleave", leave);
      leave();
    };
  }, [many, send, on, built]);
  return <PointersOn client={s.client} people={people} on={on} place={(p) => s.viewer.current?.placeOn({ at: [p.x, p.y, p.z ?? 0], part: p.part })} />;
}

/** For a flat window (a sketch, a drawing): what its pointer handlers call, and the layer to put over it. */
export function useFlatPointers(on: string) {
  const s = useNiulang(), people = usePeopleHere(s.client), send = usePointerOut(s.client, people.length > 0);
  return {
    point: (p: readonly [number, number] | undefined) => send(p && { view: "window", on, x: p[0], y: p[1] }),
    layer: (place: (p: [number, number]) => { x: number | string; y: number | string } | undefined) => <PointersOn client={s.client} people={people} on={on} place={(p) => place([p.x, p.y])} />,
  };
}
