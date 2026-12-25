/**
 * The words of a whiteboard's shape, changed on the shape as it is when they are sent (batch 47 item 7): a box can stay
 * open a while, and the shape may have been moved, coloured or deleted meanwhile, here or by someone else.
 */
import type { SketchShape } from "@zhinu/core";

/** What the person typed: a note's text, a block's name, what a region is for. */
export const shapeWords = (s: SketchShape | undefined): string | undefined => (s?.kind === "sticky" ? s.text : s?.kind === "block" ? s.label : s?.kind === "region" ? s.ref : undefined);
export const withWords = (s: SketchShape, text: string): SketchShape =>
  s.kind === "sticky" ? { ...s, text } : s.kind === "block" ? { ...s, label: text } : s.kind === "region" ? { ...s, ref: text } : s;

/** The shape now. `fresh`: one being made, not there yet (unless an earlier try did it and its answer never came). Deleted: said, never made again. */
export function shapeNow(shapes: readonly SketchShape[], opened: SketchShape, fresh: boolean | undefined): SketchShape {
  const now = shapes.find((s) => s.id === opened.id);
  if (!now && !fresh) throw new Error("It was deleted meanwhile. Copy the words if you want them; Esc closes the box.");
  return now ?? opened;
}

/** Nothing to send: the words it was opened with, or (after a try that may have been done or not) the ones it has now. */
export const sameWords = (shapes: readonly SketchShape[], opened: SketchShape, text: string, why: string | undefined): boolean =>
  text === shapeWords(why ? (shapes.find((s) => s.id === opened.id) ?? opened) : opened);
