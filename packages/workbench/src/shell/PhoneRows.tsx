/**
 * A window's own rows (its cell and search, its tools, its strip of commands) on a phone: not over or under the drawing, but
 * behind the second button of the bar at the bottom (Qixi Q0126). On a computer they are where they are written. The rows
 * themselves are the same ones, so everything in them stays reachable and nothing is listed twice. They are drawn into an
 * element of their own that the menu takes in while it is open: they stay mounted, so a form opened from one stays too.
 */
import { type ReactNode, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { usePhoneLayout } from "./narrow.ts";

export interface PhoneRowsProps {
  /** Tools first (0), then the window's row (1), then its strip (2), then what ends the menu (3). */
  order: 0 | 1 | 2 | 3;
  /** What the button says: the tool in use. */
  tool?: string | undefined;
  /** What is picked, said instead of the tool ("R1"). */
  picked?: string | undefined;
  /** A tool is in hand, or something picked: a finger beside the talk is for the drawing (Q0126). `tool` and `picked` say it too. */
  held?: boolean | undefined;
  undo?: (() => void) | undefined;
  /** The cell this window shows, said after its name on the first button. */
  about?: string | undefined;
  /** Shown where they are also on a phone (an empty window's row, whose search is all there is). */
  inPlace?: boolean;
  children: ReactNode;
}
interface Entry { host: HTMLElement; at: HTMLElement; p: PhoneRowsProps }

const entries = new Set<Entry>(), fns = new Set<() => void>();
let version = 0;
const changed = () => {
  version++;
  for (const f of [...fns]) f();
};
/** The rows of the window that is shown, in their order; `of`: where two are, those of this one. */
export const rowsShown = (of?: Element): Entry[] => [...entries].filter((e) => (!of || of.contains(e.at)) && e.at.isConnected && e.at.getClientRects().length > 0).sort((a, b) => a.p.order - b.p.order);
export const useRowsVersion = (): number => useSyncExternalStore((f) => (fns.add(f), () => void fns.delete(f)), () => version, () => 0);

export function PhoneRows(p: PhoneRowsProps) {
  const phone = usePhoneLayout();
  const [host] = useState(() => {
    const el = document.createElement("div");
    el.className = "phone-rows";
    return el;
  });
  const at = useRef<HTMLSpanElement>(null), live = useRef(p);
  live.current = p;
  // A window popped out of the page keeps its rows: the bar is the page's.
  const [out, setOut] = useState(false);
  const away = phone && !p.inPlace && !out;
  useLayoutEffect(() => {
    if (!away || !at.current) return;
    if (at.current.ownerDocument !== document) return setOut(true);
    const e: Entry = { host, at: at.current, get p() { return live.current; } };
    entries.add(e);
    changed();
    return () => {
      entries.delete(e);
      host.remove();
      changed();
    };
  }, [away, host]);
  useLayoutEffect(() => { if (away) changed(); }, [away, p.tool, p.picked, p.about, p.held, !p.undo]);
  if (!away) return <>{p.children}</>;
  return <><span ref={at} className="phone-rows-at" aria-hidden />{createPortal(p.children, host)}</>;
}
