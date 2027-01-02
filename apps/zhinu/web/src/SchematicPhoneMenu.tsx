/**
 * The schematic's Tools menu on a phone (D0555), in even rows as the layout's (D0554): what is drawn with first, what can be done
 * with the picked part under it, then the cell's own things. Checks is there once (it was "Check" too), and KiCad is in
 * Export… only (Ben, 2026-12-31). On a computer the floating bar and the window's row stay as they are.
 */
import { lazyPanel, openHotkeyIndex, PhoneRows } from "@qixi/workbench";
import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import { useZhinu } from "./context.tsx";
import { UndoRedo, type UndoRedoProps } from "./UndoRedo.tsx";
import { openTab } from "./workbench/tabs.ts";

// Loads when Export… is first asked for, as the window's row does (batch 41 p2).
const ExportForm = lazyPanel(() => import("./Interop.tsx"), "ExportForm", null);

export interface PhoneAction { word: string; title: string; run(): void; /** Pressed several times in a row: the menu stays. */ again?: boolean }
export interface SchematicPhoneMenuProps {
  panelId: string;
  cellId: string;
  about?: string | undefined;
  onActivate(): void;
  /** What the bar's button says. */
  tool: string;
  picked?: string | undefined;
  /** Left out where this person, or this window, doesn't edit. */
  edit?: { tools: { word: string; title: string; on: boolean; run(): void }[]; picked: PhoneAction[]; undoRedo: UndoRedoProps } | undefined;
  cell: ReactNode;
  viewOnly: ReactNode;
  notes: ReactNode;
  /** Highlight net (D0586). */
  highlight: ReactNode;
  find: ReactNode;
  fit(): void;
}

export function SchematicPhoneMenu(p: SchematicPhoneMenuProps) {
  const z = useZhinu(), here = p.cellId === z.src.designId, [exporting, setExporting] = useState(false);
  return (
    <>
      <PhoneRows order={0} tool={p.tool} picked={p.picked} undo={p.edit?.undoRedo.undo}>
        {p.edit && (
          <div role="toolbar" aria-label="Edit">
            <div className="key-strip phone-even">
              {p.edit.tools.map((t) => <button key={t.word} type="button" className={`chip${t.on ? " on" : ""}`} aria-pressed={t.on} title={t.title} onClick={t.run}>{t.word}</button>)}
            </div>
            {p.edit.picked.length > 0 && (
              <div className="key-strip phone-even">
                {p.edit.picked.map((a) => <button key={a.word} type="button" className="chip" title={a.title} onClick={a.run} {...(a.again ? { "data-again": "" } : {})}>{a.word}</button>)}
              </div>
            )}
            <div className="key-strip phone-even"><UndoRedo {...p.edit.undoRedo} /></div>
          </div>
        )}
      </PhoneRows>
      <PhoneRows order={1} about={p.about}>
        <div className="win-bar win-row layout-row" onPointerDownCapture={p.onActivate} data-cell={p.cellId} data-kind="schematic" data-panel={p.panelId}>
          <div className="phone-even">{p.cell}{p.viewOnly}</div>
          {p.find && <div className="phone-even">{p.find}</div>}
        </div>
        {/* As a strip's: what is pressed here wants the sheet seen again, so the menu closes (PhoneFoot). */}
        <div className="key-strip phone-even">{p.highlight}{p.notes}</div>
        <div className="key-strip phone-even" role="toolbar" aria-label="Look and check">
          {here && <button type="button" className={`chip${z.erc ? " on" : ""}`} aria-pressed={!!z.erc} data-testid="view-bar-checks" onClick={() => z.toggleErc()} title="Electrical check (ERC) of this cell: the findings on the sheet. Again to hide them">Checks</button>}
          {here && <button type="button" className="chip" data-testid="view-bar-netlist" onClick={() => openTab({ tab: "table", table: "nets" })} title="The Netlist window: this cell's nets (D0517)">Netlist</button>}
          <button type="button" className="chip" onClick={p.fit} title="The whole sheet">Fit</button>
        </div>
      </PhoneRows>
      <PhoneRows order={3}>
        <div className="key-strip phone-even" role="toolbar" aria-label="Everything else">
          <button type="button" className="chip" onClick={() => openHotkeyIndex()}>All commands</button>
          {here && <button type="button" className="chip" data-testid="view-bar-export" onClick={() => setExporting(true)} title="Export the schematic: KiCad, PDF, SPICE and other tools' netlists">Export…</button>}
        </div>
      </PhoneRows>
      {exporting && createPortal(<ExportForm section="tool" view="schematic" onClose={() => setExporting(false)} />, document.body)}
    </>
  );
}
