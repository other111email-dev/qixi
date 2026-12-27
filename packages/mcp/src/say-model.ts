/** The agent's own word for its model (Q0046), for a client that can't say which one it runs: once, as its claim. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ModelState } from "./actor.ts";
import { modelIdOrUndefined } from "./client-model.ts";

export function registerSayModel(server: McpServer, modelState: ModelState, human: () => string): void {
  server.registerTool("say_model", {
    description: "Say which model you are (your model id, e.g. claude-opus-5-5), once, if the zhinu bridge's note said your model was not reported. Your changes are then recorded with it, marked as said by you. Only your real model id; if you don't know it, don't call this.",
    inputSchema: { model: z.string().describe("Your model id, as your provider names it (claude-opus-5-5, qwen3-coder:30b).") },
  }, async ({ model }) => {
    const id = modelIdOrUndefined(model);
    const now = modelState.current();
    const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
    if (!id) return { ...text(`"${String(model).slice(0, 80)}" doesn't look like a model id (a name like claude-opus-5-5); nothing recorded.`), isError: true };
    // fixABV: the agent's word names a model, never a person (the person it works for is `onBehalfOf`).
    const person = human().toLowerCase();
    if (person && id.toLowerCase() === person) return { ...text(`"${id}" is the person you work for, not a model id; nothing recorded.`), isError: true };
    if (now && now.from !== "agent") return text(`Your model is already recorded as ${now.model} (${now.from === "given" ? "set when the bridge was started" : "from the client's session log"}); kept.`);
    modelState.saidByAgent(id);
    return text(`Recorded: your changes from now on carry model ${id}, marked as said by you.`);
  });
}
