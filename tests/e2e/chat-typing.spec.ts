/**
 * Typing in the chat must stay cheap: a keystroke re-renders only the message
 * box, never the transcript (every answer is Markdown + KaTeX; re-parsing them
 * all per key made typing lag by up to ~0.8 s on a slow CPU) or the other
 * windows. Counted with React's devtools hook, which React calls after every
 * commit; a subtree React reused (same child fiber) wasn't rendered.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { holds } from "./ask.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

declare global {
  interface Window {
    __renders: Record<string, number>;
    __counting: boolean;
  }
}

test("typing in the chat re-renders only the message box", async ({ page }) => {
  await page.addInitScript(() => {
    type Fiber = { type: unknown; alternate: Fiber | null; child: Fiber | null; sibling: Fiber | null; flags: number };
    window.__renders = {};
    window.__counting = false;
    let id = 0;
    (window as unknown as { __REACT_DEVTOOLS_GLOBAL_HOOK__: unknown }).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      renderers: new Map(),
      inject() {
        return ++id;
      },
      onCommitFiberRoot(_id: number, root: { current: Fiber }) {
        if (!window.__counting) return;
        const walk = (f: Fiber | null) => {
          for (; f; f = f.sibling) {
            // PerformedWork (1): this function component ran in this commit.
            if (typeof f.type === "function" && f.alternate && f.flags & 1) {
              const t = f.type as { displayName?: string; name?: string };
              const n = t.displayName || t.name || "(anonymous)";
              window.__renders[n] = (window.__renders[n] ?? 0) + 1;
            }
            if (!(f.alternate && f.child === f.alternate.child)) walk(f.child);
          }
        };
        walk(root.current.child);
      },
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      checkDCE() {},
    };
  });
  // Its own empty design: "/" opens the server's current design, which in a full run is the last spec's, with
  // that spec's chat (chat-queue's), so the welcome only showed for a moment before that chat came; a full run
  // under load missed it.
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `chat-typing-${Date.now().toString(36)}` });
  c.close();
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(".chat-welcome")).toBeVisible();
  const box = page.getByLabel("Message");
  await box.click();
  // Let start-up settle (the design, chat history and model status arrive after the first paint).
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await expect(page.locator(".chat-model")).not.toHaveText("…");
  await page.waitForTimeout(1500);
  // The first letter makes it a note, which the line over the box says (Q0450); from then on nothing but the box changes.
  await box.pressSequentially("i");
  await expect(page.getByRole("note", { name: "Who answers" })).toContainText("A note to yourself");
  await page.evaluate(() => {
    window.__renders = {};
    window.__counting = true;
  });
  await box.pressSequentially("s the 10k right here?", { delay: 20 });
  await expect(box).toHaveValue(holds("is the 10k right here?"));
  const renders = await page.evaluate(() => window.__renders);
  expect(Object.keys(renders), JSON.stringify(renders)).toEqual(["ChatInput"]);
});
