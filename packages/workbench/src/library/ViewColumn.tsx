/**
 * The Library window's View column, the same in both apps: the views the cell has, which are the folders under its
 * `views/` as the server read them (`libraries.cell`), called as everywhere (core `VIEW_KINDS`). Nothing here can add
 * one. Ben, 2027-01-01: "any way to enforce that the views shown in library window can only be views the cell actually
 * has?" (Qixi Q0598).
 *
 * Below a line, Knowledge: a row of its own as in the Workspace's tree, since it isn't a view (its folder stands beside
 * `views/`, Q0037). It opens the same window as for any cell (Ben: "knowledge for a lib cell should be exactly same as
 * how knowledge is for regular cell"). Not for a cell without a folder: it can have none.
 */
import { viewWord } from "@zhinu/core";
import { KNOWLEDGE_ROW } from "../view-rows.ts";

/** The view shown: the first of `picked` that the cell has, else its first. */
export const shownLibraryView = (views: readonly string[], ...picked: string[]): string | undefined => picked.find((p) => views.includes(p)) ?? views[0];

export function ViewColumn({ views, shown, onPick, onKnowledge }: { views: readonly string[]; shown: string | undefined; onPick(folder: string): void; onKnowledge?: (() => void) | undefined }) {
  return <>
    {views.map((v) => (
      <button key={v} className={`libview-row${shown === v ? " on" : ""}`} aria-pressed={shown === v} data-view={v} onClick={() => onPick(v)}><span className="libview-name">{viewWord(v)}</span></button>
    ))}
    {!views.length && <div className="muted libview-note">No views yet.</div>}
    {onKnowledge && <><hr /><button className="libview-row" data-row={KNOWLEDGE_ROW} onClick={onKnowledge}><span className="libview-name">Knowledge</span></button></>}
  </>;
}
