/**
 * Deleting from Files (batch 31 f10, Qixi Q0017; amends Zhinü D0327's confirm): a real dialog in the shared style
 * instead of the browser's `window.confirm`, saying what goes ("projects/divider: 1 cell, 14 files, 2.7 MB") and the
 * link report. Cancel is the default: Enter cancels. A folder with more than one cell or more than 50 files asks for
 * its name to be typed before Delete is enabled (as GitHub does for a repository). After a delete, Undo for 10 s
 * (restores from the trash). The knowledge base's structure is never offered (isKbStructure; the server refuses too).
 *
 * Ben, 2026-12-09: "i found something dangerous. users can potentially accidentally delete a lot of stuff". Shared by
 * Zhinü and Niulang (useExplorerDelete), so both delete the same way.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { countsText, type DeleteReport, isKbStructure, type Methods } from "@zhinu/core";
import type { DeleteTarget } from "./Explorer.tsx";

export interface DeleteClient {
  call<M extends "files.delete" | "files.restore">(method: M, params: Methods[M]["params"]): Promise<Methods[M]["result"]>;
}

/** Where a target is for files.delete: its root and path there (kb-relative for "kb"), or why it can't be deleted. */
export type DeletePlace = { root: "kb" | "workspace" | "design"; path: string; /** The path relative to the knowledge base, when known (for the structure check). */ kbPath?: string } | { refused: string };

export const UNDO_DELETE_MS = 10_000;

export function DeleteDialog({ name, path, report, onCancel, onDelete }: { name: string; path: string; report: DeleteReport; onCancel(): void; onDelete(): void }) {
  const [typed, setTyped] = useState("");
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  const needsName = !!report.needsName;
  const ok = !needsName || typed.trim() === name;
  const counts = report.files !== undefined ? countsText(report) : undefined;
  return (
    <div className="help-back" onClick={onCancel}>
      <div className="help delete-dialog" role="alertdialog" aria-modal="true" aria-label={`Delete ${name}`} onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onCancel());
          // Enter cancels (Cancel is the default), except on the Delete button itself.
          if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement && e.target.dataset.act === "delete")) (e.preventDefault(), e.stopPropagation(), onCancel());
        }}
      >
        <h3>Delete {name}?</h3>
        <p><span className="delete-path">{path}</span>{counts && <>: <b>{counts}</b></>}</p>
        <p className="muted">It goes to the trash: Undo right after, or Files › right-click empty space › Trash… later.</p>
        {report.text && <pre className="delete-report">{report.text.split("\n").filter((l) => l !== `${counts}.`).join("\n")}</pre>}
        {needsName && (
          <label className="delete-type">
            <span>This takes {report.cells && report.cells > 1 ? `${report.cells} cells` : `${report.files} files`}. Type <b>{name}</b> to delete it:</span>
            <input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={`Type ${name} to confirm`} spellCheck={false} autoComplete="off" />
          </label>
        )}
        <div className="modal-actions">
          <button ref={cancel} className="primary" onClick={onCancel}>Cancel</button>
          <button className="danger" data-act="delete" disabled={!ok} onClick={onDelete}>Delete</button>
        </div>
      </div>
    </div>
  );
}

/**
 * The Explorer's delete, the same in both apps: `place` says where a target is; `notify` shows a line (the app's
 * toast). Returns the Explorer's `onDelete` and `canDelete`, and the dialog and Undo note to render.
 */
export function useExplorerDelete(opts: { client: DeleteClient | undefined; place(t: DeleteTarget): DeletePlace; notify(text: string): void }) {
  const [asking, setAsking] = useState<{ name: string; root: "kb" | "workspace" | "design"; path: string; report: DeleteReport }>();
  const [undo, setUndo] = useState<{ id: string; text: string; n: number }>();
  const { client, notify } = opts;
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo((u) => (u?.n === undo.n ? undefined : u)), UNDO_DELETE_MS);
    return () => clearTimeout(t);
  }, [undo]);

  const done = (r: Methods["files.delete"]["result"], name: string) => {
    if (r.status === "trashed") {
      const broken = r.report.links.some((l) => l.via === "link") ? " Links to it show as broken in kb check." : "";
      setUndo({ id: r.trash.id, text: `${name} is in the trash.${broken}`, n: Date.now() });
    } else if (r.status === "proposed") notify(`Proposed deleting ${name}: keep or drop it in Trash….`);
  };
  const canDelete = (t: DeleteTarget) => {
    const p = opts.place(t);
    return !("refused" in p) && !(p.kbPath !== undefined && isKbStructure(p.kbPath));
  };
  const onDelete = (t: DeleteTarget) => {
    if (!client) return;
    const p = opts.place(t);
    if ("refused" in p) return notify(p.refused);
    if (p.kbPath !== undefined && isKbStructure(p.kbPath)) return notify(`${p.kbPath} is part of the knowledge base's structure; it isn't deleted (delete what's inside it instead).`);
    const name = p.path.split("/").filter(Boolean).pop() ?? p.path;
    client.call("files.delete", { root: p.root, paths: [p.path] }).then((r) => {
      if (r.status === "confirm") setAsking({ name, root: p.root, path: p.path, report: r.report });
      else done(r, name);
    }, (e: Error) => notify(e.message));
  };
  const confirm = () => {
    if (!client || !asking) return;
    const a = asking;
    setAsking(undefined);
    client.call("files.delete", { root: a.root, paths: [a.path], confirm: true, ...(a.report.needsName ? { name: a.name } : {}) }).then((r) => done(r, a.name), (e: Error) => notify(e.message));
  };
  // One restore per delete, however often Undo is clicked (batch 31 review).
  const restored = useRef<string>(undefined);
  const restore = () => {
    if (!client || !undo || restored.current === undo.id) return;
    restored.current = undo.id;
    const u = undo;
    setUndo(undefined);
    client.call("files.restore", { id: u.id }).then(() => notify("Brought back from the trash."), (e: Error) => notify(e.message));
  };
  const ui = (
    <>
      {asking && createPortal(<DeleteDialog name={asking.name} path={asking.report.paths[0] ?? asking.path} report={asking.report} onCancel={() => setAsking(undefined)} onDelete={confirm} />, document.body)}
      {undo && createPortal(
        <div className="toast delete-undo" role="status">
          {undo.text} <button className="mini" onClick={restore}>Undo</button>
        </div>,
        document.body,
      )}
    </>
  );
  return { onDelete, canDelete, ui };
}
