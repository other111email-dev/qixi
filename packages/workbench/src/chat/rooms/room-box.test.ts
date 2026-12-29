/** What waits in a room's box when its message goes, or doesn't (Q0122, Q0126). */
import { expect, it } from "vitest";
import { roomBoxes, sendBox } from "./room-box.ts";

const FILE = { name: "a.txt", size: 1, data: "YQ==" };
const no = () => Promise.reject(new Error("The disk is full"));

it("a thread that was started without its first message takes the words and files with it; the next new thread is another", async () => {
  const opened: string[] = [], started: string[] = [], written: [string, string, number][] = [];
  const how = (id: string, write: () => Promise<unknown>) => ({ start: async (w: string) => (started.push(w), id), write: (to: string, w: string, l: unknown[]) => (written.push([to, w, l.length]), write()), went: () => {}, open: (r: string) => void opened.push(r) });
  roomBoxes.set("new", () => ({ text: "Which screw?", files: [FILE] }));
  await sendBox("new", how("t1", no));
  expect(opened).toEqual(["t1"]);
  expect(roomBoxes.get("new")).toMatchObject({ text: "", files: [], busy: false });
  expect(roomBoxes.get("new").err).toBeUndefined();
  expect(roomBoxes.get("t1")).toMatchObject({ text: "Which screw?", files: [FILE], busy: false });
  expect(roomBoxes.get("t1").err).toMatch(/^Not sent\. .*The disk is full/);

  roomBoxes.set("new", () => ({ text: "Something else" }));
  await sendBox("new", how("t2", async () => null));
  expect([started, opened]).toEqual([["Which screw?", "Something else"], ["t1", "t2"]]);
  expect(written.at(-1)).toEqual(["t2", "Something else", 0]);
  expect([roomBoxes.get("new").text, roomBoxes.get("t2").text]).toEqual(["", ""]);

  // The first one's try again goes to it, without another start.
  await sendBox("t1", { ...how("", async () => null), start: undefined });
  expect(written.at(-1)).toEqual(["t1", "Which screw?", 1]);
  expect(roomBoxes.get("t1")).toMatchObject({ text: "", files: [], err: undefined });
});

it("a thread that couldn't be started leaves everything in the new one's box", async () => {
  roomBoxes.set("new", () => ({ text: "Hello" }));
  await sendBox("new", { start: no, write: no, went: () => {}, open: () => { throw new Error("nothing to open"); } });
  expect(roomBoxes.get("new")).toMatchObject({ text: "Hello", busy: false });
  expect(roomBoxes.get("new").err).toMatch(/^Not sent/);
  roomBoxes.drop("new");
});
