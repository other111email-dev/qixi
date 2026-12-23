/**
 * Who the companion is (D0235): the companion code (roaming, breaks, night, moods, its settings) is one, and
 * each tool gives it a character: how it draws, its name and lines, and optionally a helper that comes in
 * while work runs (Niulang's ox, Niulang D0021). Zhinü's is characters/zhinu.ts, Niulang's characters/niulang.ts.
 */
import type { Bubble, Mood } from "./logic.ts";
import type { Her } from "./scene.ts";

export interface HelperFrame {
  t: number;
  /** Walking in or out, or resting while the work runs. */
  walking: boolean;
  /** 1: facing right; -1: left (how the art is drawn). */
  face: 1 | -1;
  dark: boolean;
}

/** Someone who comes in while work runs (the agent's turn, a long read) and leaves after. */
export interface Helper {
  /** Canvas size in sprite pixels; shown at 2×. */
  w: number;
  h: number;
  /** Its name, for the label people and screen readers get. */
  name: string;
  draw(g: CanvasRenderingContext2D, f: HelperFrame, animate: boolean): void;
  /** How long (ms from `f.t`) its drawing stays the same; without it, it's drawn on every frame (batch 41 p1). */
  changesIn?(f: HelperFrame, animate: boolean): number;
}

export interface Character {
  /** For data attributes and tests: "zhinu", "niulang". */
  id: string;
  /** "Zhinü". */
  name: string;
  /** Accessible label of the clickable sprite, given the mood now. */
  label(mood: Mood): string;
  /** Tooltip on the sprite. */
  title: string;
  /** Lines said when clicked, in turn. */
  pokes: string[];
  /** What the break, late and welcome-back bubbles say. */
  bubbles: Record<Bubble["kind"], string>;
  /** The line during a break, given the time left ("4:59"). */
  breakLine(left: string): string;
  /** Said when the app's name button calls the companion over. */
  called: string;
  /** The Wander chip's tooltip. */
  wanderTitle: string;
  /** The last line of the settings card. */
  settingsHint: string;
  /** Draws the companion on its canvas (CW × CH sprite pixels, scene.ts). */
  draw(g: CanvasRenderingContext2D, h: Her, animate: boolean): void;
  /**
   * How long (ms from `h.t`) the drawing stays the same if nothing else changes (scene.ts herChangesIn): the
   * companion draws again only then (batch 41 p1, F19). Without it, it's drawn on every frame.
   */
  changesIn?(h: Her, animate: boolean): number;
  helper?: Helper;
}
