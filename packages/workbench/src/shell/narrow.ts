/**
 * Which layout this page has: the phone's (one bar at the bottom, one window) or the computer's (Zhinü D0050, Qixi Q0126).
 * One place decides, for the bars, the dock and the styles (`data-phone` on the page). A finger as the main pointer means a
 * phone or a tablet, whatever its size; so does a window at most 700 px wide. A tablet with a mouse or trackpad says it has a
 * fine pointer and gets the computer's, as every laptop does, one with a touch screen too. The desktop app always has the
 * computer's. The person can choose the other one on their device, so nobody is stuck with a wrong guess.
 */
import { useSyncExternalStore } from "react";

export type Layout = "phone" | "computer";
const SMALL = "(max-width: 700px)", FINGER = "(pointer: coarse)", KEY = "qixi.layout";
const matches = (q: string): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(q).matches;
const fns = new Set<() => void>();
let choice: Layout | undefined, read = false;

/** What the person chose on this device, if anything. */
export function chosenLayout(): Layout | undefined {
  if (!read) {
    read = true;
    try {
      const kept = globalThis.localStorage?.getItem(KEY);
      choice = kept === "phone" || kept === "computer" ? kept : undefined;
    } catch {
      /* nothing is kept here: as the device says */
    }
  }
  return choice;
}
export function chooseLayout(l: Layout): void {
  read = true;
  // What the device would get by itself needs no choice kept: it goes on following the device.
  choice = l === byDevice() ? undefined : l;
  try {
    if (choice) localStorage.setItem(KEY, choice);
    else localStorage.removeItem(KEY);
  } catch {
    /* for this page only */
  }
  for (const f of [...fns]) f();
}
const desktopApp = (): boolean => typeof navigator !== "undefined" && /\bElectron\//.test(navigator.userAgent);
const byDevice = (): Layout => (!desktopApp() && (matches(FINGER) || matches(SMALL)) ? "phone" : "computer");
/** The one answer to "phone or computer?". */
export const phoneLayout = (): boolean => (chosenLayout() ?? byDevice()) === "phone";
/** A phone's or tablet's page, whichever layout was chosen: it never writes over the windows kept from a computer. */
export const phoneDevice = (): boolean => byDevice() === "phone" || phoneLayout();
/** Tells when any of it may have changed. */
export function onLayout(f: () => void): () => void {
  const mqs = [window.matchMedia(SMALL), window.matchMedia(FINGER)];
  fns.add(f);
  for (const mq of mqs) mq.addEventListener("change", f);
  return () => {
    fns.delete(f);
    for (const mq of mqs) mq.removeEventListener("change", f);
  };
}
export const usePhoneLayout = (): boolean => useSyncExternalStore(onLayout, phoneLayout, () => false);
/** Used with a finger first, whatever else it has: a tablet with a pen too. */
export const fingerFirst = (): boolean => matches(FINGER);
/** Fingers only: no mouse, pen or touchpad that could hover, so no keys to name either. */
export const touchOnly = (): boolean => matches(FINGER) && !matches("(any-pointer: fine)");

/** A phone-width window (D0050): one window at a time there, as on any phone or tablet (Qixi Q0126). */
export const narrowWindow = (): boolean => phoneLayout() || window.innerWidth < 700;
