/** The chat's own state: a mode set from the session map (Qixi Q0087) is noticed and adds nothing to the transcript. */
import { expect, it } from "vitest";
import { createChatStore } from "./chat-store.ts";

it("a mode set elsewhere is counted and told; the transcript and a running answer stay as they were", () => {
  const store = createChatStore();
  store.set([{ kind: "text", text: "hello" }], true);
  let told = 0;
  store.subscribe(() => told++);
  store.onEvent({ type: "mode", mode: "auto" });
  expect([store.modeSet, told, store.items.length, store.running]).toEqual([1, 1, 1, true]);
});
