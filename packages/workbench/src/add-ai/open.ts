/** Opens "Add an AI" (Qixi Q0320) from anywhere in the page. Small, and apart from the window itself, which loads when it first opens. */
import { useEffect, useSyncExternalStore } from "react";
import { awayMark } from "../chat/gemini-away.ts";
import type { MakerId } from "./ways.ts";

const OPEN = "qixi-add-ai", CHAT = "qixi-add-ai-chat";
export interface AddAiAsk { maker?: MakerId | undefined; way?: string | undefined; /** The first page of somebody new here (Q0540). */ welcome?: boolean | undefined }

/** Opens the window: at its first question, or at one AI's ways. */
export const openAddAi = (at: AddAiAsk = {}): void => void window.dispatchEvent(new CustomEvent(OPEN, { detail: at }));
/** The welcome of somebody new here, asked for again: which AI, then the tour. */
export const openWelcome = (): void => openAddAi({ welcome: true });
export function useAddAiAsked(fn: (at: AddAiAsk) => void): void {
  useEffect(() => {
    const on = (e: Event) => fn((e as CustomEvent<AddAiAsk>).detail);
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, [fn]);
}

/** How many questions are open that somebody new answers before they are greeted: where to put what they shared to Qixi. */
let first = 0;
const waits = new Set<() => void>();
const counts = (by: number): void => { first += by; for (const f of waits) f(); };
/** While `open`, the welcome waits: two windows over each other, and a tap on the lower one would meet the upper one. */
export function useBeforeWelcome(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    counts(1);
    return () => counts(-1);
  }, [open]);
}
export const useWelcomeWaits = (): boolean => useSyncExternalStore((f) => (waits.add(f), () => void waits.delete(f)), () => first > 0);

/** "Start chatting" was pressed: the chat's own list of AIs closes. */
export const chatStarts = (): void => void window.dispatchEvent(new Event(CHAT));
export function onChatStarts(fn: () => void): () => void {
  window.addEventListener(CHAT, fn);
  return () => window.removeEventListener(CHAT, fn);
}

/** Somebody went to Google's page for a key from this window: it opens there again when a phone has loaded the page anew meanwhile. */
export const addAiAway = awayMark("qixi.add-ai-away");
