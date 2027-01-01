import { describe, expect, it } from "vitest";
import { savedItems } from "./Chat.tsx";
import { createChatStore } from "./chat-store.ts";
import { dayWords, newDay } from "./when-said.tsx";

const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
describe("when a message was written", () => {
  it("names the day, once", () => {
    const now = new Date(2026, 11, 31, 14);
    expect(dayWords(at(31, 1), now)).toBe("Today");
    expect(dayWords(at(30, 23), now)).toBe("Yesterday");
    expect(dayWords(at(29, 1), now)).toMatch(/29/);
    expect(dayWords(new Date(2025, 11, 31).toISOString(), now)).toMatch(/2025/);
    const l = [at(29, 9), undefined, at(29, 10), at(30, 8), "not a time"];
    expect(l.map((_, i) => newDay(l, i, (x) => x) !== undefined)).toEqual([true, false, false, true, false]);
  });
  it("a saved chat: the question when it was asked, the answer when it was there; before Qixi kept the first, only its day", () => {
    const x = { by: "ben", model: "m", question: "q", answer: "a", tools: [] };
    const [q, a, oldQ, oldA] = savedItems([{ ...x, at: at(31, 12), askedAt: at(30, 23) }, { ...x, at: at(31, 13) }]);
    expect([q, a]).toMatchObject([{ at: at(30, 23) }, { at: at(31, 12) }]);
    expect(oldQ).toMatchObject({ day: at(31, 13) });
    expect(oldQ).not.toHaveProperty("at");
    expect(oldA).toMatchObject({ at: at(31, 13) });
  });
  it("an answer gets its time when it is over, as the saved chat has it", () => {
    const s = createChatStore();
    s.set([{ kind: "user", text: "q" }], true);
    s.onEvent({ type: "text", text: "one" });
    s.onEvent({ type: "text", text: "two" });
    expect(s.items.some((i) => "at" in i)).toBe(false);
    s.onEvent({ type: "done" });
    expect(s.items.map((i) => "at" in i)).toEqual([false, false, true]);
  });
});
