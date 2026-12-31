/**
 * How much of the talk over the drawing is seen on a phone (Qixi Q0126; Ben, 2026-12-30): the button "Hide talk" stands on the line where the talk begins,
 * and is dragged up or down. Kept on this device: a part of the page's height, so it stands on a turned page and another phone too.
 */
import { type KeyboardEvent, type PointerEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { pageSize, phoneSide } from "./phone-side.ts";

/** In percent of the page. Under the least one line is hardly seen; above the most the button and the rows below have no room on a small phone. Chosen. */
export const LEAST = 10, MOST = 65;
/** A finger that taps moves a little too. Chosen. */
const TAP_PX = 6;
const KEY = "qixi-talk-height";
/** A click comes this soon after its finger, or not at all. Chosen. */
const CLICK_MS = 400;
/** The least of the talk that stays when the rows under it need the page. Chosen. */
const ROOM_LEAST = 60;
const ROWS = ".chat-box, .chat-attach, .chat-queued, .chat-refs, .chat-consent, .chat-camera, .mic-note";

export const talkPart = (px: number, page: number): number => Math.max(LEAST, Math.min(MOST, Math.round((1000 * px) / Math.max(1, page)) / 10));
/** The line now, in pixels: the person's, or what the styles say (`--talk` in style.css). Not the list's height: a short talk is lower than its line. */
export const talkLine = (part: number | undefined, page: number): number => (part === undefined ? Math.min(page * 0.36, 300) : (part * page) / 100);
/** Dragged by `up` pixels: more is more than the line, less is less than what is seen, so a short talk follows the finger down and is never made low by a pull up. */
export const dragged = (line: number, seen: number, up: number): number => (up >= 0 ? line : Math.min(line, seen)) + up;
/** What was kept, if it is one. */
export function talkKept(): number | undefined {
  try {
    const n = Number(localStorage.getItem(KEY) ?? NaN);
    return n >= LEAST && n <= MOST ? n : undefined;
  } catch {
    return undefined; // a page that may keep nothing
  }
}
const keep = (n: number) => {
  try {
    localStorage.setItem(KEY, String(n));
  } catch {
    // it holds as long as the page does
  }
};

/** The list that is seen: one's own chat's, or the room's. */
const listIn = (foot: HTMLElement | null) => [...(foot?.querySelectorAll<HTMLElement>(".chat-list") ?? [])].find((e) => e.clientHeight > 0);

/** For the button: pressed it hides the talk, dragged it moves the line. The arrow keys move it too. */
export function useTalkLine(foot: RefObject<HTMLElement | null>, part: number | undefined, press: () => void) {
  const from = useRef<{ y: number; line: number; seen: number; left: number; moved: boolean }>(undefined), [drags, setDrags] = useState(false);
  /** How far the end of the talk is under what is seen: that stays, so whoever is at the newest line stays there. */
  const left = useRef<number>(undefined);
  const below = (l: HTMLElement) => l.scrollHeight - l.scrollTop - l.clientHeight;
  useLayoutEffect(() => {
    const l = listIn(foot.current);
    if (l && left.current !== undefined) l.scrollTop = l.scrollHeight - l.clientHeight - left.current;
    left.current = undefined;
  }, [part]);
  const to = (px: number, end: number) => {
    const talk = talkPart(px, pageSize().height);
    if (talk === phoneSide.get().talk) return;
    left.current = end;
    phoneSide.set({ talk });
  };
  const over = () => {
    const f = from.current;
    // No click came: the next press, by a key or a reader, is a press.
    setTimeout(() => from.current === f && (from.current = undefined), CLICK_MS);
    if (from.current?.moved) keep(phoneSide.get().talk ?? LEAST);
    setDrags(false);
  };
  return {
    drags,
    on: {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        const l = listIn(foot.current);
        from.current = undefined;
        if (!l || !e.isPrimary || e.button > 0 || phoneSide.get().tucked) return;
        from.current = { y: e.clientY, line: talkLine(phoneSide.get().talk, pageSize().height), seen: l.clientHeight, left: below(l), moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove(e: PointerEvent<HTMLElement>) {
        const f = from.current;
        if (!f || !e.isPrimary || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        if (!f.moved && Math.abs(e.clientY - f.y) < TAP_PX) return;
        if (!f.moved) (f.moved = true), setDrags(true);
        to(dragged(f.line, f.seen, f.y - e.clientY), f.left);
      },
      onPointerUp: over,
      onPointerCancel: over,
      onClick() {
        const moved = from.current?.moved;
        from.current = undefined;
        if (!moved) press();
      },
      onKeyDown(e: KeyboardEvent<HTMLElement>) {
        const d = { ArrowUp: 5, ArrowDown: -5 }[e.key], l = listIn(foot.current);
        if (!d || !l || phoneSide.get().tucked) return;
        e.preventDefault();
        to(dragged(talkLine(phoneSide.get().talk, pageSize().height), l.clientHeight, (d * pageSize().height) / 100), below(l));
        keep(phoneSide.get().talk ?? LEAST);
      },
    },
  };
}

/** For the styles: a talk that is longer than what is seen of it (`data-scrolls`) takes the finger beside its bubbles too. One that is seen whole has nothing to scroll and lets it through.
 * And `--talk-room`: what the rows under it (a question, a photo to send, a long message, a phone on its side) leave of the page, so that the box is never pushed out. */
export function useTalkScrolls(foot: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = foot.current;
    if (!el) return;
    let soon = 0;
    const seen = new Set<Element>();
    const look = () => {
      soon = 0;
      for (const l of el.querySelectorAll(".chat-list")) {
        if (!seen.has(l)) seen.add(l), ro.observe(l);
        l.toggleAttribute("data-scrolls", l.scrollHeight > l.clientHeight + 1);
      }
      // The rows that grow by themselves: a line more in the box changes no element, and the foot at its most stays as high.
      for (const r of el.querySelectorAll(ROWS)) if (!seen.has(r)) seen.add(r), ro.observe(r);
      // Two of them while a question of the own chat waits over a room's talk: they share the place, or each would change the other's without end.
      const lists = [...el.querySelectorAll(".chat-list")].map((l) => l.clientHeight).filter((h) => h > 0), most = parseFloat(getComputedStyle(el).maxHeight);
      if (!lists.length || !(most > 0) || document.documentElement.hasAttribute("data-phone-chat")) return;
      const room = `${Math.max(ROOM_LEAST, Math.floor((most - (el.scrollHeight - lists.reduce((a, h) => a + h, 0))) / lists.length))}px`;
      if (el.style.getPropertyValue("--talk-room") !== room) el.style.setProperty("--talk-room", room);
    };
    const later = () => void (soon ||= requestAnimationFrame(look));
    const ro = new ResizeObserver(later), mo = new MutationObserver(later);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    ro.observe(el);
    window.addEventListener("resize", later);
    look();
    return () => (window.removeEventListener("resize", later), cancelAnimationFrame(soon), ro.disconnect(), mo.disconnect());
  }, []);
}
