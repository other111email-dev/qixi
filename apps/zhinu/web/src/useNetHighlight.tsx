/**
 * The schematic's Highlight net (D0586): on, a click on a wire, pin, label or power symbol lights its whole net (the same
 * tint as every other highlight, overlays.ts `tintKeys`) and lines join its separate pieces. One window's own, only to
 * look at: nothing is written to the cell, and while it is on a press picks up no part.
 *
 * KiCad 9.0.8, eeschema/tools/sch_editor_control.cpp: HighlightNet (the key: the net under the cursor),
 * HighlightNetCursor (the tool: each click lights the net there, a click on nothing clears it).
 */
import { type Keymap, type NetlistResult, type Point, type Project, showCombo } from "@zhinu/core";
import type { Scene, Theme } from "@zhinu/render";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Tint, View } from "./draw.ts";
import { drawNetLines, joinPieces, netAt, netElsewhere, netPieces, powerNet, textsUnder } from "./net-highlight.ts";
import { parsePinKey } from "./pin-marks.ts";
import type { ViewerTool } from "./Viewer.tsx";

interface Options {
  project: Project | undefined;
  scene: Scene | undefined;
  netlist: NetlistResult | undefined;
  /** Changes when the window shows another cell: the highlight goes. */
  cell: string;
  view: View | undefined;
  color: string;
  keymap: Keymap;
  selection: readonly { id: string; kind: string }[];
  deselect(): void;
  /** The editor holds no tool (Select): with another one, Highlight net is off. */
  idle: boolean;
  /** Put the editor's tool away. */
  release(): void;
  sheetName(path: string): string;
  goTo(path: string): void;
}

/** What a click may miss by, px: a mouse, a finger (half of WCAG 2.2's 24 px target, as Viewer.tsx). */
const MOUSE = 5, FINGER = 12;

export function useNetHighlight(o: Options) {
  const [on, setOn] = useState(false);
  const [picked, setPicked] = useState<string>();
  const { project, scene, netlist } = o;
  // Renamed or deleted meanwhile: nothing is lit.
  const known = useMemo(() => new Set(on ? netlist?.itemNets.values() : []), [on, netlist]);
  const net = on && picked && known.has(picked) ? picked : undefined;
  const pointer = useRef<Point>(undefined);
  const byTouch = useRef(false);
  const off = () => (setOn(false), setPicked(undefined));
  useEffect(off, [o.cell]);
  useEffect(() => {
    if (!o.idle) off();
  }, [o.idle]);

  const start = () => {
    if (!o.idle) o.release();
    setOn(true);
  };
  const light = (name: string | undefined) => {
    setPicked(name);
    // The selection's own colour would cover the net's.
    if (name && o.selection.length) o.deselect();
  };
  const netOf = (at: Point) => (scene && netlist && project && o.view ? netAt(at, (byTouch.current ? FINGER : MOUSE) / o.view.scale, scene, netlist.itemNets, project) : undefined);
  const selectedNet = () => {
    if (!scene || !netlist || !project) return undefined;
    for (const x of o.selection) {
      const pin = x.kind === "pin" ? parsePinKey(x.id) : undefined;
      const name = pin ? netlist.itemNets.get(`${scene.path}|${pin.id}|${pin.pin}`) : x.kind === "symbol" ? powerNet(project.sheets[scene.file], scene.path, x.id, netlist.itemNets) : netlist.itemNets.get(`${scene.path}|${x.id}`);
      if (name) return name;
    }
    return undefined;
  };
  const toggle = () => {
    if (on) return off();
    start();
    light(selectedNet());
  };
  /** The key: the net under the pointer, else as the button. */
  const key = () => {
    const p = pointer.current, v = o.view;
    byTouch.current = false;
    const under = p && v ? netOf({ x: (p.x - v.ox) / v.scale, y: (p.y - v.oy) / v.scale }) : undefined;
    if (!under || under === net) return toggle();
    start();
    light(under);
  };

  const lit = useMemo(() => {
    if (!net || !scene || !netlist || !project) return undefined;
    const pieces = netPieces(net, scene, netlist.itemNets, project), links = joinPieces(pieces);
    return { net, pieces: pieces.length, links, texts: textsUnder(links, scene), elsewhere: netElsewhere(net, scene, netlist.itemNets) };
  }, [net, scene, netlist, project?.sheets]);

  const keys = o.keymap.highlightNet.map(showCombo).join("/");
  const chip: ReactNode = (
    <button type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} data-testid="highlight-net" onClick={toggle}
      title={`Click a wire, pin, label or power symbol: its whole net lights up, with lines between its pieces${keys ? ` (${keys})` : ""}. Nothing in the cell changes`}>Highlight net</button>
  );
  const next = lit?.elsewhere[0];
  const line: ReactNode = on && (
    <div className="elsewhere-line" role="status" data-testid="net-line">
      <span>{!lit ? "Click a wire, pin, label or power symbol" : `${lit.net}${lit.links.length ? `: ${lit.links.length + 1} pieces here` : lit.pieces > 1 ? `: ${lit.pieces} pieces here` : ""}${next ? `${lit.links.length ? "," : ":"} also on ${lit.elsewhere.length > 1 ? `${lit.elsewhere.length} other sheets` : `sheet ${o.sheetName(next)}`}` : ""}`}</span>
      {lit?.elsewhere.slice(0, 3).map((p) => (
        <button key={p} type="button" className="mini" onClick={() => o.goTo(p)} title={`Open sheet ${o.sheetName(p)}; the net stays lit`}>{lit.elsewhere.length > 1 ? o.sheetName(p) : "Go to"}</button>
      ))}
      <button type="button" className="mini" onClick={off} aria-label="Stop highlighting" title="Stop highlighting (Esc)">×</button>
    </div>
  );

  return {
    on,
    /** The net that is lit. */
    net,
    chip,
    line,
    key,
    /** Esc: true when there was something to end. */
    cancel: () => on && (off(), true),
    /** Which kind of pointer pressed, for how near is near enough. */
    pressed: (kind: string) => void (byTouch.current = kind === "touch"),
    /** Where the pointer is over the drawing, px. */
    hover: (at: Point | undefined) => void (pointer.current = at),
    /** In the editor's tool's place while it is on. */
    tool: (editor: ViewerTool | undefined): ViewerTool | undefined =>
      on
        ? {
            cursor: "crosshair",
            ...(editor?.move ? { move: editor.move } : {}),
            tap: (p, hit) => {
              const name = netOf(p);
              if (name || !hit) light(name);
              return true;
            },
          }
        : editor,
    draw: (ctx: CanvasRenderingContext2D, v: View, theme: Theme, tint: Tint) => {
      // For tests (b60-net-highlight.spec.ts): the net and the lines drawn, in sheet mm.
      ctx.canvas.setAttribute("data-net-lines", lit ? JSON.stringify({ net: lit.net, pieces: lit.pieces, links: lit.links }) : "");
      if (lit?.links.length && scene) drawNetLines(ctx, v, { ...lit, color: o.color }, scene, theme, tint);
    },
    /** Redraw when this changes. */
    drawn: lit,
  };
}
