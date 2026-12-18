/**
 * Every window in the dock takes ink (D0107): a window with no coordinates of
 * its own (files, chat, a table, the browser, a plot…) keeps it in CSS px from
 * its top-left corner. Views with their own places (the schematic's sheet, the
 * board, a PDF's pages) register more specific targets inside; the innermost
 * one under a point wins.
 *
 * Rendered next to each panel's content (App.tsx); it finds the panel's area
 * as its parent element. Popped-out windows don't take ink yet.
 */
import { useEffect, useRef, useState } from "react";
import { areaTarget, useDrawTarget } from "./draw-mode.ts";

export function PanelInkTarget({ panel, view, title }: { panel: string; view: string; title: string }) {
  const marker = useRef<HTMLSpanElement>(null);
  // Registered once the marker is in the page (its parent is the panel's area).
  const [ready, setReady] = useState(false);
  // Agents draw on "the plot window" without knowing its id (D0142): ink in panel `view:<kind>` shows over every window of that kind.
  useDrawTarget(ready ? areaTarget(`panel:${panel}`, () => marker.current?.parentElement, { type: "panel", panel, view, ...(title ? { title } : {}) }, [{ type: "panel", panel: `view:${view}`, view }]) : undefined);
  useEffect(() => setReady(true), []);
  return <span ref={marker} hidden aria-hidden className="panel-ink-target" />;
}
