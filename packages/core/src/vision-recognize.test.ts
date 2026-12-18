/** A vision model's reading of a drawn block diagram, checked by plain code (D0134). */
import { describe, expect, it } from "vitest";
import { agentStrokes } from "./agent-ink.ts";
import { inkDiagram } from "./ink-describe.ts";
import { mergeVision, parseVisionGraph } from "./vision-recognize.ts";

describe("vision recognition", () => {
  it("reads the model's JSON, even with words round it, and refuses anything else", () => {
    expect(parseVisionGraph('Sure! {"blocks":[{"id":"b1","label":"MCU","box":[0,0,0.5,0.5]}],"links":[]} Hope that helps.')?.blocks[0]?.label).toBe("MCU");
    expect(parseVisionGraph("I can't see an image.")).toBeUndefined();
    expect(parseVisionGraph('{"blocks":"no"}')).toBeUndefined();
  });

  it("keeps plain code's places, takes the model's names and roles where they agree, adds what only the model saw", () => {
    // Drawn: two boxes, one with words (USB-C) and one empty (handwriting the code can't read), an arrow between.
    const strokes = agentStrokes([
      { kind: "box", at: { x: 0, y: 0 }, w: 30, h: 20, label: "USB-C" },
      { kind: "box", at: { x: 50, y: 0 }, w: 30, h: 20, label: "?" },
      { kind: "arrow", from: { x: 30, y: 10 }, to: { x: 50, y: 10 } },
    ], { width: 0.4, textSize: 3, idPrefix: "s" });
    const code = inkDiagram(strokes);
    expect(code.blocks).toHaveLength(2);
    // The picture shows x -10…90, y -10…30 (mm). The model reads the handwriting as "Buck 3.3 V" and sees a third, freehand block.
    const crop = { x: -10, y: -10, w: 100, h: 40 };
    const f = (x0: number, y0: number, x1: number, y1: number): [number, number, number, number] => [(x0 - crop.x) / crop.w, (y0 - crop.y) / crop.h, (x1 - crop.x) / crop.w, (y1 - crop.y) / crop.h];
    const model = parseVisionGraph(JSON.stringify({
      blocks: [
        { id: "a", label: "USB C", role: "usb-c", box: f(1, 1, 29, 19) },
        { id: "b", label: "Buck 3.3 V", role: "buck", box: f(52, 0, 80, 21) },
        { id: "c", label: "LED", box: f(85, 20, 89, 28) },
      ],
      links: [{ from: "a", to: "b", label: "VBUS" }],
    }))!;
    const m = mergeVision(code, model, crop);
    const blocks = m.shapes.filter((s) => s.kind === "block");
    expect(blocks.map((b) => b.kind === "block" && [b.label, b.role, b.source])).toEqual([
      ["USB-C", "usb-c", "recognized"], // the typed words win over the model's reading
      ["?", "buck", "recognized"],
      ["LED", "led", "recognized"],
    ]);
    // Places are plain code's (exact), the model's only for what code didn't see.
    expect(blocks[0]!.kind === "block" && blocks[0]!.box).toEqual({ x: 0, y: 0, w: 30, h: 20 });
    // The link is plain code's (exact ends), named by the model.
    const link = m.shapes.find((s) => s.kind === "link")!;
    expect(link).toMatchObject({ from: blocks[0]!.id, to: blocks[1]!.id, label: "VBUS" });
    expect(m.notes.join(" ")).toMatch(/only the model saw/);
  });
});
