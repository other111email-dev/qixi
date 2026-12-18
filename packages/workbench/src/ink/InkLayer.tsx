/**
 * Ink over the views (D0073, D0074): what the views share with the one Draw
 * surface (UniversalInk.tsx, D0107). Draw mode used to be one InkLayer per
 * view, with its own toolbar; now one surface lies over the whole app while
 * drawing and the views only say where they are (draw-mode.ts). This file
 * keeps the bits views use: finding and drawing saved ink, the mapping a
 * design view gives, and the "means something" strokes of D0077.
 */
import { followStrokes, type Overlay, type Project, sameInkSpace, type InkSpace as Space, type Stroke } from "@zhinu/core";
import type { ReactNode } from "react";
import { drawStroke } from "./draw.ts";

type Pt = { x: number; y: number };
export type InkSpace = Space;

/** How a design view maps space units (mm) to screen px, now. */
export interface InkMapping {
  /** Screen (client px) → space units. */
  toSpace(clientX: number, clientY: number): Pt;
  /** Space units → px relative to the view's canvas. */
  toScreen(p: Pt): Pt;
  pxPerUnit: number;
  /** Changes when the view pans or zooms. */
  key: unknown;
}

/** Ink overlays drawn in this space, oldest first. */
export function inkIn(overlays: Record<string, Overlay> | undefined, space: InkSpace): Overlay[] {
  return Object.values(overlays ?? {}).filter((o) => o.kind === "ink" && o.ink && sameInkSpace(o.ink.space, space));
}

/** Draw saved ink with a mapping (for the views when draw mode is off). With `project`, strokes anchored to a part follow it (D0128). */
export function drawInk(ctx: CanvasRenderingContext2D, overlays: Overlay[], toScreen: (p: Pt) => Pt, pxPerUnit: number, dark: boolean, project?: Pick<Project, "sheets">): void {
  for (const o of overlays) for (const s of project ? followStrokes(project, o.ink?.strokes ?? []) : (o.ink?.strokes ?? [])) drawStroke(ctx, s, toScreen, pxPerUnit, dark);
}

export const INK_COLORS = ["red", "blue", "green", "ink"] as const;

/** Strokes that mean something on this view (D0077): while on, new strokes go to its sketch instead of becoming ink. */
export interface InkShapes {
  /** The toggle: "Board shapes". Empty: no toggle (the sheet's old Blocks sketch, shown and cleared only, D0084). */
  label: string;
  title: string;
  on: boolean;
  toggle(on: boolean): void;
  /** The sketch's strokes, in the view's units (shown and erasable while on). */
  strokes: Stroke[];
  onStroke(s: Stroke): void;
  onErase(ids: string[]): void;
  /** Erase everything in this view's sketch (strokes and the shapes made from them, typed ones too): one design undo step. */
  clear?(): void;
  /** The sketch has shapes (some, e.g. typed, have no strokes). */
  hasShapes?: boolean;
  /** Turn ink already on this view into shapes: the commands, and which ink strokes they take (their overlays go in the same batch). */
  adopt?(ink: Stroke[]): { commands: unknown[]; used: string[] } | undefined;
  adoptLabel?: string;
  /** More controls while it's on. */
  extra?: ReactNode;
  /** Select tool, while on: the shape at a point (view units, reach in view units; by its mark or edge, or else anywhere inside it), its box, dragging it by (dx, dy) and deleting it, through the design's commands. */
  pick?(at: Pt, reach: number, inside: boolean): string | undefined;
  box?(id: string): { x: number; y: number; w: number; h: number } | undefined;
  move?(id: string, dx: number, dy: number): void;
  remove?(id: string): void;
}
