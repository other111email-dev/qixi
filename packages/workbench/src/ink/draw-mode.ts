/**
 * One Draw for the whole app (D0107): whether draw mode is on, and the
 * *draw targets*: every view that can take ink tells the one drawing surface
 * (UniversalInk.tsx) where it is on screen and how screen points map to its
 * place (a schematic sheet, a board side, a PDF page, a plain window).
 *
 * Views register with `useDrawTarget`; the latest render's functions are used,
 * so a target can close over its current camera.
 */
import type { InkDescription, InkSpace, Overlay, PlaceInfo } from "@zhinu/core";
import type { InkShapes } from "./InkLayer.tsx";
import { useEffect, useRef, useSyncExternalStore } from "react";

type Pt = { x: number; y: number };

export interface DrawTarget {
  /** Unique among the targets on screen. */
  id: string;
  /** The area ink drawn here lands in (hit tests, clipping, the picture). */
  el(): Element | null | undefined;
  /** The place a screen point is in, or none (a PDF's gap between pages). */
  spaceAt(clientX: number, clientY: number): InkSpace | undefined;
  /** The places shown now (to draw their ink). */
  spaces(): InkSpace[];
  /** Screen px → the place's units (also outside the area). */
  toSpace(space: InkSpace, clientX: number, clientY: number): Pt;
  /** The place's units → screen px; undefined when the place isn't shown. */
  toClient(space: InkSpace, p: Pt): Pt | undefined;
  pxPerUnit(space: InkSpace): number;
  /** Part of the area a place is drawn in (a PDF page), in screen px; default the whole area. */
  clip?(space: InkSpace): DOMRect | undefined;
  /** How the place is called in words ("the top sheet", "page 3 of lm317.pdf"). */
  name(space: InkSpace): string;
  /** Design places: the ink in words by what it marks (the view knows its netlist and board). */
  describe?(overlays: Overlay[]): InkDescription;
  /** Other places: size and the words under the ink. */
  info?(space: InkSpace): PlaceInfo;
  /** Canvases that make the picture (default: every canvas in the area). */
  under?(): HTMLCanvasElement[];
  /**
   * A picture of what's shown, taken just before Show the chat (a web page in the desktop app,
   * D0146: its canvases can't be read, so the page is captured); also a chance to read the words
   * `info().wordsIn` gives. `rect`: where the picture is on screen.
   */
  snapshot?(): Promise<{ image: CanvasImageSource; rect: DOMRect } | undefined>;
  /** Strokes that mean something here (the board sketch, D0077), toggled in the toolbar. */
  shapes?: InkShapes | undefined;
  /** The view draws its own saved ink while draw mode is off (the schematic and the board do). */
  drawsOwn?: boolean;
  /**
   * Places Clear erases with this window's, though they aren't shown now (Niulang's 3D view: the item's ink at its
   * other cameras, one drawing to the person, Niulang D0081); Undo brings them back with the rest.
   */
  clearsAlso?(): InkSpace[];
}

// ---------- Draw mode on/off ----------

let on = false;
/**
 * What a stroke started on Niulang's 3D window becomes (Qixi Q0088; Ben, 2026-12-26: "have any stroke that starts on 3d
 * window be 3d"): `in3d`, whichever Draw it is, it is read into the model (Niulang D0220) and turns with it; `flat`,
 * asked for with Shift+D or the Ink bar's Flat, it stays 2D at its camera, until Draw goes off or it is switched back.
 * Elsewhere every stroke is flat, whatever this says.
 */
export type DrawScope = "in3d" | "flat";
let scope: DrawScope = "in3d";
const fns = new Set<() => void>();
const emit = () => fns.forEach((f) => f());

export const drawMode = {
  get on() {
    return on;
  },
  get scope(): DrawScope {
    return scope;
  },
  /** On or off; turning it on starts in 3D unless said otherwise. */
  set(v: boolean, as: DrawScope = "in3d") {
    if (v === on && (!v || as === scope)) return;
    on = v;
    if (v) scope = as;
    emit();
  },
  toggle(as: DrawScope = "in3d") {
    drawMode.set(!on, as);
  },
  /**
   * Shift+D while drawing, or the Ink bar's In 3D / Flat (Qixi Q0035, Q0088): the next strokes started on a 3D window
   * flat, or in 3D again. Only where a 3D window is shown (`has3d`); elsewhere every stroke is flat anyway, so it does
   * nothing and says why. Returns the scope now, or a reason it didn't switch.
   */
  switchFlat(has3d: boolean, to?: DrawScope): DrawScope | { why: string } {
    if (!has3d) return { why: "In 3D or flat is for a 3D window: open one (every stroke elsewhere is flat)" };
    const next = to ?? (on && scope === "flat" ? "in3d" : "flat");
    drawMode.set(true, next);
    return next;
  },
  subscribe(f: () => void) {
    fns.add(f);
    return () => void fns.delete(f);
  },
};

/** In 3D or flat (re-renders when it changes). */
export const useDrawScope = () => useSyncExternalStore(drawMode.subscribe, () => scope, () => "in3d" as DrawScope);

/** Is draw mode on (re-renders when it changes). */
export const useDrawing = () => useSyncExternalStore(drawMode.subscribe, () => on, () => false);

// ---------- Draw first on a narrow phone (batch 50 item 14) ----------

/** A window this narrow scrolls its top bar and key strip sideways (style.css has the same width). */
const NARROW = "(max-width: 700px)";
let looksOnly = false;
/** Someone who may only look here (Q0058): their bars stay in the usual order. Said by each app's page. */
export function setDrawLooksOnly(v: boolean): void {
  if (v === looksOnly) return;
  looksOnly = v;
  emit();
}
const onNarrow = (f: () => void) => {
  const mq = window.matchMedia(NARROW), off = drawMode.subscribe(f);
  mq.addEventListener("change", f);
  return () => (off(), mq.removeEventListener("change", f));
};
export const drawFirst = (): boolean => !looksOnly && window.matchMedia(NARROW).matches;
/**
 * Draw comes first, before anything that can scroll away (Ben, 2026-12-26: "put draw hotkey on leftmost of toolbar so
 * users don't have to scroll to right on narrow phone"). The bars change their real order, so the keyboard and a
 * screen reader follow it.
 */
export const useDrawFirst = (): boolean => useSyncExternalStore(onNarrow, drawFirst, () => false);

// ---------- Targets ----------

const targets = new Map<string, DrawTarget>();
let version = 0;
const tfns = new Set<() => void>();
const changed = () => {
  version++;
  tfns.forEach((f) => f());
};

export const drawTargets = {
  all: () => [...targets.values()],
  get: (id: string) => targets.get(id),
  subscribe(f: () => void) {
    tfns.add(f);
    return () => void tfns.delete(f);
  },
};
export const useTargetsVersion = () => useSyncExternalStore(drawTargets.subscribe, () => version, () => 0);

/** Register this view as a draw target while it's mounted (none: `spec` undefined). */
export function useDrawTarget(spec: DrawTarget | undefined): void {
  const ref = useRef(spec);
  ref.current = spec;
  const id = spec?.id;
  // The toolbar shows a view's sketch controls (D0077): redraw it when they change.
  const shown = useRef<unknown[]>([]);
  useEffect(() => {
    const now = [spec?.shapes?.on, spec?.shapes?.extra, spec?.shapes?.strokes, spec?.shapes?.label];
    if (now.some((x, i) => x !== shown.current[i])) {
      shown.current = now;
      if (spec?.shapes || now.some((x) => x !== undefined)) changed();
    }
  });
  useEffect(() => {
    if (!id) return;
    // A stable object that always calls the latest render's functions.
    const live = (k: keyof DrawTarget) => (...a: unknown[]) => (ref.current?.[k] as ((...x: unknown[]) => unknown) | undefined)?.(...a);
    const t: DrawTarget = {
      id,
      el: live("el") as DrawTarget["el"],
      spaceAt: live("spaceAt") as DrawTarget["spaceAt"],
      spaces: () => ref.current?.spaces() ?? [],
      toSpace: live("toSpace") as DrawTarget["toSpace"],
      toClient: live("toClient") as DrawTarget["toClient"],
      pxPerUnit: (s) => ref.current?.pxPerUnit(s) ?? 1,
      clip: (s) => ref.current?.clip?.(s),
      name: (s) => ref.current?.name(s) ?? "",
      get describe() {
        return ref.current?.describe;
      },
      get info() {
        return ref.current?.info;
      },
      get under() {
        return ref.current?.under;
      },
      get snapshot() {
        return ref.current?.snapshot;
      },
      get shapes() {
        return ref.current?.shapes;
      },
      get drawsOwn() {
        return ref.current?.drawsOwn;
      },
      clearsAlso: () => ref.current?.clearsAlso?.() ?? [],
    };
    targets.set(id, t);
    changed();
    return () => {
      if (targets.get(id) === t) targets.delete(id);
      changed();
    };
  }, [id]);
}

/**
 * A target for an area with no coordinates of its own (a table, the browser, a plot, the 3D
 * view, any window): ink is kept in CSS px from the area's top-left corner (D0107).
 */
/** `also`: more places shown in the same px (an agent's ink for "the plot window", D0142). */
export function areaTarget(id: string, el: () => Element | null | undefined, space: Extract<InkSpace, { type: "panel" }>, also: InkSpace[] = []): DrawTarget {
  const origin = () => {
    const r = el()?.getBoundingClientRect();
    return { x: r?.left ?? 0, y: r?.top ?? 0 };
  };
  return {
    id,
    el,
    spaceAt: () => space,
    spaces: () => [space, ...also],
    toSpace: (_s, x, y) => {
      const o = origin();
      return { x: x - o.x, y: y - o.y };
    },
    toClient: (_s, p) => {
      const o = origin();
      return { x: p.x + o.x, y: p.y + o.y };
    },
    pxPerUnit: () => 1,
    name: () => `the ${space.title ?? space.view} window`,
    info: () => {
      const e = el();
      const r = e?.getBoundingClientRect();
      return { name: `the ${space.title ?? space.view} window`, ...(r ? { size: { w: r.width, h: r.height } } : {}), ...(e ? { wordsIn: (b) => wordsUnder(e, { left: b.min.x + origin().x, top: b.min.y + origin().y, right: b.max.x + origin().x, bottom: b.max.y + origin().y }) } : {}) };
    },
  };
}

/**
 * The words shown under a screen box inside `root`: leaf elements with text (table cells, a PDF's
 * text layer, labels) that the box mostly covers, top to bottom. For describing ink in places
 * with no design objects (D0107); read from the screen, so only what's visible.
 */
export function wordsUnder(root: Element, box: { left: number; top: number; right: number; bottom: number }, max = 12): string[] {
  const out: { y: number; x: number; t: string }[] = [];
  const all = root.querySelectorAll("*");
  for (let i = 0; i < all.length && out.length < 200; i++) {
    const e = all[i]!;
    if (e.childElementCount || e.closest(".uink")) continue;
    const t = e.textContent?.trim();
    if (!t) continue;
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const w = Math.min(r.right, box.right) - Math.max(r.left, box.left), h = Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top);
    if (w <= 0 || h <= 0) continue;
    // Mostly inside the box, or the box is inside it (an arrow's tip on a cell).
    const inside = (w * h) / (r.width * r.height);
    const boxArea = Math.max(1, (box.right - box.left) * (box.bottom - box.top));
    if (inside < 0.4 && (w * h) / boxArea < 0.5) continue;
    out.push({ y: r.top, x: r.left, t });
  }
  // Lines of a PDF are many small spans: join the ones on the same line.
  out.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: string[] = [];
  let lastY = -Infinity;
  for (const o of out) {
    if (Math.abs(o.y - lastY) < 4 && lines.length) lines[lines.length - 1] += ` ${o.t}`;
    else lines.push(o.t);
    lastY = o.y;
  }
  return lines.slice(0, max);
}
