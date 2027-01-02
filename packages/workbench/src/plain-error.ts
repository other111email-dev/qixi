/**
 * What went wrong, in words a person can use (batch 47 item 7). Most errors come from the server and say it already;
 * these are the browser's own, or say nothing of what to do.
 */
import { withoutAsk } from "@zhinu/core";
import { said } from "@zhinu/core/words";

/** Each browser's words for code that didn't come: Chromium, Firefox, Safari, Vite's own. */
const CODE = /dynamically imported module|importing a module script failed|unable to preload css/i;
/** …and for a request that reached nobody. */
const NOBODY = /^(failed to fetch|networkerror when attempting to fetch resource|load failed|fetch failed)\.?$/i;

export const CODE_DIDNT_LOAD = "Its code didn't load. If Qixi was updated while this page was open, reload the page.";
export const NO_CONNECTION = "There is no connection to Qixi.";
/** The line went after the question and before the answer: nobody here can know. */
export const MAYBE_DONE = "The connection went before the answer came, so it may have been done or not.";

export function plainError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (CODE.test(m)) return CODE_DIDNT_LOAD;
  if (NOBODY.test(m)) return NO_CONNECTION;
  if (m === "Connection closed") return (e as { notSent?: boolean }).notSent ? NO_CONNECTION : MAYBE_DONE;
  return said(withoutAsk(m));
}
