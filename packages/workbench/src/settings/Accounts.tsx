/**
 * One's own accounts at Google or GitHub (Q0106), in both apps' Settings: which sign this person in, add one, end one; and their other browsers (Q0290). Only
 * on a server whose owner set a service up; elsewhere it shows only the browsers.
 */
import { useCallback, useEffect, useState } from "react";
import { type AccessAccount, type AccessMe, ownAccess, SERVICE_NAME, type SignInService } from "@zhinu/core";
import { accountText } from "./account-text.ts";
import { goSignIn } from "./go-sign-in.ts";
import type { SettingsClient } from "./sections.tsx";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export function OwnAccounts({ client }: { client: SettingsClient }) {
  const [me, setMe] = useState<AccessMe>();
  const [error, setError] = useState("");
  const load = useCallback(() => ownAccess(client).then(setMe, (e: Error) => setError(e.message)), [client]);
  useEffect(() => void load(), [load]);
  const accounts = me?.accounts ?? [], more = (me?.services ?? []).filter((s) => !accounts.some((a) => a.service === s));
  const others = (me?.devices ?? []).filter((d) => !d.current);
  const out = (id: string) => void client.call("access.signOutOwn", { id }).then(() => setError(""), (e: Error) => setError(e.message)).then(load);
  const devices = others.length > 0 && (
    <>
      <p className="muted settings-hint">Your other browsers:</p>
      <ul className="people-list" aria-label="Your other browsers">
        {others.map((d) => <li key={d.id} className="chat-actions"><span>{d.label} <span className="muted">since {day(d.at)}, {d.idle ? `idle: not used since ${day(d.lastSeen)}, signs nobody in` : `last used ${day(d.lastSeen)}`}</span></span><button type="button" className="mini" aria-label={`Sign out your ${d.label}`} onClick={() => out(d.id)}>Sign out</button></li>)}
      </ul>
    </>
  );
  if (!accounts.length && !more.length && !others.length) return error ? <p className="error" role="alert">{error}</p> : null;
  const end = (a: AccessAccount) => void client.call("access.unlink", { id: a.id }).then(() => setError(""), (e: Error) => setError(e.message)).then(load);
  const mine = (a: AccessAccount) => void client.call("access.accountMine", { id: a.id }).then(() => setError(""), (e: Error) => setError(e.message)).then(load);
  const add = (service: SignInService) => goSignIn(service, true).then((why) => why && setError(why));
  return (
    <div role="group" aria-label="Accounts you sign in with">
      {error && <p className="error" role="alert">{error}</p>}
      {accounts.length + more.length > 0 && <p className="muted settings-hint">{accounts.length ? "You can sign in here with this, on any device, without a link:" : "Sign in on any device without a new link: add an account of yours. The server admin sees which one it is."}</p>}
      <div className="chat-actions">
        {accounts.map((a) => <span key={a.id} className="chat-actions">{accountText(a)}<button type="button" className="mini" title="It no longer signs you in. The browsers it signed in are signed out, but for this one. If somebody else got into it, ask an owner to sign you out everywhere: that also ends programs and other accounts" aria-label={`End ${accountText(a)}`} onClick={() => end(a)}>End</button></span>)}
        {more.map((s) => <button key={s} type="button" className="mini" onClick={() => void add(s)}>Add {SERVICE_NAME[s]}…</button>)}
      </div>
      {accounts.filter((a) => a.unsure).map((a) => (
        <p key={a.id} className="chat-actions settings-hint">{accountText(a)} was added in a browser before that one was known as yours. Is it your account? If not, end it.<button type="button" className="mini" onClick={() => mine(a)}>Yes, mine</button></p>
      ))}
      {devices}
    </div>
  );
}
