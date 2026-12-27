/** Niulang's windows in Zhinü's dock (batch 50 item 3, Qixi Q0089, Q0100): the 3D window, a sketch, a drawing and the mechanical library, drawn by Niulang's own code. */
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useLayoutEffect } from "react";
import { NiulangDrawing, NiulangLibrary, NiulangSketch, NiulangView, type SketchParams } from "@niulang/app/embed";
import type { ThreeDParams } from "../three-d-open.ts";
import { threeDWindows } from "../three-d-windows.ts";
import { FindInCell } from "./FindInCell.tsx";

export { ThreeDHost } from "./ThreeDHost.tsx";

export function ThreeDWindow(p: IDockviewPanelProps<ThreeDParams>) {
  const id = p.api.id;
  const params = p.params ?? {};
  // Which cell it is on, told to the page's host of these windows; closed, it is taken off and its cell let go.
  useLayoutEffect(() => { threeDWindows.putView(id, params); }, [id, params.cell, params.view, params.asked]);
  useEffect(() => { if (p.api.isActive) threeDWindows.active(id, false); return () => threeDWindows.drop(id); }, [id]);
  return <NiulangView panelId={id} searchFirst={params.searchFirst} find={<FindInCell panelId={id} cell={params.cell} />} />;
}

export function SketchWindow(p: IDockviewPanelProps<SketchParams>) {
  const id = p.api.id;
  useEffect(() => {
    threeDWindows.putSketch(id, { sketch: p.params.sketch, item: p.params.item });
    if (p.api.isActive) threeDWindows.active(id, false);
    return () => threeDWindows.drop(id);
  }, [id]);
  return <NiulangSketch {...p.params} onTitle={(t) => p.api.setTitle(t)} onClose={() => p.api.close()} />;
}

export function DrawingWindow(p: IDockviewPanelProps<{ drawing: string }>) {
  const id = p.api.id, drawing = p.params.drawing;
  useEffect(() => {
    threeDWindows.putSketch(id, { sketch: drawing, item: "" });
    if (p.api.isActive) threeDWindows.active(id, false);
    return () => threeDWindows.drop(id);
  }, [id]);
  return <NiulangDrawing drawing={drawing} onTitle={(t) => p.api.setTitle(t)} onItem={(item) => threeDWindows.putSketch(id, { sketch: drawing, item })} />;
}

export function MechanicalLibraryWindow(p: IDockviewPanelProps) {
  const id = p.api.id;
  useEffect(() => { threeDWindows.putOther(id); return () => threeDWindows.drop(id); }, [id]);
  return <NiulangLibrary />;
}
