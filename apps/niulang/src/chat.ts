/**
 * Niulang's chat (batch 9 item 7, Niulang D0018): the shared chat (@qixi/workbench) over the session's chat
 * methods, with the Niulang add-on's tools on the agent's side (the session gives them, Niulang D0017), and
 * slash commands that answer with no model (hard rule 1): `/fit`, `/across`, `/items`, `/check`. The commands
 * run the same tool code as the agent (`NIULANG_TOOLS`), so a person with no model gets the same words.
 */
import { type ChatHost, type ChatRoomsHost, createChatStore, drawToChat, type SafetyClient, type SlashCommand } from "@qixi/workbench";
import type { NiulangCall } from "@niulang/kb/tools";
import { CHAT_LIST_VERSION } from "@zhinu/core";
import type { AiChoice, ChatAgentState, ChatAttachment, ChatEvent, ChatExchange, ChatList, ChatStatus, ChatSummary, ClaudeCodeMode, PermissionAnswer, ToProgram } from "@zhinu/core";

/** The conversation, outside the panel (closing the chat keeps it). */
export const chatStore = createChatStore();

/** Draw's "Show the chat": the ink waits for the next message and the chat comes up. */
export const niulangChatInk: Pick<ChatHost, "attachInk"> = {
  attachInk(list: ChatAttachment[]) {
    chatStore.attachInk(list);
    window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "chat" }));
  },
};

/** The same from Draw's own buttons: into the shared room that is open, if one is (Qixi Q0575). */
export const niulangDrawInk = drawToChat(chatStore, niulangChatInk, () => window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "chat" })));

/** The agent's tools load with the first command that needs one: 140 KB that no first screen uses (batch 46). */
const tool = async (name: string) => {
  const { NIULANG_TOOLS } = await import("@niulang/kb/tools");
  const t = NIULANG_TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`No Niulang tool ${name}`);
  return t;
};

/** What the commands need from the app: the session's calls and which assembly is open. */
export interface CommandContext {
  call: NiulangCall;
  /** `kb.check` of the session. */
  kbCheck(): Promise<string>;
  /** The assembly open in the app, if one is. */
  openAssembly(): string | undefined;
  /** Open an item in the app (after /fit of another assembly). */
  open?(item: string): void;
}

/** Which assembly a command means: the one named, else the open one, else the only one. */
async function assemblyFor(c: CommandContext, named: string | undefined): Promise<{ assembly: string; rest: string } | { error: string }> {
  const items = await c.call("items.list", {});
  const asms = items.filter((i) => i.cellKind === "assembly");
  const words = (named ?? "").trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.toLowerCase();
  const hit = first ? asms.find((a) => a.id.toLowerCase() === first) : undefined;
  if (hit) return { assembly: hit.id, rest: words.slice(1).join(" ") };
  const open = c.openAssembly();
  if (open) return { assembly: open, rest: words.join(" ") };
  if (asms.length === 1) return { assembly: asms[0]!.id, rest: words.join(" ") };
  return { error: `Which assembly? Open one, or name it: ${asms.map((a) => `\`${a.id}\``).join(", ") || "there are none"}.` };
}

const fence = (t: string) => "```\n" + t + "\n```";

export function niulangCommands(c: CommandContext): SlashCommand[] {
  return [
    {
      name: "fit",
      help: "[assembly]: does the board fit its enclosure? (the open assembly, or the one named)",
      async run(args) {
        const a = await assemblyFor(c, args);
        if ("error" in a) return a;
        return { text: fence(await (await tool("niulang_fit")).run({ assembly: a.assembly }, c.call)) };
      },
    },
    {
      name: "across",
      help: "[assembly] <subject>: what's on the other side of a hole (P5), a ref (Standoff 2) or an interface",
      async run(args) {
        const a = await assemblyFor(c, args);
        if ("error" in a) return a;
        if (!a.rest) return { error: "Across what? For example `/across P5` or `/across Standoff 2`." };
        return { text: await (await tool("niulang_across")).run({ assembly: a.assembly, subject: a.rest }, c.call) };
      },
    },
    {
      name: "items",
      help: "the cells in the knowledge base: parts, assemblies, boards",
      async run() {
        return { text: fence(await (await tool("niulang_cells")).run({}, c.call)) };
      },
    },
    {
      name: "check",
      help: "the knowledge base's health: links, mentions, ownership",
      async run() {
        return { text: fence(await c.kbCheck()) };
      },
    },
  ];
}

/** What the host needs of a session client (any `SessionClient` with Zhinü's chat methods). */
export interface ChatClient {
  call(method: "chat.send", params: { text: string; attachments?: ChatAttachment[]; ask?: string; ai?: AiChoice; called?: string; next?: { ai: AiChoice; called: string }[]; programs?: { id: string; called: string }[] }): Promise<null>;
  call(method: "chat.note", params: { text: string; attachments?: ChatAttachment[]; ask?: string; program?: { id: string; called: string }; programs?: { id: string; called: string }[] }): Promise<ChatExchange & { beside?: ToProgram[] }>;
  call(method: "rooms.own.back", params: { call: string }): Promise<null>;
  call(method: "chat.history", params: { ask?: string }): Promise<ChatExchange[]>;
  call(method: "chat.now", params: { ask?: string; have?: string }): Promise<{ arrived?: boolean; goesOnMs?: number }>;
  call(method: "chat.list", params: { query?: string; chatIndex?: number }): Promise<ChatList>;
  call(method: "chat.open", params: { id: string }): Promise<ChatExchange[]>;
  call(method: "chat.rename", params: { id?: string; title: string }): Promise<ChatSummary>;
  call(method: "chat.delete", params: { id: string }): Promise<null>;
  call(method: "chat.reset", params: Record<string, never>): Promise<null>;
  call(method: "chat.permission", params: { id: string; answer: PermissionAnswer }): Promise<null>;
  call(method: "chat.agent", params: { mode?: ClaudeCodeMode }): Promise<ChatAgentState>;
  on(event: "chat", fn: (e: ChatEvent) => void): () => void;
}

/** Whether a chat model is set up, from `chat.status` (as Zhinü decides it). */
export function chatReady(s: ChatStatus | undefined): { model?: string; ready: boolean } {
  const cfg = s?.config;
  return { ...(cfg?.model ? { model: cfg.model } : {}), ready: !!cfg && (!!cfg.model || cfg.provider !== "openai-compatible") };
}

/** The session's chat as a ChatHost; status and commands are read when used (the app's latest). */
export function niulangChatHost(client: ChatClient, live: { current: { commands: SlashCommand[]; status: ChatStatus | undefined; settled?: () => Promise<unknown> } }, rooms?: ChatRoomsHost, safety?: SafetyClient): ChatHost {
  return {
    connection: client,
    ...(safety ? { safety } : {}),
    status: () => chatReady(live.current.status),
    send: (text, attachments, focus, ask, to) => client.call("chat.send", { text, ...(attachments.length ? { attachments } : {}), ...(focus ? { focus } : {}), ...(ask ? { ask } : {}), ...to }).then(() => undefined),
    note: (text, attachments, focus, ask, programs) => client.call("chat.note", { text, ...(attachments.length ? { attachments } : {}), ...(focus ? { focus } : {}), ...(ask ? { ask } : {}), ...(programs?.[0] ? { program: programs[0] } : {}), ...(programs?.[1] ? { programs: programs.slice(1) } : {}) }),
    takeBack: (call) => client.call("rooms.own.back", { call }).then(() => undefined),
    onEvent: (fn) => client.on("chat", fn),
    // After the session has been told what is open (state.tsx viewSettled): the chat is the open item's. A microtask
    // first: the chat's effect runs before the state's (child before parent), so its view.set isn't sent yet.
    history: async (ask) => {
      await null;
      await live.current.settled?.();
      return client.call("chat.history", ask ? { ask } : {});
    },
    now: (ask, have) => client.call("chat.now", { ...(ask ? { ask } : {}), ...(have ? { have } : {}) }),
    // Past chats (D0315): the ☰ list in the shared chat.
    chats: {
      // Chat index v4 (Qixi Q0019): one list, chats by id; `chatIndex` says this client reads it.
      list: (query) => client.call("chat.list", { chatIndex: CHAT_LIST_VERSION, ...(query ? { query } : {}) }),
      open: (id) => client.call("chat.open", { id }),
      rename: (id, title) => client.call("chat.rename", { id, title }),
      remove: (id) => client.call("chat.delete", { id }),
      reset: () => client.call("chat.reset", {}),
    },
    get slashCommands() {
      return live.current.commands;
    },
    attachInk: niulangChatInk.attachInk,
    // Shared rooms (Qixi Q0122), while the add-on is on.
    ...(rooms ? { rooms } : {}),
    // Claude Code's cards and mode (Qixi Q0015), the same as Zhinü's.
    agent: {
      answer: (id, answer) => client.call("chat.permission", { id, answer }).then(() => undefined),
      state: (mode) => client.call("chat.agent", mode ? { mode } : {}),
    },
  };
}
