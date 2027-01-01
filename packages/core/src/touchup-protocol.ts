/**
 * Touch-ups of the open cell's own board (D0551): teardrops and stitching vias. The work is @zhinu/board's (teardrops.ts,
 * stitching.ts) with the rules the design check uses; what comes back is one layout edit: done at once for a person, a
 * proposal for an agent that may not edit directly. Lengths in mm.
 */

/** The longest lists a touch-up takes: what a set was made with is kept with the board, and everyone waits while it is written. */
export const TOUCHUP_LIMITS = { /** Parts, pads, vias, tracks, nets, pours, sets. */ list: 1000, /** Corners of an area. */ corners: 200 };

export interface TeardropParams {
  /** `add` replaces the ones already there. */
  action: "add" | "remove";
  /** Pads of these parts; pads by name ("R1.2"); vias by index; what these tracks end on; only these nets. None of them: the whole board. */
  parts?: string[];
  pads?: string[];
  vias?: number[];
  tracks?: string[];
  nets?: string[];
  padKinds?: "all" | "tht" | "smd" | "none";
  onVias?: boolean;
  trackEnds?: boolean;
  roundOnly?: boolean;
  /** Of the pad's or via's size. */
  lengthRatio?: number;
  widthRatio?: number;
  maxLength?: number;
  maxWidth?: number;
  widthFilter?: number;
  curved?: boolean;
  twoTracks?: boolean;
  padsInZones?: boolean;
  why?: string;
}

export interface StitchParams {
  /** `again`: the set `set` made anew as it was, but for what is given here. `remove`: `sets`, those of `nets`, or all. */
  action: "add" | "again" | "remove" | "list";
  kind?: "grid" | "track" | "edge";
  net?: string;
  /** Pours by index. */
  zones?: number[];
  tracks?: string[];
  alongNets?: string[];
  area?: { x: number; y: number }[];
  pitch?: number;
  stagger?: boolean;
  gap?: number;
  diameter?: number;
  drill?: number;
  underParts?: boolean;
  set?: string;
  sets?: string[];
  nets?: string[];
  why?: string;
}

export interface TouchupResult {
  rev: number;
  text: string;
  made: number;
  removed: number;
  /** An agent's change waits for a person. */
  proposal?: string;
  /** Kept as made (an agent in Auto). */
  kept?: boolean;
  /** Stitching: the set made. */
  set?: string;
  sets?: { set: string; net: string | null; kind: "grid" | "track" | "edge"; vias: number; pitch: number; diameter: number; drill: number }[];
  /** The design check's errors before and after, pours filled again. */
  errors?: { before: number; after: number };
}

export interface TouchupMethods {
  "layout.teardrops": { params: TeardropParams; result: TouchupResult };
  "layout.stitch": { params: StitchParams; result: TouchupResult };
}
