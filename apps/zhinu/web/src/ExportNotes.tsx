/**
 * Which notes an export carries (Qixi Q0026, batch 33 m3): in the Export… form, for each target (KiCad, PDF, the fab
 * package) the notes shown on the sheet with a tick each, a filter by kind, and Propose (from the export's purpose, plain
 * code: proposeNotePick) with what it left out. Ticking remembers the pick for that target (`note.pick`); nothing goes
 * out unless picked; an internal note is never proposed. Who sees a note is decided here, not on the note (Q0028, batch
 * 34 c1): new notes start ticked for KiCad and unticked for PDF and the fab package; the `audience` an agent or an import
 * set stays in the data and shows in the row only when it isn't "everyone" (no filter by it any more).
 */
import { type ExportTarget, type NoteAudience, notePickOf, type Project, proposeNotePick, shownNotes } from "@zhinu/core";
import { useState } from "react";

const TARGETS: { id: ExportTarget; name: string }[] = [{ id: "kicad", name: "KiCad" }, { id: "pdf", name: "PDF" }, { id: "fab", name: "Fab package" }];
const toast = (detail: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail }));

export function ExportNotes({ project, client }: { project: Project; client: { call(method: "dispatch", params: { commands: never }): Promise<unknown> } | undefined }) {
  const notes = shownNotes(project);
  const [target, setTarget] = useState<ExportTarget>("kicad");
  const pick = notePickOf(project, target);
  const [kinds, setKinds] = useState<string[] | undefined>(pick?.kinds);
  // Remembered with the pick by older versions (the For filter, batch 33); kept as it was, no longer shown.
  const audiences: NoteAudience[] | undefined = pick?.audiences;
  const [purpose, setPurpose] = useState("");
  const [proposed, setProposed] = useState<ReturnType<typeof proposeNotePick>>();
  if (!notes.length) return null;
  const ticked = new Set(pick?.notes ?? []);
  const allKinds = [...new Set(notes.map((n) => n.kind))].sort();
  const shown = notes.filter((n) => !kinds || kinds.includes(n.kind));
  const save = (ids: string[], extra: { purpose?: string } = {}) =>
    client
      ? void client.call("dispatch", { commands: { type: "note.pick", args: { target, notes: ids, ...(kinds ? { kinds } : {}), ...(audiences ? { audiences } : {}), ...extra } } as never }).catch((e: Error) => toast(e.message))
      : toast("Picking notes needs the session server.");
  const toggle = <T,>(list: T[] | undefined, all: readonly T[], v: T): T[] | undefined => {
    const cur = list ?? [...all];
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    return next.length === all.length ? undefined : next;
  };
  return (
    <details className="export-notes" data-export-notes open>
      <summary>Notes on the sheet: {TARGETS.map((t) => `${t.name} ${(notePickOf(project, t.id)?.notes ?? []).filter((id) => notes.some((n) => n.id === id)).length}`).join(" · ")} of {notes.length}</summary>
      <p className="muted">Each export carries only the notes ticked for it, written from the knowledge. New notes start ticked for KiCad (a round trip keeps them), not for the PDF or the fab package. A note marked internal is never proposed.</p>
      <div className="chip-row" role="group" aria-label="Export">
        {TARGETS.map((t) => (
          <button key={t.id} type="button" className={`chip${target === t.id ? " on" : ""}`} aria-pressed={target === t.id} onClick={() => (setTarget(t.id), setProposed(undefined), setKinds(notePickOf(project, t.id)?.kinds))}>{t.name}</button>
        ))}
      </div>
      <div className="chip-row" role="group" aria-label="Kinds">
        <span className="muted">Kind</span>
        {allKinds.map((k) => <button key={k} type="button" className={`chip${!kinds || kinds.includes(k) ? " on" : ""}`} onClick={() => setKinds(toggle(kinds, allKinds, k))}>{k}</button>)}
      </div>
      <table>
        <tbody>
          {shown.map((n) => (
            <tr key={n.id} data-note={n.id}>
              <td><input type="checkbox" aria-label={`Export “${n.text.slice(0, 30)}”`} checked={ticked.has(n.id)} onChange={(e) => save(e.target.checked ? [...ticked, n.id] : [...ticked].filter((x) => x !== n.id))} /></td>
              <td>{n.text.split("\n")[0]}<div className="muted">{n.kind}{n.audience !== "everyone" ? ` · marked ${n.audience}` : ""}{n.about.length ? ` · about ${n.about.join(", ")}` : ""}</div></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="chip-row">
        <input aria-label="What the export is for" placeholder="What it's for, e.g. assembly notes only" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        <button type="button" className="mini" onClick={() => setProposed(proposeNotePick(project, target, purpose))}>Propose</button>
        <button type="button" className="mini" onClick={() => save([])} disabled={!ticked.size}>None</button>
      </div>
      {proposed && (
        <div className="export-notes-proposed" role="status">
          <div>Proposed: {proposed.notes.length ? proposed.notes.map((n) => `“${n.text.split("\n")[0]!.slice(0, 30)}”`).join(", ") : "none"}.</div>
          {proposed.leftOut.length > 0 && <div className="muted">Left out: {proposed.leftOut.map((l) => `“${l.note.text.split("\n")[0]!.slice(0, 30)}” (${l.why})`).join("; ")}.</div>}
          <button type="button" className="primary" onClick={() => (save(proposed.notes.map((n) => n.id), purpose ? { purpose } : {}), setProposed(undefined))}>Use these</button>
        </div>
      )}
    </details>
  );
}
