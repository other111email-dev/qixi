/**
 * Chats a spec makes are removed after each of its tests (batch 37 s3). Every spec on a Playwright worker shares that
 * worker's server and knowledge base, and every chat is in one list (Qixi Q0019). A window that names no cell opens
 * the cell opened last in the session (`hello.recentDesignId`) and shows the chat last used on it (D0447), as a
 * reload should. So a chat left by one spec showed up in the next spec on the same worker that opened `/`
 * (`copy-text` after `chat-queue`: no welcome, chat-queue's question instead; batch 36's core-only flake).
 *
 * Call `removeNewChats()` at the top of any spec that sends a message to a model (`chat.send`, the chat window with a
 * model set, Claude Code's stand-in). Before each test it notes the person's chats; after it, it closes the page (so
 * no answer is still being written) and deletes every chat that wasn't there before, checking again until none is
 * left, since an answer that lands after a delete would save its chat anew.
 */
import { test } from "@playwright/test";
import { type Actor, CHAT_LIST_VERSION, connectSession } from "@zhinu/core";

const RPC = () => `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const BEN: Actor = { kind: "human", id: "Ben" };

/** The ids of `who`'s chats on this worker's server. */
export async function chatIds(who: Actor = BEN): Promise<string[]> {
  const c = await connectSession(RPC(), who, WebSocket as never);
  try {
    return (await c.call("chat.list", { chatIndex: CHAT_LIST_VERSION })).chats.map((x) => x.id);
  } finally {
    c.close();
  }
}

/** Removes, after each test of the calling spec, the chats `who` gained during it (see the top of this file). */
export function removeNewChats(who: Actor = BEN): void {
  let before = new Set<string>();
  test.beforeEach(async () => {
    before = new Set(await chatIds(who));
  });
  test.afterEach(async ({ page }) => {
    // Popped-out windows and the page: an open window may still be answering into its chat.
    for (const p of page.context().pages()) await p.close().catch(() => undefined);
    const c = await connectSession(RPC(), who, WebSocket as never);
    try {
      for (let round = 0; round < 5; round++) {
        const left = (await c.call("chat.list", { chatIndex: CHAT_LIST_VERSION })).chats.map((x) => x.id).filter((id) => !before.has(id));
        if (!left.length) return;
        for (const id of left) await c.call("chat.delete", { id }).catch(() => undefined);
        await new Promise((r) => setTimeout(r, 300));
      }
    } finally {
      c.close();
    }
  });
}
