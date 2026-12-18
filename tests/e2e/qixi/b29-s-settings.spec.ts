/**
 * Agents change browser-kept settings (batch 29 f3, Zhinü D0498): an agent asked for "dark theme" calls set_preference
 * theme "dark"; Zhinü's and Niulang's pages of the person turn dark, each with a note saying who did it; key strip too.
 * The agent here is the tool run by the test (no model): the model's part is checked by the "turn on the grid" eval.
 */
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { expect, test } from "@playwright/test";

const PORT = process.env.QIXI_E2E_PORT ?? "5208";
const RPC = `ws://localhost:${PORT}/rpc`;
const agent: Actor = { kind: "agent", id: "e2e-settings", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const ctxOf = (c: SessionClient): ToolContext => ({ call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project });

test("set_preference theme and key strip change Zhinü and Niulang, with a note saying who", async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  const n = await context.newPage();
  await n.emulateMedia({ colorScheme: "light" });
  await n.goto("/niulang/");
  await expect(n.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  const html = (p: typeof page) => p.locator("html");
  await expect(html(page)).toHaveAttribute("data-theme", "light");
  await expect(html(n)).toHaveAttribute("data-theme", "light");
  await page.screenshot({ path: "shots/batch-29/S-shots/1-before.png" });

  const bot = await connectSession(RPC, agent, WebSocket as never);
  try {
    const r = await runTool("set_preference", { theme: "dark" }, ctxOf(bot));
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/theme = dark \(sent to \d+ windows?/);
    await expect(html(page)).toHaveAttribute("data-theme", "dark");
    await expect(html(n)).toHaveAttribute("data-theme", "dark");
    await expect(page.getByText("test-model set the theme to dark.")).toBeVisible();
    await expect(n.getByText("test-model set the theme to dark.")).toBeVisible();
    await page.screenshot({ path: "shots/batch-29/S-shots/2-zhinu-dark.png" });
    await n.screenshot({ path: "shots/batch-29/S-shots/3-niulang-dark.png" });
    // Kept in the browser like the person's own pick: a reload stays dark, and Settings shows it.
    await page.reload();
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
    await expect(html(page)).toHaveAttribute("data-theme", "dark");

    // The key strip: hidden for the person, shown again.
    expect((await runTool("set_preference", { keyStrip: "hidden" }, ctxOf(bot))).isError).toBe(false);
    await expect(page.getByText("test-model set the key strip to hidden.")).toBeVisible();
    expect(await page.evaluate(() => Object.entries(localStorage).filter(([k]) => /strip/i.test(k)).map(([, v]) => v).join())).toMatch(/1|true/);
    await runTool("set_preference", { keyStrip: "shown", theme: "light" }, ctxOf(bot));
    await expect(html(page)).toHaveAttribute("data-theme", "light");
    await expect(html(n)).toHaveAttribute("data-theme", "light");
  } finally {
    bot.close();
  }
});
