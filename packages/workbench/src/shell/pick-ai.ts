/** An AI chosen behind the button beside a phone's message box (Qixi Q0126): then to one's own chat, whose AI it is. Why not, if it couldn't be. */
import type { AiShort } from "../chat/AiPicker.tsx";
import { chatBar } from "../chat/chat-bar.ts";
import { phoneSide } from "./phone-side.ts";

export async function pickAi(ai: Pick<AiShort, "pick">): Promise<string | undefined> {
  const room = chatBar.get().rooms?.room, menu = phoneSide.get().menu;
  const r = await ai.pick();
  if (r.why) return r.why;
  // The answer can take seconds: whoever went on meanwhile stays where they are.
  const { rooms } = chatBar.get();
  if (rooms?.room !== room || phoneSide.get().menu !== menu) return undefined;
  rooms?.open(undefined);
  phoneSide.set({ menu: undefined });
  // Not ready yet: what is still to do stands in the whole chat's list (Q0210).
  if (r.setUp) chatBar.get().ai?.choose(), phoneSide.set({ chat: true });
  return undefined;
}
