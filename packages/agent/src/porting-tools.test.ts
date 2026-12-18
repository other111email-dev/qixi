/** Porting through the chat (batch 32 g11, D0509): the guide, and a long job isn't cut off at the usual step limit. */
import { describe, expect, it } from "vitest";
import { ChatAgent, PORT_STEPS } from "./agent.ts";
import type { ChatModel, TurnContext } from "./providers/types.ts";
import { SCHEMATIC_PORTING_GUIDE } from "./porting-tools.ts";
import { TOOLS, type ToolContext } from "./tools.ts";

const tools = { call: async (m: string) => (m === "features.list" ? { on: [] } : m === "prefs.get" ? {} : undefined), project: async () => undefined } as unknown as ToolContext;

/** A model that calls tools step by step as long as the turn lets it, as the providers do (they read ctx.maxSteps every step). */
function stepper(first: string): { model: ChatModel; steps: () => number } {
  let n = 0;
  return {
    steps: () => n,
    model: {
      async send(_text: string, ctx: TurnContext) {
        for (let step = 0; step < ctx.maxSteps && step < 200; step++) {
          n++;
          await ctx.runTool(step === 0 ? first : "get_hotkeys", {});
        }
      },
      reset() {},
    },
  };
}

describe("porting (D0509)", () => {
  it("reading the porting guide lets one message take many steps; other messages keep the usual limit", async () => {
    const port = stepper("schematic_porting_guide");
    await new ChatAgent(port.model, tools).send("Port these: ~/old-designs", () => {});
    expect(PORT_STEPS).toBeGreaterThanOrEqual(200);
    expect(port.steps()).toBe(200);
    const other = stepper("get_hotkeys");
    await new ChatAgent(other.model, tools).send("What's R1?", () => {});
    expect(other.steps()).toBe(12);
  });

  it("the guide says one project per design, exactly as drawn, the checks after each page, and the report", () => {
    for (const w of [/one project per design/i, /exactly as drawn/i, /compare_to_original/, /compare_netlist/, /look_at_original/, /tiles/, /unverified/i, /Drawing matches the original/])
      expect(SCHEMATIC_PORTING_GUIDE).toMatch(w);
    const names = new Set(TOOLS.map((t) => t.name));
    for (const t of ["schematic_porting_guide", "look_at_original", "compare_to_original", "compare_netlist", "set_page_size", "read_schematic_image", "make_symbol"]) expect(names.has(t)).toBe(true);
  });
});
