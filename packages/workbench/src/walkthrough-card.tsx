/**
 * The card a walkthrough is played on, the same in both apps (Zhinü D0193; Niulang 0260): its title, which step of how
 * many, the step's words, Back and Next. What a step shows (a schematic's highlights, an assembly's parts) is the app's.
 */
import { type ReactNode, useEffect, useRef } from "react";
import type { StepWords } from "@zhinu/core";
import { typingIn } from "./shell/keys.ts";

/** A walkthrough being played: which, and its step (0 = the first). */
export interface Playing { id: string; step: number }

/**
 * Esc stops it, wherever the focus is: often still in the chat box it was asked for in. Captured first: the window's own
 * Esc (clear the selection) would otherwise take the key. With `steps`, the left and right arrows step through it, but
 * not while typing, nor while another control uses them.
 */
export function useWalkthroughKeys(on: boolean, o: { stop(): void; steps?: { back(): void; next(): void }; /** The window it is shown in, when that isn't the page's own (a view popped out). */ win?: () => Window | null | undefined }): void {
  const now = useRef(o);
  now.current = o;
  const own = o.win?.();
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      const s = now.current.steps;
      if (e.key === "Escape") {
        if (!s && (e.target as Element | null)?.closest?.(".cm-editor")) return; // the text editor's own: it closes its Find
        if (s) e.preventDefault(); // the view's own Esc would close the card it brings back
        return now.current.stop();
      }
      if (!s || (e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      if ((e.target as Element | null)?.closest?.("[role=tree], [role=treeitem], [role=menu], [role=tablist], [role=separator], [role=slider]")) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "ArrowLeft") s.back(); else s.next();
    };
    const wins = own && own !== window ? [window, own] : [window];
    for (const w of wins) w.addEventListener("keydown", key, true);
    return () => { for (const w of wins) w.removeEventListener("keydown", key, true); };
  }, [on, own]);
}

export function WalkthroughCard({ title, step, steps, words, by, credit, onStep, onClose, inRow, note, actions }: {
  title: string; step: number; steps: number; words: StepWords; by?: string; /** In place of `by`: whose words they are, in full. */ credit?: string;
  onStep(step: number): void; onClose(): void;
  /** Under the view instead of over it: nothing of the picture is covered. */
  inRow?: boolean;
  /** Under the step's words: what changed since, that it is proposed. */
  note?: ReactNode;
  /** More buttons in the head (Edit). */
  actions?: ReactNode;
}) {
  return (
    <div className={`walk reading-surface${inRow ? " in-row" : ""}`} role="dialog" aria-label="Walkthrough">
      <div className="walk-head">
        <strong>{title}</strong>
        <span className="walk-count" aria-live="polite">Step {step + 1} of {steps}</span>
        {actions}
        {inRow ? <button type="button" className="mini walk-close" onClick={onClose} aria-label="Close walkthrough">Close</button> : <button type="button" className="close" onClick={onClose} aria-label="Close walkthrough">×</button>}
      </div>
      <div className="walk-body">
        {words.title && <div className="walk-title">{words.title}</div>}
        {words.text && <p>{words.text}</p>}
        {!!words.bullets?.length && <ul>{words.bullets.map((b, k) => <li key={k}>{b}</li>)}</ul>}
        {note}
      </div>
      <div className="walk-nav">
        <button type="button" disabled={step === 0} onClick={() => onStep(step - 1)}>{inRow ? "Back" : "← Back"}</button>
        <span className="walk-by">{credit ?? (by ? `by ${by}` : "")}</span>
        <button type="button" disabled={step >= steps - 1} onClick={() => onStep(step + 1)}>{inRow ? "Next" : "Next →"}</button>
      </div>
    </div>
  );
}
