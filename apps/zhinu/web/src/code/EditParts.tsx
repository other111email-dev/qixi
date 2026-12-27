/** What a window that changes a text shows around it (D0534): Save and whether it is saved, who changed it last, and the choice when someone else did meanwhile. */
import { lineHunks, textLines, type TextFile, type Written } from "@zhinu/core";
import { useMemo, useState } from "react";
import type { TextEdit } from "./use-text-edit.ts";

/** "Ben, 2026-12-25 09:12 UTC: why". */
export const writtenWords = (w: Written): string => `${w.by.kind === "agent" ? `an AI (${w.by.model})` : w.by.id}, ${w.at.slice(0, 16).replace("T", " ")} UTC${w.why ? `: ${w.why}` : ""}`;
export const lastWords = (f: TextFile | undefined): string | undefined => f?.written && (f.written.since ? `Changed outside Qixi since ${writtenWords(f.written)}` : `Last changed by ${writtenWords(f.written)}`);

export function SaveState({ e }: { e: TextEdit }) {
  if (!e.file) return null;
  const last = lastWords(e.file);
  if (!e.can) return <span className="code-meta" title={[e.file.readOnly, last].filter(Boolean).join("\n") || undefined}>read-only</span>;
  return (
    <>
      <button className={e.draft ? "primary" : "chip"} disabled={!e.draft || e.busy || e.changed} onClick={() => void e.save()} title={e.changed ? "It was changed meanwhile: choose below first" : "Save (Ctrl+S)"} aria-keyshortcuts="Control+S">{e.busy ? "Saving…" : "Save"}</button>
      <span className={`code-meta${e.draft ? " warn" : ""}`} role="status" data-testid="save-state" title={last}>{e.draft ? "Not saved" : "Saved"}</span>
    </>
  );
}

export function EditNotes({ e }: { e: TextEdit }) {
  const [open, setOpen] = useState(false);
  const w = e.file?.written;
  return (
    <>
      {e.file?.note && e.can && <div className="file-note" role="note">{e.file.note}.</div>}
      {e.changed && e.draft && e.file && (
        <div className="file-note" role="alert">
          <b>{e.place.name} was changed while you were typing</b>{w && !w.since ? `, by ${writtenWords(w)}` : ", outside Qixi"}. Nothing of either is lost: choose.{" "}
          <button className="mini" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide the difference" : "Show the difference"}</button>{" "}
          <button className="mini" onClick={() => (setOpen(false), e.mine())} title="Yours stays here, not saved yet; Save then writes it over theirs">Keep mine</button>{" "}
          <button className="mini" onClick={() => (setOpen(false), e.theirs())} title="Shows the file as it is now; undo (Ctrl+Z) brings yours back">Take theirs</button>
        </div>
      )}
      {e.changed && open && e.draft && e.file && <Difference theirs={e.file.text} mine={e.draft.text} />}
      {e.failed && !e.changed && <div className="file-note" role="alert"><b>Not saved.</b> {e.failed}</div>}
      {e.error && e.file && <div className="file-note" role="alert">Couldn't read it again: {e.error}</div>}
    </>
  );
}

/** Lines shown around a change, and at most in all. */
const AROUND = 2, MOST = 400;
export function Difference({ theirs, mine }: { theirs: string; mine: string }) {
  const rows = useMemo(() => {
    const a = textLines(theirs), b = textLines(mine), out: { sign: string; n: number | undefined; text: string }[] = [];
    let at = 0;
    const same = (to: number, first: boolean, last: boolean) => {
      const head = first ? at : Math.min(to, at + AROUND), tail = last ? to : Math.max(head, to - AROUND);
      for (let i = at; i < head && !first; i++) out.push({ sign: " ", n: i + 1, text: a[i]! });
      if (tail > head) out.push({ sign: "…", n: undefined, text: "" });
      for (let i = tail; i < to && !last; i++) out.push({ sign: " ", n: i + 1, text: a[i]! });
    };
    const hunks = lineHunks(a, b);
    for (const [i, h] of hunks.entries()) {
      same(h.a0, i === 0, false);
      for (let n = h.a0; n < h.a1; n++) out.push({ sign: "−", n: n + 1, text: a[n]! });
      for (let n = h.b0; n < h.b1; n++) out.push({ sign: "+", n: n + 1, text: b[n]! });
      at = h.a1;
    }
    if (hunks.length) same(a.length, false, true);
    return out;
  }, [theirs, mine]);
  const says = { "−": "Only in theirs", "+": "Only in yours" } as Record<string, string>;
  return (
    <div className="code-diff" role="region" aria-label="The difference" tabIndex={0}>
      <div className="code-diff-key"><span className="gone">− theirs, now in the file</span> <span className="new">+ yours, not saved</span></div>
      {!rows.length && <div className="muted">Only the line ends differ.</div>}
      {rows.slice(0, MOST).map((r, i) => (
        <div key={i} className={`code-diff-row${r.sign === "−" ? " gone" : r.sign === "+" ? " new" : ""}`}>
          <span className="code-diff-no" aria-hidden>{r.n}</span><span aria-label={says[r.sign]}>{r.sign}</span> {r.text}
        </div>
      ))}
      {rows.length > MOST && <div className="muted">{rows.length - MOST} more lines aren't shown.</div>}
    </div>
  );
}
