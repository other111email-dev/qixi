/** The menu of the round button at the top right (AccountButton.tsx, Qixi Q0291). */
import { type AccessMe, kbPrefix, ownAccess } from "@zhinu/core";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { accountText } from "../settings/account-text.ts";
import { signOut } from "../settings/sign-out.ts";
import { onQixisComputer } from "../this-computer.ts";
import { Face, type ShellAccount } from "./AccountButton.tsx";

/** How this browser is known here. */
function signedIn(me: AccessMe | undefined): string {
  if (!me || me.via === "open") return "Nobody signs in on this computer";
  if (me.device?.startsWith("app-")) return "In Qixi's own window";
  return me.accounts?.length ? me.accounts.map(accountText).join(", ") : "Signed in with a link";
}

export function AccountMenu({ account, name, leaves, openChat, close }: { account: ShellAccount; name: string; leaves?: { out: boolean; open(): void } | undefined; openChat(): void; close(): void }) {
  const hello = account.client.hello.access, owner = (hello?.level ?? "owner") === "owner";
  const [me, setMe] = useState(hello), [error, setError] = useState(""), [going, setGoing] = useState(false), list = useRef<HTMLDivElement>(null);
  const device = me?.via === "device" && !me.device?.startsWith("app-");
  useEffect(() => {
    list.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    if (hello?.via === "device") void ownAccess(account.client).then(setMe, () => undefined); // without it: what the session said
  }, []);
  const keys = (e: KeyboardEvent) => {
    const items = [...list.current!.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)")], i = items.indexOf(e.target as HTMLElement);
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 + items.length : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : undefined;
    if (to === undefined) return void (e.key === "Tab" && close());
    e.preventDefault();
    items[to % items.length]?.focus();
  };
  const row = (label: string, run: () => void, more?: string) => <button type="button" role="menuitem" onClick={() => (close(), run())}>{label}{more && <small className="muted">{more}</small>}</button>;
  const leave = () => {
    setGoing(true);
    setError("");
    void signOut(account.client, setError).finally(() => setGoing(false));
  };
  return (
    <div className="ctx-menu account-menu">
      <div className="account-who">
        <Face name={name} picture={me?.picture} />
        <div><strong>{name}</strong><div className="muted">{signedIn(me)}</div><div className="muted">Connected</div></div>
      </div>
      <div ref={list} role="menu" aria-label="Your account" onKeyDown={keys}>
        {/* Until the account page is there (openAccount, account/account-open.ts): the places in Settings that have it now. */}
        {row("Your account…", () => account.openSettings("people"))}
        {row("Your AIs…", () => (owner ? account.openSettings("chat") : openChat()))}
        {kbPrefix() !== "" && row("Your knowledge bases…", () => account.openSettings("kbs"))}
        {leaves && owner && <><hr />{row(onQixisComputer() ? "What leaves this computer…" : "What leaves this server…", leaves.open, leaves.out ? "Something does now" : "Nothing does now")}</>}
        {device && <><hr /><button type="button" role="menuitem" disabled={going} onClick={leave}>Sign out{!me?.accounts?.length && <small className="muted">To come back you need a new link from the server admin</small>}</button></>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
