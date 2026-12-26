/**
 * The page's last error, for "Report a problem" (batch 43 a4), and the way to that button from elsewhere (find a
 * command). Both apps call `watchErrors()` once, before they draw.
 *
 * The error stays on this computer: one entry in the tab's sessionStorage (a page that went blank is reloaded, and the
 * report is made after), replaced by the next, at most ERROR_TEXT_MAX characters, gone with the tab. Losing it only
 * leaves the report without an error. It is cleaned by the server when the person opens the report, not here.
 */
import { capErrorText, onCallError, SessionError } from "@zhinu/core";

export interface LastError {
  text: string;
  /** The session method that failed, if one did. */
  during?: string;
  /** When, in ms since 1970. */
  at: number;
}

const KEY = "qixi.last-error";
let kept: LastError | undefined;

export function noteError(error: unknown, during?: string): void {
  const e = error as { name?: unknown; message?: unknown; stack?: unknown } | null | undefined;
  const message = e && typeof e === "object" && typeof e.message === "string" ? e.message : String(error);
  const stack = e && typeof e === "object" && typeof e.stack === "string" ? e.stack : "";
  // Chromium's stack starts with the message, Firefox's holds only the places.
  const said = e && typeof e === "object" && typeof e.name === "string" ? `${e.name}: ${message}` : message;
  kept = { text: capErrorText(!stack ? said : stack.includes(message) ? stack : `${said}\n${stack}`), ...(during ? { during } : {}), at: Date.now() };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    /* kept for this page only */
  }
}

export function lastError(): LastError | undefined {
  if (kept) return kept;
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as LastError | null;
    return v && typeof v.text === "string" && typeof v.at === "number" ? v : undefined;
  } catch {
    return undefined;
  }
}

/** A call that failed. What this person may not do (`refused`) is no fault of Qixi's, and a page may ask it without them (is there a microphone?). */
export function noteCallError(method: string, message: string, refused: boolean): void {
  if (!refused && !method.startsWith("about.")) noteError(message, method);
}

/** Keep the last error of this page: its own (thrown, or a promise nobody caught) and the calls that failed. */
export function watchErrors(): void {
  window.addEventListener("error", (e) => {
    // The browser's note that a layout took two passes; nothing failed.
    if (/^ResizeObserver loop/.test(e.message)) return;
    noteError(e.error ?? e.message);
  });
  window.addEventListener("unhandledrejection", (e) => {
    // A failed call is noted below, with its method.
    if (!(e.reason instanceof SessionError)) noteError(e.reason);
  });
  onCallError(noteCallError);
}

/** "Report a problem" asked for from find a command: About opens the report when it shows. */
let asked = false;
const subs = new Set<() => void>();
export const reportAsk = {
  ask(): void {
    asked = true;
    for (const f of [...subs]) f();
  },
  /** True once per ask. */
  take(): boolean {
    const was = asked;
    asked = false;
    return was;
  },
  subscribe(fn: () => void): () => void {
    subs.add(fn);
    return () => void subs.delete(fn);
  },
};

/** The window the person uses, in words: "Qixi window" or the browser and its version. */
export function windowWords(ua: string): string {
  if (/\bElectron\//.test(ua)) return "Qixi window";
  // Edge and Opera name Chrome too, and Chrome names Safari: the more particular first.
  for (const [name, re] of [["Edge", /\bEdg\/(\d+)/], ["Opera", /\bOPR\/(\d+)/], ["Firefox", /\bFirefox\/(\d+)/], ["Chrome", /Chrome\/(\d+)/], ["Safari", /\bVersion\/(\d+).*Safari/]] as const) {
    const m = re.exec(ua);
    if (m) return `${name} ${m[1]}`;
  }
  return "a browser";
}

/** How long ago, in words. */
export function agoWords(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "less than a minute ago";
  if (min < 60) return min === 1 ? "a minute ago" : `${min} minutes ago`;
  const h = Math.floor(min / 60);
  return h === 1 ? "an hour ago" : `${h} hours ago`;
}
