import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FollowedChats, focusLine, placeKey, whereOf } from "./chat-focus.ts";

describe("where the person is, for the chat's model (batch 24 item 6, D0447)", () => {
  it("names the app, the open design or item, the window in front and the selection", () => {
    expect(focusLine({ app: "niulang", item: "piston-assembly", place: "piston assembly", window: "Items" })).toBe('[Where the person is now: Niulang; item "piston assembly" (`piston-assembly`); window in front: Items.]');
    expect(focusLine({ app: "zhinu", design: "fixture/rc_filter", selection: ["R1", "C1"] })).toBe('[Where the person is now: Zhinü; design "fixture/rc_filter"; selected: R1, C1.]');
    expect(focusLine({ app: "niulang" })).toBe("[Where the person is now: Niulang; no item open.]");
    expect(focusLine({})).toBeUndefined();
    // What is open and found (batch 25 L7, c12; D0456, D0458): the chat belongs to no cell, so it is told.
    expect(focusLine({ app: "zhinu", design: "a", place: "A", open: ["schematic: A / Power (in front)", "layout: B"], finds: ["C1 pin 1 (probe)"] })).toBe('[Where the person is now: Zhinü; design "A" (`a`); windows open: schematic: A / Power (in front) | layout: B; found and marked: C1 pin 1 (probe).]');
    expect(whereOf({ app: "zhinu" }, { open: ["schematic: A", 3 as never, ""], finds: [] })).toEqual({ app: "zhinu", design: undefined, item: undefined, place: undefined, window: undefined, selection: [], open: ["schematic: A"] });
  });
  it("says the person moved when the chat's previous message was on another design", () => {
    const line = focusLine({ app: "zhinu", design: "deep", place: "deep hierarchy demo" }, { design: "clock", place: "test clock amp" })!;
    expect(line).toContain('Now on "deep hierarchy demo": they switched from "test clock amp"');
    expect(focusLine({ app: "zhinu", design: "deep" }, { design: "deep" })).not.toContain("switched");
    expect(focusLine({ app: "zhinu", design: "deep" }, {})).not.toContain("switched"); // an older exchange doesn't say
  });
  it("the server's own knowledge of the window wins; the page adds the window and a short selection", () => {
    expect(whereOf({ app: "zhinu", design: "a", place: "A" }, { app: "x", design: "b", window: "schematic", selection: ["R1", "", ...Array.from({ length: 20 }, (_, i) => `C${i}`)] })).toEqual({ app: "zhinu", design: "a", item: undefined, place: "A", window: "schematic", selection: ["R1", "C0", "C1", "C2", "C3", "C4", "C5", "C6"] });
    expect(whereOf({ app: "niulang" }, { item: "cube", place: "Cube" })).toMatchObject({ item: "cube", place: "Cube" });
    expect(whereOf({ app: "zhinu" }, undefined)).toMatchObject({ app: "zhinu", selection: [] });
    expect(placeKey({ design: "a" })).toBe("design:a");
    expect(placeKey({ item: "b" })).toBe("item:b");
    expect(placeKey({})).toBeUndefined();
  });
});

describe("the chats carried over to a design, kept across a restart (D0447 review fix 5)", () => {
  it("reads back what it wrote, folders relative to the workspace", () => {
    const cfg = mkdtempSync(join(tmpdir(), "followed-cfg-")), ws = mkdtempSync(join(tmpdir(), "followed-ws-"));
    const a = new FollowedChats(cfg, ws);
    a.set("Ben", "design:b", { dir: join(ws, "projects/a/chat"), id: "c1" });
    expect(JSON.parse(readFileSync(join(cfg, "chat-followed.json"), "utf8"))).toEqual({ schemaVersion: 1, chats: { "Ben\u0000design:b": { dir: "projects/a/chat", id: "c1" } } });
    expect(new FollowedChats(cfg, ws).get("Ben", "design:b")).toEqual({ dir: join(ws, "projects/a/chat"), id: "c1" });
    expect(new FollowedChats(cfg, ws).get("Ada", "design:b")).toBeUndefined();
    expect(new FollowedChats(undefined, ws).get("Ben", "design:b")).toBeUndefined(); // no config folder: memory only
  });
});
