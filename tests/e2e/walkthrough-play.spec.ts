/**
 * A walkthrough the chat makes starts by itself (batch 4 item 2, D0193): create_walkthrough plays it in the
 * person's window, only that one (not their other window on the same design); Esc stops it; play_walkthrough
 * replays it from a step.
 */
import { byCell } from "./cell-id.ts";
import { expect, test } from "@playwright/test";
import { TOOLS, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const agent: Actor = { kind: "agent", id: "e2e-walk", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const DESIGN = "fixture/rc_filter";

const run = (name: string, args: unknown, c: SessionClient) => {
  const t = TOOLS.find((x) => x.name === name)!;
  const ctx: ToolContext = { call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project };
  return t.run(t.input.parse(args) as never, ctx);
};

test("a walkthrough an agent makes plays in the person's window used last, not the other; Esc stops it", async ({ page, context }) => {
  const open = async (p: typeof page) => {
    await p.goto(`/?design=${DESIGN}`);
    await expect(p.locator(".conn-live")).toBeVisible();
    await expect(p.locator(`.app${byCell("data-design", DESIGN)}`)).toBeVisible({ timeout: 15_000 });
    await p.locator("canvas.viewer").click({ position: { x: 5, y: 5 } }); // used: the schematic is in front
  };
  const other = await context.newPage();
  await open(other);
  await open(page); // Ben's window used last
  // An agent on the design with no window to follow (an MCP agent): it plays in the person's latest window.
  const ai = await connectSession(RPC, agent, WebSocket as never, 5000, undefined, { design: DESIGN });
  try {
    const said = await run("create_walkthrough", { title: "E2E filter tour", steps: [{ target: "R1", text: "The resistor sets the corner" }, { target: "C1", text: "The capacitor to ground" }] }, ai);
    expect(said).toContain("playing in the person's window");
    const card = page.getByRole("dialog", { name: "Walkthrough" });
    await expect(card).toBeVisible();
    await expect(card).toContainText("E2E filter tour");
    await expect(card).toContainText("Step 1 of 2");
    await expect(other.getByRole("dialog", { name: "Walkthrough" })).toHaveCount(0); // not every window

    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);

    // Replayed from step 2.
    expect(await run("play_walkthrough", { walkthrough: "E2E filter tour", step: 2 }, ai)).toContain("playing");
    await expect(card).toContainText("Step 2 of 2");
    await expect(card).toContainText("The capacitor to ground");
    await page.getByRole("button", { name: "Close walkthrough" }).click();
    await expect(card).toHaveCount(0);
    await expect(other.getByRole("dialog", { name: "Walkthrough" })).toHaveCount(0);
  } finally {
    const walks = Object.values((await ai.call("state.get", {}))!.project.walkthroughs).filter((w) => w.title === "E2E filter tour");
    if (walks.length) await ai.call("dispatch", { commands: walks.map((w) => ({ type: "walkthrough.remove", args: { uuid: w.uuid } })) as never });
    ai.close();
    await other.close();
  }
});
