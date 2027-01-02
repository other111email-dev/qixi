import { beforeEach, expect, it } from "vitest";
import { isNews, sameTalk } from "./talk-news.ts";

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  globalThis.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } as never;
});

it("a page that loads the same messages again has nothing new; one that came meanwhile is new until it is seen", () => {
  expect(isNews("own", "m1", false)).toBe(false); // seen
  expect(isNews("own", undefined, true)).toBe(false); // loaded again: nothing there yet
  expect(isNews("own", "m1", true)).toBe(false);
  expect(isNews("own", "m2", true)).toBe(true);
  expect(isNews("own", "m2", true)).toBe(true); // also after another load
  expect(isNews("own", "m2", false)).toBe(false);
  expect(isNews("own", "m2", true)).toBe(false);
});
it("each talk has its own; one never seen here has nothing new", () => {
  isNews("own", "m1", false);
  expect(isNews("general", "g7", true)).toBe(false);
  expect(isNews("general", "g8", true)).toBe(true);
  expect(isNews("own", "m1", true)).toBe(false);
});
it("the first answer of a new chat is new, also when the chat gets its id with it", () => {
  expect(isNews("own", undefined, false)).toBe(false); // empty, in sight
  expect(isNews("own", "a1", true)).toBe(true);
  sameTalk("own", "chat-7");
  expect(isNews("chat-7", "a1", true)).toBe(true);
  expect(isNews("chat-7", "a1", false)).toBe(false);
  sameTalk("own", "chat-7"); // what is known of it stays
  expect(isNews("chat-7", "a1", true)).toBe(false);
});
