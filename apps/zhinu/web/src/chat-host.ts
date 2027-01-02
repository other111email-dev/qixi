/**
 * Zhinü's side of the shared chat (@qixi/workbench, batch 9, D0227): its conversation store, the
 * `ChatHost` over the session's chat methods, and where ink from Draw's "Show the chat" lands. Kept
 * apart from ChatPanel.tsx so the ink layer reaches the chat without importing the panel (the old
 * UniversalInk ↔ ChatPanel import cycle).
 */
import { type ChatHost, type ChatRoomsHost, createChatStore, drawToChat, safetyOf, type SlashCommand } from "@qixi/workbench";
import { CHAT_LIST_VERSION, type ChatAttachment, type SessionClient } from "@zhinu/core";
import { unitStore } from "./unit/store.ts";

/** The conversation lives outside the panel, so closing and reopening the panel keeps it. */
export const chatStore = createChatStore({
  // A traveler or unit label in the photo sets the unit on the bench, as a scan does (D0070, D0119).
  onCodes: (codes) => {
    for (const c of codes) if (c.text.length <= 64 && !/^[a-z]+:\/\//i.test(c.text)) void unitStore.scan(c.text, "camera", c.symbology as never);
  },
});

/** Draw's "Show the chat" (D0107): the ink's attachments wait for the next message, and the chat comes up. */
export const zhinuChatInk: Pick<ChatHost, "attachInk"> = {
  attachInk(list: ChatAttachment[]) {
    chatStore.attachInk(list);
    window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "chat" }));
  },
};

/** The same from Draw's own buttons: into the shared room that is open, if one is (Qixi Q0575). */
export const zhinuDrawInk = drawToChat(chatStore, zhinuChatInk, () => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "chat" })));

/** The session's chat as a ChatHost; `ready`: whether a model is chosen (Model settings). */
/** The session's chat as a ChatHost; the commands and status are read when used (the panel's latest). */
export function zhinuChatHost(client: SessionClient, live: { current: { commands: SlashCommand[]; status: { model?: string; ready: boolean } } }, rooms?: Pick<ChatRoomsHost, "show" | "here">): ChatHost {
  return {
    connection: client,
    safety: safetyOf(client),
    status: () => live.current.status,
    send: (text, attachments, focus, ask, to) => client.call("chat.send", { text, ...(attachments.length ? { attachments } : {}), ...(focus ? { focus } : {}), ...(ask ? { ask } : {}), ...to }).then(() => undefined),
    note: (text, attachments, focus, ask, programs) => client.call("chat.note", { text, ...(attachments.length ? { attachments } : {}), ...(focus ? { focus } : {}), ...(ask ? { ask } : {}), ...(programs?.[0] ? { program: programs[0] } : {}), ...(programs?.[1] ? { programs: programs.slice(1) } : {}) }),
    takeBack: (call) => client.call("rooms.own.back", { call }).then(() => undefined),
    onEvent: (fn) => client.on("chat", fn),
    history: (ask) => client.call("chat.history", ask ? { ask } : {}),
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
    attachInk: zhinuChatInk.attachInk,
    // Shared rooms (Qixi Q0122), while the add-on is on.
    ...(rooms ? { rooms: { ...rooms, safety: safetyOf(client), call: (m, p) => client.call(m, p as never) as never, on: (fn) => client.on("rooms", (e) => fn(e.room)), onTasks: (fn) => client.on("tasks", fn) } satisfies ChatRoomsHost } : {}),
    // Claude Code's cards and mode (Qixi Q0015).
    agent: {
      answer: (id, answer) => client.call("chat.permission", { id, answer }).then(() => undefined),
      state: (mode) => client.call("chat.agent", mode ? { mode } : {}),
    },
  };
}
