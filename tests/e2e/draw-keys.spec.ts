/**
 * The draw tool's own keys in Zhinü (batch 18 item 11, Zhinü D0384), the same table as Niulang's
 * (niulang/view-keys.spec.ts): D, a stroke, U takes it back, Shift+U redoes, C clears (U brings it back), P / E switch
 * tools; the key strip says "Drawing" while drawing. Written in day mode (not run by the session).
 * Batch 23 item 5 (D0442): R redoes while drawing; after Done, R is Rotate again (written in day mode, not run by the session).
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Overlay, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const session = () => connectSession(RPC, ben, WebSocket as never);
const ink = async (c: SessionClient) => Object.values((await c.call("state.get", {}))!.project.overlays).filter((o): o is Overlay => o.kind === "ink").length;

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
}

test("Zhinü drawing keys: U undo, Shift+U redo, C clear, P / E switch tools", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const c = await session();
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  const box = (await page.locator("canvas.viewer").first().boundingBox())!;
  await page.keyboard.press("d");
  const bar = page.getByRole("toolbar", { name: "Ink" });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("button", { name: /Undo/ })).toContainText("U");
  await expect(page.locator(".key-strip").first()).toContainText("Drawing");
  await page.mouse.move(box.x + 120, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 170, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => ink(c)).toBe(1);
  await page.keyboard.press("u");
  await expect.poll(() => ink(c)).toBe(0);
  await page.keyboard.press("Shift+U");
  await expect.poll(() => ink(c)).toBe(1);
  await page.keyboard.press("e");
  await expect(bar.getByRole("button", { name: /Eraser/ })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("p");
  await expect(bar.getByRole("button", { name: /^Pen/ })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("c");
  await expect.poll(() => ink(c)).toBe(0);
  await page.keyboard.press("u");
  await expect.poll(() => ink(c)).toBe(1);
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  c.close();
});

test("Zhinü: R redoes while drawing, and after Done R still rotates (batch 23 item 5, D0442)", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const c = await session();
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  const symbols = async () => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols);
  const r1 = async () => (await symbols()).find((s) => (s.annotations[0]?.reference ?? s.fields["Reference"]) === "R1")!;
  const rot0 = (await r1()).rotation;
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  await page.keyboard.press("d");
  const bar = page.getByRole("toolbar", { name: "Ink" });
  await expect(bar).toBeVisible();
  // The Redo button shows R and its tooltip lists every key (R, Shift+U, then the app's Ctrl+Y …).
  await expect(bar.getByRole("button", { name: "Redo ink" })).toContainText("R");
  await expect(bar.getByRole("button", { name: "Redo ink" })).toHaveAttribute("title", /^Redo \(R \/ Shift\+U \/ .*Ctrl\+Y/);
  await expect(page.locator(".key-strip").first()).toContainText("Redo");
  // The look (one Qixi look): tools are chips, the picked one .chip.on; Show the chat is the primary button.
  await page.keyboard.press("p");
  await expect(bar.getByRole("button", { name: /^Pen/ })).toHaveClass(/\bchip\b.*\bon\b/);
  await expect(bar.getByRole("button", { name: /^Show the chat/ })).toHaveClass(/\bprimary\b/);
  await page.mouse.move(box.x + 120, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 170, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => ink(c)).toBe(1);
  await page.keyboard.press("u");
  await expect.poll(() => ink(c)).toBe(0);
  await page.keyboard.press("r");
  await expect.poll(() => ink(c)).toBe(1);
  // R while drawing is the draw tool's: nothing rotated.
  expect((await r1()).rotation).toBe(rot0);
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  // Outside Draw mode R is Rotate as before: pick R1 and press R.
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  const at = (await r1()).at;
  const p = { x: box.x + at.x * view.scale + view.ox, y: box.y + at.y * view.scale + view.oy };
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  await page.keyboard.press("r");
  await expect.poll(async () => (await r1()).rotation).toBe((rot0 + 90) % 360);
  expect(await ink(c)).toBe(1);
  // Leave the fixture as it was.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await r1()).rotation).toBe(rot0);
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  c.close();
});
