/** What was said wasn't written down: why, in the chat. With the connection gone the page soon loads itself again, and the line has to come over that (Zhinü D0534). */
import type { ChatStore } from "../chat/chat-store.ts";
import { MAYBE_DONE, NO_CONNECTION, plainError } from "../plain-error.ts";

export const SPEECH_LOST = "What you said couldn't be written down, the connection was gone. Say it again.";

export function voiceFailed(store: Pick<ChatStore, "items" | "set" | "tell">, e: unknown): void {
  const why = plainError(e);
  if (why === NO_CONNECTION || why === MAYBE_DONE) store.tell(SPEECH_LOST, false);
  else store.set([...store.items, { kind: "error", text: `Voice: ${why}` }], false);
}
