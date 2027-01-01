/**
 * Ink on a text file's lines (D0142, overnight item 10): the file viewer is a draw target whose
 * place is the file itself (ink space `file`), so a circle round line 2 stays on line 2 when the
 * file scrolls, and an agent can draw on "lines 2–3" without knowing the screen. Units are px of
 * the viewer at 100 %: x from the start of the text column, y from the top of line 1 (core
 * FILE_LINE_PX a line); x is stretched by the font's real character width over FILE_CHAR_PX, so a
 * column means a column whatever monospace font the system picked.
 *
 * Kept apart from CodeView (which only calls `useFileInk`) because the viewer is being reworked
 * into tabs in parallel (overnight item 8).
 */
import { FILE_CHAR_PX, FILE_LINE_PX, type InkSpace } from "@zhinu/core";
import { useEffect, useState } from "react";
import { type DrawTarget, useDrawTarget, wordsUnder } from "./draw-mode.ts";

type FileSpace = Extract<InkSpace, { type: "file" }>;

export interface FileInk {
  /** The file's id as the viewer opens it ("disk:design:sims/x.cir"). */
  fileId: string;
  /** The window it's in (unique target id). */
  panelId: string;
  /** What it's called in words ("sims/x.cir"). */
  name: string;
}

export function fileTarget(o: FileInk & { scroller: () => HTMLElement | null | undefined }): DrawTarget {
  const space: FileSpace = { type: "file", path: o.fileId, name: o.name };
  /** Where line 1's text starts on screen, and the x stretch. */
  const origin = () => {
    const el = o.scroller();
    if (!el) return { x: 0, y: 0, kx: 1 };
    const r = el.getBoundingClientRect();
    const text = el.querySelector<HTMLElement>(".code-text");
    const tr = text?.getBoundingClientRect();
    const no = el.querySelector<HTMLElement>(".code-no")?.getBoundingClientRect();
    // The text column's left edge: the first rendered line's text span, else just right of the gutter.
    const left = tr ? tr.left : (no?.right ?? r.left);
    const ch = Number(text?.dataset.ch) || FILE_CHAR_PX;
    return { x: left, y: r.top - el.scrollTop, kx: ch / FILE_CHAR_PX };
  };
  return {
    id: `file:${o.panelId}`,
    el: o.scroller,
    spaceAt: () => space,
    spaces: () => [space],
    toSpace(_s, x, y) {
      const g = origin();
      return { x: (x - g.x) / g.kx, y: y - g.y };
    },
    toClient(_s, p) {
      const g = origin();
      return { x: g.x + p.x * g.kx, y: g.y + p.y };
    },
    pxPerUnit: () => 1,
    name: () => `the file ${o.name}`,
    info() {
      const el = o.scroller();
      const g = origin();
      return {
        name: `the file ${o.name} (lines are ${FILE_LINE_PX} px; line n spans y ${FILE_LINE_PX}·(n−1) … ${FILE_LINE_PX}·n)`,
        ...(el ? { size: { w: el.clientWidth, h: el.scrollHeight }, wordsIn: (b, not) => wordsUnder(el, { left: g.x + b.min.x * g.kx, top: g.y + b.min.y, right: g.x + b.max.x * g.kx, bottom: g.y + b.max.y }, 12, not) } : {}),
      };
    },
  };
}

/** Register the file viewer as a draw target once its scroller is in the page. */
export function useFileInk(ink: FileInk | undefined, scroller: () => HTMLElement | null | undefined): void {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  useDrawTarget(ink && ready ? fileTarget({ ...ink, scroller }) : undefined);
}

/** The width of one character of the viewer's font, measured once per element. */
export function measureChar(el: HTMLElement): number {
  const probe = el.ownerDocument.createElement("span");
  probe.textContent = "0".repeat(40);
  probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
  el.appendChild(probe);
  const w = probe.getBoundingClientRect().width / 40;
  probe.remove();
  return w || FILE_CHAR_PX;
}
