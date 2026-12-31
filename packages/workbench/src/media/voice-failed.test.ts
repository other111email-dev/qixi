/** Speech that nobody wrote down (Zhinü D0534): said so, over the reload that follows a lost connection too. */
import { expect, it } from "vitest";
import { createChatStore } from "../chat/chat-store.ts";
import { SPEECH_LOST, voiceFailed } from "./voice-failed.ts";

const closed = (notSent: boolean) => Object.assign(new Error("Connection closed"), { notSent });

it("with the connection gone it is kept with what wasn't sent; any other reason is said as it is", () => {
  const store = createChatStore();
  store.set([{ kind: "user", text: "hello" }], true);
  for (const e of [closed(true), closed(false)]) voiceFailed(store, e);
  voiceFailed(store, new Error("Whisper isn't installed"));
  expect(store.items.slice(1).map((x) => "text" in x && x.text)).toEqual([SPEECH_LOST, SPEECH_LOST, "Voice: Whisper isn't installed"]);
  expect(store.items.map((x) => store.unsent.has(x))).toEqual([false, true, true, false]);
  expect(store.running).toBe(false);
});
