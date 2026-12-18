/**
 * The board sketch drawn on the board view itself (D0077, replacing the
 * ✎ Board sketch panel of D0085). A design with no board yet shows a blank
 * mm grid; in ✎ Draw, the ▭ Board toggle sends strokes to the design's board
 * sketch (one per design, made with the first stroke at 1 mm per unit), and
 * plain code (recognizeBoardStroke) reads them: a closed stroke is the
 * outline, small circles holes, marks on the edge connectors, hatching
 * keep-outs. The board view then shows the starter board the sketch makes
 * (sketchBoard), so the person sees the board they're drawing.
 *
 * The view is in board mm; the sketch is in its units (mm / mmPerUnit), so a
 * typed dimension still rescales it.
 */
import { BOARD_SCHEMA_VERSION, Board } from "@zhinu/board";
import { bbox, boardSketches, freeWhiteboardName, outlineOf, type Project, recognizeBoardStroke, scaleFor, type SessionClient, type Sketch, sketchConnectorParts, sketchParts, type Stroke } from "@zhinu/core";
import { starterBoardFromSketch, writeStarterPcb } from "@zhinu/kicad-io";
import { useMemo, useRef, useState } from "react";
import type { InkShapes } from "@qixi/workbench";
import { download } from "../local.ts";
import { pickShape, shapeBox } from "./board-draw.ts";
import { clearSketch, runner, useInflight } from "./SheetBlocks.tsx";


const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
const fmt = (v: number) => (Math.round(v * 10) / 10).toString();

/** The design's board sketch: the scaled one with an outline first (D0085). */
export const designBoardSketch = (project: Project | undefined): Sketch | undefined => (project ? boardSketches(project)[0] : undefined);

/** Nothing on it yet: what the board view shows for a design with no board, to draw on. */
export function blankBoard(): Board {
  return Board.parse({ boardSchemaVersion: BOARD_SCHEMA_VERSION, source: { format: "other", files: [] }, outline: [], layers: [], footprints: [] });
}

/** A stroke in other units: points and width × k. */
export const scaleStroke = (s: Stroke, k: number): Stroke => (k === 1 ? s : { ...s, width: s.width * k, points: s.points.map((p) => ({ ...p, x: p.x * k, y: p.y * k })) });

/** The "Board shapes" mode of the board view's ink toolbar. */
export function useBoardSketchInk(o: { client: SessionClient | undefined; project: Project | undefined; on: boolean; setOn(on: boolean): void }): InkShapes {
  const run = runner(o.client);
  const k = designBoardSketch(o.project);
  const mm = k?.mmPerUnit ?? 1;
  /** The sketch being made by the first stroke, until the session has it. */
  const making = useRef<string | undefined>(undefined);
  if (k) making.current = undefined;
  const inflight = useInflight(k);
  // Shown in board mm.
  const strokes = inflight.base().strokes.map((s) => scaleStroke(s, mm));

  const parts = useMemo(() => (o.project ? sketchParts(o.project) : []), [o.project?.sheets]);
  const connectorParts = useMemo(() => (o.project ? sketchConnectorParts(o.project) : []), [o.project?.sheets]);
  const [placeRef, setPlaceRef] = useState("");
  const placed = new Set(k?.shapes.flatMap((s) => (s.kind === "connector" && s.ref ? [s.ref.toUpperCase()] : [])));
  const nextUnplaced = (after: string) => {
    const i = connectorParts.findIndex((p) => p.ref === after);
    return connectorParts.slice(i + 1).concat(connectorParts.slice(0, i)).find((p) => !placed.has(p.ref.toUpperCase()) && p.ref !== after)?.ref ?? "";
  };

  const outline = k ? outlineOf(k) : undefined;
  const [side, setSide] = useState<"w" | "h">("w");
  const [dim, setDim] = useState("");
  const setScale = () => {
    const n = Number(dim);
    if (!k || !outline || !(n > 0)) return toast("Type the board's real width or height in mm");
    const b = bbox(outline);
    void run([{ type: "sketch.scale", args: { sketch: k.id, mmPerUnit: scaleFor(side === "w" ? b.w : b.h, n) } }], `the board is ${n} mm ${side === "w" ? "wide" : "high"}`);
    setDim("");
  };
  const downloadPcb = () => {
    const joined = o.project && k ? starterBoardFromSketch(o.project, k) : undefined;
    if (!joined) return toast("Draw the board outline first");
    download(`${o.project!.rootFile.replace(/\.kicad_sch$/, "")}.kicad_pcb`, new Blob([writeStarterPcb(joined.board).text], { type: "text/plain" }));
    if (joined.warnings.length) toast(joined.warnings.join(" · "));
  };
  const size = outline && k ? `${fmt(bbox(outline).w * mm)} × ${fmt(bbox(outline).h * mm)} mm` : undefined;

  return {
    label: "Board shapes",
    title: "Draw the board: a closed shape is the outline, small circles mounting holes, a mark on an edge a connector, hatching a keep-out (plain code, no AI). The layout view shows the starter board as you draw.",
    on: o.on,
    toggle: o.setOn,
    strokes,
    onStroke(s) {
      const u = scaleStroke(s, 1 / mm);
      const id = k?.id ?? making.current ?? newId();
      const create = k || making.current ? [] : [{ type: "sketch.create", args: { id, name: freeWhiteboardName(o.project?.sketches, "Board", false), board: true, mmPerUnit: 1 } }];
      if (create.length) making.current = id;
      let shapes = recognizeBoardStroke({ shapes: inflight.base().shapes, mmPerUnit: k?.mmPerUnit ?? 1 }, u, newId);
      // A connector mark takes the part chosen to place, if any.
      shapes = shapes.map((x) => (x.kind === "connector" && placeRef ? { ...x, ref: placeRef, label: parts.find((p) => p.ref === placeRef)?.value || placeRef } : x));
      if (shapes.some((x) => x.kind === "connector" && placeRef)) setPlaceRef(nextUnplaced(placeRef));
      inflight.add(u, shapes);
      const cmds: unknown[] = [...create, { type: "sketch.strokes.add", args: { sketch: id, strokes: [u] } }, ...(shapes.length ? [{ type: "sketch.shapes.put", args: { sketch: id, shapes } }] : [])];
      void run(cmds, shapes.length ? `drew ${shapes.map((x) => `a ${x.kind}`).join(", ")} on the board (plain code, no model)` : "drew on the board sketch").then((r) => {
        if (!r) ((making.current = undefined), inflight.drop(u.id));
      });
    },
    onErase(ids) {
      if (k) void run([{ type: "sketch.strokes.remove", args: { sketch: k.id, ids } }], "erased board sketch ink");
    },
    hasShapes: !!k?.shapes.length,
    // Select (D0084): pick a shape, drag it (sketch.shapes.move: connectors slide along the edge), delete it with its ink.
    pick(at, reach, inside) {
      return k ? pickShape(k, { x: at.x / mm, y: at.y / mm }, reach / mm, inside)?.id : undefined;
    },
    box(id) {
      const s = k?.shapes.find((x) => x.id === id);
      if (!k || !s) return undefined;
      const b = shapeBox(k, s);
      return { x: b.x * mm, y: b.y * mm, w: b.w * mm, h: b.h * mm };
    },
    move(id, dx, dy) {
      const s = k?.shapes.find((x) => x.id === id);
      if (k && s) void run([{ type: "sketch.shapes.move", args: { sketch: k.id, ids: [id], dx: dx / mm, dy: dy / mm } }], `moved a ${s.kind} on the board sketch`);
    },
    remove(id) {
      const s = k?.shapes.find((x) => x.id === id);
      if (!k || !s) return;
      const cmds: unknown[] = [{ type: "sketch.shapes.remove", args: { sketch: k.id, ids: [id] } }, ...(s.strokes.length ? [{ type: "sketch.strokes.remove", args: { sketch: k.id, ids: s.strokes } }] : [])];
      void run(cmds, `deleted a ${s.kind} from the board sketch`);
    },
    clear() {
      if (k && (k.strokes.length || k.shapes.length)) void run(clearSketch(k), "cleared the board sketch");
    },
    extra: (
      <span className="board-sketch-extra">
        {size ? <span className="bs-size" title="The board's size">{size}</span> : <span className="bs-size muted">Draw the outline</span>}
        {outline && (
          <form onSubmit={(e) => (e.preventDefault(), setScale())} title="Type one real dimension to rescale the sketch">
            <select value={side} onChange={(e) => setSide(e.target.value as "w" | "h")} aria-label="Which dimension">
              <option value="w">width</option>
              <option value="h">height</option>
            </select>
            <input type="number" min={0.1} step="any" value={dim} onChange={(e) => setDim(e.target.value)} placeholder="mm" aria-label="Real length (mm)" onKeyDown={(e) => e.stopPropagation()} />
            <button type="submit" className="mini">Set</button>
          </form>
        )}
        {connectorParts.length > 0 && (
          <select value={placeRef} onChange={(e) => setPlaceRef(e.target.value)} aria-label="Connector to place" title="The schematic connector the next mark on an edge places">
            <option value="">connector: no part</option>
            {connectorParts.map((p) => (
              <option key={p.ref} value={p.ref}>{p.ref} · {p.value}{placed.has(p.ref.toUpperCase()) ? " ✓" : ""}</option>
            ))}
          </select>
        )}
        {outline && <button className="mini" onClick={downloadPcb} title="Download the starter .kicad_pcb (Export to KiCad writes it beside the schematic too)">Download .kicad_pcb</button>}
      </span>
    ),
  };
}
