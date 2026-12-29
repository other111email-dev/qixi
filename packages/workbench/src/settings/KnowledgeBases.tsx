/** Settings, Your knowledge bases (Qixi Q0117): on a server with several, the ones a person is in, making one, and bringing back a deleted one. */
import { useState } from "react";
import { KbWindow, WHAT_THE_ADMIN_SEES } from "../kbs/KbWindow.tsx";
import { aboutKb, askKbs, kbIdHere, kbPage, type KbWindowAsk, useKbs } from "../kbs/kbs.ts";
import { NewDevices } from "../kbs/NewDevices.tsx";
import { makeOwn } from "../kbs/own.ts";

export function KnowledgeBasesSection() {
  const m = useKbs(), [ask, setAsk] = useState<KbWindowAsk>(), [error, setError] = useState("");
  const act = (p: Promise<unknown>) => void p.then(() => setError(""), (e: Error) => setError(e.message));
  if (!m) return <p className="muted">Asking…</p>;
  return (
    <>
      <NewDevices />
      <ul className="people-list" aria-label="Your knowledge bases">
        {m.kbs.map((k) => (
          <li key={k.id} className="chat-actions">
            <strong>{k.name}</strong><span className="muted">{aboutKb(k)}{k.id === kbIdHere() ? "; you are here" : ""}</span>
            {k.id !== kbIdHere() && <a className="chip" href={kbPage(k.id)}>Open</a>}
            <button type="button" className="mini" aria-label={`About ${k.name}`} onClick={() => setAsk({ about: k.id })}>{k.kind === "own" ? "About…" : "People…"}</button>
          </li>
        ))}
      </ul>
      <div className="chat-actions">
        {!m.kbs.some((k) => k.kind === "own") && <button type="button" className="mini" onClick={() => act(makeOwn())}>New, only for me</button>}
        <button type="button" className="mini" onClick={() => setAsk({ make: true })}>New, with other people…</button>
      </div>
      <p className="muted settings-hint">{WHAT_THE_ADMIN_SEES}</p>
      {m.deleted.length > 0 && <>
        <h4>Deleted</h4>
        <ul className="people-list" aria-label="Deleted knowledge bases">
          {m.deleted.map((k) => <li key={k.id} className="chat-actions"><span>{k.name}</span><span className="muted">{new Date(k.at).toLocaleDateString()}</span><button type="button" className="mini" aria-label={`Bring ${k.name} back`} onClick={() => act(askKbs({ do: "bringBack", id: k.id }))}>Bring back</button></li>)}
        </ul>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
      {ask && <KbWindow ask={ask} onClose={() => setAsk(undefined)} />}
    </>
  );
}
