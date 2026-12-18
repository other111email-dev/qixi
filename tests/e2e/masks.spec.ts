/**
 * Masks in Zhinü's library view (batch 18 item 4, D0389): with the small JLC list fixture imported and "JLC assembly
 * · basic only" on for the design, generic › Resistors › R shows the Masks chips and the 0603 values the list has,
 * extended ones (49.9k) struck through with "extended: setup fee" on hover; picking 49.9k says on the card that it is
 * masked and why, Place still works (it says so on hover), and /check all lists the placed part as masked. No network,
 * no keys. Masks and the JLC list are put back after (the e2e workspace is shared).
 * Written in the daytime of batch 18, run at the merge.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const REPO = join(import.meta.dirname, "../..");
const JLC = readFileSync(join(REPO, "fixtures/parts/jlc-small.csv"), "utf8");
const symbols = async (c: SessionClient) => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols);

async function say(page: Page, text: string) {
  const box = page.locator(".chat").getByLabel("Message");
  await box.fill(text);
  await box.press("Enter");
}
const lastReply = (page: Page) => page.locator(".chat .msg.msg-ai:not(.chat-welcome)").last();

test("masks: generic R under JLC basic only greys extended values; placing one works and /check flags it", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const hadList = (await c.call("parts.jlcList.status", {})).imported;
  try {
    const made = await c.call("cell.create", { name: "masks-e2e" });
    if (!hadList) await c.call("parts.jlcList.import", { name: "jlc-small.csv", text: JLC });
    await c.call("masks.none", {});
    await c.call("masks.set", { id: "jlc-basic", on: true });

    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view");
    const col = (name: string) => lib.getByLabel(name, { exact: true });
    await col("Library").locator('[data-library="generic"]').click();
    await col("Category").locator('[data-kind="resistor"]').click();
    await col("Cell").locator('[data-cell="R"]').click();
    const inputs = lib.getByLabel("Inputs", { exact: true });

    // The Masks row: JLC basic on, several chips, none.
    const row = inputs.getByRole("group", { name: "Masks on" });
    await expect(row.locator('[data-mask="jlc-basic"]')).toHaveAttribute("aria-pressed", "true");
    await expect(row.locator('[data-mask="drawer"]')).toHaveAttribute("aria-pressed", "false");
    await expect(row.locator('[data-mask="none"]')).toBeVisible();
    await expect(inputs.getByLabel("Mask data")).toContainText("JLC parts list");

    // 0603 values in the data: 10k clear, 49.9k (extended) struck through with its reason.
    await inputs.getByRole("group", { name: "Package" }).getByRole("button", { name: "0603", exact: true }).click();
    const known = inputs.getByRole("group", { name: "Values in your data" });
    await expect(known.getByRole("button", { name: "10k", exact: true })).toHaveAttribute("data-masked", "0");
    const ext = known.getByRole("button", { name: "49.9k", exact: true });
    await expect(ext).toHaveAttribute("data-masked", "1");
    await expect(ext).toHaveClass(/masked/);
    await expect(ext).toHaveAttribute("title", "masked: extended: setup fee (JLC assembly · basic only)");

    // Still pickable: the card says it's masked and why; Place still works.
    await ext.click();
    await expect(inputs.getByLabel("Resistance")).toHaveValue("49.9k");
    const card = lib.getByLabel("Part info");
    await expect(card.getByLabel("Masks for this point")).toContainText("Masked: extended: setup fee (JLC assembly · basic only). You can still place it");
    const place = lib.getByRole("button", { name: "Place with these inputs", exact: true });
    await expect(place).toBeEnabled();
    await expect(place).toHaveAttribute("data-masked", "1");
    await expect(place).toHaveAttribute("title", /^Masked: extended: setup fee/);
    if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-masks.png") });
    await place.click();
    const box = (await page.locator("canvas.viewer").first().boundingBox())!;
    const spot = { x: box.x + Math.min(200, box.width / 2), y: box.y + Math.min(160, box.height / 2) };
    await page.mouse.move(spot.x, spot.y);
    await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    await page.mouse.click(spot.x, spot.y);
    await expect.poll(async () => (await symbols(c)).filter((s) => s.fields["Value"] === "49.9k").length).toBe(1);
    const r = (await symbols(c)).find((s) => s.fields["Value"] === "49.9k")!.fields["Reference"]!;

    // The release check lists it as masked, with the reason.
    await page.keyboard.press("Escape");
    await say(page, "/check all");
    await expect(lastReply(page)).toContainText(`${r} 49.9k (generic:R 0603) is on a masked point: extended: setup fee (JLC assembly · basic only)`);
  } finally {
    await c.call("masks.none", {}).catch(() => undefined);
    if (!hadList) await c.call("parts.jlcList.clear", {}).catch(() => undefined);
    c.close();
  }
});
