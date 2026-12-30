/**
 * Niulang's Settings (batch 12 item 13, Niulang D0047, D0048): the shared window with the sections that
 * apply; Niulang's add-ons all on (the server runs as from a source checkout, ZHINU_FEATURES=all), one turned
 * off and on again through the workspace's one _kb/features.json; Zhinü's add-ons beside them (the same
 * server); the planned ones listed with nothing to turn on; the key strip switch and Niulang's keys; an agent's
 * open_tab "settings" opens it. Leaves the add-ons as it found them.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-agent", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const light = (page: Page) => page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));

test("Niulang Settings: add-ons all on, one off and on again; sections, search, keys; open_tab opens it", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const start = await c.call("features.list", {});
  try {
    await light(page);
    await page.goto("/");
    await expect(page.locator(".bar .brand").first()).toContainText("Niulang");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const panel = page.getByLabel("Niulang settings", { exact: true });
    await expect(panel.getByRole("tab")).toHaveText([/^Add-ons/, /^Agents ask/, "Chat and models", "Agents", "Hotkeys", "Display", "Companion", "Knowledge base", "Your account", "People and devices", "Session map", "Usage", "About"]);

    // Niulang's add-ons first, all on; Zhinü's beside them; the planned ones named, nothing to turn on.
    const mine = panel.getByRole("region", { name: "Niulang's add-ons" });
    const link = mine.getByRole("button", { name: /^Board in enclosure \(Zhinü link\): (on|off)$/ });
    await expect(mine.getByRole("button", { name: "Niulang (mechanical): on" })).toBeVisible();
    await expect(link).toHaveAttribute("aria-pressed", "true");
    await expect(mine.getByLabel("Planned add-ons")).toContainText("mesh");
    await expect(panel.getByRole("region", { name: "Zhinü's add-ons" }).getByRole("button", { name: /^Companion: on$/ })).toBeVisible();
    // Niulang can be turned off while one of its own add-ons is on: that one goes off with it (modules.test.ts).
    await expect(mine.getByRole("button", { name: "Niulang (mechanical): on" })).toBeEnabled();

    // Off: the fit check goes (its tool too); on again: back.
    await link.click();
    await expect(link).toHaveAttribute("aria-pressed", "false");
    await expect(c.call("niulang.fit.check" as never, { assembly: "ecc83-in-enclosure" } as never)).rejects.toThrow(/Board in enclosure \(Zhinü link\) add-on, which is off/);
    expect((await c.call("features.list", {})).on).toContain("niulang");
    await link.click();
    await expect(link).toHaveAttribute("aria-pressed", "true");
    expect((await c.call("niulang.fit.check" as never, { assembly: "ecc83-in-enclosure" } as never)) as unknown).toBeTruthy();

    // Search, and Hotkeys: the key strip (this browser) and Niulang's keys (the person's prefs).
    await panel.getByRole("searchbox", { name: "Search settings" }).fill("strip");
    await expect(panel.getByRole("tab")).toHaveText(["Hotkeys"]);
    await panel.getByRole("searchbox", { name: "Search settings" }).fill("");
    await panel.getByRole("tab", { name: "Hotkeys" }).click();
    await expect(panel.getByRole("switch", { name: "Show the key strip" })).toBeVisible();
    await expect(panel.locator('tr[data-action="fit"]')).toBeVisible();
    await panel.getByRole("tab", { name: "Knowledge base" }).click();
    await expect(panel.locator('[data-setting="kb-path"] code')).toContainText("ecc83-kb");

    // An agent opens it at a section.
    await panel.getByRole("tab", { name: /^Add-ons/ }).click();
    const bot = await connectSession(RPC, agent, WebSocket as never);
    await bot.call("view.openTab", { tab: "settings", section: "companion" });
    await expect(panel.getByRole("tabpanel", { name: "Companion" })).toBeVisible();
    bot.close();
  } finally {
    if (start.all) await c.call("features.set", { id: "all", on: true }).catch(() => undefined);
    else for (const id of start.on) await c.call("features.set", { id, on: true }).catch(() => undefined);
    c.close();
  }
});
