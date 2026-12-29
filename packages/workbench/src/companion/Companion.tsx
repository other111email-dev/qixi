/**
 * The companion (D0131, D0147): Zhinü lives in the whole app, not a window.
 *
 * - No scene behind the app any more (D0153 rolled back D0147's sky): the app
 *   keeps its own backgrounds; only she and her bubble are drawn.
 * - She walks, hops and flies over the app (roam.ts), across split panes and
 *   into popped-out windows (same page, so one controller knows every window
 *   and where it is on the screen), goes to what Zhinü points at
 *   (signals.ts `signalPointing`), steps out of the way of a drag, and reacts
 *   when clicked. Only her sprite and her bubble take clicks.
 * - Break reminders and night as before (logic.ts), now whenever the add-on is on.
 *
 * Everything here runs in the page from the local clock and session state;
 * nothing about breaks or activity is sent or stored.
 *
 * Shared by Zhinü and Niulang since batch 10 (D0235): who she is comes in as a `Character`
 * (characters/zhinu.ts, characters/niulang.ts), and what she reacts to as props (settings, whether an
 * agent is working, the open document), so nothing here knows either tool.
 */
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Character } from "./character.ts";
import { breakLeft, type Bubble, endBreak, input, isNight, mood as moodOf, type Mood, settingsOf, skyAt, snooze, takeBreak } from "./logic.ts";
import { HELPER_OFF, helperCovers, type HelperState, helperStep } from "./helper.ts";
import { at, besideOf, clearLedges, covers, cutLedges, type Ctx, type Goal, type Ledge, type Place, poke, type Rect, type Roam, type Settling, settling, SIZE, start, step } from "./roam.ts";
import { HANDOFF_EVENT, meet, type Meeting, type Side } from "./handoffs.ts";
import { hears, newPair, type Pair, passTime } from "./pair.ts";
import { CH, CW } from "./scene.ts";
import type { CompanionSettings } from "./settings.ts";
import { lastPointings, OUTCOME_EVENT, type Outcome, POINT_EVENT, type Pointing } from "./signals.ts";
import "./companion.css";

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Event Zhinü's 织女 Zhinü button sends: she comes to it. Another tool passes its own (`callEvent`). */
export const CALL_EVENT = "zhinu-companion-call";

/** What the companion needs of the dock (dockview's `DockviewApi` is one): its groups, to find popped-out windows. */
export interface CompanionDock {
  readonly groups: readonly { readonly api: { readonly location: { readonly type: string; getWindow?: () => Window } } }[];
  /** The dock's layout changed (a window popped out or back, moved, resized): she looks again (dockview's has it). */
  readonly onDidLayoutChange?: (listener: () => void) => { dispose(): void };
}

export interface CompanionProps {
  api: RefObject<CompanionDock | null | undefined>;
  character: Character;
  /** The person's companion settings (from prefs); missing ones are the defaults. */
  settings: Partial<CompanionSettings> | undefined;
  /** Save the settings (the whole set). */
  onSettings(next: CompanionSettings): void;
  /** An agent is working (thinking mood). */
  agentWorking: boolean;
  /** The open document and its version: every new version (by anyone) is an edit; a new id is opening one, not an edit. */
  docId?: string | undefined;
  doc?: unknown;
  /** Work is running (the chat agent's turn, a long read): the character's helper comes in after a moment and leaves after. */
  working?: boolean;
  /** The app's theme is dark. */
  dark?: boolean;
  /** Her home: the bottom-right of the biggest window holding this (Zhinü: the schematic's canvas). */
  homeSelector?: string;
  /** The app's name button she comes to when called. */
  callSelector?: string;
  /** The event that calls her. */
  callEvent?: string;
  /**
   * Both companions on one page (Qixi Q0090): each stays by the windows in its own colours (window-palette.ts), and goes
   * to the other only for a handoff (handoffs.ts). Not given: one companion, by every window, as before.
   */
  side?: Side;
  /** The second one on the page: the break reminders, "It's late" and what a check found are the first one's to say. */
  quiet?: boolean;
  /** What both know (pair.ts); one companion alone has its own. Kept the same for as long as this one is there. */
  pair?: Pair;
}

/** Work shorter than this doesn't bring the helper in ("longer than a moment", docs/batch-10.md item 3). */
export const HELPER_AFTER = 800;

const winIds = new WeakMap<Window, string>();
let popouts = 0;
/** The pointer counts as moving for this long after its last move (ms). */
const CURSOR_MOVING = 250;
/** How long the pointer rests on her before she takes a click (ms). */
const CURSOR_REST = 300;
/**
 * Her frame while she moves (ms): 25 a second, as before. At rest she isn't drawn on a timer at all (batch 41 p1,
 * F19; Ben's page at rest used ~0.32 cores): the next frame is when something she does is due (the next beat of
 * her animation, the end of a stand, the helper coming in), when the person does something (a key, the pointer, a
 * scroll), when something is pointed at or called, or when the page's state changes; and at most a second later
 * (the clock), which also catches a layout that moved under her.
 */
export const FRAME = 40;
/** The clock: break reminders, night, and the frame's backstop at rest (ms). */
export const CLOCK = 1000;
/** Set a data attribute only when it changes (writing the same value still costs the page a style check). */
const setData = (el: HTMLElement, k: string, v: string) => {
  if (el.dataset[k] !== v) el.dataset[k] = v;
};

const idOf = (w: Window) => {
  if (w === window) return "main";
  let id = winIds.get(w);
  if (!id) winIds.set(w, (id = `popout-${++popouts}`));
  return id;
};

/** Every window the app is in: the main one and its popped-out ones. */
function windowsOf(api: CompanionDock | null | undefined): Window[] {
  const out: Window[] = [window];
  for (const g of api?.groups ?? []) {
    const loc = g.api.location;
    if (loc.type === "popout" && loc.getWindow) {
      const w = loc.getWindow();
      if (w && !w.closed && !out.includes(w)) out.push(w);
    }
  }
  return out;
}

/** A window as somewhere to be: its size, where it is on the screen, and what she can stand on. */
/**
 * Text boxes and buttons she shouldn't stand on, and the cards and popups people read (D0195), per
 * window; looked up at most twice a second (placeOf runs every frame).
 */
const controlsSeen = new WeakMap<Window, { t: number; rects: Rect[]; surfaces: Rect[] }>();
const CONTROLS = "input:not([type=hidden]), textarea, select, button, [contenteditable=''], [contenteditable=true], [role=button], [role=textbox], [role=slider], [role=tab]";
/**
 * Reading surfaces (D0195; Ben, 2026-11-23: "she's in the way of walkthrough text"): anything marked
 * with the shared `reading-surface` class, plus every dialog, menu, tooltip and toast, so a new card or
 * popup is covered without a list to keep. She may stand on such a card's top edge, never inside it.
 */
export const READING = ".reading-surface, [role=dialog], [role=alertdialog], [role=menu], [role=tooltip], .toast";
const OWN = ".companion-her, .companion-menu, .companion-bubble, .companion-helper";
/**
 * The words on the page, as she sees them (batch 45 K; batch 44 found her covering text): each run of
 * text's own box, clipped to its dock window, so a list scrolled out of sight blocks nothing. Text drawn on a canvas
 * isn't seen. Read again after TEXT_KEEP, and never more than ~0.5 % of the time on a page where reading is slow.
 */
const textSeen = new WeakMap<Window, { until: number; rects: Rect[] }>();
const TEXT_KEEP = 2000;
function textOf(w: Window): Rect[] {
  const t0 = performance.now(), seen = textSeen.get(w);
  if (seen && t0 < seen.until) return seen.rects;
  const doc = w.document, rects: Rect[] = [], range = doc.createRange();
  // Numbers, not NodeFilter's names: those are the main window's, and this may be a pop-out's document.
  const TEXT = 3, SHOW = 1 | 4, ACCEPT = 1, REJECT = 2, SKIP = 3;
  const read = (root: Element, clip: { left: number; top: number; right: number; bottom: number }, notGroups: boolean) => {
    const out = (r: DOMRect) => r.right <= clip.left || r.left >= clip.right || r.bottom <= clip.top || r.top >= clip.bottom;
    const walk = doc.createTreeWalker(root, SHOW, (n) => {
      if (n.nodeType === TEXT) return n.nodeValue?.trim() ? ACCEPT : SKIP;
      const el = n as Element;
      if (/^(script|style|noscript|canvas|template)$/i.test(el.tagName) || el.matches(OWN) || (notGroups && el.classList.contains("dv-groupview"))) return REJECT;
      const r = el.getBoundingClientRect();
      // No box: hidden with all its children, unless it only passes them through (display: contents).
      if (!r.width && !r.height) return w.getComputedStyle(el).display === "none" ? REJECT : SKIP;
      return out(r) ? REJECT : SKIP;
    });
    while (walk.nextNode()) {
      range.selectNodeContents(walk.currentNode);
      const r = range.getBoundingClientRect();
      if (!r.width || !r.height || out(r)) continue;
      const x = Math.max(r.left, clip.left), y = Math.max(r.top, clip.top);
      rects.push({ x, y, w: Math.min(r.right, clip.right) - x, h: Math.min(r.bottom, clip.bottom) - y });
    }
  };
  for (const g of doc.querySelectorAll(".dv-groupview")) read(g, g.getBoundingClientRect(), false);
  read(doc.body, { left: 0, top: 0, right: w.innerWidth, bottom: w.innerHeight }, true);
  const t1 = performance.now();
  textSeen.set(w, { until: t1 + Math.max(TEXT_KEEP, 200 * (t1 - t0)), rects });
  return rects;
}
function controlsOf(w: Window): { rects: Rect[]; surfaces: Rect[] } {
  const now = performance.now(), seen = controlsSeen.get(w);
  if (seen && now - seen.t < 500) return seen;
  const box = (el: Element): Rect | undefined => {
    if (el.closest(OWN)) return undefined;
    const r = el.getBoundingClientRect();
    return r.width && r.height ? { x: r.left, y: r.top, w: r.width, h: r.height } : undefined;
  };
  const rects = [...w.document.querySelectorAll(CONTROLS)].map(box).filter((r): r is Rect => !!r);
  const surfaces = [...w.document.querySelectorAll(READING)].map(box).filter((r): r is Rect => !!r);
  const out = { t: now, rects, surfaces };
  controlsSeen.set(w, out);
  return out;
}

/**
 * Each window's place as last worked out: kept for PLACE_KEEP ms, the same as the controls above, and dropped
 * when the window is resized or the dock's layout changes (forgetPlaces). Working it out cuts every ledge around
 * every button (cutLedges), ~8 ms on Niulang's item page on this laptop (batch 41 p1's trace); per 40 ms frame
 * while she walked, that was a fifth of a core.
 */
const placeSeen = new WeakMap<Window, Map<string, { t: number; place: Place & { mine: boolean } }>>();
const PLACE_KEEP = 500;
const forgetPlaces = (ws: readonly Window[]) => ws.forEach((w) => {
  placeSeen.delete(w);
  // The words again soon, not at once: a window being resized by dragging says so many times a second.
  const t = textSeen.get(w);
  if (t) t.until = Math.min(t.until, performance.now() + 300);
});
function placeOf(w: Window, homeSelector: string, side?: Side): Place & { mine: boolean } {
  const key = `${side ?? ""}|${homeSelector}`, all = placeSeen.get(w) ?? new Map<string, { t: number; place: Place & { mine: boolean } }>();
  const now = performance.now(), seen = all.get(key);
  if (seen && now - seen.t < PLACE_KEEP && seen.place.w === w.innerWidth && seen.place.h === w.innerHeight) return seen.place;
  const place = workOutPlace(w, homeSelector, side);
  placeSeen.set(w, all.set(key, { t: now, place }));
  return place;
}
/** `mine`: a window of `side`'s kind is here; its ledges are then only on those. Without one, on all but the other's. */
function workOutPlace(w: Window, homeSelector: string, side: Side | undefined): Place & { mine: boolean } {
  const W = w.innerWidth, H = w.innerHeight;
  const ledges: Ledge[] = [];
  const add = (x0: number, x1: number, y: number) => {
    const same = ledges.find((l) => Math.abs(l.y - y) < 3 && x0 <= l.x1 + 2 && x1 >= l.x0 - 2);
    if (same) (same.x0 = Math.min(same.x0, x0)), (same.x1 = Math.max(same.x1, x1));
    else ledges.push({ x0: Math.max(0, x0), x1: Math.min(W, x1), y });
  };
  let home: { x: number; y: number } | undefined, homeArea = 0;
  const { rects, surfaces } = controlsOf(w);
  const blocked = [...rects, ...surfaces, ...textOf(w)];
  const groups: Rect[] = [];
  const all = [...w.document.querySelectorAll<HTMLElement>(".dv-groupview")];
  const kind = (el: HTMLElement) => el.dataset["palette"];
  const mine = !side || all.some((el) => kind(el) === side);
  const theirs = side && all.filter((el) => (mine ? kind(el) === side : kind(el) !== (side === "zhinu" ? "niulang" : "zhinu")));
  // His windows while he is out of the page (too low for him, Q0099): no place for her either, asleep or not.
  if (side === "zhinu" && theirs?.length && !w.document.querySelector('.companion-her[data-character="niulang"]'))
    for (const el of all) if (kind(el) === "niulang") { const r = el.getBoundingClientRect(); blocked.push({ x: r.left, y: r.top, w: r.width, h: r.height }); }
  for (const el of theirs?.length ? theirs : all) {
    const r = el.getBoundingClientRect();
    if (r.width < 140 || r.height < 80) continue;
    // Along the bottom of each window (inside it), and on top of the ones below others.
    groups.push({ x: r.left, y: r.top, w: r.width, h: r.height });
    const bottom = Math.round(r.bottom - 6);
    add(r.left + 8, r.right - 8, bottom);
    if (r.top >= 90 && r.top <= H - 40) add(r.left, r.right, Math.round(r.top));
    // On top of the window's bottom row of controls (the key strip, the chat's input row): those cut the bottom
    // ledge away (cutLedges), and with the one-row top bar (D0437) no window top is low enough to stand on, so
    // with nothing left she fell back to the window's bottom edge, on the chat's message box (batch 22 e2e fixes).
    const row = rects.filter((c) => c.x < r.right && c.x + c.w > r.left && c.y < bottom && c.y + c.h > bottom - SIZE.h && c.y > r.top + SIZE.h);
    if (row.length) add(r.left + 8, r.right - 8, Math.floor(Math.min(...row.map((c) => c.y))));
    // Home: the bottom-right corner of the biggest schematic's empty space.
    const area = r.width * r.height;
    if (el.querySelector(homeSelector) && area > homeArea) (homeArea = area), (home = { x: r.right - 60, y: Math.round(r.bottom - 6) });
  }
  // A card's top edge is somewhere to stand (D0195), when there's room above it.
  for (const c of surfaces) if (c.w >= 120 && c.y >= 90 && c.y <= H - 40) add(c.x, c.x + c.w, Math.floor(c.y));
  // Not on top of text boxes and buttons (the chat's Send, input bars), words, nor inside cards people read: those stretches are cut.
  const cut = cutLedges(ledges, blocked);
  ledges.splice(0, ledges.length, ...cut);
  // Nothing left: the lowest clear stretch inside any window, before the window's bottom edge whatever is there.
  if (!ledges.length) ledges.push(...groups.flatMap((g) => clearLedges(g, blocked)));
  if (!ledges.length) ledges.push({ x0: 0, x1: W, y: H - 2 });
  // The content's place on the screen (the frame's size is a guess; close enough for flying across).
  const sx = w.screenX + Math.max(0, (w.outerWidth - W) / 2), sy = w.screenY + Math.max(0, w.outerHeight - H);
  return { id: idOf(w), w: W, h: H, screenX: sx, screenY: sy, ledges, avoid: surfaces, blocked, mine, ...(home ? { home } : {}) };
}

export function Companion(props: CompanionProps) {
  const { api, character, side, quiet } = props;
  const homeSelector = props.homeSelector ?? "canvas.viewer";
  const callSelector = props.callSelector ?? ".bar .brand-button";
  const callEvent = props.callEvent ?? CALL_EVENT;
  const settings = settingsOf(props.settings);
  const set = useRef(settings);
  set.current = settings;
  const save = (patch: Partial<CompanionSettings>) => props.onSettings({ ...settings, ...patch });

  const [still, setStill] = useState(reducedMotion);
  const [wins, setWins] = useState<Window[]>([window]);
  const winsRef = useRef(wins);
  winsRef.current = wins;
  const [herWin, setHerWin] = useState<Window>(window);
  const herWinRef = useRef(herWin);
  herWinRef.current = herWin;
  const [bubble, setBubble] = useState<Bubble>();
  const [line, setLine] = useState<string>();
  const [menu, setMenu] = useState(false);
  const [, rerender] = useState(0);

  // What the mood is made of. Refs: the clock reads them; nothing here re-renders per frame.
  const own = useRef<Pair>(undefined);
  const { breaks, met } = props.pair ?? (own.current ??= newPair(Date.now()));
  const lastEdit = useRef<number>(undefined);
  const woven = useRef(0);
  const outcome = useRef<{ ok: boolean; at: number }>(undefined);
  const agentWorking = useRef(false);
  agentWorking.current = props.agentWorking;
  const workingSince = useRef<number>(undefined);
  if (props.working && workingSince.current === undefined) workingSince.current = Date.now();
  if (!props.working) workingSince.current = undefined;
  const darkRef = useRef(!!props.dark);
  darkRef.current = !!props.dark;
  const moodNow = useRef<Mood>("idle");

  // Edits: every change to the open design (by anyone) moves the loom; opening a design isn't one.
  const shown = useRef<{ id?: string; at: number }>({ at: 0 });
  useEffect(() => {
    const id = props.docId;
    if (id !== shown.current.id) return void (shown.current = { id, at: Date.now() });
    if (id === undefined || Date.now() - shown.current.at < 3000) return;
    lastEdit.current = Date.now();
    woven.current++;
  }, [props.doc]);

  // The windows: popped-out ones come and go. Looked at on each of her frames and when the dock's layout changes
  // (no 700 ms timer any more, batch 41 p1).
  const lookWins = useRef(() => {
    const now = windowsOf(api.current);
    const cur = winsRef.current;
    if (now.length !== cur.length || now.some((w, i) => w !== cur[i])) setWins(now);
  });
  /** Ask for a frame soon (an input, a pointing, a change of state): not sooner than FRAME after the last one. */
  const wake = useRef<() => void>(() => undefined);
  useEffect(() => lookWins.current(), []);

  // The person's input (any key, click, scroll) in any window, drags near her, and things passing or failing.
  const drag = useRef<{ win: string; p: { x: number; y: number } }>(undefined);
  // Where the pointer is and when it last moved: she steps aside from it while it moves near her, and
  // takes clicks only once it has rested on her (a quick press there goes to what's under her).
  const cursor = useRef<{ win: string; p: { x: number; y: number }; t: number }>(undefined);
  /** The person is at her bubble or settings (`Ctx.staying`), and since when these are there. */
  const staying = useRef(false);
  const saidAt = useRef(0);
  useEffect(() => {
    let lastMove = 0;
    const on = () => {
      breaks.current = input(breaks.current, Date.now());
      wake.current();
    };
    const offs: (() => void)[] = [];
    for (const w of wins) {
      const id = idOf(w);
      const down = (e: PointerEvent) => {
        on();
        if (!(e.target as Element | null)?.closest?.(".companion-her, .companion-menu, .companion-bubble")) drag.current = { win: id, p: { x: e.clientX, y: e.clientY } };
      };
      const move = (e: PointerEvent) => {
        const now = Date.now();
        if (e.pointerType !== "touch") cursor.current = { win: id, p: { x: e.clientX, y: e.clientY }, t: now };
        if (now - lastMove > 1000) (lastMove = now), on();
        if (e.buttons && drag.current?.win === id) drag.current = { win: id, p: { x: e.clientX, y: e.clientY } };
        wake.current();
      };
      const up = () => {
        drag.current = undefined;
        wake.current();
      };
      const shown = () => {
        forgetPlaces([w]);
        wake.current();
      };
      w.addEventListener("keydown", on, true);
      w.addEventListener("pointerdown", down, true);
      w.addEventListener("wheel", on, { capture: true, passive: true });
      w.addEventListener("pointermove", move, { capture: true, passive: true });
      w.addEventListener("pointerup", up, true);
      w.addEventListener("pointercancel", up, true);
      w.addEventListener("resize", shown);
      w.document.addEventListener("visibilitychange", shown);
      offs.push(() => {
        w.removeEventListener("keydown", on, true);
        w.removeEventListener("pointerdown", down, true);
        w.removeEventListener("wheel", on, true);
        w.removeEventListener("pointermove", move, true);
        w.removeEventListener("pointerup", up, true);
        w.removeEventListener("pointercancel", up, true);
        w.removeEventListener("resize", shown);
        w.document.removeEventListener("visibilitychange", shown);
      });
    }
    return () => offs.forEach((f) => f());
  }, [wins]);
  useEffect(() => {
    const result = (e: Event) => {
      if (quiet) return;
      outcome.current = { ok: (e as CustomEvent<Outcome>).detail.ok, at: Date.now() };
      wake.current();
    };
    const mq = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined;
    const motion = () => setStill(reducedMotion());
    window.addEventListener(OUTCOME_EVENT, result);
    mq?.addEventListener("change", motion);
    return () => {
      window.removeEventListener(OUTCOME_EVENT, result);
      mq?.removeEventListener("change", motion);
    };
  }, [quiet]);

  // A handoff between the two companions (handoffs.ts): one walks over, the other waits. No words: what happened is in the chat.
  useEffect(() => {
    if (!side) return;
    const on = (e: Event) => {
      met.current = meet(met.current, (e as CustomEvent<Meeting>).detail, Date.now());
      wake.current();
    };
    window.addEventListener(HANDOFF_EVENT, on);
    return () => window.removeEventListener(HANDOFF_EVENT, on);
  }, [side]);
  /** Beside the other companion, where that covers nothing on the page; else there is no meeting. */
  const otherNow = (now: number): Goal | undefined => {
    const m = met.current;
    if (!m || m.walks !== side || now >= m.until) return undefined;
    for (const w of winsRef.current) {
      const el = w.closed ? null : w.document.querySelector<HTMLElement>(`.companion-her[data-character="${side === "zhinu" ? "niulang" : "zhinu"}"]`);
      if (!el || el.dataset["x"] === undefined) continue;
      // Her box a little wider, so the two stand side by side.
      const wide = SIZE.w + 36;
      const rect = { x: Number(el.dataset["x"]) - wide / 2, y: Number(el.dataset["y"]) - SIZE.h, w: wide, h: SIZE.h };
      const place = placeOf(w, homeSelector, side);
      return covers(besideOf(rect, place).at, place) ? undefined : { win: idOf(w), key: `meet:${m.from}`, rect };
    }
    return undefined;
  };

  // What Zhinü points at, per view. What's there when a view first reports is old news; new things she visits.
  const pointing = useRef(new Map<string, Pointing>());
  const firstSeen = useRef(new Map<string, number>());
  const sources = useRef(new Set<string>());
  const call = useRef<Goal & { until: number }>(undefined);
  // Before she is on the page (a layout effect), so nothing is pointed at between her showing and her listening.
  useLayoutEffect(() => {
    const heard = (p: Pointing) => {
      if (!hears(p, side)) return;
      // A view's first report once it shows a design: what's there already is old news.
      const fresh = !!p.doc && !sources.current.has(p.source);
      if (p.doc) sources.current.add(p.source);
      if (!p.items.length) pointing.current.delete(p.source);
      else pointing.current.set(p.source, p);
      for (const it of p.items) if (!firstSeen.current.has(it.key)) firstSeen.current.set(it.key, fresh && !it.sticky ? -Infinity : Date.now());
      wake.current();
    };
    const called = () => {
      const b = document.querySelector(callSelector)?.getBoundingClientRect();
      if (b) call.current = { win: "main", key: `call:${Date.now()}`, rect: { x: b.left, y: b.top, w: b.width + (quiet ? SIZE.w + 8 : 0), h: b.height + 72 }, until: Date.now() + 6000 }; // the second beside the first
      if (!quiet) setLine(character.called);
      wake.current();
    };
    const on = (e: Event) => heard((e as CustomEvent<Pointing>).detail);
    for (const p of lastPointings.values()) heard(p); // said before she came
    window.addEventListener(POINT_EVENT, on);
    window.addEventListener(callEvent, called);
    return () => {
      window.removeEventListener(POINT_EVENT, on);
      window.removeEventListener(callEvent, called);
    };
  }, [callEvent, callSelector, character, quiet, side]);

  /** The goal now: a walkthrough step, else the newest thing pointed at (for a while), else being called. */
  const goalNow = (now: number): { goal?: Goal; sticky: boolean } => {
    let best: Goal | undefined, bestAt = -Infinity, sticky: Goal | undefined;
    for (const p of pointing.current.values()) {
      const w = p.doc?.defaultView;
      if (!w || !winsRef.current.includes(w)) continue;
      for (const it of p.items) {
        const g: Goal = { win: idOf(w), rect: it.rect, key: it.key, ...(it.stand ? { stand: it.stand } : {}) };
        if (it.sticky) sticky = g;
        const t = firstSeen.current.get(it.key) ?? -Infinity;
        if (t > bestAt) (best = g), (bestAt = t);
      }
    }
    if (sticky) return { goal: sticky, sticky: true };
    if (best && bestAt > now - 20_000) return { goal: best, sticky: false };
    if (call.current && call.current.until > now) return { goal: call.current, sticky: false };
    return { sticky: false };
  };

  // The helper (Niulang's ox): walks in while work runs and lies down beside him, in whichever window he is,
  // on his ledge (helper.ts, Niulang D0024); walks back out when it's done. Not at night (it sleeps with
  // him) and never for a moment's work.
  const helperEl = useRef<HTMLDivElement>(null);
  const helperCanvas = useRef<HTMLCanvasElement>(null);
  const helper = useRef<HelperState>(HELPER_OFF);
  /** What the helper's canvas shows now: drawn again only when this changes or its next beat is due. */
  const helperShown = useRef<{ key: string; at: number; canvas?: HTMLCanvasElement | null }>({ key: "", at: 0 });
  /** One frame of the helper; returns how soon it needs the next one (ms). */
  const helperFrame = (now: number, dt: number, place: Place, herAt: { x: number; y: number }, airborne: boolean, night: boolean): number => {
    const def = character.helper!, el = helperEl.current;
    if (!el) return Infinity;
    const hw = (def.w + 2) * 2, hh = (def.h + 2) * 2;
    const since = workingSince.current;
    const wanted = !night && since !== undefined && now - since >= HELPER_AFTER;
    const h = (helper.current = helperStep(helper.current, { wanted, her: { win: place.id, x: herAt.x, y: herAt.y, airborne }, winWidth: place.w, w: hw, h: hh, blocked: place.blocked, dt, animate }));
    if (el.hidden !== (h.phase === "off")) el.hidden = h.phase === "off";
    el.classList.toggle("over", h.phase === "rest" && helperCovers(h, hw, hh, place.blocked));
    setData(el, "phase", h.phase);
    setData(el, "win", h.win);
    setData(el, "x", String(Math.round(h.x)));
    setData(el, "y", String(Math.round(h.y)));
    const tr = `translate(${Math.round(h.x - hw / 2)}px, ${Math.round(h.y - hh)}px)`;
    if (el.style.transform !== tr) el.style.transform = tr;
    const walking = h.phase === "in" || h.phase === "out";
    const f = { t: animate ? now : 0, walking, face: h.face, dark: darkRef.current };
    const canvas = helperCanvas.current, shown = helperShown.current, key = `${h.phase}|${walking}|${h.face}|${f.dark}|${animate}`;
    if (canvas && h.phase !== "off" && (key !== shown.key || now >= shown.at || canvas !== shown.canvas)) {
      const g = canvas.getContext("2d");
      if (g) def.draw(g, f, animate);
      helperShown.current = { key, at: now + (def.changesIn ? def.changesIn(f, animate) : FRAME), canvas };
    }
    // Walking in or out: every frame. Waiting to come in: when the work has run long enough. Else its next beat.
    if (walking) return FRAME;
    if (h.phase === "off") return !night && since !== undefined && !wanted ? since + HELPER_AFTER - now : Infinity;
    return wanted && canvas ? Math.max(1, helperShown.current.at - now) : FRAME;
  };

  // Her, and the clock: one timer, set to when she next needs a frame (batch 41 p1).
  const roam = useRef<Roam>(undefined);
  const settle = useRef<Settling>(undefined);
  const her = useRef<HTMLDivElement>(null);
  const sprite = useRef<HTMLCanvasElement>(null);
  const animate = settings.animate && !still;
  /** What her canvas shows now: drawn again only when this changes or her next beat is due. */
  const herShown = useRef<{ key: string; at: number; canvas?: HTMLCanvasElement | null }>({ key: "", at: 0 });
  useEffect(() => {
    let last = Date.now();
    /** One frame: where she is and what she does, drawn where it changed. Returns how soon the next is needed (ms). */
    const frame = (): number => {
      const now = Date.now();
      const dt = Math.min(200, Math.max(0, now - last));
      last = now;
      const s = set.current, date = new Date(now);
      const night = isNight(date, s);
      const m = moodOf({ now, night, breaks: breaks.current, agentWorking: agentWorking.current, ...(lastEdit.current !== undefined ? { lastEdit: lastEdit.current } : {}), ...(outcome.current ? { lastOutcome: outcome.current } : {}) });
      moodNow.current = m;
      const open = winsRef.current.filter((w) => !w.closed).map((w) => placeOf(w, homeSelector, side));
      if (!open.length) return Infinity;
      const own = open.filter((p) => p.mine), places = own.length ? own : [...open];
      if (!roam.current) {
        const s = (settle.current = settling(settle.current, places, now));
        if (!s.settled) return 100;
        roam.current = start(places, now);
      }
      const pointed = goalNow(now), { sticky } = pointed;
      // A handoff comes after what is pointed at, and never while asleep, on a break, standing still (reduced motion) or kept in the corner.
      const meeting = !!side && !!met.current && now < met.current.until && animate && s.roam && m !== "asleep" && m !== "resting";
      const goal = pointed.goal ?? (meeting ? otherNow(now) : undefined);
      // On the way to the other's page: that one counts too.
      if (goal && !places.some((p) => p.id === goal.win)) places.push(...open.filter((p) => p.id === goal.win));
      // The pointer on her where she is now (before this frame's step): she holds still for it.
      const was = at(roam.current, now), cw = cursor.current;
      const held = !!cw && !drag.current && cw.win === roam.current.win && Math.abs(cw.p.x - was.x) < SIZE.w / 2 && cw.p.y < was.y && cw.p.y > was.y - SIZE.h || (meeting && met.current!.walks !== side); // or the other is coming
      // On her bubble or settings, moved there since they came: one that comes up under a resting pointer doesn't count.
      const onIt = (q: string) => {
        const b = her.current?.querySelector(q)?.getBoundingClientRect();
        return !!b && !!cw && cw.p.x >= b.left && cw.p.x <= b.right && cw.p.y >= b.top && cw.p.y <= b.bottom;
      };
      staying.current = !!cw && !drag.current && cw.win === roam.current.win && cw.t >= saidAt.current && (onIt(".companion-bubble") || onIt(".companion-menu"));
      const cursorMoving = !!cursor.current && now - cursor.current.t < CURSOR_MOVING;
      const ctx: Ctx = { places, goal, goalSticky: sticky, mode: m === "asleep" || m === "resting" || m === "weaving" ? "rest" : "wander", roam: s.roam, motion: animate, dodge: drag.current, cursor: cursorMoving ? cursor.current : undefined, held, staying: staying.current };
      roam.current = step(roam.current, now, dt, ctx);
      const r = roam.current;
      const w = winsRef.current.find((x) => idOf(x) === r.win) ?? window;
      if (w !== herWinRef.current) setHerWin(w);
      const p = at(r, now);
      const on = places.find((x) => x.id === r.win);
      const el = her.current;
      let clickableAt = Infinity;
      if (el) {
        const tr = `translate(${Math.round(p.x - SIZE.w / 2)}px, ${Math.round(p.y - SIZE.h)}px)`;
        if (el.style.transform !== tr) el.style.transform = tr;
        setData(el, "act", r.act.k);
        setData(el, "win", r.win);
        setData(el, "mood", m);
        setData(el, "goal", r.act.k === "point" ? r.act.key : r.act.k === "fly" && r.act.goal ? r.act.goal : "");
        setData(el, "face", r.face === 1 ? "right" : "left");
        setData(el, "x", String(Math.round(p.x)));
        setData(el, "y", String(Math.round(p.y)));
        el.classList.toggle("dragging", !!drag.current);
        // Nowhere clear to go: see-through, and clicks go to what's under her.
        const over = (r.act.k === "stand" || r.act.k === "walk" || r.act.k === "rest") && !!on && covers(p, on);
        el.classList.toggle("over", over);
        // Clickable once the pointer has rested on her (CURSOR_REST); before that, presses go through her.
        const cu = cursor.current;
        const onHer = !!cu && cu.win === r.win && Math.abs(cu.p.x - p.x) < SIZE.w / 2 && cu.p.y < p.y && cu.p.y > p.y - SIZE.h;
        // Never mid-flight or mid-hop: just after stepping aside she is still under the resting pointer for a
        // moment, and a click then lands where she was, on whatever is under her (next-batch item 5).
        const rested = onHer && now - cu!.t >= CURSOR_REST;
        el.classList.toggle("clickable", rested && !over && !drag.current && r.act.k !== "fly" && r.act.k !== "hop");
        if (onHer && !rested) clickableAt = cu!.t + CURSOR_REST - now;
        // Her bubble and menu stay inside the window: shifted in from the sides, below her near the top.
        const half = 135, W = w.innerWidth;
        const bx = `${Math.round(p.x - half < 8 ? 8 - (p.x - half) : p.x + half > W - 8 ? W - 8 - (p.x + half) : 0)}px`;
        if (el.style.getPropertyValue("--bx") !== bx) el.style.setProperty("--bx", bx);
        el.classList.toggle("below", p.y - SIZE.h < 230);
      }
      // Her picture: drawn only when what she shows changed, or her next beat is due (and on a new canvas: she
      // moved to another window's body).
      const h = { t: animate ? now : 0, look: r.act.k, mood: m, face: r.face, night: night || skyAt(date).phase === "night", woven: woven.current, dark: darkRef.current };
      const canvas = sprite.current, shown = herShown.current;
      const key = `${h.look}|${h.mood}|${h.face}|${h.night}|${h.woven}|${h.dark}|${animate}`;
      if (canvas && (key !== shown.key || now >= shown.at || canvas !== shown.canvas)) {
        const g = canvas.getContext("2d");
        if (g) character.draw(g, h, animate);
        herShown.current = { key, at: now + (character.changesIn ? character.changesIn(h, animate) : FRAME), canvas };
      }
      const herPlace = places.find((x) => x.id === r.win) ?? places[0]!;
      const helperNext = character.helper ? helperFrame(now, dt, herPlace, p, r.act.k === "fly" || r.act.k === "hop", night) : Infinity;
      // When the next frame is due: every FRAME while she moves, steps aside, is dragged near or (with Wander off) a
      // hop or spin lands; else at her next beat, the end of her stand, the pointer resting long enough to click her.
      const a = r.act;
      const moving = a.k === "walk" || a.k === "hop" || a.k === "fly" || a.k === "spin" || !!drag.current || cursorMoving;
      if (moving) return FRAME;
      const standEnds = a.k === "stand" ? a.until - now : Infinity;
      const beat = canvas ? herShown.current.at - now : Infinity;
      return Math.max(1, Math.min(beat, standEnds, clickableAt, helperNext));
    };
    let lastShown = "";
    const clock = () => {
      const due = passTime(breaks, Date.now(), set.current, quiet);
      if (due) setBubble(due);
      // Re-render only when something she shows changed (the break countdown, a suggestion, night,
      // her mood), not every second: other views' tests check typing re-renders nothing else.
      const n = Date.now();
      const shown = `${breakLeft(breaks.current, n) ?? ""}|${breaks.current.suggesting ? 1 : 0}|${isNight(new Date(n), set.current) ? 1 : 0}|${moodNow.current}`;
      if (shown !== lastShown) (lastShown = shown), rerender((x) => x + 1);
    };

    // The one timer. `due` is when it fires; a wake only ever brings it closer.
    let timer: ReturnType<typeof setTimeout> | undefined, due = Infinity, lastFrame = -Infinity, lastClock = -Infinity, stopped = false;
    let dock: { dispose(): void } | undefined, dockOf: CompanionDock | undefined;
    const visible = () => winsRef.current.some((x) => !x.closed && x.document.visibilityState !== "hidden");
    const schedule = (ms: number) => {
      if (stopped || !Number.isFinite(ms)) return;
      const at = Date.now() + Math.max(0, ms);
      if (timer !== undefined && at >= due) return;
      if (timer !== undefined) clearTimeout(timer);
      due = at;
      timer = setTimeout(run, Math.max(0, ms));
    };
    const run = () => {
      timer = undefined;
      due = Infinity;
      // Hidden (every window she can be in): nothing runs until one shows again (visibilitychange wakes her).
      if (!visible()) return;
      const n = Date.now();
      if (n - lastClock >= CLOCK - 5) (lastClock = n), clock();
      // The dock's layout events, once there is a dock (it comes after her first render).
      if (api.current && api.current !== dockOf) {
        dock?.dispose();
        dockOf = api.current;
        dock = dockOf.onDidLayoutChange?.(() => {
          forgetPlaces(winsRef.current);
          lookWins.current();
          wake.current();
        });
      }
      lookWins.current();
      lastFrame = n;
      const next = frame();
      schedule(Math.min(next, lastClock + CLOCK - Date.now()));
    };
    wake.current = () => schedule(lastFrame + FRAME - Date.now());
    run();
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      dock?.dispose();
      wake.current = () => undefined;
    };
  }, [animate, wins, side, quiet]);
  // Anything else she shows or reacts to changed (the open document, an agent or work starting, the theme, her
  // settings, a bubble or line): a frame now, not at the next beat.
  useEffect(() => wake.current(), [props.doc, props.docId, props.agentWorking, props.working, props.dark, props.settings, bubble, line, menu, herWin]);
  // A welcome back and a line said on a click go by themselves.
  // So does the night's "It's late" (after a while to read it): she sleeps on without a note over the work of
  // someone still working past the night hour (batch 22 e2e fixes: it sat over the part views and the board).
  useEffect(() => {
    if (bubble?.kind !== "back" && bubble?.kind !== "late") return;
    const t = setTimeout(() => setBubble(undefined), bubble.kind === "late" ? LATE_SHOWN : 6000);
    return () => clearTimeout(t);
  }, [bubble]);
  useEffect(() => {
    if (!line) return;
    // Not from under the pointer on its way to Settings, but not for long either: it may cover something.
    const from = Date.now();
    let t = setTimeout(function end() {
      if (staying.current && Date.now() - from < 15_000) t = setTimeout(end, 500);
      else setLine(undefined);
    }, 5000);
    return () => clearTimeout(t);
  }, [line]);

  // Her settings close with the × in their corner, Esc, or a click outside them (D0196).
  useEffect(() => {
    if (!menu) return;
    const doc = herWin.document;
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setMenu(false));
    const down = (e: PointerEvent) => !(e.target as Element | null)?.closest?.(".companion-menu, .companion-bubble") && setMenu(false);
    doc.addEventListener("keydown", key, true);
    doc.addEventListener("pointerdown", down, true);
    return () => (doc.removeEventListener("keydown", key, true), doc.removeEventListener("pointerdown", down, true));
  }, [menu, herWin]);

  const pokes = useRef(0);
  const onPoke = () => {
    if (roam.current) roam.current = poke(roam.current, Date.now(), animate);
    setLine(character.pokes[pokes.current++ % character.pokes.length]);
  };

  const now = Date.now();
  const left = quiet ? undefined : breakLeft(breaks.current, now); // the first one says it
  const suggesting = breaks.current.suggesting && bubble?.kind === "break";
  const night = isNight(new Date(now), settings);
  const showBubble = !!(left || (bubble && (bubble.kind !== "break" || suggesting)) || line);

  useLayoutEffect(() => { if (showBubble || menu) saidAt.current = Date.now(); }, [showBubble, menu]);

  const herEl = (
    <div ref={her} className="companion-her" data-act="stand" data-win="main" data-character={character.id} data-palette={character.id} aria-live="polite">
      <canvas ref={sprite} width={CW} height={CH} style={{ width: SIZE.w, height: SIZE.h }} aria-hidden />
      <div className="companion-hit" role="button" tabIndex={0} aria-label={character.label(moodNow.current)} title={character.title} onClick={onPoke} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onPoke())} />
      {showBubble && (
        <div className="companion-bubble" role="status">
          {left ? (
            <>
              <span>{character.breakLine(left)}</span>
              <button className="mini" onClick={() => ((breaks.current = endBreak(breaks.current, Date.now())), setBubble(undefined))}>Back to work</button>
            </>
          ) : bubble && (bubble.kind !== "break" || suggesting) ? (
            <>
              <span>{character.bubbles[bubble.kind]}</span>
              {bubble.kind === "break" ? (
                <>
                  <button className="mini" onClick={() => ((breaks.current = takeBreak(breaks.current, Date.now(), set.current)), setBubble(undefined))}>Taking one now</button>
                  <button className="mini" onClick={() => ((breaks.current = snooze(breaks.current, Date.now())), setBubble(undefined))}>Snooze 10 min</button>
                </>
              ) : (
                <button className="mini" onClick={() => setBubble(undefined)} aria-label="Dismiss">OK</button>
              )}
            </>
          ) : (
            <>
              <span>{line}</span>
              <button className={`mini${menu ? " on" : ""}`} onClick={() => setMenu((v) => !v)} aria-pressed={menu} aria-label="Companion settings">Settings</button>
            </>
          )}
        </div>
      )}
      {menu && (
        <div className="companion-menu" aria-label="Companion settings" role="dialog" style={(roam.current?.x ?? 999) < 360 ? { left: 0, right: "auto" } : undefined}>
          <button className="close" onClick={() => setMenu(false)} aria-label="Close settings" title="Close (Esc)">×</button>
          <div className="companion-row">
            <span>Break every</span>
            {[30, 45, 60, 90, 120, 0].map((m) => (
              <button key={m} className={`chip${settings.breakEvery === m ? " on" : ""}`} aria-pressed={settings.breakEvery === m} onClick={() => save({ breakEvery: m })}>{m ? `${m} min` : "off"}</button>
            ))}
          </div>
          <div className="companion-row">
            <span>Break length</span>
            {[3, 5, 10, 15].map((m) => (
              <button key={m} className={`chip${settings.breakLength === m ? " on" : ""}`} aria-pressed={settings.breakLength === m} onClick={() => save({ breakLength: m })}>{m} min</button>
            ))}
          </div>
          <div className="companion-row">
            <span>Night</span>
            <select value={settings.nightFrom} onChange={(e) => save({ nightFrom: Number(e.target.value) })} aria-label="Night from">
              {HOURS.map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </select>
            <span>to</span>
            <select value={settings.nightTo} onChange={(e) => save({ nightTo: Number(e.target.value) })} aria-label="Night to">
              {HOURS.map((h) => <option key={h} value={h}>{hh(h)}</option>)}
            </select>
            {night && <span className="companion-hint">(now)</span>}
          </div>
          <div className="companion-row">
            <button className={`chip${settings.roam ? " on" : ""}`} aria-pressed={settings.roam} onClick={() => save({ roam: !settings.roam })} title={character.wanderTitle}>Wander</button>
            <button className={`chip${settings.animate ? " on" : ""}`} aria-pressed={settings.animate} onClick={() => save({ animate: !settings.animate })} disabled={still} title={still ? "Your system asks for reduced motion: still frames only" : undefined}>Animation</button>
          </div>
          <p className="companion-hint">{character.settingsHint}</p>
        </div>
      )}
    </div>
  );

  return (
    <>
      {createPortal(herEl, herWin.document.body)}
      {/* The helper goes where he is (his window's body), beside him (helper.ts). */}
      {character.helper && createPortal(
        <div ref={helperEl} className="companion-helper" data-phase="off" hidden aria-label={`${character.helper.name}, here while the work runs`} role="img">
          <canvas ref={helperCanvas} width={character.helper.w + 2} height={character.helper.h + 2} style={{ width: (character.helper.w + 2) * 2, height: (character.helper.h + 2) * 2 }} aria-hidden />
        </div>,
        herWin.document.body,
      )}
    </>
  );
}

/** How long the night's "It's late" stays up (ms) before it goes by itself. */
const LATE_SHOWN = 12_000;

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
