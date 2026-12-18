/** The chat agent is told the person's "Agent changes" mode on every message (D0380). */
import { describe, expect, it } from "vitest";
import { ChatAgent } from "./agent.ts";
import type { ChatModel, TurnContext } from "./providers/types.ts";
import { TOOLS, type ToolContext } from "./tools.ts";
import { z } from "zod";

const session = (prefs: Record<string, unknown>): ToolContext => ({
  call: (async (method: string) => {
    if (method === "features.list") return { on: [] };
    if (method === "addons.tools") return { tools: [], prompts: [] };
    if (method === "prefs.get") return prefs;
    throw new Error(`unexpected ${method}`);
  }) as ToolContext["call"],
  project: async () => undefined,
});
class Recorder implements ChatModel {
  seen: TurnContext[] = [];
  async send(_t: string, ctx: TurnContext) {
    this.seen.push(ctx);
  }
  reset() {}
}

describe("agent changes in the prompt", () => {
  it("Auto: build on, don't ask to keep; hardware still asks", async () => {
    const m = new Recorder();
    await new ChatAgent(m, session({ agentEdits: "direct" }), () => "Open in Niulang: bars").send("make two plates and mate them", () => undefined);
    expect(m.seen[0]!.context).toMatch(/^Open in Niulang: bars\n\nAgent changes: Auto/);
    expect(m.seen[0]!.system).toMatch(/don't ask them to keep anything or to press Ctrl\+Enter/);
    expect(m.seen[0]!.system).toMatch(/lab supplies and console sends/);
  });
  it("Manual: proposals, kept in the Workspace", async () => {
    const m = new Recorder();
    await new ChatAgent(m, session({ agentEdits: "propose" })).send("hi", () => undefined);
    expect(m.seen[0]!.context).toMatch(/^Agent changes: Manual.*Workspace/);
  });
  it("review b22: set_preference names the modes Auto / Manual and the right default", () => {
    const t = TOOLS.find((x) => x.name === "set_preference")!;
    const words = JSON.stringify(z.toJSONSchema(t.input));
    expect(words).toMatch(/Auto/);
    expect(words).toMatch(/Manual/);
    expect(words).not.toMatch(/\\"propose\\" \(default\)/);
  });
});
