/** Report… (Qixi Q0420): why, a few words, and before it goes exactly what goes to whom. Loaded when first opened. */
import { REPORT_LIMITS, REPORT_REASONS, type ReportAbout, type ReportPreview, type ReportReason } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";
import { plainError } from "../plain-error.ts";
import type { SafetyClient } from "./safety-host.ts";

const toWhom = (p: ReportPreview): string => (p.you && p.admins === 1 ? "you, the only server admin who gets it" : `${p.admins === 1 ? "the server admin" : `${p.admins} server admins`}${p.you ? ", you among them" : ""}`);

/** `person`: the writer, who can be reported instead of the one message. `question`: what the person had asked, which goes only if they tick it. */
export function ReportForm({ about, person, question, safety, close }: { about: ReportAbout; person?: string | undefined; question?: string | undefined; safety: Pick<SafetyClient, "call">; close(): void }) {
  const [reason, setReason] = useState<ReportReason>(), [words, setWords] = useState(""), [whole, setWhole] = useState(false), [withQ, setWithQ] = useState(false);
  const [preview, setPreview] = useState<ReportPreview>(), [error, setError] = useState(""), [busy, setBusy] = useState(false), [sent, setSent] = useState<number>();
  const box = useRef<HTMLDivElement>(null);
  const what: ReportAbout = whole && person !== undefined ? { person } : "answer" in about && withQ && question ? { answer: { ...about.answer, question } } : about;
  useEffect(() => void box.current?.scrollIntoView?.({ block: "nearest" }), [preview, sent]);
  useEffect(() => {
    let live = true;
    safety.call("report.preview", { about: what }).then((p) => live && (setPreview(p), setError("")), (e: Error) => live && setError(plainError(e)));
    return () => void (live = false);
  }, [whole, withQ]); // the rest of `about` stays as it was when the form opened
  const send = () => {
    if (!reason) return;
    setBusy(true);
    safety.call("report.send", { about: what, reason, ...(words.trim() ? { words } : {}) }).then((r) => setSent(r.admins), (e: Error) => setError(plainError(e))).finally(() => setBusy(false));
  };
  if (sent !== undefined)
    return (
      <div ref={box} className="chat-consent report-form" role="status">
        <p>Sent to {sent === 1 ? "one server admin" : `${sent} server admins`}. How soon they look is up to them.</p>
        <div className="chat-settings-actions"><button type="button" onClick={close}>Close</button></div>
      </div>
    );
  const m = preview?.message;
  return (
    <div ref={box} className="chat-consent report-form" role="group" aria-label="Report" data-testid="report-form" onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), close())}>
      {person !== undefined && "message" in about && (
        <div className="chat-actions" role="radiogroup" aria-label="What to report">
          <button type="button" role="radio" aria-checked={!whole} className={`chip${whole ? "" : " on"}`} onClick={() => setWhole(false)}>This message</button>
          <button type="button" role="radio" aria-checked={whole} className={`chip${whole ? " on" : ""}`} onClick={() => setWhole(true)}>{person} as a person</button>
        </div>
      )}
      <label>What is wrong?{" "}
        <select value={reason ?? ""} onChange={(e) => setReason(e.target.value as ReportReason)}>
          <option value="" disabled>Choose…</option>
          {REPORT_REASONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
      </label>
      <textarea rows={2} maxLength={REPORT_LIMITS.words} value={words} aria-label="A few words" placeholder="A few words, if you like" onChange={(e) => setWords(e.target.value)} />
      {question && <label><input type="checkbox" checked={withQ} onChange={(e) => setWithQ(e.target.checked)} /> Send my question too</label>}
      {preview && (preview.admins ? (
        <div className="report-goes" data-testid="report-goes">
          <p><b>This goes to {toWhom(preview)}</b>{preview.aboutAdmin ? ", not to the admin it is about" : ""}, with your name:</p>
          {m ? <blockquote>{m.agent !== undefined ? `${m.by}'s agent` : m.by}{m.discord ? ", from Discord" : ""}: {m.text || "(no words)"}{m.files.length > 0 && <span className="muted"> With {m.files.join(", ")}</span>}</blockquote>
            : "answer" in what ? <>{what.answer.question && <blockquote>Your question: {what.answer.question}</blockquote>}<blockquote>{what.answer.ai}: {what.answer.text}</blockquote></>
            : <blockquote>The name {"person" in what ? what.person : ""}, and what you wrote above</blockquote>}
          <p className="muted">{"answer" in what ? "Nothing else of your chat goes along. " : m ? `When it was written goes along too, and the room's title, “${m.title}”${m.kb !== undefined ? `, with the name of the knowledge base, “${m.kb}”` : ""}. They keep it as it is now, also if it is taken back. ` : ""}Deleted {REPORT_LIMITS.doneDays} days after they are done with it.</p>
        </div>
      ) : (
        <p role="status">This server has no {preview.aboutAdmin ? "other " : ""}admin who could look at it, so it can't be sent{preview.aboutAdmin ? ": it is about the only one" : ""}.{preview.operator ? ` ${preview.operator.name} runs the server${preview.operator.contact ? `: ${preview.operator.contact}` : "."}` : ""} You can block somebody yourself.</p>
      ))}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="chat-settings-actions">
        <button type="button" className="primary" disabled={busy || !reason || !preview?.admins} onClick={send}>Send the report</button>
        <button type="button" onClick={close}>Cancel</button>
      </div>
    </div>
  );
}
