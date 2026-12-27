/**
 * The first picture of an assembly with its breadboard (batch 52 item 2): one, with both, framed once. Before, the
 * mechanical parts were drawn alone and close by, and the camera jumped back when the breadboard came beside them.
 *
 * Nothing is drawn until both are in. A breadboard that takes longer than `WAIT_MS` after the parts, or that can't be
 * laid out, isn't waited for: the parts show, the window says what is still coming, and when it comes the camera glides
 * back to take it in, unless the person has moved it: then it stays theirs.
 */
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Viewer, ViewerCamera } from "@qixi/view3d/viewer";

/** How long the parts wait for the breadboard, once they could be shown. */
export const WAIT_MS = 3000;

/** Is the camera where it was put? Not when a person, a walkthrough or a kept view has moved it since. */
export const sameCamera = (a: Pick<ViewerCamera, "position" | "target">, b: Pick<ViewerCamera, "position" | "target">): boolean =>
  [...a.position, ...a.target].every((x, i) => Math.abs(x - [...b.position, ...b.target][i]!) < 0.01);

export interface FirstPicture {
  /** Not to be seen yet. */
  held: boolean;
  /** The parts are in the view, so the breadboard can be put beside them. */
  partsIn: boolean;
  /** The window put the parts in and framed them, or (`framed` false) kept the camera; undefined: they are gone again. */
  parts(at: { framed: boolean } | undefined): void;
  /** The breadboard is drawn as it will stay, or can't be. */
  breadboard(): void;
  /** The breadboard was put in the picture for the first time. */
  arrived(): void;
}

/** `open`: the assembly on show, if it is one. `waits`: whether it has a breadboard to come; undefined: not known yet. */
export function useFirstPicture(viewer: RefObject<Viewer | undefined>, open: string | undefined, waits: boolean | undefined): FirstPicture {
  const [partsIn, setPartsIn] = useState(false), [whole, setWhole] = useState(false), [late, setLate] = useState(false);
  /** The assembly whose first picture has been shown. */
  const [shown, setShown] = useState<string>();
  /** Where the window itself put the camera; undefined: it is somebody's. */
  const put = useRef<ViewerCamera>(undefined);
  const held = open !== undefined && shown !== open, heldNow = useRef(held);
  heldNow.current = held;
  // Another assembly, or this one after its breadboard was looked at alone: from the start.
  useEffect(() => { setShown(undefined); setWhole(false); setLate(false); }, [open]);
  useEffect(() => {
    if (!held || !partsIn) return;
    const t = setTimeout(() => setLate(true), WAIT_MS);
    return () => clearTimeout(t);
  }, [held, partsIn]);

  const untouched = () => !!viewer.current && !!put.current && sameCamera(put.current, viewer.current.getCamera());
  const frame = () => { const v = viewer.current; if (v) { v.frameAll(); put.current = v.getCamera(); } };
  const ready = partsIn && (waits === false || whole || late);
  useEffect(() => {
    if (!held || !ready) return;
    // After the rows under the view have taken their place, so that it is framed at the size it keeps.
    const t = setTimeout(() => { if (untouched()) frame(); setShown(open); }, 0);
    return () => clearTimeout(t);
  }, [held, ready, open]);

  const parts = useCallback((at: { framed: boolean } | undefined) => {
    setPartsIn(!!at);
    if (!at) put.current = undefined;
    else if (at.framed) put.current = viewer.current?.getCamera();
  }, []);
  const breadboard = useCallback(() => setWhole(true), []);
  const arrived = useCallback(() => {
    const v = viewer.current;
    if (!v || heldNow.current) return;
    if (untouched()) return v.home();
    // The person's camera stays; only how near and far it sees is for the new size.
    const mine = v.getCamera();
    v.frameAll();
    v.setCamera(mine);
  }, []);
  return useMemo(() => ({ held, partsIn, parts, breadboard, arrived }), [held, partsIn]);
}
