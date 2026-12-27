/**
 * /play right after an agent made a walkthrough plays it, also when the server's messages reach the page late (batch 51
 * item 4; red once on GitHub as "the companion doesn't go to the step"): the command asked the server something, then
 * looked in the cell as it was before it asked, and said "This cell has no walkthroughs yet".
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5416 npx playwright test b51-c-play-new-walkthrough.spec.ts
 */
import { type Actor, connectSession } from "@zhinu/core";
import { expect, test } from "@playwright/test";
import { lineOf } from "./cut-line.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const agent: Actor = { kind: "agent", id: "e2e-play", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

test("/play finds a walkthrough whose news is still on its way to the page", async ({ page }) => {
  const line = await lineOf(page);
  await page.goto(`/?design=${encodeURIComponent("fixture/rc_filter")}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 15_000 });
  const ai = await connectSession(RPC, agent, WebSocket as never);
  const p = (await ai.call("state.get", {}))!.project;
  const id = Object.values(p.sheets).flatMap((d) => d.symbols).find((x) => x.fields.Reference === "R1")!.uuid;
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("/play Late tour");
  line.slow(1500);
  await ai.call("dispatch", { commands: { type: "walkthrough.create", args: { title: "Late tour", steps: [{ anchor: { type: "symbol", id }, text: "The resistor", highlight: [] }] } } });
  await box.press("Enter");
  await expect(page.getByRole("dialog", { name: "Walkthrough" })).toContainText("The resistor", { timeout: 15_000 });
  await expect(page.locator(".chat-list")).not.toContainText("no walkthroughs yet");
  ai.close();
});
