/**
 * What moved from the Workspace tree into the schematic and layout windows' rows (batch 34 w1, Qixi Q0029; mockup
 * workspace-tree-batch-34.html revision 2), and what batch 35 n1 (D0516) made of the outputs. A window's row has,
 * after its own controls:
 *  - **Checks**: the schematic's ERC (the same switch as the floating toolbar's Check), the layout's DRC + LVS card;
 *  - **Netlist** (schematic): the Netlist window (batch 35 n2, D0517: Nets and Interconnect merged, with pivots; the Interconnect chip went);
 *  - **Export…** (schematic): the Export… form on "For another tool" (KiCad, PDF, SPICE, other tools' netlists), with
 *    the schematic's earlier exports inside and Show in Files. The layout's Export… is in its own row (BoardPanel),
 *    the same form on "To make it" with the fab files inside.
 * The Outputs ▾ menus went (Ben, 2026-12-12: "then might as well reduce to just a "Netlist" button"); the BOM is
 * BOM & configs' (its Export BOM…). Words on buttons, the shared `.chip` style (Q0003, D0352).
 */
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useZhinu } from "./context.tsx";
import { showLayoutChecks } from "./board/CheckPane.tsx";
import { lazyPanel } from "@qixi/workbench";
import { openTab } from "./workbench/tabs.ts";

// The export form's code (Interop.tsx) loads when Export… is first asked for (batch 41 p2, F20).
const ExportForm = lazyPanel(() => import("./Interop.tsx"), "ExportForm", null);

export function ViewBarChips({ kind, cell }: { kind: "schematic" | "layout"; cell: string }) {
  const z = useZhinu();
  const here = cell === z.src.designId;
  const [exporting, setExporting] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  if (!cell) return null;
  const doc = btn.current?.ownerDocument ?? document;
  return (
    <>
      {kind === "schematic" ? (
        here && <button type="button" className={`chip${z.erc ? " on" : ""}`} aria-pressed={!!z.erc} data-testid="view-bar-checks" onClick={() => z.toggleErc()} title="Electrical check (ERC) of this cell: the findings on the sheet. Click again to hide them">Checks</button>
      ) : (
        // The layout's checks card is the layout add-on's (BoardPanel shows it only while the editor is on, D0127):
        // with the add-on off a Checks chip would do nothing (batch 35 fix K).
        z.has("layout") && <button type="button" className="chip" data-testid="view-bar-checks" onClick={() => showLayoutChecks(cell)} title="Checks of this layout: DRC and LVS, on a card over the board">Checks</button>
      )}
      {kind === "schematic" && here && (
        <>
          <button type="button" className="chip" data-testid="view-bar-netlist" onClick={() => openTab({ tab: "table", table: "nets" })} title="The Netlist window: this cell's nets, grouped by net, connector / board or part; on a system, also one layer up (D0517)">Netlist</button>
          <button ref={btn} type="button" className="chip" data-testid="view-bar-export" aria-haspopup="dialog" disabled={!z.project} onClick={() => setExporting(true)} title="Export the schematic: KiCad, PDF, SPICE and other tools' netlists; earlier exports are listed inside (or ask the chat)">Export…</button>
        </>
      )}
      {exporting && createPortal(<ExportForm section="tool" view="schematic" onClose={() => setExporting(false)} />, doc.body)}
    </>
  );
}
