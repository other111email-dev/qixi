/**
 * Settings on the one Qixi server (Zhinü D0295, Niulang D0048): both tools' add-ons in one list each, own first,
 * the other tool's beside them, from the one _kb/features.json; turning Niulang's zhinu-link off in Zhinü's
 * Settings shows it off in Niulang's. Leaves the add-ons as it found them.
 */
import { type Actor, connectSession } from "@zhinu/core";
import { expect, test } from "@playwright/test";

const PORT = process.env.QIXI_E2E_PORT ?? "5208";
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

test("Zhinü's Settings lists Niulang's add-ons too; a change shows in Niulang's Settings", async ({ page, context }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const start = await c.call("features.list", {});
  try {
    await page.goto("/");
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const z = page.getByLabel("Zhinü settings", { exact: true });
    await expect(z.getByRole("region", { name: "Zhinü's add-ons" })).toBeVisible();
    const theirs = z.getByRole("region", { name: "Niulang's add-ons" });
    const link = theirs.getByRole("button", { name: /^Board in enclosure \(Zhinü link\): (on|off)$/ });
    await expect(link).toHaveAttribute("aria-pressed", "true");
    await link.click();
    await expect(link).toHaveAttribute("aria-pressed", "false");

    const n = await context.newPage();
    await n.goto("/niulang/");
    await n.getByRole("button", { name: "Settings", exact: true }).click();
    const mine = n.getByLabel("Niulang settings", { exact: true }).getByRole("region", { name: "Niulang's add-ons" });
    const there = mine.getByRole("button", { name: /^Board in enclosure \(Zhinü link\): (on|off)$/ });
    await expect(there).toHaveAttribute("aria-pressed", "false");
    await there.click();
    await expect(link).toHaveAttribute("aria-pressed", "true");
  } finally {
    if (start.all) await c.call("features.set", { id: "all", on: true }).catch(() => undefined);
    else for (const id of start.on) await c.call("features.set", { id, on: true }).catch(() => undefined);
    c.close();
  }
});
