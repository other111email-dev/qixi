/**
 * Notes about deleted things (D0083): an agent's electrical-check note points
 * at the pin it is about, so it goes when the part goes; it starts as a small
 * ⚠ marker (many don't pile up as cards); a right-click on empty space on the
 * schematic counts such notes and clears them in one go (D0171: the Agents
 * window that listed them is gone).
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-stale", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

test("an agent's note about a deleted part disappears with it and can be cleared", async ({ page }) => {
  const me = await connectSession(RPC, ben, WebSocket as never);
  await me.call("cell.open", { id: "fixture/rc_filter" });
  // Start clean: other specs on this shared design leave notes and probes behind.
  await me.call("dispatch", { commands: { type: "overlay.clear", args: { mine: false } } });
  const ai = await connectSession(RPC, agent, WebSocket as never);
  const sym = Object.values((await me.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.fields.Reference === "R1")!;
  await ai.call("dispatch", {
    commands: [
      { type: "overlay.add", args: { kind: "comment", text: "Pin not connected (R1.1)", color: "attention", anchor: { type: "pin", id: sym.uuid, pin: "1" }, group: "erc" } },
      { type: "overlay.add", args: { kind: "comment", text: "Keep this one", anchor: { type: "symbol", id: sym.uuid } } },
    ],
  });

  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  // The check note is a small ⚠ marker; the ordinary note is a card.
  await expect(page.locator('.note-min[title*="Pin not connected (R1.1)"]')).toBeVisible();
  await expect(page.locator(".note", { hasText: "Keep this one" })).toBeVisible();

  // Ben deletes R1: both notes about it are no longer drawn.
  await me.call("dispatch", { commands: { type: "object.delete", args: { uuid: sym.uuid } } });
  await expect(page.locator('.note-min[title*="Pin not connected (R1.1)"]')).toHaveCount(0);
  await expect(page.locator(".note", { hasText: "Keep this one" })).toHaveCount(0);

  // Right-click on empty space: counts them and clears them.
  await page.locator("canvas.viewer").click({ button: "right", position: { x: 5, y: 5 } });
  await page.getByRole("menuitem", { name: "Clear 2 about deleted things" }).click();
  await expect.poll(async () => Object.keys((await me.call("state.get", {}))!.project.overlays).length).toBe(0);

  // Put R1 back for the other tests.
  await me.call("undo", {});
  await expect.poll(async () => Object.values((await me.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).some((s) => s.uuid === sym.uuid)).toBe(true);
  ai.close();
  me.close();
});
