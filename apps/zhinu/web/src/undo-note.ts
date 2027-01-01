/**
 * Ctrl+Z / Ctrl+Y on your own changes, with a note on what it did (D0362): "Undid: moved R3 (you)".
 * Refused when someone's later change sits on yours: the note says who and what, with an
 * "Undo anyway" button that takes both in one step.
 */
import type { SessionClient } from "@zhinu/core";

/** A toast with an optional button (App.tsx shows it). */
export interface ToastAction { label: string; run(): void }
export function toastWith(text: string, action?: ToastAction): void {
  window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: action ? { text, action } : text }));
}

export async function undoRedo(client: SessionClient | undefined, kind: "undo" | "redo", anyway = false, drawing = false): Promise<void> {
  if (!client) return;
  try {
    const r = await client.call(kind, anyway ? { anyway } : {});
    if (!r) return toastWith(kind === "undo" ? "Nothing of yours to undo." : "Nothing of yours to redo.");
    if (r.refused !== undefined) return toastWith(r.refused, { label: kind === "undo" ? "Undo anyway" : "Redo anyway", run: () => void undoRedo(client, kind, true, drawing) });
    // In Draw a stroke that goes, or comes back, says it itself (Ben, 2026-12-31); anything else is said there too.
    if (!drawing || !r.undone.every((x) => x.changes.every((c) => /^(drew|erased) on /.test(c)))) toastWith(r.note);
  } catch (e) {
    toastWith((e as Error).message);
  }
}
