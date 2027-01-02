/**
 * Several people on one cell (Zhinü D0524, zhinu/v6): who is here, what each has selected and points at, and who is
 * told when someone else moves what they moved. A person is a name, on any number of windows (Q0058 says whose a
 * signed-in window is); their agents work for them and aren't listed.
 */
import type { BoardKey } from "@zhinu/board";
import type { AccessLevel } from "./access-protocol.ts";
import type { Anchor } from "./overlays.ts";

/** How many colours people get (the theme's `--person-1` … `--person-6`); one more person gets the first again. */
export const PERSON_COLOURS = 6;

export interface PersonHere {
  person: string;
  /** 1 to PERSON_COLOURS: the same for everyone who looks, for as long as they are connected. */
  colour: number;
  /** The person this list was sent to. */
  you?: true;
  /** What they may do, when people sign in (Q0058). */
  level?: AccessLevel;
  /** What they have selected on this cell, in both forms (as `Selection`); not on your own line. */
  selection?: { anchors: Anchor[]; board: BoardKey[] };
}

/** Where a pointer is: a sheet (mm, by instance path) or the 2D layout (board mm). */
export type PointerAt =
  | { view: "schematic"; path: string; x: number; y: number }
  /** Board mm; `z` from a 3D view: how high over the board's middle plane (below it: negative), e.g. on top of a part. */
  | { view: "layout"; x: number; y: number; z?: number }
  /**
   * Any other window of a cell (Qixi Q0584): `on` names what it shows, the same on every screen ("3d:<cell>",
   * "drawing:<id>"); the place is in that window's own mm. `part`: the place is in this part's own coordinates, so it
   * stays on the part wherever another person's view has it (taken apart, a joint turned).
   */
  | { view: "window"; on: string; x: number; y: number; z?: number; part?: string };

export interface PeopleMethods {
  /** Who is on this connection's cell (Niulang: its open item). Empty when nothing is open. */
  "people.list": { params: Record<string, never>; result: PersonHere[] };
  /** The parts picked in this window's layout, for the other people's screens only: not this person's own selection. */
  "selection.show": { params: { parts: string[] }; result: null };
  /** This window's pointer, for the other people on its cell; null: it left. Never saved; an agent has none. */
  "pointer.set": { params: { at: PointerAt | null }; result: null };
}

export interface PeopleEvents {
  /** Who is here, or what another person has selected, changed. */
  people: PersonHere[];
  /** Another person's pointer moved (null: it left). */
  pointer: { person: string; at: PointerAt | null };
  /** Someone else moved parts this person had moved last (the later one stays). `parts`: reference designators. */
  movedAfterYou: { by: string; agent?: true; parts: string[]; view: "schematic" | "layout" };
  /** A change of this person's (or their agent's) also changed what parts are ordered as (Zhinü D0557), in words. */
  orderFollowed: { text: string };
}
