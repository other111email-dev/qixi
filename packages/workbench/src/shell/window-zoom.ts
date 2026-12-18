/**
 * Zoom per window (Zhinü; shared in batch 11 item 8, Zhinü D0255). Browsers keep one zoom level per site,
 * so zooming a popped-out panel (e.g. the chat on a small laptop screen) also zoomed the main window. Each
 * window now takes Ctrl/⌘ + = − 0 and Ctrl+wheel itself and scales only its own page (CSS zoom),
 * remembering the level per kind of window (Ben: zoom the popped-out chat "independently").
 */
const STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const installed = new WeakSet<Window>();
/** Where Ctrl+wheel is the element's own (a canvas, or an element marked `data-own-zoom`), never the page's. */
export const OWN_ZOOM = "canvas, [data-own-zoom]";

function load(key: string): number {
  try {
    const v = Number(localStorage.getItem(key));
    return v > 0 ? v : 1;
  } catch {
    return 1;
  }
}

function save(key: string, v: number) {
  try {
    localStorage.setItem(key, String(v));
  } catch {
    /* private mode: just not remembered */
  }
}

/** The next zoom level up or down from `z`. Exported for tests. */
export function zoomStep(z: number, dir: 1 | -1): number {
  if (dir > 0) return STEPS.find((s) => s > z + 1e-6) ?? STEPS[STEPS.length - 1]!;
  return [...STEPS].reverse().find((s) => s < z - 1e-6) ?? STEPS[0]!;
}

/**
 * Take over zoom keys in this window; `kind` names the kind of window ("main", "popout"), `app` the tool
 * (its levels are kept under `<app>-zoom-<kind>`: Zhinü's "zhinu-zoom-main" as before). Safe to call again.
 */
export function installWindowZoom(win: Window, kind: string, app = "zhinu"): void {
  if (installed.has(win)) return;
  installed.add(win);
  const key = `${app}-zoom-${kind}`;
  let z = load(key);
  const apply = () => {
    win.document.documentElement.style.zoom = z === 1 ? "" : String(z);
    win.dispatchEvent(new (win as unknown as typeof globalThis).Event("resize")); // canvases re-measure
  };
  const set = (v: number) => {
    z = v;
    save(key, z);
    apply();
  };
  apply();
  win.addEventListener(
    "keydown",
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === "=" || e.key === "+") set(zoomStep(z, 1));
      else if (e.key === "-" || e.key === "_") set(zoomStep(z, -1));
      else if (e.key === "0") set(1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    },
    { capture: true },
  );
  win.addEventListener(
    "wheel",
    (e) => {
      // Ctrl+wheel zooms the page, except over canvases and anything marked `data-own-zoom`, which zoom themselves.
      // A chart library's overlay (uPlot's .u-over) sits on top of its canvas, so the canvas test alone let the page
      // zoom over the Plot's strips (batch 32 g1): the Plot window marks itself instead.
      if (!e.ctrlKey || (e.target as Element | null)?.closest?.(OWN_ZOOM)) return;
      e.preventDefault();
      set(zoomStep(z, e.deltaY < 0 ? 1 : -1));
    },
    { passive: false, capture: true },
  );
}
