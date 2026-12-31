/** Your account (Qixi Q0420): which services one's chats may go to, and whom one blocked. */
import type { AiAsk, SafetyMine } from "@zhinu/core";
import { useCallback, useEffect, useState } from "react";
import { lazyPanel } from "../lazy-panel.tsx";
import { plainError } from "../plain-error.ts";
import type { SettingsClient } from "../settings/sections.tsx";
import { isAgent, onSafety, safetyChanged, safetyOf } from "./safety-host.ts";

const ReportForm = lazyPanel(() => import("./ReportForm.tsx"), "ReportForm");
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function SafetyParts({ client }: { client: SettingsClient }) {
  const [safety] = useState(() => safetyOf(client)), [mine, setMine] = useState<SafetyMine>(), [asks, setAsks] = useState<AiAsk[]>([]), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [who, setWho] = useState(""), [report, setReport] = useState<string>();
  const load = useCallback(() => {
    safety.call("safety.mine", {}).then(setMine, (e: Error) => setError(plainError(e)));
    client.call("chat.status", {}).then((s) => setAsks(s.asks ?? []), () => undefined);
  }, [client, safety]);
  useEffect(() => (load(), onSafety(load)), [load]);
  const act = (work: Promise<unknown>) => {
    setBusy(true);
    void work.then(() => (setError(""), safetyChanged()), (e: Error) => setError(plainError(e))).finally(() => setBusy(false));
  };
  if (!mine) return error ? <p className="error" role="alert">{error}</p> : null;
  return (
    <>
      <section className="account-part" aria-label="Who your chats go to" data-part="goes" tabIndex={-1}>
        <h4>Who your chats go to</h4>
        <p className="muted">Qixi asks before the first message to each. An AI on this computer or your own network isn't here: nothing leaves.</p>
        <ul>
          {asks.map((a) => <li key={a.id}><div className="account-row"><div className="account-what"><b>{a.name}</b><p className="muted">{isAgent(a) ? "Your agent wanted to call it in a room, and nothing went there. It gets the message with its files, and may read what else is written in that room" : `Your AI now${a.way ? `: ${a.way}` : ""}. Nothing goes there yet`}</p></div><span className="account-state warn">Not asked yet</span><button type="button" className="mini" aria-label={`OK, it may: ${a.name}`} disabled={busy} onClick={() => act(safety.call("safety.ai.ok", { id: a.id, name: a.name }))}>OK, it may</button></div></li>)}
          {mine.ais.map((a) => <li key={a.id}><div className="account-row"><div className="account-what"><b>{a.name}</b>{isAgent(a) && <p className="muted">When you call it in a shared room{a.name.startsWith("your ") && " or in your own chat"}</p>}</div><span className="account-state ok">OK since {day(a.at)}</span><button type="button" className="mini" aria-label={`Take back the OK for ${a.name}`} disabled={busy} onClick={() => act(safety.call("safety.ai.withdraw", { id: a.id }))}>Take back</button></div></li>)}
          {!asks.length && !mine.ais.length && <li className="muted">Nobody so far.</li>}
        </ul>
        {mine.ais.length > 0 && <p className="muted">After taking one back, nothing more goes there until you say OK again. What it already got stays with it.</p>}
      </section>
      {safety.signIn && (
        <section className="account-part" aria-label="People you blocked" data-part="blocked" tabIndex={-1}>
          <h4>People you blocked</h4>
          <p className="muted">Their messages in rooms are folded for you, and they can't call you or your agent, or invite you. They aren't told. A server admin can still do what admins do.</p>
          <ul>
            {mine.blocks.map((b) => <li key={b.id}><div className="account-row"><div className="account-what"><b>{b.name}</b>{b.discord && <p className="muted">On Discord</p>}</div><span className="account-state">Since {day(b.at)}</span><button type="button" className="mini" aria-label={`Unblock ${b.name}`} disabled={busy} onClick={() => act(safety.call("safety.unblock", { id: b.id }))}>Unblock</button></div></li>)}
            {!mine.blocks.length && <li className="muted">Nobody.</li>}
          </ul>
          {mine.others.length > 0 && (
            <div className="account-row">
              <select aria-label="Somebody here" value={who} onChange={(e) => (setWho(e.target.value), setReport(undefined))}><option value="">Somebody here…</option>{mine.others.map((n) => <option key={n} value={n}>{n}</option>)}</select>
              <button type="button" className="mini" disabled={busy || !who || mine.blocks.some((b) => b.name === who)} onClick={() => act(safety.call("safety.block", { person: who }))}>Block</button>
              <button type="button" className="mini" disabled={!who} onClick={() => setReport(who)}>Report…</button>
            </div>
          )}
          {report && <ReportForm key={report} about={{ person: report }} safety={safety} close={() => setReport(undefined)} />}
        </section>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
