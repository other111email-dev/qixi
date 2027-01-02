/** The sign-in pages with made-up people, for the tests and for the list of what has no Chinese yet (scripts/words/list.ts). */
import { toChinese } from "./chinese.ts";
import { afterServicePage, appLeavesPage, nowherePage, signInPage, wordsPage } from "./page.ts";

export const nonce = "bm9uY2U=";
export const PAGES = {
  link: signInPage({ nonce, form: true }),
  accounts: signInPage({ nonce, form: true, services: ["google", "github"], asking: true }),
  anyone: signInPage({ nonce, form: true, services: ["google"], asking: true, anyone: true, leaving: "O'Neil" }),
  invited: signInPage({ nonce, form: true, services: ["github"], rulesLater: true }),
  own: signInPage({ nonce, form: false }),
  on: afterServicePage({ nonce, title: "Signed in", text: "You're signed in as O'Neil.", on: true }),
  add: afterServicePage({ nonce, title: "Is this your account?", text: "Add a@b.test to O'Neil? Whoever has this Google account can then sign in here as O'Neil. If it isn't yours, don't add it.", on: false, press: "add" }),
  ask: afterServicePage({ nonce, title: "Ask to join this Qixi", text: "You're signed in with Google as a@b.test, but you haven't been let into this Qixi yet. Ask to join, and the server admin decides: they see this address and since when you wait. Were you invited? Then open your invitation link and choose Google there.", on: false, press: "ask" }),
  waits: afterServicePage({ nonce, title: "Waiting for the server admin", text: "The server admin sees that your GitHub account (ab) asks to join. Without an answer the request ends after 30 days.", on: false, waits: "github" }),
  leaves: appLeavesPage(nonce), back: appLeavesPage(nonce, { of: "https://q.test", pass: "abc" }),
  words: wordsPage({ nonce, title: "That didn't work", text: "This Qixi answers only its own computer.", more: "Sign in to Qixi with this <key>" }),
  nowhere: nowherePage({ nonce, person: "Li's", ask: "/api/kbs" }),
};

/** What a page shows: outside its style and script, without tags. */
const shown = (h: string) => h.replace(/<(style|script|pre|svg)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]*>/g, "\n");
/** Three English words in a row are a sentence without its Chinese; in the scripts, those between quotes. */
export function leftInEnglish(page: string): string[] {
  const zh = toChinese(page), scripts = [...zh.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!.replace(/\/\/.*$/gm, ""));
  return [...shown(zh).split("\n").filter((s) => /[A-Za-z']+ [a-z']+ [a-z']+/.test(s)).map((s) => s.trim()), ...scripts.flatMap((s) => s.match(/"[A-Z][a-z']+ [a-z']+ [a-z']+[^"]*"/g) ?? [])];
}
