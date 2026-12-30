/** What a phone shows, and which windows it doesn't keep (Qixi Q0280). */
import { expect, it } from "vitest";
import { leave, notClosed, put, tooMany } from "./phone-places.ts";

const none = { seen: [], used: undefined };

it("one place: another window takes the place of the one before", () => {
  let p = put(none, "schematic-1", 1);
  p = put(p, "chat", 1);
  expect(p).toEqual({ seen: ["chat"], used: "chat" });
  expect(put(p, "chat", 1)).toBe(p);
  expect(leave(p, "chat", "schematic-1")).toEqual({ seen: ["schematic-1"], used: "schematic-1" });
  expect(leave(p, "chat")).toEqual(none);
});

it("closes the windows not seen for longest, of a kind there are several of, and none that holds something", () => {
  const w = (id: string, kind = id) => ({ id, kind });
  const all = [w("s3", "schematic"), w("lab"), w("f1", "file"), w("s2", "schematic"), w("plot"), w("s1", "schematic")];
  expect(tooMany(all, () => false, 6)).toEqual([]);
  expect(tooMany(all, () => false, 4).map((x) => x.id)).toEqual(["s1", "s2"]);
  expect(tooMany(all, (x) => x.id === "s1", 5).map((x) => x.id)).toEqual(["s2"]);
  // The only file, the Lab and the one in front stay, whatever the number.
  expect(tooMany(all, () => false, 1).map((x) => x.id)).toEqual(["s1", "s2"]);
});

it("a computer's twelve windows made narrow are all there still; only what is opened there gives way", () => {
  const w = (id: string) => ({ id, kind: "schematic" }), computers = Array.from({ length: 12 }, (_, i) => `s${i}`);
  const keep = notClosed({ inFront: "s3", computers, asks: (id) => id === "typed" });
  expect(tooMany(computers.map(w), keep)).toEqual([]);
  expect(tooMany(["s3", "new", "typed", "plot:follow", ...computers.slice(4), "old"].map(w), keep).map((x) => x.id)).toEqual(["old", "new"]);
});
