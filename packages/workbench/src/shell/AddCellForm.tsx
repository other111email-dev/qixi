/**
 * The Add a cell form's shell (batch 26 d9 / d14, Niulang 0221; Ben, 2026-12-04: "clicking that would open up the
 * thing that we kind of had previously in that dropdown in top bar. but now i want try have it be a full on form"),
 * shared by both apps: a title, the ways in as chips at the top (Zhinü: New, Import from another tool, Open a KiCad
 * file; Niulang: New, Import a file), the chosen way's fields (the app's), a quiet line on what happens, then
 * Cancel and the primary button. Enter submits (outside a text area), Esc cancels. Only for cells you don't have yet:
 * Find a cell… opens the ones you have (M1 §2, mark 2).
 *
 * Built by group C (Niulang) first; group F fills it with Zhinü's fields. The fields themselves are the app's; helpers
 * below (`FormField`, `ChipChoice`) keep the rows one look (@qixi/ui style.css: `.chip`, `.field-input`, `primary`).
 */
import { type FormEvent, type ReactNode, useEffect, useRef } from "react";

export interface FormWay {
  id: string;
  label: string;
}

export interface AddCellFormProps {
  title?: string;
  ways: FormWay[];
  way: string;
  onWay(id: string): void;
  /** The chosen way's fields. */
  children: ReactNode;
  /** A quiet line beside the buttons: "Opens in this window and joins the Workspace". */
  note?: string;
  /** The primary button's word for this way ("Create", "Import…"). */
  submitLabel: string;
  /** False: the primary button is off (the name is still empty). */
  canSubmit?: boolean;
  busy?: boolean;
  /** A problem to show above the buttons (the server refused). */
  error?: string | undefined;
  /** The problem is a cell that is there already: a button that opens it (Qixi Q0101). */
  openThere?(): void;
  /** The same file is there already, and a name was typed: a button that makes a second one all the same. */
  makeAnother?: (() => void) | undefined;
  /** It is made, and there is something to read before the form closes: `open` is "Open that one", `go` goes on (Qixi Q0101). */
  made?: { text: string; open?: (() => void) | undefined; go(): void } | undefined;
  onSubmit(): void;
  onCancel(): void;
}

export function AddCellForm(p: AddCellFormProps) {
  const ref = useRef<HTMLFormElement>(null);
  // Focus the first field when the form opens or the way changes.
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(".add-cell-fields input, .add-cell-fields select, .add-cell-fields textarea");
    el?.focus();
  }, [p.way]);
  const { made } = p;
  useEffect(() => { if (made) ref.current?.querySelector<HTMLElement>("button.primary")?.focus(); }, [made]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (made) return made.go();
    if (p.canSubmit === false || p.busy) return;
    p.onSubmit();
  };
  return (
    <form
      ref={ref}
      className="add-cell-form"
      aria-label={p.title ?? "Add a cell"}
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          if (made) made.go();
          else p.onCancel();
        }
      }}
    >
      <h4 className="add-cell-title">{p.title ?? "Add a cell"}</h4>
      {made ? (
        <>
          <div role="status">{made.text}</div>
          <div className="add-cell-actions">
            <span className="add-cell-note" />
            {made.open && <button type="button" className="mini" onClick={made.open}>Open that one</button>}
            <button type="submit" className="primary">Go on</button>
          </div>
        </>
      ) : <>
      <div className="add-cell-ways" role="radiogroup" aria-label="How">
        {p.ways.map((w) => (
          <button key={w.id} type="button" role="radio" aria-checked={p.way === w.id} className={`chip${p.way === w.id ? " on" : ""}`} onClick={() => p.onWay(w.id)}>{w.label}</button>
        ))}
      </div>
      <div className="add-cell-fields">{p.children}</div>
      {p.error && <div className="add-cell-error" role="alert">{p.error}{p.openThere && <> <button type="button" className="mini" onClick={p.openThere}>Open that one</button></>}{p.makeAnother && <> <button type="button" className="mini" disabled={!!p.busy} onClick={p.makeAnother}>Make another</button></>}</div>}
      <div className="add-cell-actions">
        {p.note && <span className="muted add-cell-note">{p.note}</span>}
        <button type="button" className="mini" onClick={p.onCancel}>Cancel</button>
        <button type="submit" className="primary" disabled={p.canSubmit === false || !!p.busy}>{p.busy ? "Working…" : p.submitLabel}</button>
      </div>
      </>}
    </form>
  );
}

/** One labelled row of the form. */
export function FormField({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="add-cell-field">
      <span className="add-cell-label">{label}</span>
      <div className="add-cell-input">
        {children}
        {hint && <div className="muted add-cell-hint">{hint}</div>}
      </div>
    </div>
  );
}

/** A choice of one, as chips (Kind: Part / Assembly / Sheet-metal part). */
export function ChipChoice<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; /** Hover text (why it's off). */ title?: string; disabled?: boolean }[]; onChange(v: T): void; label: string }) {
  return (
    <div className="add-cell-chips" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} className={`chip${value === o.id ? " on" : ""}`} title={o.title} disabled={o.disabled} onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}
