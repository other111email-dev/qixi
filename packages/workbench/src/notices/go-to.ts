/** A notification was tapped (Q0260): the chat or room it names, once the chat is there to show it. */
import { useEffect, useRef } from "react";
import { showChat } from "../chat/queue.ts";

export interface GoTo { chat?: string; room?: string }
let waits: GoTo | undefined;
const fns = new Set<() => void>();

/** What an address names: `?chat=…` or `?room=…`. */
export function goToOf(search: string): GoTo | undefined {
  const q = new URLSearchParams(search), room = q.get("room"), chat = q.get("chat");
  return room ? { room } : chat ? { chat } : undefined;
}
export function goTo(to: GoTo): void {
  waits = to;
  showChat();
  for (const f of [...fns]) f();
}
/** For the chat: `ready` once it can open one. */
export function useGoTo(ready: boolean, open: (to: GoTo) => void): void {
  const live = useRef(open);
  live.current = open;
  useEffect(() => {
    if (!ready) return;
    const take = () => {
      const to = waits;
      waits = undefined;
      if (to) live.current(to);
    };
    take();
    fns.add(take);
    return () => void fns.delete(take);
  }, [ready]);
}
