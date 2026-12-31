/** What a phone shows, and which windows it doesn't keep (Qixi Q0280). */
import { expect, it } from "vitest";
import { leave, notClosed, put, resized, roomOf, tooMany } from "./phone-places.ts";

const none = { seen: [], used: undefined };

it("one place: another window takes the place of the one before", () => {
  let p = put(none, "schematic-1", 1);
  p = put(p, "chat", 1);
  expect(p).toEqual({ seen: ["chat"], used: "chat" });
  expect(put(p, "chat", 1)).toBe(p);
  expect(leave(p, "chat", "schematic-1")).toEqual({ seen: ["schematic-1"], used: "schematic-1" });
  expect(leave(p, "chat")).toEqual(none);
});

it("two places: another window opens beside the one there is, then takes the place of the one not used last", () => {
  const two = put(put(none, "schematic-1", 2), "library", 2);
  expect(two).toEqual({ seen: ["schematic-1", "library"], used: "library" });
  expect(put(two, "chat", 2)).toEqual({ seen: ["chat", "library"], used: "chat" });
  expect(put(put(two, "schematic-1", 2), "chat", 2)).toEqual({ seen: ["schematic-1", "chat"], used: "chat" });
  expect(leave(two, "library", "lab")).toEqual({ seen: ["schematic-1"], used: "schematic-1" });
});

it("as many places as the page has room for", () => {
  // Phones, upright and on their side; a tablet, both ways and on half its screen; a small window.
  for (const [w, h] of [[360, 640], [390, 780], [780, 360], [915, 412], [410, 1180], [590, 820], [640, 800]] as const) expect(roomOf(w, h), `${w} x ${h}`).toBe("one");
  // One answer while a browser's own bar comes and goes.
  expect([490, 500, 505, 509].map((h) => roomOf(1024, h))).toEqual(["one", "one", "one", "one"]);
  // A phone that asks for the desktop's page, upright and on its side; a tablet whose screen says its upright size also on its side.
  expect([roomOf(980, 1900, { width: 412, height: 915 }), roomOf(1900, 980, { width: 412, height: 915 }), roomOf(1180, 750, { width: 820, height: 1180 })]).toEqual(["one", "one", "beside"]);
  for (const [w, h] of [[1180, 820], [1024, 768], [800, 520]] as const) expect(roomOf(w, h), `${w} x ${h}`).toBe("beside");
  for (const [w, h] of [[820, 1180], [768, 1024], [600, 960]] as const) expect(roomOf(w, h), `${w} x ${h}`).toBe("above");
});

it("less room keeps the one used last, and more brings the other again", () => {
  const two = { seen: ["schematic-1", "chat"], used: "chat" };
  const one = resized(two, 1, undefined);
  expect(one).toEqual({ now: { seen: ["chat"], used: "chat" }, before: two });
  expect(resized(one.now, 2, one.before)).toEqual({ now: two, before: undefined });
  // Meanwhile another was looked at: it has the place of the one it came after.
  expect(resized(put(one.now, "library", 1), 2, one.before).now).toEqual({ seen: ["schematic-1", "library"], used: "library" });
  expect(resized(put(one.now, "schematic-1", 1), 2, one.before).now).toEqual({ seen: ["schematic-1", "chat"], used: "schematic-1" });
  expect(resized({ seen: ["lab"], used: "lab" }, 2, undefined).now.seen).toEqual(["lab"]);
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
