/**
 * Something new while a phone's talk is hidden (Q0126): is the last message another one than the last that was seen? Which one that
 * was is kept on the device, so a page that loads its messages again doesn't call them new (Ben, 2026-12-31), and one that came
 * while the page was away is. Only a short sum of it is kept, never its words.
 */
import { type RefObject, useEffect, useRef, useState } from "react";
import { fnv1a64 } from "@zhinu/core";

const KEY = "qixi.talk-seen", MOST = 30;
type Seen = [talk: string, last: string][];
const read = (): Seen => {
  try {
    const x: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(x) ? (x as Seen).filter((e) => Array.isArray(e) && e.length === 2) : [];
  } catch {
    return [];
  }
};
const lastSeen = (talk: string) => read().find((e) => e[0] === talk)?.[1];
const sawLast = (talk: string, last: string) => {
  if (lastSeen(talk) === last) return;
  try {
    localStorage.setItem(KEY, JSON.stringify([[talk, last], ...read().filter((e) => e[0] !== talk)].slice(0, MOST)));
  } catch { /* no room to keep it: the next load may call it new */ }
};

/** The last thing somebody else said in the talk drawn in `el`, not one's own words; none while it has none (its messages are still being loaded). */
export function lastOf(el: Element): string | undefined {
  const all = el.querySelectorAll(".chat:not([hidden]) .chat-list :is([data-message]:not(.mine), .msg-ai:not(.chat-welcome, [data-message] *))"), last = all[all.length - 1];
  return last && fnv1a64(last.getAttribute("data-message") ?? last.textContent ?? "");
}
/** A new chat gets its id with its first answer: what was seen of it under "own" stays seen, and no more. */
export function sameTalk(was: string, now: string): void {
  const seen = lastSeen(was);
  if (seen !== undefined && lastSeen(now) === undefined) sawLast(now, seen);
}
/** `hidden`: the talk can't be seen. A talk never seen on this device has nothing new: what is in it counts as seen. */
export function isNews(talk: string, last: string | undefined, hidden: boolean): boolean {
  const seen = lastSeen(talk);
  // Seen while it was empty: its first answer is new.
  if (!last) return !hidden && seen === undefined && sawLast(talk, ""), false;
  if (!hidden || seen === undefined) return sawLast(talk, last), false;
  return seen !== last;
}

export function useTalkNews(foot: RefObject<HTMLElement | null>, room: string | undefined, hidden: boolean): boolean {
  const [news, setNews] = useState(false), talk = room && fnv1a64(room), before = useRef(room);
  useEffect(() => {
    const el = foot.current?.querySelector(".phone-chat");
    if (!el || !talk) return setNews(false);
    if (hidden && before.current === "own" && room !== "own") sameTalk(fnv1a64("own"), talk);
    before.current = room;
    let t: ReturnType<typeof setTimeout> | undefined;
    const look = () => setNews(isNews(talk, lastOf(el), hidden));
    // A little later: a list that fills comes in several steps.
    const soon = () => { clearTimeout(t); t = setTimeout(look, 200); };
    const mo = new MutationObserver(soon);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    if (hidden) soon();
    else look();
    return () => (mo.disconnect(), clearTimeout(t));
  }, [talk, hidden]);
  return news && hidden;
}
