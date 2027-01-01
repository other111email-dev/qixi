/** Settings, Reports (Qixi Q0420): what people reported, for the server admins. */
import { clockTime } from "../settings/clock.ts";
import { REPORT_REASONS, type Report, type ReportList } from "@zhinu/core";
import { useEffect, useState } from "react";
import { plainError } from "../plain-error.ts";
import { saveFile } from "../account/project-file.ts";
import type { SettingsClient } from "../settings/sections.tsx";
import { settingsSection } from "../settings/model.ts";
import { onSafety, safetyChanged, safetyOf } from "./safety-host.ts";

/** How often it is asked whether others changed something: only a word comes that stands for the list, and the list again when that is another one. */
const LOOK_MS = 60_000;
const at = (iso: string) => clockTime(iso, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function ReportsSection({ client }: { client: SettingsClient }) {
  const [safety] = useState(() => safetyOf(client)), [list, setList] = useState<Report[]>(), [error, setError] = useState(""), [sure, setSure] = useState<string>(), [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true, as: string | undefined;
    const load = () => void safety.call("report.list", {}).then((r) => { if (live) setList(r.reports), (as = r.as); }, (e: Error) => live && setError(plainError(e)));
    const look = () => document.visibilityState === "visible" && void safety.call("safety.mine", {}).then((m) => { if (live && m.reportsAs !== undefined && m.reportsAs !== as) load(); }, () => undefined);
    load();
    const t = setInterval(look, LOOK_MS), off = onSafety(load);
    return () => (live = false, clearInterval(t), off());
  }, [safety]);
  const act = (work: Promise<ReportList>) => {
    setBusy(true);
    void work.then((r) => (setList(r.reports), setError(""), setSure(undefined), safetyChanged()), (e: Error) => setError(plainError(e))).finally(() => setBusy(false));
  };
  const file = (r: Report, n: number) => void safety.call("report.file", { id: r.id, file: n }).then((f) => saveFile(f.name, new Blob([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))])), (e: Error) => setError(plainError(e)));
  const title = (r: Report) => { const a = r.about; return a.kind === "message" ? `A message by ${a.agent !== undefined ? `${a.by}'s agent` : a.by}${a.discord ? ", from Discord" : ""}` : a.kind === "person" ? `${a.name}, a person` : `An answer of ${a.ai}`; };
  return (
    <section aria-label="Reports" data-testid="reports">
      <p className="muted">What people here reported, as it was then. If a report is about you, it isn't here, and the other server admins see it. You see nothing else of a private chat or knowledge base. Each is deleted on the day it says.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {list?.length === 0 && <p>No reports.</p>}
      <ul className="people-list reports">
        {list?.map((r) => {
          const a = r.about, writer = a.kind === "person" ? (a.here ? a.name : undefined) : a.kind === "message" && a.here ? a.by : undefined;
          return (
            <li key={r.id} aria-label={title(r)} className={r.done ? "muted" : ""}>
              <div><b>{title(r)}</b> <span className="room-tag">{REPORT_REASONS.find((x) => x.id === r.reason)?.label ?? r.reason}</span></div>
              <div className="muted">Reported by {r.by}, {at(r.at)}{a.kind === "message" ? `. Written ${at(a.at)} in ${a.title}${a.kb !== undefined ? `, ${a.kb}` : ""}` : ""}{a.kind === "answer" ? ". Qixi doesn't check it against their chat" : ""}</div>
              {a.kind === "answer" && a.question && <blockquote>Their question: {a.question}</blockquote>}
              {a.kind !== "person" && <blockquote>{a.text || "(no words)"}</blockquote>}
              {a.kind === "message" && a.files.length > 0 && <div className="chat-actions">{a.files.map((f, n) => (f.kept ? <button key={n} type="button" className="mini" onClick={() => file(r, n)}>Save {f.name}</button> : <span key={n} className="muted">{f.name}, not kept</span>))}</div>}
              {r.words && <p>{r.by} says: {r.words}</p>}
              {r.removed && <p className="muted">Taken back by {r.removed.by}, {at(r.removed.at)}</p>}
              {sure === r.id ? (
                <div className="chat-actions" role="alertdialog" aria-label="Take the message back?"><span>Its words and files go from the room{a.kind === "message" && a.discord ? "; in Discord it stays, so delete it there too" : ", and from Discord if it went there"}. This report keeps them.</span><button type="button" className="mini" disabled={busy} onClick={() => act(safety.call("report.remove", { id: r.id }))}>Take it back</button><button type="button" className="mini" onClick={() => setSure(undefined)}>Cancel</button></div>
              ) : (
                <div className="chat-actions">
                  {a.kind === "message" && !r.removed && <button type="button" className="mini" onClick={() => setSure(r.id)}>Take the message back…</button>}
                  {writer !== undefined && <button type="button" className="mini" onClick={() => settingsSection.ask("people")}>{writer} on the Server page</button>}
                  <button type="button" className="mini" disabled={busy} onClick={() => act(safety.call("report.done", { id: r.id, done: !r.done }))}>{r.done ? "Open it again" : "Done"}</button>
                </div>
              )}
              <div className="muted">{r.done ? `Done by ${r.done.by}. ` : ""}Deleted on {day(r.until)}{r.done ? "" : ", or 30 days after it is done"}</div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
