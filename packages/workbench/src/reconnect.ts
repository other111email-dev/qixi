/**
 * The page's connection is gone: the server was restarted (an update, the nightly backup, Q0059), the network was away,
 * or this device was signed out. The page asks for the server again, with growing pauses. Once it is back, the page
 * loads itself again, so that it has the server's own version of itself and of everything open, unless a field that somebody
 * typed in is still open with their words (typed-fields.ts). Then it stays as it is, says that Qixi is back and which field
 * it is, and the person reloads it; once the field is saved, emptied or closed the page goes by itself.
 * Programs, notes, and what waits in the chat's boxes (chat/chat-kept.ts) don't stand in the way: they are kept over a reload
 * (`keepOverReload`). Somebody who comes back to the page (a phone, another app) is asked for at once, and told of it only
 * when it takes longer than a moment (Q0126). Signed out: to the sign-in
 * page, by the same rule. Zhinü D0534; both apps use it. Popped-out windows say it too, and hold the page back: a reload
 * closes them, with what is in them (batch 47 item 7).
 */
import { kbAddress } from "@zhinu/core/kb-address";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { SessionClient } from "@zhinu/core";
import { lostWords } from "./settings/not-saved.ts";
import { popoutWindows } from "./shell/popout-windows.ts";
import { beforeTyping, stillTyped, typedIn, wentInto, wentIntoFrame } from "./typed-fields.ts";

/** Seconds between two tries; the last one stays. */
const PAUSES = [1, 2, 4, 8, 15, 30];
/** No reload while a person is typing: this long after the last key. */
const QUIET_MS = 1500;
/** A page that loses its connection again this soon after it loaded itself waits longer each time. FITTED: well over the time a line needs to be found dead and the longest pause. */
const AGAIN_MS = 180_000;
const KEY = "qixi.reloaded";
/** A connection that is back within this time isn't spoken of (Ben, 2026-12-29: "make it seamless"). */
export const QUIET_LOSS_MS = 2000;
/** A connection found gone this soon after the page came into sight again went while nobody looked. */
const CAME_BACK_MS = 10_000;
/** What is being put away for the reload (photos) gets this long; then the page stays, with its button. */
const KEEP_MS = 20_000;
/** A page that stays for a field looks this often whether the field still holds it. */
const LOOK_MS = 1000;

/** Around a field whose text is kept over a reload, or is no work (a search): typing there doesn't hold the page back. */
export const KEPT_FIELD = "data-kept";
let lastKey = 0;
/** A button or a finger is down: a stroke being drawn, a part being dragged. */
let held = false;
/** A list of files or the camera is open for a field here: what is picked comes a moment after the page is in sight again, and a reload would throw it away. */
let picking = false;
const PICKED_MS = 3000;
let picked: ReturnType<typeof setTimeout> | undefined;
/** The camera or the microphone is in use here: the page waits as long as that takes, then goes by itself. */
const busy = new Set<object>();
export function pageBusy(): () => void {
  const one = {};
  busy.add(one);
  return () => void busy.delete(one);
}
const watched = new WeakSet<Window>();
/** When somebody last came back to this page. */
let seenAt = -Infinity;
/** The page is looked at again: another app or tab was in front, or the browser had put the whole page aside. Not its first showing. */
function onSeen(f: () => void): () => void {
  const vis = () => document.visibilityState === "visible" && f(), shown = (e: Event) => (e as PageTransitionEvent | undefined)?.persisted && f();
  document.addEventListener("visibilitychange", vis);
  window.addEventListener("pageshow", shown);
  return () => (document.removeEventListener("visibilitychange", vis), window.removeEventListener("pageshow", shown));
}
/** Every window of the page, popped-out ones too (`setUpWindow`). Again for the same window does nothing. */
export function watchTyping(win: Window): void {
  if (watched.has(win)) return;
  watched.add(win);
  if (win === globalThis.window) onSeen(() => {
    seenAt = Date.now();
    clearTimeout(picked);
    picked = setTimeout(() => (picking = false), PICKED_MS);
  });
  win.addEventListener("click", (e) => (e.target as Element | null)?.matches?.('input[type="file"]') && (clearTimeout(picked), (picking = true)), { capture: true });
  for (const e of ["change", "cancel"] as const) win.addEventListener(e, () => (picking = false), { capture: true, passive: true });
  win.addEventListener("input", (e) => {
    lastKey = Date.now(); // dictation and a swipe come without a key
    if (!(e.target as Element | null)?.closest?.(`[${KEPT_FIELD}], input[type="search"]`)) typedIn(e);
  }, { capture: true });
  for (const e of ["focusin", "pointerdown"] as const) win.addEventListener(e, wentInto, { capture: true, passive: true });
  win.addEventListener("beforeinput", beforeTyping, { capture: true, passive: true });
  win.addEventListener("keydown", () => ((lastKey = Date.now()), (picking = false)), { capture: true });
  for (const e of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const) win.addEventListener(e, (x) => ((held = e !== "pointercancel" && x.buttons !== 0), e === "pointerdown" && (picking = false)), { capture: true, passive: true });
  // What is typed in a page shown inside this one can't be seen from here: someone went into it, that is enough.
  win.addEventListener("blur", () => {
    const el = win.document.activeElement;
    if (el && /^(iframe|webview|object|embed)$/i.test(el.tagName)) wentIntoFrame(el);
  });
}

interface Keeper {
  /** Words that only the page has: once there are none any more, the page goes by itself. */
  words?: true;
  /** Puts what isn't saved where the reloaded page finds it. False when it can't: the page stays. "wait": in a moment. */
  keep(): boolean | "wait";
  /** The page reloads now. */
  leave?(): void;
  /** The page reloads now although this couldn't be kept: the person wants it so. */
  lose?(): void;
  /** What a reload now would lose, in words, for the notice. */
  loses?(): string | undefined;
  /** The browser asked whether to leave, and the page is still here. */
  stay?(): void;
}
const keepers = new Set<Keeper>();
export function keepOverReload(k: Keeper): () => void {
  keepers.add(k);
  return () => void keepers.delete(k);
}
/** While `unsaved`, the page stays when Qixi is back: for windows whose work isn't in a field, or was there before. */
export function useStayWhile(unsaved: boolean): void {
  useEffect(() => (unsaved ? keepOverReload({ keep: () => false, words: true }) : undefined), [unsaved]);
}

/** The same outside of React, for words that are kept while no field shows them: call it with whether there are any. */
export function holder(): (unsaved: boolean) => void {
  let off: (() => void) | undefined;
  return (unsaved) => {
    if (unsaved) off ??= keepOverReload({ keep: () => false, words: true });
    else off = void off?.();
  };
}
const typedNow = (gone?: (words: string) => void) => stillTyped([window, ...popoutWindows.list()], `[${KEPT_FIELD}], input[type="search"]`, gone);
/** A field that closes while the line is gone has saved nothing (a table's cell closes first and saves then): its words are said, and hold the page. */
const wordsGone = (words: string) => lostWords(words, "There was no connection to Qixi when its field closed.");
const wordsHeld = () => [...keepers].some((k) => k.words);

export interface Lost {
  words: string;
  /** The way on that is the person's to take. */
  button?: { label: string; title: string; run(): void };
}
export const LOST = "Connection lost. Trying again…";
export const CONNECTING = "Connecting…";
export const BACK = "Qixi is back. Something was typed on this page, so it stays as it is: copy what you need, then reload.";
export const SIGNED_OUT = "This browser isn't signed in to this Qixi any more. Something was typed on this page: copy what you need first. To come in again you need a new link: from the server admin, or, if you are the server admin, from the terminal of the computer Qixi runs on.";
export const BACK_POPPED = "Qixi is back. Loading this page again closes its popped-out windows, so it waits for you.";
export const SIGNED_OUT_POPPED = "This browser isn't signed in to this Qixi any more. The sign-in page closes the popped-out windows, so it waits for you. To come in again you need a new link: from the server admin, or, if you are the server admin, from the terminal of the computer Qixi runs on.";
export const SILENT = "Nothing heard from Qixi for a while: the connection is slow, or gone. This page may not show the newest changes.";
export const SILENT_AWAY = "Qixi can't be reached just now, so this page stays as it is. Try again in a moment.";
let says: Lost | undefined, silent: Lost | undefined;
const listeners = new Set<() => void>();
/** Nothing is shown yet: it may be back in a moment. */
let hush: ReturnType<typeof setTimeout> | undefined;
const say = (s: Lost) => ((says = s), listeners.forEach((f) => f()));
/** Said once a moment has passed, and not to a page nobody looks at (a popped-out window may be in sight still): whoever comes back would see it for an instant. What depends on the connection knows it at once. */
const sayLater = (s: Lost) => {
  clearTimeout(hush);
  hush = setTimeout(() => {
    if (document.visibilityState === "hidden" && !popoutWindows.list().length) return;
    hush = undefined;
    listeners.forEach((f) => f());
  }, QUIET_LOSS_MS);
  say(s);
};
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
export const lostNow = (): Lost | undefined => says;
/** What to say while this page has no connection; undefined while it has one. */
export const useConnectionLost = (): Lost | undefined => useSyncExternalStore(subscribe, lostNow);

const LEAVES = "Leaves this page as it is now. Programs and text files you changed, and what waits in the chat, are kept; its photos and files only where the browser has room, and you are told if not. Anything else that isn't saved is lost";

/** The page's lines (the page's own, a window's on another cell) that are silent and may still carry something. */
const silentLines = new Set<object>();
let away = false, loading = false;
function tellSilent(): void {
  silent = silentLines.size ? {
    words: `${away ? SILENT_AWAY : SILENT}${popoutWindows.list().length ? " Loading it again closes its popped-out windows." : ""}`,
    button: { label: "Load again", title: LEAVES, run: () => void loadAgain() },
  } : undefined;
  listeners.forEach((f) => f());
}
/** What the bar says: no connection, or one that is silent, which may still work. With both, the silent one: it has the way on. */
export const lineSays = (): Lost | undefined => (says?.button ? says : silent ?? (hush === undefined ? says : undefined));
export const useLineSays = (): Lost | undefined => useSyncExternalStore(subscribe, lineSays);
async function loadAgain(): Promise<void> {
  if (loading) return;
  loading = true;
  const is = await askServer();
  loading = false;
  // A reload would end on the browser's own error page, and what was typed would be gone.
  if (is === "away") return ((away = true), tellSilent());
  await leavePage(is, 0);
}
/** Somebody may answer "Stay" to the browser's own question: then closing the page has to ask again. */
let asks = false;
function watchStay(): void {
  if (asks) return;
  asks = true;
  // A moment later: every listener has been heard, and the question is answered.
  window.addEventListener("beforeunload", (e) => void setTimeout(() => { if (e.defaultPrevented) for (const k of keepers) k.stay?.(); }, 0));
}
/** The page goes now: what can be kept is, and the tab doesn't ask. */
async function leavePage(is: "back" | "signed-out", n: number): Promise<void> {
  // The person said go: a photo that is just being put away gets a moment still.
  for (const end = Date.now() + 3000; Date.now() < end && [...keepers].some((k) => k.keep() === "wait");) await new Promise((r) => setTimeout(r, 100));
  for (const k of keepers) if (k.keep()) k.leave?.(); else k.lose?.();
  watchStay();
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), n }));
  } catch { /* full: only the longer pauses are lost */ }
  if (is === "signed-out") location.assign("/sign-in");
  else location.reload();
}

/** Whether this window's own connection is gone: what it shows is then the last it heard, and nothing it asks is done. */
export function useGone(client: { closed: Promise<void> } | undefined): boolean {
  const [gone, setGone] = useState<typeof client>();
  useEffect(() => {
    let live = true;
    void client?.closed.then(() => live && setGone(client));
    return () => { live = false; };
  }, [client]);
  return !!client && gone === client;
}

/** Whether the server answers, and still knows this device. */
export async function askServer(patience = 10_000): Promise<"back" | "signed-out" | "away"> {
  try {
    const r = await fetch(kbAddress("/api/whoami"), { cache: "no-store", signal: AbortSignal.timeout(patience) });
    // A proxy in front answers for a server that is away, with a page of its own.
    if (!/json/.test(r.headers.get("content-type") ?? "")) return "away";
    if (r.ok) return "back";
    return ((await r.json()) as { signIn?: boolean }).signIn ? "signed-out" : "away";
  } catch {
    return "away";
  }
}

/** The page loaded itself again a moment ago: a server that doesn't answer it now is one that is away again. */
export const justReloaded = (): boolean => Date.now() - (read()?.at ?? -Infinity) < AGAIN_MS;

/** Notices that a page's connection died without a close: asks now and then, and at once when the network is back or the page is looked at again. */
export function watchLine(client: Pick<SessionClient, "beat">): () => void {
  const line = {}, b = client.beat?.((is) => {
    if (is) silentLines.add(line);
    else silentLines.delete(line);
    if (!silentLines.size) away = false;
    tellSilent();
  });
  if (!b) return () => undefined;
  window.addEventListener("online", b.now);
  const unseen = onSeen(b.now);
  const off = popoutWindows.subscribe(() => silent && tellSilent());
  return () => {
    off();
    b.stop();
    window.removeEventListener("online", b.now);
    unseen();
  };
}

/**
 * The connection closed without the page wanting it, or a server that is there couldn't be reached at first. Any of the
 * page's connections says so; one watch for all.
 */
export function connectionLost(): void {
  if (says !== undefined) return;
  // It went while the page was out of sight, and somebody looks at it now.
  const cameBack = Date.now() - seenAt < CAME_BACK_MS;
  sayLater({ words: cameBack ? CONNECTING : LOST });
  typedNow(); // what closed before now was saved, or its window said why not
  /** `turn`: an answer to a question asked before the page came back counts no more: it may have hung since then. */
  let timer: ReturnType<typeof setTimeout> | undefined, asking = false, turn = 0, keeping: number | undefined;
  /** Only popped-out windows, or a field, hold the page: once the last window is closed, or nothing is typed there any more, it goes. */
  let popped = false, forField = false;
  // Each coming back is a new start: a person who goes to and fro between apps never waits longer for it.
  const again = !cameBack && justReloaded() ? read()!.n + 1 : 0;
  let n = again;
  const wait = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void tryNow(), ms);
  };
  const pause = () => wait(PAUSES[Math.min(n++, PAUSES.length - 1)]! * 1000);
  // The last moment: until now, closing the tab still asked.
  const go = (is: "back" | "signed-out") => void leavePage(is, again);
  const tryNow = async () => {
    if (asking || (says?.button && !popped && !forField)) return;
    // Another of the page's lines may still carry something (an upload): it is heard again, or its note has the way on.
    if (silentLines.size) return wait(1000);
    asking = true;
    const mine = turn, is = await askServer(n < 3 ? 3000 : 10_000); // the first question after a sleep often goes nowhere
    if (mine !== turn) return;
    asking = false;
    if (is === "away") return pause();
    const quiet = QUIET_MS - (Date.now() - lastKey);
    if (quiet > 0 || held || picking || busy.size || silentLines.size) return wait(Math.max(quiet, 500));
    // A window nobody watched: someone may have typed in it.
    const typed = typedNow(wordsGone), kept = typed || !watched.has(window) ? [false] : [...keepers].map((k) => k.keep());
    if (!kept.includes(false) && kept.includes("wait") && Date.now() - (keeping ??= Date.now()) < KEEP_MS) return wait(300);
    keeping = undefined;
    const free = kept.every((k) => k === true);
    popped = free && popoutWindows.list().length > 0;
    forField = !!typed || wordsHeld();
    if (free && !popped) return go(is);
    if (forField) look();
    const goes = [...keepers].flatMap((k) => k.loses?.() ?? []).join(" and ");
    say({
      words: popped ? (is === "back" ? BACK_POPPED : SIGNED_OUT_POPPED)
        : is === "back" && goes && !typed ? `Qixi is back. Loading this page again loses ${goes}, so it stays as it is: copy what you need, then reload.`
        : `${is === "back" ? BACK : SIGNED_OUT}${typed?.name ? ` It is in “${typed.name}”.` : ""}${goes ? ` Leaving this page also loses ${goes}.` : ""}`,
      button: {
        label: is === "back" ? "Reload" : "To the sign-in page", title: LEAVES,
        run: () => void askServer().then((now) => {
          if (now !== "away") return go(now);
          // Away again: a reload would end on the browser's own error page.
          popped = forField = false;
          // At once: a button was pressed. What was to be said later, to a page nobody looked at, is over.
          clearTimeout(hush);
          hush = undefined;
          say({ words: LOST });
          pause();
        }),
      },
    });
  };
  let looks: ReturnType<typeof setTimeout> | undefined;
  /** Until the field that holds the page is saved, emptied or closed, and the words that no field shows are gone. */
  const look = () => {
    clearTimeout(looks);
    looks = setTimeout(() => forField && (typedNow(wordsGone) || wordsHeld() ? look() : wait(0)), LOOK_MS);
  };
  // A laptop that wakes up, or a network that is back: now, not after the rest of a pause.
  const soon = () => {
    if (says?.button) return;
    turn++;
    asking = false;
    n = 0;
    wait(0);
  };
  popoutWindows.subscribe(() => popped && !popoutWindows.list().length && wait(0));
  window.addEventListener("online", soon);
  onSeen(() => says?.button || (sayLater({ words: CONNECTING }), soon()));
  wait(cameBack ? 0 : PAUSES[Math.min(n, PAUSES.length - 1)]! * 1000);
}

function read(): { at: number; n: number } | undefined {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { at: number; n: number } | null;
    return v && Number.isFinite(v.at) && Number.isInteger(v.n) ? v : undefined;
  } catch {
    return undefined;
  }
}
