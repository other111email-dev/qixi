/**
 * What the address says of a share (Q0260), kept in this tab until the question about it is answered. Taken when the page begins:
 * the question's window loads later, and opening a cell writes the address anew before that. And a page that loads itself again
 * after a lost connection asks again, instead of losing what was shared without a word.
 */
import { SHARE_KEPT_MS } from "@zhinu/core";

const KEY = "qixi-share-word", WORDS = ["share", "n", "kind"];
let now: string | undefined;

export function noteShare(): void {
  const q = new URLSearchParams(location.search);
  // Anything newer takes the place of an older one that nobody answered: the app has dropped that one's files.
  if (["share", "share-url", "share-text", "share-title"].some((k) => q.has(k))) forgetShare();
  if (!q.has("share")) return;
  now = new URLSearchParams([...q].filter(([k]) => WORDS.includes(k))).toString();
  for (const k of WORDS) q.delete(k);
  history.replaceState(history.state, "", `${location.pathname}${q.size ? `?${q}` : ""}${location.hash}`);
  // What the browser's own worker keeps is found again without this (shared-in.ts).
  if (shareOf(now) === "app") keep({ at: Date.now(), word: now });
}

const shareOf = (word: string) => new URLSearchParams(word).get("share");
interface Kept { at: number; word: string; /** Who was asked: nobody else is. */ asked?: string }
function keep(k: Kept): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(k));
  } catch { /* full or closed: then only until the page loads again */ }
}
function kept(): Kept | undefined {
  try {
    const k = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Partial<Kept> | null;
    return k && typeof k.word === "string" && typeof k.at === "number" && Math.abs(Date.now() - k.at) < SHARE_KEPT_MS ? (k as Kept) : undefined;
  } catch {
    return undefined;
  }
}

export function shareWord(person = ""): URLSearchParams | undefined {
  const k = kept(), word = now ?? k?.word;
  if (word === undefined) return undefined;
  if (k?.asked !== undefined && k.asked !== person) return forgetShare(), undefined;
  if (k) keep({ ...k, asked: person });
  return new URLSearchParams(word);
}

/** Answered, or the files are here now: loading the page again doesn't ask again. */
export function forgetShare(): void {
  now = undefined;
  try {
    sessionStorage.removeItem(KEY);
  } catch { /* closed */ }
}
