/** The menu of the round button at the top right (AccountButton.tsx, Qixi Q0291). */
import { type AccessMe, kbPrefix } from "@zhinu/core";
import { LANGUAGES } from "@zhinu/core/words";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { openAccount } from "../account/account-open.ts";
import { accountText } from "../settings/account-text.ts";
import { comeBack } from "../settings/leaving.ts";
import { signOut } from "../settings/sign-out.ts";
import { onQixisComputer } from "../this-computer.ts";
import type { ShellAccount } from "./AccountButton.tsx";
import { Face } from "./Face.tsx";
import { chooseLanguage, wayOut } from "./language.tsx";

/** How this browser is known here. */
function signedIn(me: AccessMe | undefined): string {
  if (!me || me.via === "open") return "Nobody signs in on this computer";
  if (me.device?.startsWith("app-")) return "In Qixi's own window";
  return me.accounts?.length ? me.accounts.map(accountText).join(", ") : "Signed in with a link";
}

export function AccountMenu({ account, me, name, leaves, close }: { account: ShellAccount; me: AccessMe | undefined; name: string; leaves?: { out: boolean; open(): void } | undefined; close(): void }) {
  const owner = (me?.level ?? "owner") === "owner", [error, setError] = useState(""), [going, setGoing] = useState(false), list = useRef<HTMLDivElement>(null);
  const other = wayOut();
  const device = me?.via === "device" && !me.device?.startsWith("app-");
  useEffect(() => list.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus(), []);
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
        {row("Your account…", () => openAccount())}
        {row("Your AIs…", () => openAccount("ais"))}
        {kbPrefix() !== "" && row("Your knowledge bases…", () => openAccount("kbs"))}
        {other && row(LANGUAGES[other], () => void chooseLanguage(other))}
        {leaves && owner && <><hr />{row(onQixisComputer() ? "What leaves this computer…" : "What leaves this server…", leaves.open, leaves.out ? "Something does now" : "Nothing does now")}</>}
        {device && <><hr /><button type="button" role="menuitem" disabled={going} onClick={leave}>Sign out{comeBack(me) && <small className="muted">{comeBack(me)}</small>}</button></>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
