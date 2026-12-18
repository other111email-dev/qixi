import { describe, expect, it } from "vitest";
import type { InkMark } from "../adapters.ts";
import { chatClock, inkForMessage, inkRow, isInkAttachment, sameDrawing, shownInkText } from "./chat-ink.ts";

type Space = InkMark["space"];
const view = (item: string, x: number) => ({ type: "view", item, camera: { position: [x, 0, 100], target: [0, 0, 0], up: [0, 0, 1], fov: 40 }, size: [800, 600] }) as unknown as Space;
const mark = (id: string, space: InkMark["space"], at: string, by = "Ben", origin: "human" | "ai" = "human"): InkMark => ({ id, space, strokes: [], by, origin, kept: true, at });
const key = (m: InkMark) => {
  const s = m.space as unknown as { type: string; item?: string; camera?: { position: number[] } };
  return s.type === "view" ? `${s.item}@${s.camera!.position[0]}` : s.type;
};

describe("which ink goes with a message (D0375)", () => {
  // Ben's 18:42 message: ink on the floss pick and a whiteboard from earlier, circles on the cube pyramid at 18:19–18:24,
  // and the line at 18:39:45, drawn just before.
  const floss = mark("f1", view("floss-pick", 1), "2026-11-27T21:10:00.000Z");
  const wb = mark("w1", { type: "scratch", id: "wb2" } as unknown as Space, "2026-11-27T21:12:00.000Z");
  const circles = mark("c1", view("cube-pyramid", 2), "2026-11-28T18:24:13.221Z");
  const line = mark("l1", view("cube-pyramid", 3), "2026-11-28T18:39:45.220Z");
  const agent = mark("a1", view("cube-pyramid", 3), "2026-11-28T18:39:50.000Z", "claude", "ai");
  const all = [line, floss, circles, wb, agent];
  const sid = (m: InkMark) => `${m.id}@${m.at}`;
  const cube = (m: InkMark) => key(m).startsWith("cube-pyramid@");

  it("takes only this item's ink since the last message, newest last; never another item's or a whiteboard not open", () => {
    const got = inkForMessage(all, { me: "Ben", shown: new Set(), shownId: sid, since: "2026-11-28T18:30:00.000Z", inScope: cube });
    expect(got.map((m) => m.id)).toEqual(["l1"]);
    // Without the time floor, still only the item's: the circles, then the line.
    expect(inkForMessage(all, { me: "Ben", shown: new Set(), shownId: sid, inScope: cube }).map((m) => m.id)).toEqual(["c1", "l1"]);
  });
  it("leaves out ink already shown, and the agent's", () => {
    expect(inkForMessage(all, { me: "Ben", shown: new Set([sid(line)]), shownId: sid, inScope: cube }).map((m) => m.id)).toEqual(["c1"]);
  });
  it("the chat's clock: the page's start before the first message, then the last message", () => {
    chatClock.reset();
    expect(chatClock.since("2026-11-28T18:00:00.000Z")).toBe("2026-11-28T18:00:00.000Z");
    chatClock.sent("2026-11-28T18:42:08.343Z");
    expect(chatClock.since("2026-11-28T18:00:00.000Z")).toBe("2026-11-28T18:42:08.343Z");
    chatClock.reset();
  });
});

describe("one drawing in N places, only when drawn together", () => {
  it("joins places drawn within 10 s of each other, not ones minutes apart", () => {
    const g = sameDrawing([
      { key: "a", times: ["2026-11-28T18:24:09.000Z", "2026-11-28T18:24:13.000Z"] },
      { key: "b", times: ["2026-11-28T18:24:18.000Z"] },
      { key: "c", times: ["2026-11-28T18:39:45.000Z"] },
      { key: "d", times: [] },
    ]);
    expect(g.get("a")).toEqual(["a", "b"]);
    expect(g.get("b")).toEqual(["a", "b"]);
    expect(g.get("c")).toEqual(["c"]);
    expect(g.get("d")).toEqual(["d"]);
  });
});

describe("ink folded in the chat", () => {
  const a = { title: "Ink on the 3D view of Cube pyramid (test)", text: 'On the 3D view of Cube pyramid (test): drew a line. Raw strokes for niulang_draw_read (px of the view as drawn, y down): {"item":"cube-pyramid"}' };
  it("is one row saying what and where", () => {
    expect(isInkAttachment(a)).toBe(true);
    expect(isInkAttachment({ title: "photo.jpg" })).toBe(false);
    expect(inkRow(a)).toBe("✎ Ink: line on the 3D view of Cube pyramid (test)");
    expect(inkRow({ title: "Ink on whiteboard \"Whiteboard 2\"", text: 'On whiteboard "Whiteboard 2": drew a curve; drew a curve; drew a curved arrow pointing up-left.' })).toBe('✎ Ink: curve on whiteboard "Whiteboard 2" + 2 more');
    expect(inkRow({ title: "Ink on the 3D view of Cube pyramid (test)", text: "On the 3D view of Cube pyramid (test): circled an area." })).toBe("✎ Ink: circle on the 3D view of Cube pyramid (test)");
  });
  it("never shows the raw strokes", () => {
    expect(shownInkText(a.text)).toBe("On the 3D view of Cube pyramid (test): drew a line.");
  });
});
