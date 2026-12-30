/** An AI chosen behind the button beside a phone's message box (Qixi Q0126): a slow answer moves nobody. */
import { expect, it } from "vitest";
import { chatBar } from "../chat/chat-bar.ts";
import { phoneSide } from "./phone-side.ts";
import { pickAi } from "./pick-ai.ts";

const opened: (string | undefined)[] = [];
const at = (room: string | undefined) => chatBar.set({ rooms: { room, open: (r?: string) => void opened.push(r) } as never });
const ai = () => {
  let done = (_: { answers: boolean; why?: string }) => {};
  const said = pickAi({ pick: () => new Promise((ok) => (done = ok)) });
  return (r: { answers: boolean; why?: string }) => (done(r), said);
};

it("goes to one's own chat and leaves the menu to show the choice, unless a room was opened or the menu closed meanwhile", async () => {
  at("general");
  phoneSide.set({ menu: "readers" });
  expect(await ai()({ answers: true })).toBeUndefined();
  expect([opened.splice(0), phoneSide.get().menu]).toEqual([[undefined], "readers"]);

  // Closed, and a thread opened: they stay there, and a menu opened anew stays open.
  phoneSide.set({ menu: "readers" });
  let answer = ai();
  phoneSide.set({ menu: undefined });
  at("t1");
  phoneSide.set({ menu: "windows" });
  await answer({ answers: true });
  expect([opened, phoneSide.get().menu]).toEqual([[], "windows"]);

  // Another room, and the same menu again.
  phoneSide.set({ menu: "readers" });
  answer = ai();
  at("t2");
  await answer({ answers: true });
  expect([opened, phoneSide.get().menu]).toEqual([[], "readers"]);

  // It couldn't be chosen: said, and nothing moves.
  expect(await ai()({ answers: false, why: "Not chosen." })).toBe("Not chosen.");
  expect([opened, phoneSide.get().menu]).toEqual([[], "readers"]);

  // More is to be done first (Gemini's two steps): that is in the Chat window.
  at(undefined);
  await pickAi({ pick: async () => ({ answers: false, setUp: true }) });
  expect([phoneSide.get().menu, phoneSide.get().chat]).toEqual([undefined, true]);
});
