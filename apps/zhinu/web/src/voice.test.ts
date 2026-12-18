import { describe, expect, it } from "vitest";
import { voiceCommand } from "./voice.ts";

describe("spoken commands (D0036)", () => {
  it("runs short commands without AI", () => {
    expect(voiceCommand("Undo.")).toBe("undo");
    expect(voiceCommand("rotate it")).toBe("rotate");
    expect(voiceCommand("Draw a wire")).toBe("wire");
    expect(voiceCommand("delete that")).toBe("remove");
    expect(voiceCommand("zoom to fit!")).toBe("fit");
  });
  it("sends anything longer to the chat agent", () => {
    expect(voiceCommand("rotate R3 and connect it to ground")).toBeUndefined();
    expect(voiceCommand("what does C1 do")).toBeUndefined();
    expect(voiceCommand("")).toBeUndefined();
  });
});
