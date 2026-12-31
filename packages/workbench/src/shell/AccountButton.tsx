/**
 * Who one is here, at the top right of both apps (Qixi Q0291, mockup account-page-batch-58.html): a round picture or first letter with a green dot
 * while connected. It opens a menu: the account, one's AIs and knowledge bases, what leaves this computer, Sign out. The menu's code loads when it first opens.
 */
import { ownAccess, type SessionClient } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";
import { lazyPanel } from "../lazy-panel.tsx";
import { Face } from "./Face.tsx";

const AccountMenu = lazyPanel(() => import("./AccountMenu.tsx"), "AccountMenu", null);

export interface ShellAccount {
  client: Pick<SessionClient, "call" | "on" | "hello" | "closed">;
}

export function AccountButton({ account, name, title, leaves }: { account: ShellAccount; name: string; title: string; leaves?: { out: boolean; title: string; open(): void } | undefined }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLSpanElement>(null), button = useRef<HTMLButtonElement>(null), hello = account.client.hello.access, [me, setMe] = useState(hello);
  // With the picture and the accounts, which the session doesn't say by itself: at first, and when the menu opens. Not told: what it said.
  useEffect(() => {
    if (hello?.via === "device") void ownAccess(account.client).then(setMe, () => undefined);
  }, [account.client, open]);
  useEffect(() => {
    if (!open || !box.current) return;
    const el = box.current, doc = el.ownerDocument;
    const out = (e: Event) => !el.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation(); // the menu's, not the drawing's
      setOpen(false);
      button.current?.focus();
    };
    doc.addEventListener("pointerdown", out, true);
    doc.addEventListener("keydown", esc, true);
    return () => {
      doc.removeEventListener("pointerdown", out, true);
      doc.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  return (
    <span ref={box} className="account-spot">
      <button ref={button} type="button" className="conn conn-live account-button" aria-label={`${name}, your account`} aria-haspopup="menu" aria-expanded={open} title={`${name}. ${title}`} onClick={() => setOpen((o) => !o)}>
        <Face name={name} picture={me?.picture} />
        <i className="conn-dot" aria-hidden="true" />
      </button>
      {open && <AccountMenu account={account} me={me} name={name} leaves={leaves} close={() => setOpen(false)} />}
    </span>
  );
}
