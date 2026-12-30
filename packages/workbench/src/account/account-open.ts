/**
 * Opening "Your account" (Qixi Q0300) from anywhere, and the chat with its list of AIs from there. Small: the page itself loads when it
 * first opens. Each app shows the windows (`useAccountWindow`).
 */
import { useEffect, useRef } from "react";

export type AccountPart = "ais" | "kbs";
/** The dock window's id in both apps, and its title. */
export const ACCOUNT_WINDOW = "account", ACCOUNT_TITLE = "Your account";
const OPEN = "qixi-account", AI_LIST = "qixi-ai-list";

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

let listWanted = false;
/** Shows the chat with its list of AIs open. */
export function openAiList(): void {
  listWanted = true;
  window.dispatchEvent(new Event(AI_LIST));
}
/** For the chat, which may only just be opening. */
export function onAiList(open: () => void): () => void {
  const f = () => {
    if (listWanted) open();
    listWanted = false;
  };
  f();
  window.addEventListener(AI_LIST, f);
  return () => window.removeEventListener(AI_LIST, f);
}

/** In each app: shows one of its windows, "account" or "chat". */
export function useAccountWindow(show: (id: "account" | "chat") => void): void {
  const now = useRef(show);
  now.current = show;
  useEffect(() => {
    const account = () => now.current(ACCOUNT_WINDOW), chat = () => now.current("chat");
    window.addEventListener(OPEN, account);
    window.addEventListener(AI_LIST, chat);
    return () => {
      window.removeEventListener(OPEN, account);
      window.removeEventListener(AI_LIST, chat);
    };
  }, []);
}
