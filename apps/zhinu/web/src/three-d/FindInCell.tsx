/**
 * Find in the 3D window's row (Qixi Q0099), the same field and pills as a schematic or layout window's: C1.1, GND, U5.
 * What is found is the person's selection in that cell, as a click on the breadboard is: marked on it and on the
 * schematic. Drawn by Niulang's row only while the window shows a breadboard, so a window on a cell of its own opens a
 * connection to it (cell-scope.tsx) no sooner.
 */
import type { Anchor } from "@zhinu/core";
import { useEffect } from "react";
import { CellScope } from "../cell-scope.tsx";
import { useZhinu } from "../context.tsx";
import { findPills } from "../find-pills.ts";
import { toast } from "../table/TableView.tsx";
import { threeDFind } from "../three-d-windows.ts";
import { FindField } from "../WindowBar.tsx";

/** `cell`: the window's own; none: the page's open cell. */
export function FindInCell({ panelId, cell }: { panelId: string; cell: string | undefined }) {
  const z = useZhinu();
  return <CellScope cell={cell ?? z.src.designId} panelId={panelId} setCell={() => undefined}><Field panelId={panelId} /></CellScope>;
}

function Field({ panelId }: { panelId: string }) {
  const { src } = useZhinu(), client = src.client, cell = src.designId;
  useEffect(() => threeDFind.add(panelId), [panelId]);
  // The marks of a cell go when no window shows it (D0518): this one does.
  useEffect(() => (cell ? findPills.hold(cell) : undefined), [cell]);
  const show = (a: Anchor) => void client?.call("selection.set", { origin: "board", anchors: [a], board: [] }).catch((e: Error) => toast(e.message));
  return <FindField panelId={panelId} kind="layout" cell={cell} onPick={() => undefined} onShow={show} />;
}
