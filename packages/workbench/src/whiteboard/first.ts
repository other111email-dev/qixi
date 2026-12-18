/**
 * "Whiteboards opens with a whiteboard ready" (Zhinü D0161, shared by Zhinü D0348, batch 15 item 3): opened on a
 * design or an item with no whiteboard of its own, the panel makes "Whiteboard 1", so the person can draw at once.
 * Once per design / item in this page (closing and reopening the window, or an undo of the new board, doesn't make
 * another), only for someone who can edit (a viewer sees the empty note), and only once the list has been read
 * (an empty list that is still loading isn't "none").
 *
 * Both apps use this: Zhinü's whiteboard panel (design commands) and the shared `Whiteboard` (Niulang's,
 * `kb.whiteboard.*`). The rule is plain code here; `useFirstWhiteboard` is the React side.
 */
import { useEffect } from "react";

export interface FirstWhiteboardState {
  /** The design or item the whiteboards are with (undefined: nothing open, nothing made). */
  key: string | undefined;
  /** The list of its whiteboards has been read. */
  ready: boolean;
  canEdit: boolean;
  /** How many whiteboards it has of its own (a knowledge base's shared ones don't count). */
  count: number;
}

/** Keys a first whiteboard was made for in this page: shared by every whiteboard window. */
const madeInPage = new Set<string>();

/** Should a first whiteboard be made now? Marks the key as done when the answer is yes (so it is asked once). */
export function wantFirstWhiteboard(s: FirstWhiteboardState, made: Set<string> = madeInPage): boolean {
  if (!s.key || !s.ready || !s.canEdit || s.count > 0 || made.has(s.key)) return false;
  made.add(s.key);
  return true;
}

/** Was a first whiteboard made (or asked for) for this key in this page? (The empty note: "Making Whiteboard 1…" until then.) */
export const firstWhiteboardMade = (key: string | undefined, made: Set<string> = madeInPage) => !!key && made.has(key);

/** Makes the first whiteboard (`make`) when `wantFirstWhiteboard` says so. */
export function useFirstWhiteboard(s: FirstWhiteboardState, make: () => void): void {
  useEffect(() => {
    if (wantFirstWhiteboard(s)) make();
  }, [s.key, s.ready, s.canEdit, s.count]);
}
