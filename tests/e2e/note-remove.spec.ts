/**
 * A person removes an AI note (batch 3 item 1, D0170): × on the card, right-click → Remove, or Delete
 * on a card that has focus; Ctrl+Z brings it back; the other marks stay. Right-click on empty space
 * has what the Agents window had (D0171): play a walkthrough, minimise or show all notes, clear.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-notes", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

test("× / Remove / Delete removes one AI note, Ctrl+Z brings it back, the others stay", async ({ page }) => {
  const me = await connectSession(RPC, ben, WebSocket as never);
  await me.call("cell.open", { id: "fixture/rc_filter" });
  // Start clean: other specs on this shared design leave notes and probes behind.
  await me.call("dispatch", { commands: { type: "overlay.clear", args: { mine: false } } });
  const ai = await connectSession(RPC, agent, WebSocket as never);
  const syms = Object.values((await me.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols);
  const r1 = syms.find((s) => s.fields.Reference === "R1")!;
  const c1 = syms.find((s) => s.fields.Reference === "C1")!;
  const made = await ai.call("dispatch", {
    commands: [
      { type: "overlay.add", args: { kind: "callout", text: "Fuel sender → gauge", anchor: { type: "symbol", id: r1.uuid }, group: "note:R1" } },
      { type: "overlay.add", args: { kind: "callout", text: "Second note", anchor: { type: "symbol", id: c1.uuid } } },
      { type: "overlay.add", args: { kind: "highlight", color: "warn", anchor: { type: "symbol", id: c1.uuid }, group: "keep" } },
      { type: "walkthrough.create", args: { title: "Filter tour", steps: [{ anchor: { type: "symbol", id: r1.uuid }, text: "The resistor", highlight: [] }] } },
    ],
  });
  try {
    const overlays = async () => Object.values((await me.call("state.get", {}))!.project.overlays).map((o) => o.text ?? o.kind).sort();

    await page.goto("/?design=fixture/rc_filter");
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
    const canvas = page.locator("canvas.viewer");
    await canvas.click({ position: { x: 5, y: 5 } }); // the schematic is in front
    const fuel = page.locator(".note", { hasText: "Fuel sender → gauge" });
    const second = page.locator(".note", { hasText: "Second note" });
    await expect(fuel).toBeVisible();

    // × on the card: only that note goes.
    await fuel.getByRole("button", { name: "Remove note" }).click();
    await expect(fuel).toHaveCount(0);
    await expect.poll(overlays).toEqual(["Second note", "highlight"]);
    // Ctrl+Z brings it back.
    await page.keyboard.press("Control+z");
    await expect(fuel).toBeVisible();
    await expect.poll(overlays).toEqual(["Fuel sender → gauge", "Second note", "highlight"]);

    // Right-click on the card → Remove note.
    await second.click({ button: "right", position: { x: 20, y: 30 } });
    await page.getByRole("menuitem", { name: "Remove note" }).click();
    await expect(second).toHaveCount(0);
    await expect.poll(overlays).toEqual(["Fuel sender → gauge", "highlight"]);

    // Delete on a card that has focus (clicked): removes it, and not the selected part.
    await fuel.click({ position: { x: 20, y: 30 } });
    await expect(fuel).toBeFocused();
    await page.keyboard.press("Delete");
    await expect(fuel).toHaveCount(0);
    await expect.poll(overlays).toEqual(["highlight"]);
    expect(Object.values((await me.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols)).toHaveLength(syms.length);

    // Right-click on empty space: the old Agents window's actions.
    await canvas.click({ button: "right", position: { x: 5, y: 5 } });
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Play walkthrough ▸ Filter tour" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /^Clear all notes and marks \(1\)/ })).toBeVisible();
    await menu.getByRole("menuitem", { name: "Play walkthrough ▸ Filter tour" }).click();
    await expect(page.getByRole("button", { name: "Close walkthrough" })).toBeVisible();
    await page.getByRole("button", { name: "Close walkthrough" }).click();

    // No Agents button any more (D0171).
    await expect(page.getByRole("button", { name: "Agents", exact: true })).toHaveCount(0);
  } finally {
    // Tidy up for the other tests.
    await me.call("dispatch", { commands: [{ type: "overlay.clear", args: { mine: false } }, { type: "walkthrough.remove", args: { uuid: made.created.at(-1)! } }] as never });
  }
  ai.close();
  me.close();
});
