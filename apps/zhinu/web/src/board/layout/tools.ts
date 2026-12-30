/**
 * The layout editor's tools (D0260, D0263): one registry that the key strip, the hotkey index (?, D0373), the
 * keys and the left mouse button all read, so a new tool (Check, Route, Pour: batch 12 items 2, 6, 7) is
 * one `registerLayoutTool` call in its own file, imported from all-tools.ts. No toolbar to add to.
 *
 * A tool is either a **mode** (it has `pointer`: it takes the left button while active, Esc leaves it:
 * Box, Path, Route…) or an **action** (it has `run`: Rotate, Flip, Check…). Its key is an action id of
 * core's LAYOUT_ACTIONS (rebindable) or a fixed combo; `strip` lists the situations whose key strip shows
 * it ("layout.idle", "layout.selected", "layout.proposals", "layout.tool.<id>"). `pcbOnly` tools are greyed
 * with "PCB only" on an IC cell (Ben's mockup v2: "Things that only make sense on a board … say PCB only").
 * Card rows add to the selection card, status items to the status line (e6, D0492), never rows of buttons.
 */
import type { Layout, NmPoint, PlaceOp, TechLayer } from "@zhinu/board";
import type { SessionClient } from "@zhinu/core";
import type { ReactNode } from "react";
import type { OverlayView } from "../api.ts";
import type { PointerTool } from "../Board2D.tsx";
import type { EditorState } from "./store.ts";
import type { CardModel } from "./layout-card.ts";

export interface ToolContext {
  client: SessionClient | undefined;
  /** The editor's state now. */
  state(): EditorState;
  layout(): Layout;
  set(patch: Partial<EditorState>): void;
  /** One undo step on the session (D0004); the new revision follows. */
  edit(ops: PlaceOp[], why?: string): Promise<string | undefined>;
  /** Board mm → nm on the editor's grid (Alt held: no snap). */
  snap(p: { x: number; y: number }, free?: boolean): NmPoint;
  /** The active layer. */
  active(): TechLayer | undefined;
  pcb(): boolean;
  /** Redraw the overlays (an in-progress shape moved). */
  redraw(): void;
  /** Draw the overlays again over the cached board, without a React render (a drag's pointer move, e15, D0487). */
  repaint(): void;
  /** Instances / shapes under a board point (mm), honouring 👆 Select. */
  instancesAt(p: { x: number; y: number }): string[];
  shapesAt(p: { x: number; y: number }): string[];
  /** Footprint texts under a board point (mm), smallest first, as "R1#0" (D0326). */
  labelsAt?(p: { x: number; y: number }): string[];
  /** Board mm per screen px now (for hit tolerances). */
  mmPerPx(): number;
  /** "mm" on a board, "µm" on a chip: how numbers are shown. */
  unit(): { name: "mm" | "µm"; perMm: number };
  toast(text: string): void;
  /** Back to the select tool. */
  done(): void;
  /** The window is view only (batch 28 e3, D0488): Select picks for info but doesn't drag. */
  viewOnly?(): boolean;
  /** Other people are on this cell (D0524): a drop says where its parts were picked up. */
  shared?(): boolean;
  /** Whether a layer is shown (👁) in this window: what may be picked on the board (e6, D0492). */
  shown?(layer: string): boolean;
}

export interface LayoutTool {
  id: string;
  title: string;
  /** Strip word when the title is long. */
  short?: string;
  words?: string[];
  /** An action id of LAYOUT_ACTIONS (rebindable), or a fixed combo ("ctrl+alt+c"). */
  key?: string;
  strip?: string[];
  /** Pressed several times in a row: a phone's Tools menu stays open (CommandDef.again). */
  again?: boolean;
  pcbOnly?: boolean;
  /**
   * Whether it changes the cell (batch 28 e3, D0488). View only leaves out every tool that does, from the strip, the
   * keys, find-a-command and menus. Unset counts as changing it (the safer default): a tool that only looks says
   * `edits: false` (Select, Measure, Fit, the active layer, outputs that only read the cell).
   */
  edits?: boolean;
  /** Mode: the left button while active. */
  pointer?(ctx: ToolContext): PointerTool;
  /** Its in-progress drawing, over the board (screen px through `v.project`). */
  draw?(g: CanvasRenderingContext2D, v: OverlayView, ctx: ToolContext): void;
  /** Keys while it's the active mode (Enter, Backspace…); true: used. */
  onKey?(e: KeyboardEvent, ctx: ToolContext): boolean;
  /** Called when the mode starts / stops. */
  start?(ctx: ToolContext): void;
  stop?(ctx: ToolContext): void;
  /** Action: done at once. */
  run?(ctx: ToolContext): void;
  /** Not available now: the reason. */
  disabled?(ctx: ToolContext): string | false | undefined;
  /** What the strip says while this mode is on ("Path", "Box"). */
  label?: string;
  /** Its own prompt over the board while it's on (the Pour tool's net, e6, D0492). */
  prompt?(ctx: ToolContext): ReactNode;
}

/** Something drawn over the board whatever the tool (a route proposal's ghost tracks, D0282). */
export type LayoutOverlay = (g: CanvasRenderingContext2D, v: OverlayView, ctx: ToolContext) => void;
const overlays = new Set<LayoutOverlay>();
export function registerLayoutOverlay(o: LayoutOverlay): () => void {
  overlays.add(o);
  changed();
  return () => {
    overlays.delete(o);
    changed();
  };
}
export const layoutOverlays = (): LayoutOverlay[] => [...overlays];

const tools = new Map<string, LayoutTool>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** Add a tool (or replace one with the same id). Returns the unregister. */
export function registerLayoutTool(t: LayoutTool): () => void {
  tools.set(t.id, t);
  changed();
  return () => {
    if (tools.get(t.id) === t) tools.delete(t.id);
    changed();
  };
}
export const layoutTools = (): LayoutTool[] => [...tools.values()];
/** Whether a tool changes the cell (unset: yes). */
export const toolEdits = (t: Pick<LayoutTool, "edits">): boolean => t.edits !== false;
export const layoutTool = (id: string): LayoutTool | undefined => tools.get(id);
export function onLayoutToolsChanged(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/**
 * The selection card's own rows (e6, D0492): a tool adds what it knows about the picked thing (the pour tool: a pour's
 * net, Refill, Filled / Outlines only and its fill rules). The side panel holds layers only, so sections went.
 */
export interface LayoutCardRow {
  id: string;
  render(card: CardModel, ctx: ToolContext, readOnly: boolean): ReactNode;
}
const cardRows = new Map<string, LayoutCardRow>();
export function registerLayoutCardRow(r: LayoutCardRow): () => void {
  cardRows.set(r.id, r);
  changed();
  return () => {
    if (cardRows.get(r.id) === r) cardRows.delete(r.id);
    changed();
  };
}
export const layoutCardRows = (): LayoutCardRow[] => [...cardRows.values()];

/**
 * Bits of the window's status line (e6, D0492): counts and states that were side-panel sections (the ratsnest, a
 * route in progress, an autoroute running with its Stop). Short words; an action is a link.
 */
export interface LayoutStatusItem {
  id: string;
  order: number;
  render(ctx: ToolContext): ReactNode;
}
const statusItems = new Map<string, LayoutStatusItem>();
export function registerLayoutStatus(i: LayoutStatusItem): () => void {
  statusItems.set(i.id, i);
  changed();
  return () => {
    if (statusItems.get(i.id) === i) statusItems.delete(i.id);
    changed();
  };
}
export const layoutStatusItems = (): LayoutStatusItem[] => [...statusItems.values()].sort((a, b) => a.order - b.order);
