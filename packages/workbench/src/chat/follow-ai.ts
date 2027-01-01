/**
 * Whose AI answers a chat, and what the chat's status says of it, asked together: `chat.status` brings `mine` along, so
 * an opening page asks once. `ai.mine` is asked when the server says something changed, and `chat.status` again only when
 * that is another AI (or it became ready), since the model and where pictures go are the picked one's.
 */
import type { AiMine, ChatStatus, SessionClient } from "@zhinu/core";

export interface AiFollower {
  /** The person picked another (the picker's answer). */
  set(m: AiMine): void;
  /** Ask again, after neither could be had. */
  again(): void;
  stop(): void;
}

export function followAi(client: Pick<SessionClient, "call" | "on">, to: { status(s: ChatStatus): void; mine(m: AiMine): void; failed(e: Error): void; /** Whose AI answers can't be had at all: said, or the choice would be missing without a word. */ missing?(e: Error): void }): AiFollower {
  let live = true, changes = 0, asked = 0, shown: string | undefined;
  /** Whether it is another AI than the last status was asked for. */
  const take = (m: AiMine): boolean => {
    const was = shown;
    changes++;
    shown = `${m.choice} ${m.ready}`;
    to.mine(m);
    return shown !== was;
  };
  const set = (m: AiMine) => {
    // This computer's own AI may be another one now with the same choice: only its status says which (set up from another page).
    if (live && (take(m) || m.choice === "computer")) status();
  };
  const mine = () => void client.call("ai.mine", {}).then(set, (e: Error) => {
    if (live && shown === undefined) to.missing?.(e);
  });
  const status = () => {
    const nth = ++asked, before = changes;
    client.call("chat.status", {}).then((s) => {
      if (!live || nth !== asked) return; // asked again since
      to.status(s);
      if (!s.mine) return void (shown === undefined && mine()); // an older server
      if (before === changes) take(s.mine); // else what came meanwhile is newer
    }, (e: Error) => {
      if (!live || nth !== asked) return;
      to.failed(e);
      if (shown === undefined) mine();
    });
  };
  status();
  const off = client.on("ai", mine);
  return { set, again: status, stop: () => ((live = false), off()) };
}
