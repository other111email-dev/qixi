/**
 * Who one is here, at the top right of both apps (Qixi Q0291, mockup account-page-batch-58.html): a round picture or first letter with a green dot
 * while connected. It opens a menu: the account, one's AIs and knowledge bases, what leaves this computer, Sign out. The menu's code loads when it first opens.
 */
import { type AccessMe, type SessionClient, sameSitePicture } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";
import { lazyPanel } from "../lazy-panel.tsx";

const AccountMenu = lazyPanel(() => import("./AccountMenu.tsx"), "AccountMenu", null);

export interface ShellAccount {
  client: Pick<SessionClient, "call" | "on" | "hello" | "closed">;
  /** Shows a section of Settings. */
  openSettings(section: string): void;
}

/** A person's picture, or their first letter where there is none, or it can't be had. */
export function Face({ name, picture }: { name: string; picture?: string | undefined }) {
  const [bad, setBad] = useState<string>(), src = sameSitePicture(picture);
  return <span className="face" aria-hidden="true">{src && src !== bad ? <img src={src} alt="" onError={() => setBad(src)} /> : ([...name.trim()][0] ?? "?").toUpperCase()}</span>;
}

export function AccountButton({ account, name, title, leaves, openChat }: { account: ShellAccount; name: string; title: string; leaves?: { out: boolean; title: string; open(): void } | undefined; openChat(): void }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLSpanElement>(null), button = useRef<HTMLButtonElement>(null), me: AccessMe | undefined = account.client.hello.access;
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
    <span ref={box} className="account">
      <button ref={button} type="button" className="conn conn-live account-button" aria-label={`${name}, your account`} aria-haspopup="menu" aria-expanded={open} title={`${name}. ${title}`} onClick={() => setOpen((o) => !o)}>
        <Face name={name} picture={me?.picture} />
        <i className="conn-dot" aria-hidden="true" />
      </button>
      {open && <AccountMenu account={account} name={name} leaves={leaves} openChat={openChat} close={() => setOpen(false)} />}
    </span>
  );
}
