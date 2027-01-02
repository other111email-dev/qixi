/** The words in the chat's box while they are sent, whichever box shows them (Q0126). */
import { expect, it } from "vitest";
import { boxText } from "./box-text.ts";

it("words that were sent are gone from the box that comes after, what was typed meanwhile stays, and Enter twice sends once", async () => {
  let done = (_: boolean) => {};
  const went: string[] = [], go = (t: string) => (went.push(t), new Promise<boolean>((ok) => (done = ok)));
  boxText.set("hello");
  const first = boxText.send(go);
  // The page changes its layout here: a new box reads the same words, and Enter in it sends nothing more.
  expect(boxText.get()).toBe("hello");
  expect(await boxText.send(go)).toBe(false);
  boxText.set((t) => `${t} and more`);
  done(true);
  expect(await first).toBe(true);
  expect([boxText.get(), went]).toEqual([" and more", ["hello"]]);
});

it("words that didn't go stay, and can be sent again", async () => {
  boxText.set("again");
  expect(await boxText.send(() => false)).toBe(false);
  expect(boxText.get()).toBe("again");
  await expect(boxText.send(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
  expect(boxText.get()).toBe("again");
  expect(await boxText.send(() => true)).toBe(true);
  expect(boxText.get()).toBe("");
});

it("what is typed while a note is kept stays a note; the @ comes back once nothing is left (Q0450)", async () => {
  boxText.put("my note", true);
  expect(await boxText.send(async () => (boxText.put("my note and its end", true), true))).toBe(true);
  expect([boxText.get(), boxText.plain()]).toEqual([" and its end", true]);
  expect(await boxText.send(() => true)).toBe(true);
  expect([boxText.get(), boxText.plain()]).toEqual(["", false]);
  // What was typed behind the filled-in @ stays behind it.
  boxText.put("ask", false);
  await boxText.send(async () => (boxText.put("ask more", false), true));
  expect([boxText.get(), boxText.plain()]).toEqual([" more", false]);
  boxText.put("", false);
});
