/**
 * The layout's Tools menu on a phone (D0554; Ben, 2026-12-31: "the whole point is AI first so human mostly review"): rows
 * split evenly over the whole width. First what is looked at (the cell, View or Edit, 2D or 3D, which side, Find), then
 * what a reviewer needs; the few drawing tools come from the layout editor, only in Edit. On a computer BoardPanel's row stays.
 */
import { openHotkeyIndex, PhoneRows, runCommand, commandById, useCommandsVersion } from "@qixi/workbench";
import type { ReactNode } from "react";

/** One of a few, as one button in parts (the menu of windows has Auto | Light | Dark so). */
function Split<T extends string>({ label, now, of, set }: { label: string; now: T; of: readonly (readonly [T, string])[]; set(v: T): void }) {
  return (
    <div className="chip-group" role="group" aria-label={label}>
      {of.map(([v, word]) => <button key={v} type="button" className={`chip${now === v ? " on" : ""}`} aria-pressed={now === v} onClick={() => set(v)}>{word}</button>)}
    </div>
  );
}

export interface PhoneMenuProps {
  /** A board is shown; without one only the cell, Find and the commands. */
  board: boolean;
  about?: string | undefined;
  attrs?: Record<string, string> | undefined;
  onActivate?: (() => void) | undefined;
  cell: ReactNode;
  find: ReactNode;
  /** View or Edit; "never": nobody can edit here (a board file, or no right to), said in words. */
  hand?: "view" | "edit" | "never" | undefined;
  setEdit(on: boolean): void;
  mode: "2d" | "3d";
  setMode(m: "2d" | "3d"): void;
  side: "top" | "bottom";
  setSide(s: "top" | "bottom"): void;
  layers: ReactNode;
  checks: ReactNode;
  /** The layout editor is here, and with it Measure. */
  editor: boolean;
  fit(): void;
  /** Shown only now and then (the STEP model in 3D), in a row of its own. */
  more?: ReactNode;
  onExport?: (() => void) | undefined;
}

export function PhoneMenu(p: PhoneMenuProps) {
  useCommandsVersion(); // Measure is on or off
  const measuring = !!commandById("layout.measure")?.active?.();
  return (
    <>
      <PhoneRows order={0} about={p.about}>
        <div className="win-bar win-row layout-row" {...(p.attrs ?? {})} {...(p.onActivate ? { onPointerDownCapture: p.onActivate } : {})}>
          {(p.cell || p.hand) && (
            <div className="phone-even">
              {p.cell}
              {p.hand === "never" ? <span className="muted phone-says">View only</span>
                : p.hand && <Split label="View or edit" now={p.hand} of={[["view", "View"], ["edit", "Edit"]]} set={(v) => p.setEdit(v === "edit")} />}
            </div>
          )}
          {p.board && (
            <div className="phone-even">
              <Split label="View" now={p.mode} of={[["2d", "2D"], ["3d", "3D"]]} set={p.setMode} />
              <Split label="Side" now={p.side} of={[["top", "Top"], ["bottom", "Bottom"]]} set={p.setSide} />
            </div>
          )}
          {p.find && <div className="phone-even">{p.find}</div>}
          {p.more && <div className="phone-even">{p.more}</div>}
        </div>
        {/* As a strip's: what is pressed here wants the board seen again, so the menu closes (PhoneFoot). */}
        {p.board && (
          <div className="key-strip phone-even" role="toolbar" aria-label="Look and check">
            {p.layers}
            {p.checks}
            {p.editor && <button type="button" className={`chip${measuring ? " on" : ""}`} aria-pressed={measuring} onClick={() => runCommand("layout.measure")}>Measure</button>}
            <button type="button" className="chip" onClick={p.fit}>Fit</button>
          </div>
        )}
      </PhoneRows>
      <PhoneRows order={3}>
        <div className="key-strip phone-even" role="toolbar" aria-label="Everything else">
          <button type="button" className="chip" onClick={() => openHotkeyIndex()}>All commands</button>
          {p.onExport && <button type="button" className="chip" onClick={p.onExport}>Export…</button>}
        </div>
      </PhoneRows>
    </>
  );
}
