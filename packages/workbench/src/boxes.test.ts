/** A whiteboard's boxes (batch 47 item 7): the person goes on while one waits, and refused words come back. */
import { expect, it } from "vitest";
import { boxes } from "./boxes.ts";

const setUp = () => {
  const lost: string[] = [];
  const b = boxes<{ text: string }>({ refused: (_, w) => void lost.push(w), settled: () => undefined }, () => undefined);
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
  void b.send("p", b.shown("p")!, () => a.p, "one");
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
  void b.send("p", b.shown("p")!, () => a.p, "one");
  b.open("p", { text: "two" });
  a.no(new Error("The disk is full"));
  await settle();
  expect(b.shown("p")).toMatchObject({ text: "two" });
  b.open("p", undefined);
  expect(b.shown("p")).toMatchObject({ text: "one", waiting: false, why: "The disk is full" });
  expect(lost).toEqual(["one"]);
  // Typing in it keeps it the same box; a new one over it puts it back, not away.
  b.open("p", { ...b.shown("p")!, text: "one, again" });
  b.open("p", { text: "three" });
  b.open("p", undefined);
  expect(b.shown("p")).toMatchObject({ text: "one, again" });
});

it("what a page sends goes one after another", async () => {
  const { b } = setUp(), a = answer(), order: string[] = [];
  b.open("p", { text: "one" });
  void b.send("p", b.shown("p")!, () => (order.push("one"), a.p), "one");
  b.open("p", { text: "two" });
  void b.send("p", b.shown("p")!, async () => void order.push("two"), "two");
  await settle();
  expect(order).toEqual(["one"]);
  a.yes();
  await settle();
  expect(order).toEqual(["one", "two"]);
  expect(b.shown("p")).toBeUndefined();
});
