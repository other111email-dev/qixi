/** The 3D view's one-line note when a drawing makes no feature (Niulang D0097): directions, then what wasn't used. */
import { describe, expect, it } from "vitest";
import { drawNote } from "../src/draw-model.tsx";

describe("the draw note", () => {
  it("says a direction plainly, not as an error", () => {
    const a = { notes: [], text: "Drawn on Top face (blk).\nDirection: a double arrow along Top face, along X (both ways).", directions: [{ tail: { x: 0, y: 0 }, tip: { x: 1, y: 0 }, double: true, through: false, world: [1, 0, 0] as [number, number, number], words: "a double arrow along Top face, along X (both ways)", strokes: [0, 1, 2] }] };
    expect(drawNote(a)).toBe("Read as a direction: a double arrow along Top face, along X (both ways). Say what it's for in the chat.");
  });
  it("lists what it couldn't use in one line", () => {
    expect(drawNote({ notes: ["not used: stroke 3 (open line), not a closed outline"], text: "Drawn on Top face (blk).\nNo arrow." })).toBe("Not used: stroke 3 (open line), not a closed outline.");
    expect(drawNote({ notes: [], text: "Nothing to read: the drawing isn't on a part (draw on a face of the part)." })).toBe("Nothing to read: the drawing isn't on a part (draw on a face of the part).");
  });
});
