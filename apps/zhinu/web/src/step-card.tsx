/**
 * The step card in the chat (batch 28 e9, D0493). Ben, 2026-12-07: explanation, then each step with its explanation
 * and bullets (what each reading means), a bullet for the red probe's place and one for the black's, a **Where to
 * probe** button, then the next step; at the bottom **Previous** and **Next**, "so they also have option of scrolling
 * straight to bottom and just clicking those two buttons".
 *
 * Drawn from a tool's result (make_steps, show_probe, create_walkthrough: `[step card <cell>#<id>]`), never from the
 * answer's text (e12, D0494), and from a saved exchange's `cards` after a reload. The steps are read from the cell
 * (`steps.get`); a button shows its step through `steps.show`, the same command the agent calls (hard rule 3), and
 * the windows follow (step-windows.ts). Plain code, no model (hard rule 1): a technician steps through it offline.
 */
import { expectedText, type SessionClient, type StepEnd, type StepMark, type StepShown, type Walkthrough } from "@zhinu/core";
import { Markdown } from "@qixi/workbench";
import { useCallback, useEffect, useState } from "react";

/** The step shown of each plan, as this page last heard (the card, the agent's `steps` event). */
const current = new Map<string, number>();

const INSTRUMENT: Record<string, string> = { dc_volts: "DC volts", ac_volts: "AC volts", ohms: "ohms", continuity: "continuity", diode: "diode test", scope: "scope", current: "current" };

/** "J1 pin A9 (VBUS)", "net GND", "D1", with the cell when it's another one ("power-board: J3 pin 1"). */
export function endWords(e: StepEnd): string {
  const t = e.text.includes("/") ? e.text.slice(e.text.lastIndexOf("/") + 1) : e.text;
  const where = e.anchor.type === "net" ? `net ${e.anchor.name}` : e.anchor.type === "pin" && /^(.+)[.:]([^.:]+)$/.test(t) ? t.replace(/^(.+)[.:]([^.:]+)$/, "$1 pin $2") : t;
  const name = e.name && e.anchor.type !== "net" ? ` (${e.name})` : "";
  return `${e.cell ? `${e.cell}: ` : ""}${where}${name}${e.side === "bottom" ? ", bottom side" : ""}`;
}

/** A mark as card lines: "Red: J1 pin A9 (VBUS)", "Black: net GND"; "Arrow: J1 pin A9 → R1 pin 1 (VBUS)". */
export function markLines(m: StepMark): string[] {
  if (m.type === "probe") {
    const exp = expectedText(m.expected);
    const how = [INSTRUMENT[m.instrument] ?? m.instrument, exp ? `expect ${exp}` : "", ...m.conditions].filter(Boolean).join(", ");
    return [`Red: ${endWords(m.red)}`, ...(m.black ? [`Black: ${endWords(m.black)}`] : []), `Meter: ${how}${m.label ? ` · ${m.label}` : ""}`];
  }
  if (m.type === "arrow") return [`Arrow: ${endWords(m.from)} → ${endWords(m.to)}${m.label ? ` (${m.label})` : ""}`];
  return [`${m.type === "circle" ? "Circle" : "Highlight"}: ${endWords(m.at)}${m.label ? ` (${m.label})` : ""}`];
}

export function StepCard({ cell, walkthrough, client }: { cell: string; walkthrough: string; client: SessionClient }) {
  const [w, setW] = useState<Walkthrough>();
  const [error, setError] = useState<string>();
  const [now, setNow] = useState(current.get(walkthrough) ?? 0);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => void client.call("steps.get", { walkthrough, cell }).then((r) => (setW(r.walkthrough), setError(undefined)), (e: Error) => setError(e.message)), [client, walkthrough, cell]);
  useEffect(load, [load]);
  // The cell opened later (after a reload, the window comes up after the chat): try again when the page opens one.
  useEffect(() => (w ? undefined : client.on("opened", load)), [client, load, w]);
  useEffect(() => {
    const on = (e: Event) => {
      const r = (e as CustomEvent<StepShown>).detail;
      current.clear();
      current.set(r.walkthrough, r.step);
      if (r.walkthrough === walkthrough) setNow(r.step);
      else setNow(0); // another plan's step is up now: none of this one's is
    };
    const ended = () => setNow(0);
    window.addEventListener("zhinu-step-shown", on);
    window.addEventListener("zhinu-steps-ended", ended);
    return () => (window.removeEventListener("zhinu-step-shown", on), window.removeEventListener("zhinu-steps-ended", ended));
  }, [walkthrough]);
  const show = async (n: number) => {
    setBusy(true);
    try {
      const r = await client.call("steps.show", { walkthrough, step: n, cell });
      setError(undefined);
      window.dispatchEvent(new CustomEvent("zhinu-step-shown", { detail: r }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const done = async () => {
    await client.call("steps.clear", { walkthrough, cell }).catch(() => undefined);
    current.delete(walkthrough);
    window.dispatchEvent(new CustomEvent("zhinu-steps-ended", { detail: { walkthrough } }));
  };
  if (!w) return <div className="chat-card step-card" aria-label="Steps">{error ? <p className="muted">{error}</p> : <p className="muted">Loading the steps…</p>}</div>;
  const of = w.steps.length;
  return (
    <div className="chat-card step-card" aria-label={`Steps: ${w.title}`} data-walkthrough={walkthrough} data-cell={cell}>
      <div className="chat-card-head">
        <strong>{w.title}</strong>
        <span className="muted">{of === 1 ? "one step" : `${of} steps`}</span>
      </div>
      <ol className="step-list">
        {w.steps.map((s, i) => {
          const marks = s.marks ?? [];
          const probes = marks.some((m) => m.type === "probe");
          const on = now === i + 1;
          return (
            <li key={i} className={`step-item${on ? " on" : ""}`} aria-current={on ? "step" : undefined} aria-label={`Step ${i + 1}${s.title ? `: ${s.title}` : ""}`}>
              {(of > 1 || s.title) && <div className="step-title"><strong>{of > 1 ? `${i + 1}. ` : ""}{s.title ?? ""}</strong></div>}
              {s.text && <Markdown text={s.text} />}
              {(s.bullets?.length || marks.length) ? (
                <ul className="step-bullets">
                  {(s.bullets ?? []).map((b, j) => <li key={`b${j}`}><Markdown text={b} /></li>)}
                  {marks.flatMap(markLines).map((l, j) => <li key={`m${j}`} className="step-mark">{l}</li>)}
                </ul>
              ) : null}
              <div className="row">
                <button type="button" className={`chip${on ? " on" : ""}`} disabled={busy} onClick={() => void show(i + 1)} title={probes ? "Show this step's probes on the schematic and the layout (and only these)" : "Show this step on the schematic and the layout"}>
                  {probes ? "Where to probe" : "Show"}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {error && <p className="error-text">{error}</p>}
      <div className="row step-foot">
        {of > 1 && <button type="button" className="mini" disabled={busy || now <= 1} onClick={() => void show(now - 1)}>Previous</button>}
        <span className="muted" aria-live="polite">{now ? `step ${now} of ${of}` : `${of === 1 ? "not shown" : `${of} steps, none shown`}`}</span>
        {of > 1 && <button type="button" className="mini" disabled={busy || now >= of} onClick={() => void show(now + 1)}>Next</button>}
        {now > 0 && <button type="button" className="mini" onClick={() => void done()} title="Take this step's marks away and close the windows opened for the steps">Done</button>}
      </div>
    </div>
  );
}
