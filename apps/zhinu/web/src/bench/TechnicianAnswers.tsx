/**
 * Technician answers in the Faults window (Qixi Q0039, batch 37 H4; add-on `answers`): a question box, the answer
 * rendered by code from a template (the chain walked back, expected readings, FMEA rows), and a **Show** button on
 * every probe step that puts the red / black probe markers on that test point (schematic, layout and 3D board follow
 * the net), with **Show all** for the whole walk. Words only on buttons; shared styles.
 */
import { answerProbeCommand, type AnswersMethods, type AnswerStep } from "@zhinu/core";
import { useState } from "react";
import { useZhinu } from "../context.tsx";
import { toast } from "../table/TableView.tsx";

type Ask = AnswersMethods["answers.ask"]["result"];

export function TechnicianAnswers() {
  const z = useZhinu();
  const client = z.src.client;
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Ask>();

  if (!client) return null;
  const ask = () => {
    if (!question.trim()) return;
    setBusy(true);
    client.call("answers.ask", { question }).then(setRes, (e: Error) => toast(e.message)).finally(() => setBusy(false));
  };
  const show = (steps: AnswerStep[]) => {
    const withProbe = steps.filter((s) => s.probe);
    if (!withProbe.length) return;
    client.call("dispatch", { commands: withProbe.map((s, i) => answerProbeCommand(s.probe!, i === 0, `${s.n}. ${s.stage}`)) as never, why: withProbe.length > 1 ? "Show all probe points of the answer" : `Show where to probe: step ${withProbe[0]!.n}` })
      .then(() => toast(withProbe.length > 1 ? `Probes on ${withProbe.length} points` : `Probe on ${withProbe[0]!.net?.replace(/^\//, "")}`), (e: Error) => toast(e.message));
  };
  const steps = res?.answer?.steps ?? res?.context?.steps ?? [];
  const a = res?.answer;

  return (
    <section aria-label="Technician answers">
      <h4 title="Answers rendered by code from the cell's answer templates, its signal chains, expected readings and FMEA rows">Technician answers</h4>
      <div className="row">
        <input value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ask()} placeholder="no output at …" aria-label="Technician question" />
        <button className="primary" onClick={ask} disabled={busy || !question.trim()}>{busy ? "Answering…" : "Answer"}</button>
      </div>
      {res && (
        <div className="answer" aria-label="Answer">
          {a ? (
            <p className="muted">
              From {res.answered === "override" ? "a corrected answer of " : ""}template "{a.templateTitle}" on {a.chainTitle}, stage {a.stageName}
              {a.words.from !== "template" ? ` · ${a.lang}, ${a.words.reviewed ? "reviewed" : `by ${a.words.by}, not reviewed`}` : ""}
              {a.override ? ` · corrected by ${a.override.by}: ${a.override.reason}${a.override.current ? "" : " (written for an earlier version)"}` : ""}
            </p>
          ) : (
            <p className="muted">{res.why}.{res.context ? ` The chain walked back from ${res.context.stageName} (no template: ask the chat to answer from it, or write a template).` : ""}</p>
          )}
          {res.note && <p className="tag warn">{res.note}</p>}
          {a && <p>{a.text.split("\n")[0]}</p>}
          {steps.length > 0 && (
            <ol className="timeline" aria-label="Probe steps">
              {steps.map((s) => (
                <li key={s.n} data-step={s.n}>
                  <div>{a?.override ? `${s.n}. ${s.kind === "probe" ? `Measure ${s.net?.replace(/^\//, "")} (${s.stage})` : `Causes in ${s.stage}`}` : `${s.n}. ${s.text.replace(/^\d+\.\s*/, "")}`}</div>
                  {s.causes.length > 0 && <div className="via">{s.causes.slice(0, 4).map((c) => `${c.ref} ${c.mode}${c.severity !== undefined ? ` (S${c.severity})` : ""}`).join("; ")}{s.causes.length > 4 ? ` and ${s.causes.length - 4} more` : ""}</div>}
                  {s.probe && <button className="mini" onClick={() => show([s])} aria-label={`Show step ${s.n}`}>Show</button>}
                </li>
              ))}
            </ol>
          )}
          {a?.override && <p>{a.text}</p>}
          {steps.filter((s) => s.probe).length > 1 && (
            <div className="row">
              <button className="mini" onClick={() => show(steps)}>Show all</button>
              <button className="mini" onClick={() => client.call("dispatch", { commands: [{ type: "probe.clear", args: {} }] as never, why: "Clear the answer's probes" })}>Clear probes</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
