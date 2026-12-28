/** The agent's own word for its model (Q0046), for a client that can't say which one it runs: once, as its claim. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ModelState } from "./actor.ts";
import { AS_IT_CALLS_ITSELF, modelDisplayName, saidModelId } from "@zhinu/core";

export function registerSayModel(server: McpServer, modelState: ModelState, human: () => string): void {
  server.registerTool("say_model", {
    description: "Say which model you are, once, if a note from Qixi said your model was not reported: your model id (claude-opus-5-5), or, when your program shows you only a name, that name as it is (Gemini Helium (High)). Your changes are then recorded with it, marked as said by you, and a name as a name. Never guess an id; if you know neither, don't call this.",
    inputSchema: { model: z.string().describe("Your model id, as your provider names it (claude-opus-5-5, qwen3-coder:30b), or the name you are shown, unchanged.") },
  }, async ({ model }) => {
    const id = saidModelId(model), name = id ? undefined : modelDisplayName(model), said = id ?? name;
    const now = modelState.current();
    const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
    if (!said) return { ...text(`"${String(model).slice(0, 80)}" doesn't look like a model id (claude-opus-5-5) or a model's name (letters, digits, spaces and . _ - + / : ( ), a comma only inside brackets, 60 characters at most); nothing recorded.`), isError: true };
    // fixABV: the agent's word names a model, never a person (the person it works for is `onBehalfOf`).
    const person = human().toLowerCase();
    if (person && said.replace(/ *[([].*$/, "").toLowerCase() === person) return { ...text(`"${said}" is the person you work for, not a model id; nothing recorded.`), isError: true };
    if (now && (now.from === "given" || now.from === "client-log")) return text(`Your model is already recorded as ${now.model} (${now.from === "given" ? "set when the bridge was started" : "from the client's session log"}); kept.`);
    if (name && now?.from === "agent") return text(`Your model is already recorded by its id, ${now.model}; kept.`);
    modelState.saidByAgent(said, id ? "agent" : "agent-name");
    return text(id ? `Recorded: your changes from now on carry model ${id}, marked as said by you.` : `Recorded: your changes from now on say "${name}${AS_IT_CALLS_ITSELF}", a name and not a model id.`);
  });
}
