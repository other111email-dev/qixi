/** A whiteboard's boxes (batch 47 item 7): the person goes on while one waits, and refused words come back. */
import { expect, it } from "vitest";
import { boxes } from "./boxes.ts";

const setUp = () => {
  const lost = new Map<string, string>();
  const b = boxes<{ text: string; of?: string }>((x) => x.of, { refused: (k, w) => void lost.set(k, w), settled: (k) => void lost.delete(k) }, () => undefined);
  return { b, lost };
};
const answer = () => {
  let yes!: () => void, no!: (e: Error) => void;
  const p = new Promise<void>((r, j) => ((yes = r), (no = j)));
  return { p, yes, no };
};
const settle = () => new Promise((r) => setTimeout(r, 0));

it("another box opens while one waits, and the first one's yes doesn't close it", async () => {
  const { b } = setUp(), a = answer();
  b.open("p", { text: "one" });
  void b.send("p", b.shown("p")!, () => a.p);
  expect(b.shown("p")).toMatchObject({ text: "one", waiting: true });
  b.open("p", undefined); // Esc: it is on its way
  expect(b.shown("p")).toMatchObject({ text: "one" });
  b.open("p", { text: "two" });
  a.yes();
  await settle();
  expect(b.shown("p")).toMatchObject({ text: "two" });
});

it("refused while another box is open, it comes back after that one, with why", async () => {
  const { b, lost } = setUp(), a = answer();
  b.open("p", { text: "one" });
  void b.send("p", b.shown("p")!, () => a.p);
  b.open("p", { text: "two" });
  a.no(new Error("The disk is full"));
  await settle();
  expect(b.shown("p")).toMatchObject({ text: "two" });
  b.open("p", undefined);
  expect(b.shown("p")).toMatchObject({ text: "one", waiting: false, why: "The disk is full" });
  expect([...lost.values()]).toEqual(["one"]);
  // Typing in it keeps it the same box; a new one over it puts it back, not away.
  b.open("p", { ...b.shown("p")!, text: "one, again" });
  expect([...lost.values()]).toEqual(["one, again"]); // what it holds now is said if its window goes
  b.open("p", { text: "three" });
  b.open("p", undefined);
  expect(b.shown("p")).toMatchObject({ text: "one, again" });
});

it("one note has one box: asked for again while its words wait or were refused, that box is shown", async () => {
  const { b, lost } = setUp(), a = answer();
  b.open("p", { text: "new words", of: "n1" });
  void b.send("p", b.shown("p")!, () => a.p);
  b.open("p", { text: "old words", of: "n1" });
  expect(b.shown("p")).toMatchObject({ text: "new words", waiting: true });
  b.open("p", { text: "other", of: "n2" });
  b.open("p", { text: "old words", of: "n1" }); // under the other one, still on its way
  expect(b.shown("p")).toMatchObject({ text: "new words", waiting: true });
  b.open("p", { text: "other", of: "n2" });
  a.no(new Error("The disk is full"));
  await settle();
  b.open("p", { text: "old words", of: "n1" });
  expect(b.shown("p")).toMatchObject({ text: "new words", why: "The disk is full" });
  await b.send("p", b.shown("p")!, async () => undefined);
  expect(b.shown("p")).toBeUndefined();
  expect(lost.size).toBe(0);
});

it("words that are saved at the second try aren't kept as refused, also when their box was asked for again meanwhile", async () => {
  const { b, lost } = setUp(), a = answer();
  b.open("p", { text: "words", of: "n1" });
  expect(await b.send("p", b.shown("p")!, () => Promise.reject(new Error("The disk is full")))).toBe("The disk is full");
  expect([...lost.values()]).toEqual(["words"]);
  void b.send("p", b.shown("p")!, () => a.p);
  b.open("p", { text: "other", of: "n2" });
  b.open("p", { text: "old", of: "n1" });
  expect(lost.size).toBe(0);
  a.yes();
  await settle();
  expect(lost.size).toBe(0);
});
