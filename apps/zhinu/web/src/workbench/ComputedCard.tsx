/**
 * A computed trace's card in the Plot window (Zhinü D0503, batch 30 e9; the
 * approved mockup apps/zhinu/docs/mockups/computed-traces-batch-30.html): its
 * name and unit, the formula as LaTeX printed from the Python (never written
 * separately, so what the person reads is what ran; what the printer can't
 * show exactly stays code), the Python folded under "Python" and editable
 * (Enter recomputes, Shift+Enter a new line), what it reads, which Python ran
 * it, who made it and why, and Keep / Drop for an agent's proposal, Edit, Ask
 * about this. KaTeX comes from the app's own bundle (offline, D0030).
 */
import "katex/dist/katex.min.css";
import katex from "katex";
import { type ComputeAnswer, type ComputedTrace, toLatexOrCode, unkept } from "@zhinu/core";
import { useEffect, useMemo, useRef, useState } from "react";

const UNIT_WORDS: Record<string, string> = { V: "volts", A: "amps", W: "watts", s: "seconds", Hz: "hertz", "%": "percent" };

const tex = (latex: string, display: boolean) => katex.renderToString(latex, { throwOnError: false, strict: "ignore", displayMode: display, output: "htmlAndMathml" });

export interface ComputedCardProps {
  trace: ComputedTrace;
  /** The last run of its script (undefined while it runs). */
  answer?: ComputeAnswer;
  /** What it reads from, in words ("tran 04:31"). */
  source?: string;
  /** The x symbol in its formula: t for time, f for frequency. */
  x?: string;
  /** A scalar's value, formatted, for the header. */
  value?: string;
  onKeep(): void;
  onDrop(): void;
  /** The person changed the code (Enter): recompute and keep it as theirs. */
  onEdit(code: string): void;
  onAsk(): void;
  onClose(): void;
}

export function ComputedCard({ trace, answer, source, x = "t", value, onKeep, onDrop, onEdit, onAsk, onClose }: ComputedCardProps) {
  const [code, setCode] = useState(trace.code);
  const [open, setOpen] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setCode(trace.code), [trace.code]);
  const formula = useMemo(() => toLatexOrCode(trace.code, { x }), [trace.code, x]);
  const html = useMemo(() => (formula.latex ? tex(formula.latex, true) : ""), [formula.latex]);
  const notes = useMemo(() => formula.notes.map((n) => tex(n, false)), [formula.notes]);
  const proposal = unkept(trace);
  const edit = () => {
    setOpen(true);
    requestAnimationFrame(() => area.current?.focus());
  };
  const ran = answer?.engine === "native" ? `ran in your Python ${answer.python ?? ""}`.trim() : answer?.engine === "pyodide" ? `ran in Pyodide ${answer.python ?? ""}`.trim() : undefined;
  const reads = answer?.reads?.length ? answer.reads.join(", ") : undefined;
  return (
    <div className="computed-card" role="dialog" aria-label={`Computed trace ${trace.name}`} data-computed={trace.id} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="computed-card-head">
        <div>
          <div className="computed-card-name">{trace.name}{value !== undefined && <span className="computed-card-value"> = {value}</span>}</div>
          <div className="muted">computed{trace.unit ? ` · ${UNIT_WORDS[trace.unit] ?? trace.unit}` : ""} · follows the latest run</div>
        </div>
        <div className="computed-card-tags">
          {proposal && <span className="badge badge-unverified" title={`Made by ${trace.by}; a proposal until you keep it`}>AI proposal</span>}
          <button type="button" className="mini" aria-label="Close" onClick={onClose}>×</button>
        </div>
      </div>
      {formula.latex ? (
        <>
          <div className="computed-card-formula" data-latex={formula.latex} dangerouslySetInnerHTML={{ __html: html }} />
          {notes.map((n, i) => <div key={i} className="muted computed-card-note" dangerouslySetInnerHTML={{ __html: n }} />)}
        </>
      ) : (
        <div className="computed-card-formula as-code">
          <pre>{trace.code}</pre>
          <div className="muted computed-card-note">Shown as code: the formula printer can't show {formula.why} exactly.</div>
        </div>
      )}
      <details className="computed-card-python" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
        <summary>Python</summary>
        <textarea
          ref={area}
          className="computed-card-code"
          aria-label="Python"
          spellCheck={false}
          value={code}
          rows={Math.min(14, Math.max(2, code.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 64)), 0)))}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (code.trim() && code !== trace.code) onEdit(code);
            }
            e.stopPropagation(); // the plot's keys (F, M, …) stay out of the editor
          }}
        />
        <div className="muted">Enter recomputes; Shift+Enter starts a new line.</div>
      </details>
      {answer && !answer.ok && <div className="computed-card-error" role="alert">{answer.error}{answer.missing?.length ? ` (your Python has no ${answer.missing.join(", ")}: Settings → Python)` : ""}</div>}
      <div className="muted computed-card-meta">
        {[source && `Reads ${source}${reads ? `: ${reads}` : ""}`, !source && reads && `Reads ${reads}`, ran, answer?.notes?.length ? answer.notes.join("; ") : undefined, `by ${trace.by}`, trace.why && `why: “${trace.why}”`].filter(Boolean).join(" · ")}
      </div>
      <div className="computed-card-actions">
        {proposal && <button type="button" className="primary" onClick={onKeep}>Keep</button>}
        <button type="button" className="mini" onClick={onDrop}>Drop</button>
        <button type="button" className="mini" onClick={edit}>Edit</button>
        <button type="button" className="mini" onClick={onAsk}>Ask about this</button>
      </div>
    </div>
  );
}
