/** The drafting rules reach agents coming in through MCP (batch 33 g2, D0512): the server's instructions and the drawing tools. */
import { TOOLS } from "@zhinu/agent";
import { describe, expect, it } from "vitest";
import { MCP_INSTRUCTIONS } from "./instructions.ts";

describe("drafting rules for MCP agents (D0512)", () => {
  it("are in the server's instructions, and the drawing tools point at the guide and the check", () => {
    expect(MCP_INSTRUCTIONS).toMatch(/Signal left to right, positive supplies up, ground down/);
    expect(MCP_INSTRUCTIONS).toMatch(/schematic_drawing_guide/);
    expect(MCP_INSTRUCTIONS).toMatch(/check_readability/);
    const names = new Set(TOOLS.map((t) => t.name));
    expect(names).toContain("schematic_drawing_guide");
    expect(names).toContain("check_readability");
    for (const t of ["place_part", "place_library_part", "connect", "add_label", "add_power", "draw_wire"]) {
      expect(TOOLS.find((x) => x.name === t)!.description).toMatch(/check_readability/);
    }
  });
});
