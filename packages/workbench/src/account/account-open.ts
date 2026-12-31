/**
 * Opening "Your account" (Qixi Q0300) from anywhere. Small: the page itself loads when it
 * first opens. Each app shows the windows (`useAccountWindow`).
 */
import { useEffect, useRef } from "react";

export type AccountPart = "ais" | "agent" | "kbs" | "goes" | "blocked";
/** The dock window's id in both apps, and its title. */
export const ACCOUNT_WINDOW = "account", ACCOUNT_TITLE = "Your account";
const OPEN = "qixi-account", SETTINGS = "qixi-settings";

let asked: { part?: AccountPart } = {};
const subs = new Set<() => void>();
/** The part somebody asked for: a new object each time, so asking for the same one again goes there again. */
export const accountPart = {
  get: () => asked,
  subscribe(f: () => void): () => void {
    subs.add(f);
    return () => void subs.delete(f);
  },
};
export function openAccount(part?: AccountPart): void {
  asked = part ? { part } : {};
  for (const f of subs) f();
  window.dispatchEvent(new Event(OPEN));
}

/** Settings, from what belongs to no app (a notification, Q0420); the section by `settingsSection.ask`. */
export const openSettings = (): void => void window.dispatchEvent(new Event(SETTINGS));

/** In each app: shows its window. */
export function useAccountWindow(show: (id: "account" | "settings") => void): void {
  const now = useRef(show);
  now.current = show;
  useEffect(() => {
    const account = () => now.current(ACCOUNT_WINDOW), settings = () => now.current("settings");
    window.addEventListener(OPEN, account);
    window.addEventListener(SETTINGS, settings);
    return () => (window.removeEventListener(OPEN, account), window.removeEventListener(SETTINGS, settings));
  }, []);
}
