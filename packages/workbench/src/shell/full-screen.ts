/**
 * The page in full screen, without the browser's bars and the phone's own, and on its side (Qixi Q0126): the browser's
 * Fullscreen API and orientation lock. The browser is asked each time what is so, so it is right too when the person leaves
 * by a gesture or the page loads again.
 */
import { useSyncExternalStore } from "react";

type Turns = ScreenOrientation & { lock?(o: "landscape" | "portrait"): Promise<void> };
const no = (what: string, e: unknown) => `The browser didn't allow ${what}: ${(e as Error).message}`;

export const fullScreen = {
  /** Safari on an iPhone can't: nothing is offered there. */
  can: (): boolean => typeof document !== "undefined" && document.fullscreenEnabled === true && typeof document.documentElement.requestFullscreen === "function",
  on: (): boolean => typeof document !== "undefined" && !!document.fullscreenElement,
  /** Says why when the browser refuses. */
  async toggle(): Promise<string | undefined> {
    try {
      await (fullScreen.on() ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: "hide" }));
    } catch (e) {
      return no("full screen", e);
    }
  },
  canTurn: (): boolean => fullScreen.can() && typeof (window.screen.orientation as Turns | undefined)?.lock === "function",
  onItsSide: (): boolean => window.innerWidth > window.innerHeight,
  /** Turns the page (a browser does it only in full screen); the phone's own rotation needn't be on. */
  async turn(): Promise<string | undefined> {
    const to = fullScreen.onItsSide() ? "portrait" : "landscape";
    try {
      if (!fullScreen.on()) await document.documentElement.requestFullscreen({ navigationUI: "hide" });
      await (window.screen.orientation as Turns).lock!(to);
    } catch (e) {
      return no("turning the page (turn the phone itself, with its own rotation on)", e);
    }
  },
};
const subscribe = (f: () => void) => {
  document.addEventListener("fullscreenchange", f);
  return () => document.removeEventListener("fullscreenchange", f);
};
export const useFullScreen = (): boolean => useSyncExternalStore(subscribe, fullScreen.on, () => false);
