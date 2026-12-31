/**
 * Notifications in a page (Q0260): whether this browser can, turning them on and off, and telling the server when the page is
 * being looked at, so that nothing is sent about what one sees. The worker that shows them is the server's (`/share/worker.js`).
 * Never asked for by itself: only a button does.
 */
import { APP_IPHONE, APP_NOTICES, APP_NOTICES_FROM, browserName, kbOfPath, LOOKING_S, NOTICES_PATH, type NoticeKind, type NoticesAsk, type NoticesMine, SHARE_CACHE, SHARE_PATH, SHARE_WORKER_PATH, type ShareWho } from "@zhinu/core";
import { useSyncExternalStore } from "react";
import { goTo, goToOf } from "./go-to.ts";
import { openAccount, openSettings } from "../account/account-open.ts";
import { settingsSection } from "../settings/model.ts";

/** web: Web Push. app: Qixi's Android app. The others can't, and Settings says why. */
export type NoticesWay = "web" | "app" | "old-app" | "iphone" | "desktop" | "none";
export function noticesWay(w: Window & typeof globalThis = window): NoticesWay {
  const ua = w.navigator.userAgent;
  if (/ Electron\//.test(ua)) return "desktop";
  // The iPhone's app can't yet (Q0310): there the home screen is the way, not a newer app.
  if (/\bQixiApp\//.test(ua)) return new RegExp(APP_NOTICES_FROM).test(ua) ? "app" : new RegExp(APP_IPHONE).test(browserName(w.navigator)) ? "iphone" : "old-app";
  if ("serviceWorker" in w.navigator && "PushManager" in w && "Notification" in w) return "web";
  return new RegExp(APP_IPHONE).test(browserName(w.navigator)) ? "iphone" : "none";
}

export interface NoticesNow {
  way: NoticesWay;
  /** undefined: nobody signed in, an older server, or not asked yet. */
  mine?: NoticesMine;
  /** The browser was told never to ask again. */
  blocked?: boolean;
  busy?: boolean;
  error?: string;
}
let now: NoticesNow | undefined;
const fns = new Set<() => void>();
const set = (p: Partial<NoticesNow>) => {
  now = { ...(now ?? { way: noticesWay() }), ...p };
  for (const f of fns) f();
};
export const noticesNow = (): NoticesNow => (now ??= { way: noticesWay() });
export const useNotices = (): NoticesNow => useSyncExternalStore((f) => (fns.add(f), () => void fns.delete(f)), noticesNow);

async function ask(a?: NoticesAsk): Promise<NoticesMine> {
  const r = await fetch(NOTICES_PATH, a ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(a) } : { cache: "no-store" }).catch(() => undefined);
  const got = (await r?.json().catch(() => undefined)) as (NoticesMine & { error?: string }) | undefined;
  if (!r?.ok || !got?.key) throw new Error(got?.error ?? "Qixi didn't answer. Try again");
  set({ mine: got });
  return got;
}

const worker = async (): Promise<ServiceWorkerRegistration> => {
  const r = await navigator.serviceWorker.register(SHARE_WORKER_PATH, { scope: SHARE_PATH });
  // Just registered, it has to be running before a browser gives it an address.
  const w = r.active ?? r.waiting ?? r.installing;
  if (w && w.state !== "activated") await new Promise<void>((ok) => w.addEventListener("statechange", () => w.state === "activated" && ok()));
  return r;
};
const raw = (key: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const same = (a: ArrayBuffer | null | undefined, b: Uint8Array): boolean => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

/** This browser's address for this server's messages; a new one when it was made for another key. */
async function subscription(key: string): Promise<{ endpoint: string; p256dh: string; auth: string }> {
  const r = await worker(), had = await r.pushManager.getSubscription();
  if (had && !same(had.options.applicationServerKey, raw(key))) await had.unsubscribe();
  const s = had && same(had.options.applicationServerKey, raw(key)) ? had : await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw(key) });
  const j = s.toJSON();
  return { endpoint: j.endpoint!, p256dh: j.keys!["p256dh"]!, auth: j.keys!["auth"]! };
}
async function unsubscribe(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  await (await (await navigator.serviceWorker.getRegistration(SHARE_PATH))?.pushManager?.getSubscription())?.unsubscribe();
}

const doing = async (f: () => Promise<unknown>): Promise<void> => {
  set({ busy: true, error: undefined as never });
  try {
    await f();
    set({ busy: false });
  } catch (e) {
    set({ busy: false, error: (e as Error).message });
  }
};
/** From a tap: a browser asks its question only then. */
export const turnOn = (): Promise<void> => doing(async () => {
  const way = noticesNow().way;
  if (way === "app") {
    await ask({ do: "on", way });
    location.assign(APP_NOTICES); // the app asks Android, and stays on this page
  } else if (way === "web") {
    const said = await Notification.requestPermission();
    set({ blocked: said === "denied" });
    if (said !== "granted") return;
    let to;
    try {
      to = await subscription((noticesNow().mine ?? (await ask())).key);
    } catch {
      throw new Error("This browser couldn't reach its maker's service for notifications. Some browsers have it turned off, and it needs the internet");
    }
    await ask({ do: "on", way, to });
  }
  look();
});
export const turnOff = (): Promise<void> => doing(async () => {
  await ask({ do: "off" });
  await unsubscribe();
});
/** The box shows the choice at once; it goes back when the server doesn't take it. */
export const setNotices = (p: { kinds?: NoticeKind[]; names?: boolean }): Promise<void> => doing(async () => {
  const mine = noticesNow().mine;
  if (mine?.here) set({ mine: { ...mine, here: { ...mine.here, ...p } } });
  try {
    await ask({ do: "set", ...p });
  } catch (e) {
    set({ mine: mine as never });
    throw e;
  }
});
export const tryNotice = (): Promise<void> => doing(() => ask({ do: "try" }));

/** Nobody touched the page for this long: a screen that is on isn't somebody who looks. Chosen. */
const AWAY_MS = 5 * 60_000;
let touched = 0;
const kb = () => kbOfPath(location.pathname)?.id;
const looks = () => document.visibilityState === "visible" && Date.now() - touched < AWAY_MS;
let said = false;
function look(): void {
  const on = looks();
  // Where nothing is on for this person, nobody has to know.
  if (!noticesNow().mine?.anywhere || (!on && !said)) return;
  said = on;
  const body: NoticesAsk = { do: "looking", on, ...(kb() ? { kb: kb()! } : {}) };
  // Also from a page that is just going.
  navigator.sendBeacon(NOTICES_PATH, new Blob([JSON.stringify(body)], { type: "application/json" }));
}

/** `?settings=reports` (Q0420): that section of Settings, once the windows are there. */
function toSettings(search: string): boolean {
  const s = new URLSearchParams(search).get("settings");
  if (!s || !/^[a-z-]{1,40}$/.test(s)) return false;
  if (s === "account") return setTimeout(() => openAccount("goes"), 0), true;
  settingsSection.ask(s);
  setTimeout(openSettings, 0);
  return true;
}

let begun: string | undefined;
/** Once somebody's page is there. `person`: their id. */
export async function beginNotices(person: string | undefined): Promise<void> {
  if (begun === (person ?? "")) return;
  const first = begun === undefined;
  begun = person ?? "";
  touched = Date.now();
  if (first) {
    for (const e of ["pointerdown", "pointermove", "keydown", "wheel"] as const) window.addEventListener(e, () => {
      const was = looks();
      touched = Date.now();
      if (!was) look();
    }, { capture: true, passive: true });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        touched = Date.now();
        // Turned on somewhere else meanwhile, or the app has asked Android.
        void ask().then(look, () => undefined);
      } else look();
    });
    window.addEventListener("pagehide", () => { touched = 0; look(); });
    setInterval(look, LOOKING_S * 1000);
    navigator.serviceWorker?.addEventListener("message", (e: MessageEvent) => {
      const d = e.data as { qixi?: string; open?: string } | undefined;
      if (d?.qixi !== "open" || typeof d.open !== "string") return;
      const q = d.open.split("?")[1] ?? "", to = goToOf(q);
      if (to) goTo(to);
      else toSettings(q);
    });
    navigator.serviceWorker?.startMessages();
    // Opened by a tap: said once, not again when the page is loaded again.
    if (toSettings(location.search)) {
      const q = new URLSearchParams(location.search);
      q.delete("settings");
      history.replaceState(history.state, "", `${location.pathname}${q.size ? `?${q}` : ""}${location.hash}`);
    }
    const to = goToOf(location.search);
    if (to) {
      const q = new URLSearchParams(location.search);
      for (const k of ["chat", "room"]) q.delete(k);
      history.replaceState(history.state, "", `${location.pathname}${q.size ? `?${q}` : ""}${location.hash}`);
      goTo(to);
    }
  }
  // The worker is there for a shared file too, and has to know where to lead and whose this browser is.
  if ("caches" in window && "serviceWorker" in navigator && !/ Electron\//.test(navigator.userAgent)) {
    void worker().catch(() => undefined);
    const who: ShareWho = { ...(person ? { person } : {}), prefix: kbOfPath(location.pathname)?.prefix ?? "" };
    void caches.open(SHARE_CACHE).then((c) => c.put(`${SHARE_PATH}who`, Response.json(who))).catch(() => undefined);
  }
  const mine = await ask().catch(() => undefined);
  if (!mine) return;
  look();
  if (noticesNow().way !== "web") return;
  try {
    set({ blocked: Notification.permission === "denied" });
    if (!mine.here) return void (await unsubscribe()); // somebody else's from before
    if (mine.here.way !== "web") return;
    // Taken back in the browser's own settings: the server needn't send into nothing.
    if (Notification.permission !== "granted") return void (await ask({ do: "off" }));
    await ask({ do: "moved", to: await subscription(mine.key) });
  } catch { /* no network: as it was */ }
}

/** Signed out: nothing is shown here any more, and no file waits for whoever signs in next. */
export async function forgetNotices(): Promise<void> {
  await Promise.allSettled([unsubscribe(), "caches" in globalThis ? caches.delete(SHARE_CACHE) : undefined]);
}
