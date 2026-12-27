/**
 * A drawing tool or colour chosen by key counts from the press (batch 51 item 4; red on GitHub as "a stroke into the
 * chat isn't kept"). Two things made it late, and a stroke begun before was lost to the tool before (P then a line: a
 * selection box; V then a click: a dot): the keys are held back a moment, as they may be a barcode scanner's
 * (unit/scanner.ts), and the page draws the choice later still, up to a third of a second on a slow computer.
 * Keys and pointer come in one go here, so nothing can be drawn in between, however fast the computer is.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5416 npx playwright test b51-c-draw-key-then-stroke.spec.ts
 */
import { type Actor, connectSession } from "@zhinu/core";
import { expect, test } from "@playwright/test";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

test("P, 3 and a line at once: a green pen line; V and a click at once: no dot; the picked line keeps its colour", async ({ page }) => {
  // A cell of its own: an example gets another id with its first stroke.
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `quick ${Date.now().toString(36)}` });
  await c.call("cell.open", { id: designId });
  const folder = (await c.call("knowledge.wiki", {})).dir;
  try {
    const ink = async () => Object.values((await c.call("state.get", {}))!.project.overlays).flatMap((o) => (o.kind === "ink" && o.ink ? o.ink.strokes : []));
    await page.goto(`/?design=${encodeURIComponent(designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 15_000 });
    const sheet = page.locator("canvas.viewer").first(), surface = page.locator(".ink-surface");
    await expect(sheet).toHaveAttribute("data-view", /scale/, { timeout: 15_000 });
    const b = (await sheet.boundingBox())!, from = { x: b.x + 60, y: b.y + b.height - 120 };
    await page.mouse.move(from.x, from.y);
    await page.keyboard.press("d");
    await page.keyboard.press("v");
    await expect(surface).toHaveAttribute("data-tool", "select");
    /** The keys, then a press, a move of `dx` and a release, then the keys `after`, all before the page can draw. */
    const atOnce = (keys: string[], dx: number, after: string[] = []) => page.evaluate(({ keys, dx, after, from }) => {
      const type = (list: string[]) => list.forEach((key) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, code: /\d/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`, bubbles: true, cancelable: true })));
      type(keys);
      const el = document.querySelector(".ink-surface")!;
      const send = (type: string, x: number, buttons: number) => el.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: "mouse", isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, clientX: x, clientY: from.y, bubbles: true, cancelable: true }));
      send("pointerdown", from.x, 1);
      if (dx) send("pointermove", from.x + dx, 1);
      send("pointerup", from.x + dx, 0);
      type(after);
    }, { keys, dx, after, from });
    await atOnce(["p", "3"], 90);
    await expect.poll(async () => (await ink()).length, { timeout: 10_000 }).toBe(1);
    expect((await ink()).at(-1)).toMatchObject({ tool: "pen", color: "green" });
    await expect(surface).toHaveAttribute("data-tool", "pen");
    await atOnce(["v"], 0);
    await expect(surface).toHaveAttribute("data-tool", "select");
    await page.waitForTimeout(500); // a dot would be on its way to the cell
    expect((await ink()).length).toBe(1);
    // That click picked the green line. P, 2 and a line at once: a blue line, and the picked one stays green.
    await expect(page.getByRole("button", { name: "Delete", exact: true })).toBeVisible();
    await atOnce(["p", "2"], 90);
    await expect.poll(async () => (await ink()).map((s) => s.color).sort(), { timeout: 10_000 }).toEqual(["blue", "green"]);
    await page.waitForTimeout(500); // a new colour of the picked one would be on its way
    expect((await ink()).map((s) => s.color).sort()).toEqual(["blue", "green"]);
    // A line clicked, then 1 at once: that line is red.
    await page.keyboard.press("v");
    await expect(surface).toHaveAttribute("data-tool", "select");
    await atOnce([], 0, ["1"]);
    await expect.poll(async () => (await ink()).map((s) => s.color).sort(), { timeout: 10_000 }).toEqual(["green", "red"]);
  } finally {
    await c.call("files.delete", { paths: [folder.split("/").slice(0, 2).join("/")], root: "kb", why: "b51-c spec cleanup", confirm: true });
    c.close();
  }
});
