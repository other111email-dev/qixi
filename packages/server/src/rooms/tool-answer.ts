/**
 * One answer of a person's AI in a shared room that may use tools (Qixi Q0572, section 3). Its tools are those of core's closed list; what
 * each call may do is asked by the session (`handlerFor`), whatever this offers. Every answer is a conversation of its own.
 */
import { type ChatEvent, createModel, hostTool, type ModelAccess, runTool, SessionLink, toolsFor } from "@zhinu/agent";
import type { ChatConfig, Prefs, SessionClient } from "@zhinu/core";
import { ROOM_TOOL_USE } from "@zhinu/core/room-tools-allowed";
import { MEMBER_LIMITS, Told } from "@zhinu/rooms-core";

/** Its person's settings that the tools there go by. The others are nobody's business in a room. */
export const roomPrefs = ({ agentEdits, symbolStyle, page }: Prefs): Prefs => ({ ...(agentEdits ? { agentEdits } : {}), ...(symbolStyle ? { symbolStyle } : {}), ...(page ? { page } : {}) });

export async function answerWithTools(o: { config: ChatConfig; access: ModelAccess; connect: () => Promise<SessionClient>; system: string; text: string; tokens: number; signal: AbortSignal }): Promise<{ text: string; model: string; cut?: boolean }> {
  const link = new SessionLink(o.connect, { programs: false });
  try {
    const on = await link.call("features.list", {}), host = await link.call("addons.tools", {}), extra = host.tools.map(hostTool);
    const tools = [...toolsFor(new Set(on.on)), ...extra].filter((t) => ROOM_TOOL_USE.has(t.name)), offered = new Set(tools.map((t) => t.name));
    // What it says between its tools is for nobody: the answer is what comes after the last one.
    let said = "", cut = "", used = false;
    const emit = (e: ChatEvent) => {
      if (e.type === "text") said += e.text;
      else if (e.type === "tool_call") (said = ""), (used = true);
      else if (e.type === "info" && e.short) cut = e.text;
    };
    await createModel(o.config, undefined, o.access).send(o.text, {
      system: o.system, tools, emit, signal: o.signal, maxSteps: MEMBER_LIMITS.toolSteps, tokens: o.tokens,
      runTool: (name, args) => (offered.has(name) ? runTool(name, args, link, extra) : Promise.resolve({ text: `Error: ${name} isn't among the tools for an answer in a room`, isError: true })),
    });
    const text = said.trim() || (used ? "I stopped before I was done. What I changed by then is there: look at it before you ask again." : "");
    if (!text && cut) throw new Told(cut);
    return { text, model: o.config.model, ...(cut && said.trim() ? { cut: true } : {}) };
  } finally {
    link.close();
  }
}
