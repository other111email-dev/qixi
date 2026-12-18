/**
 * ELK for laying out sketched blocks (PLAN §5.8, §9: elkjs is EPL-2.0 OR GPL-3.0). The bundled build runs
 * its layout in a fake worker inside this process; no web worker is needed.
 *
 * Why this file: elkjs loads that fake worker's module on the first `new ELK()`, and the module decides
 * what it is from the globals at that moment. When `self` is defined and `document` isn't, it takes itself
 * for a web worker and exports nothing, and every `new ELK()` after that throws "_Worker is not a
 * constructor". pdfjs-dist defines a global `self` the first time it reads a PDF here (a datasheet), so
 * after any datasheet was read, expanding a whiteboard's blocks failed (found by the full e2e run,
 * 2026-11-22). So the first ELK is made when this module loads, with `self` hidden; elkjs keeps the
 * module it loaded then, and later ones work whatever pdfjs did.
 */
import ELK from "elkjs/lib/elk.bundled.js";

/** Runs fn with no global `self` (put back after). */
export function withoutSelf<T>(fn: () => T): T {
  const had = Object.getOwnPropertyDescriptor(globalThis, "self");
  if (had?.configurable) delete (globalThis as { self?: unknown }).self;
  try {
    return fn();
  } finally {
    if (had?.configurable) Object.defineProperty(globalThis, "self", had);
  }
}

withoutSelf(() => new ELK());

/** A new ELK layouter. */
export function newElk(): InstanceType<typeof ELK> {
  return withoutSelf(() => new ELK());
}
