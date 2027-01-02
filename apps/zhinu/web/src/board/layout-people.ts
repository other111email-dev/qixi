/**
 * The other people on this cell, on its layout (D0524; the schematic's are in ../people.tsx).
 */
import { type Board, type BoardKey, padKey } from "@zhinu/board";
import type { PersonHere, PointerAt, Project, SessionClient } from "@zhinu/core";
import { useEffect, useRef } from "react";
import { boardKeysFor } from "../board-link.ts";
import { others } from "../people.tsx";
import { type BoardMarker, type BoardViewer, type OverlayView, PEOPLE_MARKS } from "./api.ts";
import { highlightStrings } from "./link-viewer.ts";

/** On the layout: a ring round each part, a frame round each pad the others have selected, and their pointers, in 2D and in 3D (Q0584). */
export function useLayoutPeople(viewer: BoardViewer, client: SessionClient | undefined, people: PersonHere[], board: Board | undefined, project: () => Project | undefined, dark: boolean): void {
  useEffect(() => {
    if (!board || !people.length) return;
    const css = getComputedStyle(document.documentElement);
    const sources = others(people).flatMap((p) => {
      // A pick on a schematic with no board open there has no board keys of its own: this window's link gives them.
      const design = project(), anchors = p.selection?.anchors ?? [];
      const keys: BoardKey[] = [...(p.selection?.board ?? []), ...(design && anchors.length ? boardKeysFor(design, anchors) : [])];
      if (!keys.length) return [];
      const color = css.getPropertyValue(`--person-${p.colour}`).trim();
      const parts = new Set(keys.flatMap((k) => (k.type === "footprint" ? [k.refdes] : [])));
      const pads = new Set(highlightStrings(board, keys));
      const marks = board.footprints.flatMap((f): BoardMarker[] => {
        if (parts.has(f.refdes)) {
          const ps = f.pads.length ? f.pads.map((q) => q.at) : [f.at];
          const at = { x: ps.reduce((a, q) => a + q.x, 0) / ps.length, y: ps.reduce((a, q) => a + q.y, 0) / ps.length };
          return [{ id: `${p.person}:${f.refdes}`, at: { point: at, side: f.side }, color, style: "ring", size: 28, radiusMm: Math.max(...ps.map((q) => Math.hypot(q.x - at.x, q.y - at.y))) }];
        }
        return f.pads.filter((q) => q.number && pads.has(padKey(f.refdes, q.number))).map((q) => ({ id: `${p.person}:${padKey(f.refdes, q.number)}`, at: { point: q.at, side: f.side }, color, style: "pad", padBox: { w: q.size.w, h: q.size.h, rotation: q.rotation ?? 0 } }));
      });
      // The name once, on the first ring.
      const ring = marks.findIndex((m) => m.style === "ring");
      if (ring >= 0) marks[ring] = { ...marks[ring]!, label: p.person };
      const source = `${PEOPLE_MARKS}${p.person}`;
      viewer.setMarkers(source, marks);
      return [source];
    });
    return () => sources.forEach((s) => viewer.setMarkers(s, []));
  }, [viewer, people, board, dark]);

  // Kept beside React: a pointer moves often, and only the overlays need drawing again.
  const now = useRef(people);
  now.current = people;
  const on = people.length > 0;
  useEffect(() => {
    if (!client || !on) return;
    const pointers = new Map<string, PointerAt>();
    const offPointer = client.on("pointer", ({ person, at }) => {
      const was = pointers.get(person);
      if (at) pointers.set(person, at);
      else pointers.delete(person);
      if (at?.view === "layout" || was?.view === "layout") viewer.repaintOverlays();
    });
    const offDraw = viewer.addOverlay((ctx, v: OverlayView) => {
      const css = getComputedStyle(document.documentElement);
      // Where they are, for the browser tests: a canvas says nothing about what is on it.
      const drawn: Record<string, [number, number]> = {};
      for (const [person, at] of pointers) {
        const p = now.current.find((x) => x.person === person && !x.you);
        const q = at.view === "layout" && p ? v.project({ x: at.x, y: at.y }, v.side, at.z) : undefined;
        if (!q || !p) continue;
        drawn[person] = [Math.round(q.x), Math.round(q.y)];
        const color = css.getPropertyValue(`--person-${p.colour}`).trim(), ink = css.getPropertyValue("--person-ink").trim();
        ctx.save();
        ctx.translate(q.x, q.y);
        ctx.fillStyle = color;
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 1.5;
        const arrow = new Path2D("M0 0v14l4-3.4 2.6 6.2 2.6-1.1-2.6-6.1 5.2-.5z");
        ctx.stroke(arrow);
        ctx.fill(arrow);
        ctx.font = "12px system-ui, sans-serif";
        const w = ctx.measureText(person).width + 12;
        ctx.beginPath();
        ctx.roundRect(11, 16, w, 17, 6);
        ctx.fill();
        ctx.fillStyle = ink;
        ctx.textBaseline = "middle";
        ctx.fillText(person, 17, 25);
        ctx.restore();
      }
      ctx.canvas.dataset.pointers = JSON.stringify(drawn);
    });
    return () => {
      offPointer();
      offDraw();
    };
  }, [client, viewer, on]);
}
