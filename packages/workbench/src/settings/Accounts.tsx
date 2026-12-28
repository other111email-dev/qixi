/**
 * One's own accounts at Google or GitHub (Q0106), in both apps' Settings: which sign this person in, add one, end one. Only
 * on a server whose owner set a service up; elsewhere it shows nothing.
 */
import { useCallback, useEffect, useState } from "react";
import { type AccessAccount, type AccessMe, SERVICE_NAME, type SignInService } from "@zhinu/core";
import type { SettingsClient } from "./sections.tsx";

export const accountText = (a: AccessAccount) => `${SERVICE_NAME[a.service]}${a.name ? ` (${a.name})` : ""}`;

export function OwnAccounts({ client }: { client: SettingsClient }) {
  const [me, setMe] = useState<AccessMe>();
  const [error, setError] = useState("");
  const load = useCallback(() => client.call("access.me", {}).then(setMe, (e: Error) => setError(e.message)), [client]);
  useEffect(() => void load(), [load]);
  const accounts = me?.accounts ?? [], more = (me?.services ?? []).filter((s) => !accounts.some((a) => a.service === s));
  if (!accounts.length && !more.length) return error ? <p className="error" role="alert">{error}</p> : null;
  const end = (a: AccessAccount) => void client.call("access.unlink", { id: a.id }).then(() => setError(""), (e: Error) => setError(e.message)).then(load);
  /** The service's page takes this one's place, and brings it back to where it was (access/page.ts, BACK). */
  const add = async (service: SignInService) => {
    try {
      const r = (await (await fetch("/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ service, link: true }) })).json()) as { ok: boolean; to?: string; error?: string };
      if (!r.ok || !r.to) return setError(r.error ?? "That didn't work. Try again.");
      sessionStorage.setItem("qixi-after-sign-in", location.pathname + location.search + location.hash);
      location.assign(r.to);
    } catch {
      setError("Qixi didn't answer. Try again.");
    }
  };
  return (
    <div role="group" aria-label="Accounts you sign in with">
      <p className="muted settings-hint">{accounts.length ? "You can sign in here with this, on any device, without a link:" : "Sign in on any device without a new link: add an account of yours. The owner of this Qixi sees which one it is."}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="chat-actions">
        {accounts.map((a) => <span key={a.id} className="chat-actions">{accountText(a)}<button type="button" className="mini" title="It no longer signs you in. The browsers it signed in are signed out, but for this one. If somebody else got into it, ask an owner to sign you out everywhere: that also ends programs and other accounts" aria-label={`End ${accountText(a)}`} onClick={() => end(a)}>End</button></span>)}
        {more.map((s) => <button key={s} type="button" className="mini" onClick={() => void add(s)}>Add {SERVICE_NAME[s]}…</button>)}
      </div>
    </div>
  );
}
