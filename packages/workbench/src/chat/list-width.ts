/**
 * How wide the ☰ list of chats is (batch 23 item 1, D0443; "like claude desktop"): narrow by default, dragged wider
 * or narrower by its right edge, remembered per person, and dragged below a threshold it closes. Plain functions,
 * so the rules are tested without a browser.
 */

/** The default width, and what a double-click on the handle resets to. */
export const LIST_DEFAULT = 200;
/** The narrowest the list is kept open at. */
export const LIST_MIN = 140;
/** Dragged (or arrowed) below this, the list closes on release. */
export const LIST_CLOSE_AT = 100;
/** The chat keeps at least this much beside a side tab; narrower, the list opens over the transcript instead. */
export const CHAT_MIN = 400;

/** The widest the list may be: half the chat (never under the minimum). */
export const listMax = (frame: number) => Math.max(LIST_MIN, Math.floor(frame / 2));

/** A width kept between the minimum and half the chat. */
export const clampWidth = (w: number, frame: number) => Math.round(Math.min(listMax(frame), Math.max(LIST_MIN, w)));

/** Whether the list sits beside the chat (a side tab) rather than over its transcript. */
export const sideFits = (frame: number, width: number) => frame >= width + CHAT_MIN;

/**
 * A chat ☰ widened to make room for its list (batch 24 item 1, D0446) keeps the list beside a transcript down to this
 * width: the person asked for the list there, and it never covers what they read.
 */
export const GROWN_CHAT_MIN = 240;

/** Whether the list sits beside the transcript: room as usual, or a window grown for it with this much left. */
export const besideOk = (frame: number, width: number, grown: boolean) => sideFits(frame, width) || (grown && frame - width >= GROWN_CHAT_MIN);

/**
 * How much ☰ widens a chat too narrow for its list beside it (Ben, 2026-12-02: "in narrow chat, hamburger will open
 * list by simply extending the chat window to accomodate"): the list's width, and more if the transcript would be
 * left under `GROWN_CHAT_MIN`. 0: it fits already.
 */
export const growNeeded = (frame: number, width: number) => (sideFits(frame, width) ? 0 : width + Math.max(0, GROWN_CHAT_MIN - frame));

/**
 * The chat got narrower (a resize, a pop-out, a dock change): close the list when it no longer fits beside the
 * transcript, the same as dragging it shut (batch 24 item 1, D0446; Ben: "have side tab close when window is narrow,
 * just like when user drags side tab to narrow it"). Widening never reopens it. A few px of layout jitter don't count.
 */
export const closesOnShrink = (prev: number, frame: number, width: number, grown: boolean) => prev > 0 && frame < prev - 4 && !besideOk(frame, width, grown);

/**
 * A drag from `start` by `dx` pixels: the width to show and whether releasing here closes the list. Past the close
 * threshold the shown width stays at the minimum (the list dims) and the remembered width is not changed.
 */
export function dragTo(start: number, dx: number, frame: number): { width: number; closing: boolean } {
  const raw = start + dx;
  if (raw < LIST_CLOSE_AT) return { width: LIST_MIN, closing: true };
  return { width: clampWidth(raw, frame), closing: false };
}

/** Arrow keys on the focused handle: 10 px a press (Shift: 40); left at the minimum closes the list. */
export function keyStep(width: number, key: string, shift: boolean, frame: number): { width: number; close?: true } | undefined {
  const step = shift ? 40 : 10;
  if (key === "ArrowRight") return { width: clampWidth(width + step, frame) };
  if (key === "ArrowLeft") return width <= LIST_MIN ? { width, close: true } : { width: clampWidth(width - step, frame) };
  if (key === "Home") return { width: LIST_MIN };
  if (key === "End") return { width: listMax(frame) };
  return undefined;
}

const keyOf = (person: string | undefined) => `qixi.chatList.width.${person || "anyone"}`;

/** The person's width (this browser; D0443), or the default. Storage may be blocked: the default then. */
export function loadWidth(person: string | undefined): number {
  try {
    const v = Number(globalThis.localStorage?.getItem(keyOf(person)));
    return Number.isFinite(v) && v >= LIST_MIN ? v : LIST_DEFAULT;
  } catch {
    return LIST_DEFAULT;
  }
}

export function saveWidth(person: string | undefined, width: number): void {
  try {
    globalThis.localStorage?.setItem(keyOf(person), String(Math.round(width)));
  } catch {
    // blocked storage: the width lasts this visit only
  }
}
