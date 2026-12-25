/**
 * The page's connection is gone: the server was restarted (an update, the nightly backup, Q0059), the network was away,
 * or this device was signed out. The page asks for the server again, with growing pauses, and loads itself again once it
 * is back: it then has the server's own version of the page and of everything open. What a person typed and hasn't saved
 * is kept over that first (`keepOverReload`), or the page stays and says so. Signed out: to the sign-in page. Zhinü
 * D0534; both apps use it.
 */
import { useEffect, useSyncExternalStore } from "react";

/** Seconds between two tries; the last one stays. */
const PAUSES = [1, 2, 4, 8, 15, 30];
/** No reload while a person is typing: this long after the last key. */
const QUIET_MS = 1500;
/** A page that loses its connection again this soon after it loaded itself waits longer each time. */
const AGAIN_MS = 60_000;
const KEY = "qixi.reloaded";

const keepers = new Set<() => boolean>();
/** `keep` puts what isn't saved where the reloaded page finds it, and answers false when it can't. */
export function keepOverReload(keep: () => boolean): () => void {
  keepers.add(keep);
  return () => void keepers.delete(keep);
}

/** While `unsaved`, the page stays when Qixi is back, and says why: for windows whose text isn't kept over a reload. */
export function useStayWhile(unsaved: boolean): void {
  useEffect(() => (unsaved ? keepOverReload(() => false) : undefined), [unsaved]);
}

export const LOST = "Connection lost. Trying again…";
export const CANT_KEEP = "Qixi is back, but something typed here isn't saved and can't be kept over a reload: copy it, then reload this page";
let says: string | undefined;
const listeners = new Set<() => void>();
const say = (s: string) => ((says = s), listeners.forEach((f) => f()));
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
/** What to say while there is no connection; undefined while there is one. */
export const useConnectionLost = (): string | undefined => useSyncExternalStore(subscribe, () => says);

/** Whether the server answers, and still knows this device. */
async function ask(): Promise<"back" | "signed-out" | "away"> {
  try {
    const r = await fetch("/api/whoami", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    // A proxy in front answers for a server that is away, with a page of its own.
    if (!/json/.test(r.headers.get("content-type") ?? "")) return "away";
    if (r.ok) return "back";
    return ((await r.json()) as { signIn?: boolean }).signIn ? "signed-out" : "away";
  } catch {
    return "away";
  }
}

/** The connection closed without the page wanting it. Any of the page's connections says so; one watch for all. */
export function connectionLost(): void {
  if (says !== undefined) return;
  say(LOST);
  let typed = 0, timer: ReturnType<typeof setTimeout> | undefined, asking = false, n = 0;
  const last = read();
  if (last && Date.now() - last.at < AGAIN_MS) n = last.n + 1;
  const again = n;
  const wait = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void tryNow(), ms);
  };
  const tryNow = async () => {
    if (asking) return;
    asking = true;
    const is = await ask();
    asking = false;
    if (is === "away") return wait(PAUSES[Math.min(n++, PAUSES.length - 1)]! * 1000);
    const quiet = QUIET_MS - (Date.now() - typed);
    if (quiet > 0) return wait(quiet);
    // Every one is asked, and before anything leaves.
    if (![...keepers].map((k) => k()).every(Boolean)) return say(CANT_KEEP);
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), n: again }));
    } catch { /* full: only the longer pauses are lost */ }
    if (is === "signed-out") location.assign("/sign-in");
    else location.reload();
  };
  window.addEventListener("keydown", () => (typed = Date.now()), { capture: true });
  // A laptop that wakes up, or a network that is back: now, not after the rest of a pause.
  window.addEventListener("online", () => wait(0));
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && says === LOST && wait(0));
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
