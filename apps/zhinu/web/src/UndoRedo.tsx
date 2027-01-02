/**
 * Undo | Redo as one button in two halves (Ben, 2026-12-31: "one merged split pill"), in the phone's menus of the schematic
 * and the layout (D0554, D0555). A half with nothing to do is greyed where it stands, so the other never moves under a
 * finger; the menu stays open for the next press (`data-again`, PhoneFoot).
 */
import { useEffect, useState } from "react";
import type { SessionClient } from "@zhinu/core";

export interface UndoRedoProps { canUndo: boolean; canRedo: boolean; undo(): void; redo(): void }

export function UndoRedo(p: UndoRedoProps) {
  return (
    <div className="chip-group undo-redo" role="group" aria-label="Undo or redo" data-again="">
      <button type="button" className="chip" disabled={!p.canUndo} title={p.canUndo ? "Undo your last change" : "Nothing of yours to undo"} onClick={p.undo}>Undo</button>
      <button type="button" className="chip" disabled={!p.canRedo} title={p.canRedo ? "Redo what you undid" : "Nothing of yours to redo"} onClick={p.redo}>Redo</button>
    </div>
  );
}

/**
 * Whether this person has something to undo and to redo in the open cell: the session's to say, as each has their own changes
 * (D0362). Asked again when the cell changed (`changed`). Until it answers, and where it can't, both can be pressed: the press says so itself.
 */
export function useUndoable(client: SessionClient | undefined, on: boolean, changed: unknown): { undo: boolean; redo: boolean } {
  const [can, setCan] = useState({ undo: true, redo: true });
  useEffect(() => {
    if (!client || !on) return;
    let old = false;
    client.call("query.undoable", {}).then((r) => { if (!old) setCan(r); }, () => { if (!old) setCan({ undo: true, redo: true }); });
    return () => void (old = true);
  }, [client, on, changed]);
  return can;
}
