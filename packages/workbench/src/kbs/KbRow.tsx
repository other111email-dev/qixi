/**
 * The name of the knowledge base one is in, at the top of the Files window (Qixi Q0118, docs/mockups/kb-switcher.html), and the menu
 * that leads to the others. Drawn only for somebody who is in more than one.
 */
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { lazyPanel } from "../lazy-panel.tsx";
import { aboutKb, kbPage, type KbWindowAsk, openKbWindow, PAUSED, useKbHere, useKbs, useKbWindow, whoIsIn } from "./kbs.ts";
import { NewDevices } from "./NewDevices.tsx";
import { makeOwn } from "./own.ts";

const KbWindow = lazyPanel(() => import("./KbWindow.tsx"), "KbWindow", null);

export function KbRow() {
  const all = useKbs()?.kbs ?? [], here = useKbHere();
  const [open, setOpen] = useState(false), [ask, setAsk] = useState<KbWindowAsk>(), [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  useKbWindow(setAsk);
  useEffect(() => {
    if (!open || !box.current) return;
    const el = box.current, doc = el.ownerDocument;
    el.querySelector<HTMLElement>("[aria-current]")?.focus();
    const out = (e: Event) => !el.contains(e.target as Node) && setOpen(false);
    doc.addEventListener("pointerdown", out);
    return () => doc.removeEventListener("pointerdown", out);
  }, [open]);
  const keys = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), setOpen(false), button.current?.focus());
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...box.current!.querySelectorAll<HTMLElement>("[role=menuitem]")], i = items.indexOf(box.current!.ownerDocument.activeElement as HTMLElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  const go = (f: () => void) => () => (setOpen(false), setError(""), f());
  return (
    <>
      <NewDevices />
      {here && (
        <div ref={box} className="kb-switch" onKeyDown={keys}>
          <button ref={button} type="button" className="kb-row" aria-haspopup="menu" aria-expanded={open} title="The knowledge base you are in: click for the others" onClick={() => setOpen((o) => !o)}>
            <b>{here.name}</b><span className="muted">{whoIsIn(here)}</span><i aria-hidden="true">▾</i>
          </button>
          {here.paused && <p className="muted" role="status">{PAUSED}</p>}
          {open && (
            <div className="chat-menu kb-menu" role="menu" aria-label="Knowledge bases">
              {all.map((k) => <a key={k.id} role="menuitem" href={kbPage(k.id)} className={k === here ? "on" : ""} {...(k === here ? { "aria-current": true, onClick: (e) => (e.preventDefault(), setOpen(false)) } : {})}>{k.name} <span className="muted">{aboutKb(k)}</span></a>)}
              <hr />
              <button type="button" role="menuitem" onClick={go(() => openKbWindow({ about: here.id }))}>{here.kind === "own" ? `About ${here.name}…` : `People in ${here.name}…`}</button>
              {!all.some((k) => k.kind === "own") && <button type="button" role="menuitem" onClick={go(() => void makeOwn().catch((e: Error) => setError(e.message)))}>New, only for me</button>}
              <button type="button" role="menuitem" onClick={go(() => openKbWindow({ make: true }))}>New, with other people…</button>
            </div>
          )}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {ask && <KbWindow ask={ask} onClose={() => setAsk(undefined)} />}
    </>
  );
}
