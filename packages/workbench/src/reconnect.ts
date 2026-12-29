/**
 * The page's connection is gone: the server was restarted (an update, the nightly backup, Q0059), the network was away,
 * or this device was signed out. The page asks for the server again, with growing pauses. Once it is back, the page
 * loads itself again, so that it has the server's own version of itself and of everything open, but only when nobody has
 * typed into any field since it was loaded. Else it stays as it is, says that Qixi is back, and the person reloads it.
 * Programs and notes don't stand in the way: they are kept over a reload (`keepOverReload`). Signed out: to the sign-in
 * page, by the same rule. Zhinü D0534; both apps use it. Popped-out windows say it too, and hold the page back: a reload
 * closes them, with what is in them (batch 47 item 7).
 */
import { kbAddress } from "@zhinu/core/kb-address";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { SessionClient } from "@zhinu/core";
import { popoutWindows } from "./shell/popout-windows.ts";

/** Seconds between two tries; the last one stays. */
const PAUSES = [1, 2, 4, 8, 15, 30];
/** No reload while a person is typing: this long after the last key. */
const QUIET_MS = 1500;
/** A page that loses its connection again this soon after it loaded itself waits longer each time. FITTED: well over the time a line needs to be found dead and the longest pause. */
const AGAIN_MS = 180_000;
const KEY = "qixi.reloaded";

/** Around a field whose text is kept over a reload, or is no work (a search): typing there doesn't hold the page back. */
export const KEPT_FIELD = "data-kept";
/** Something was typed or chosen in a field on this page, which a reload would throw away. */
let typed = false, lastKey = 0;
/** A button or a finger is down: a stroke being drawn, a part being dragged. */
let held = false;
const watched = new WeakSet<Window>();
/** Every window of the page, popped-out ones too (`setUpWindow`). Again for the same window does nothing. */
export function watchTyping(win: Window): void {
  if (watched.has(win)) return;
  watched.add(win);
  win.addEventListener("input", (e) => {
    if (!(e.target as Element | null)?.closest?.(`[${KEPT_FIELD}], input[type="search"]`)) typed = true;
  }, { capture: true });
  win.addEventListener("keydown", () => (lastKey = Date.now()), { capture: true });
  for (const e of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const) win.addEventListener(e, (x) => void (held = e !== "pointercancel" && x.buttons !== 0), { capture: true, passive: true });
  // What is typed in a page shown inside this one can't be seen from here: someone went into it, that is enough.
  win.addEventListener("blur", () => {
    if (/^(iframe|webview|object|embed)$/i.test(win.document.activeElement?.tagName ?? "")) typed = true;
  });
}

interface Keeper {
  /** Puts what isn't saved where the reloaded page finds it. False when it can't: the page stays. */
  keep(): boolean;
  /** The page reloads now. */
  leave?(): void;
}
const keepers = new Set<Keeper>();
export function keepOverReload(k: Keeper): () => void {
  keepers.add(k);
  return () => void keepers.delete(k);
}
/** While `unsaved`, the page stays when Qixi is back: for windows whose work isn't in a field, or was there before. */
export function useStayWhile(unsaved: boolean): void {
  useEffect(() => (unsaved ? keepOverReload({ keep: () => false }) : undefined), [unsaved]);
}

export interface Lost {
  words: string;
  /** The way on that is the person's to take. */
  button?: { label: string; title: string; run(): void };
}
export const LOST = "Connection lost. Trying again…";
export const BACK = "Qixi is back. Something was typed on this page, so it stays as it is: copy what you need, then reload.";
export const SIGNED_OUT = "This browser isn't signed in to this Qixi any more. Something was typed on this page: copy what you need first. To come in again you need a new link: from the server admin, or, if you are the server admin, from the terminal of the computer Qixi runs on.";
export const BACK_POPPED = "Qixi is back. Loading this page again closes its popped-out windows, so it waits for you.";
export const SIGNED_OUT_POPPED = "This browser isn't signed in to this Qixi any more. The sign-in page closes the popped-out windows, so it waits for you. To come in again you need a new link: from the server admin, or, if you are the server admin, from the terminal of the computer Qixi runs on.";
export const SILENT = "Nothing heard from Qixi for a while: the connection is slow, or gone. This page may not show the newest changes.";
export const SILENT_AWAY = "Qixi can't be reached just now, so this page stays as it is. Try again in a moment.";
let says: Lost | undefined, silent: Lost | undefined;
const listeners = new Set<() => void>();
const say = (s: Lost) => ((says = s), listeners.forEach((f) => f()));
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
export const lostNow = (): Lost | undefined => says;
/** What to say while this page has no connection; undefined while it has one. */
export const useConnectionLost = (): Lost | undefined => useSyncExternalStore(subscribe, lostNow);

/** The page's lines (the page's own, a window's on another cell) that are silent and may still carry something. */
const silentLines = new Set<object>();
let away = false, loading = false;
function tellSilent(): void {
  silent = silentLines.size ? {
    words: `${away ? SILENT_AWAY : SILENT}${popoutWindows.list().length ? " Loading it again closes its popped-out windows." : ""}`,
    button: { label: "Load again", title: "Leaves this page as it is now. Programs and text files you changed are kept; anything else that isn't saved is lost", run: () => void loadAgain() },
  } : undefined;
  listeners.forEach((f) => f());
}
/** What the bar says: no connection, or one that is silent, which may still work. With both, the silent one: it has the way on. */
export const lineSays = (): Lost | undefined => (says?.button ? says : silent ?? says);
export const useLineSays = (): Lost | undefined => useSyncExternalStore(subscribe, lineSays);
async function loadAgain(): Promise<void> {
  if (loading) return;
  loading = true;
  const is = await ask();
  loading = false;
  // A reload would end on the browser's own error page, and what was typed would be gone.
  if (is === "away") return ((away = true), tellSilent());
  leavePage(is, 0);
}
/** The page goes now: what can be kept is, and the tab doesn't ask. */
function leavePage(is: "back" | "signed-out", n: number): void {
  for (const k of keepers) if (k.keep()) k.leave?.();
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
async function ask(): Promise<"back" | "signed-out" | "away"> {
  try {
    const r = await fetch(kbAddress("/api/whoami"), { cache: "no-store", signal: AbortSignal.timeout(10_000) });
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
  const seen = () => document.visibilityState === "visible" && b.now();
  window.addEventListener("online", b.now);
  document.addEventListener("visibilitychange", seen);
  const off = popoutWindows.subscribe(() => silent && tellSilent());
  return () => {
    off();
    b.stop();
    window.removeEventListener("online", b.now);
    document.removeEventListener("visibilitychange", seen);
  };
}

/**
 * The connection closed without the page wanting it, or a server that is there couldn't be reached at first. Any of the
 * page's connections says so; one watch for all.
 */
export function connectionLost(): void {
  if (says !== undefined) return;
  say({ words: LOST });
  let timer: ReturnType<typeof setTimeout> | undefined, asking = false;
  /** Only popped-out windows hold the page: once the last one is closed, it goes. */
  let popped = false;
  const again = justReloaded() ? read()!.n + 1 : 0;
  let n = again;
  const wait = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void tryNow(), ms);
  };
  const pause = () => wait(PAUSES[Math.min(n++, PAUSES.length - 1)]! * 1000);
  // The last moment: until now, closing the tab still asked.
  const go = (is: "back" | "signed-out") => leavePage(is, again);
  const tryNow = async () => {
    if (asking || (says?.button && !popped)) return;
    // Another of the page's lines may still carry something (an upload): it is heard again, or its note has the way on.
    if (silentLines.size) return wait(1000);
    asking = true;
    const is = await ask();
    asking = false;
    if (is === "away") return pause();
    const quiet = QUIET_MS - (Date.now() - lastKey);
    if (quiet > 0 || held || silentLines.size) return wait(Math.max(quiet, 500));
    // A window nobody watched: someone may have typed in it.
    const free = !typed && watched.has(window) && [...keepers].map((k) => k.keep()).every(Boolean);
    popped = free && popoutWindows.list().length > 0;
    if (free && !popped) return go(is);
    say({
      words: popped ? (is === "back" ? BACK_POPPED : SIGNED_OUT_POPPED) : is === "back" ? BACK : SIGNED_OUT,
      button: {
        label: is === "back" ? "Reload" : "To the sign-in page", title: "Leaves this page as it is now. Programs and text files you changed are kept; anything else that isn't saved is lost",
        run: () => void ask().then((now) => {
          if (now !== "away") return go(now);
          // Away again: a reload would end on the browser's own error page.
          popped = false;
          say({ words: LOST });
          pause();
        }),
      },
    });
  };
  // A laptop that wakes up, or a network that is back: now, not after the rest of a pause.
  const soon = () => says?.words === LOST && wait(0);
  popoutWindows.subscribe(() => popped && !popoutWindows.list().length && wait(0));
  window.addEventListener("online", soon);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && soon());
  wait(PAUSES[Math.min(n, PAUSES.length - 1)]! * 1000);
}

function read(): { at: number; n: number } | undefined {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { at: number; n: number } | null;
    return v && Number.isFinite(v.at) && Number.isInteger(v.n) ? v : undefined;
  } catch {
    return undefined;
  }
}
