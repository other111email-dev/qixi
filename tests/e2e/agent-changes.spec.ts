/**
 * Agent changes in Zhinü (D0380; batch 17 item 18): the chat's chip and Settings → Chat and models are one setting.
 * Auto: an agent's edit is kept with no proposal waiting; Manual: it waits as a proposal.
 * The e2e server starts in Manual mode (ZHINU_AGENT_EDITS=propose); the spec puts it back at the end.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const agent: Actor = { kind: "agent", id: "e2e-auto", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

test("the chat's Agent changes chip and Settings: Auto keeps an agent's edit, Manual makes it a proposal", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const chip = page.getByRole("button", { name: "Design changes" });
  await expect(chip).toHaveText(/Propose/);
  // The mode menu (batch 22 N): each choice with its line under it; choosing Auto applies the setting.
  await chip.click();
  const menu = page.getByRole("menu", { name: "Design changes" });
  await expect(menu.getByRole("menuitemradio", { name: /Auto/ })).toContainText("kept as made, labelled AI and unverified");
  await expect(menu.getByRole("menuitemradio", { name: /Propose/ })).toContainText("The agent proposes, you accept");
  await menu.getByRole("menuitemradio", { name: /Auto/ }).click();
  await expect(chip).toHaveText(/Auto/);

  const bot = await connectSession(RPC, agent, WebSocket as never);
  try {
    await bot.call("cell.open", { id: "fixture/rc_filter" });
    const r1 = ((await bot.call("query.resolve", { target: "R1" })).anchors[0] as { id: string }).id;
    const pending = async () => Object.values((await bot.call("state.get", {}))!.project.proposals).flatMap((p) => p.changes).filter((c) => c.decision.status === "pending").length;
    await bot.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r1, name: "Value", value: "4k7" } } });
    expect(await pending()).toBe(0);

    // The same setting in Settings → Agents (Qixi Q0015: "Design changes").
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const panel = page.getByLabel("Zhinü settings", { exact: true });
    await panel.getByRole("tab", { name: /^Agents$/ }).click();
    const select = panel.getByRole("combobox", { name: "Design changes" });
    await expect(select).toHaveValue("direct");
    await select.selectOption("propose");
    await expect(chip).toHaveText(/Propose/);
    await bot.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r1, name: "Value", value: "10k" } } });
    await expect.poll(pending).toBe(1);
    await bot.call("undo", {}).catch(() => undefined);
  } finally {
    bot.close();
  }
});
