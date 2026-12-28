/**
 * Batch 28 e8 and e10 (D0490, D0491), on KiCad's ecc83 demo: the agent shows a red and black probe on a resistor's two
 * pins (the `test LED` R1 case, here R2):
 *   - e8: on the schematic and the layout they don't cross (one placement for both views); screenshots of both.
 *   - e10: each is a pill in the Find bar with the AI mark; a colour chosen from the pill changes the mark itself; its ×
 *     removes it from the schematic and the layout.
 * Screenshots go to $R_SHOTS when set (tests/e2e/shots/batch-28/R-shots/).
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5540 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test probe-pills.spec.ts
 */
import { cellIdNow } from "./cell-id.ts";
import { existsSync, mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const SHOTS = process.env.R_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const DEMO = existsSync("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_sch");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-probe-agent", model: "e2e-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

type Lean = { id?: string; angle: number; crosses: boolean };
const schLeans = (page: Page) => page.evaluate(() => ((globalThis as { zhinuProbeLeans?: unknown }).zhinuProbeLeans ?? []) as Lean[]);
const boardLeans = (page: Page) => page.evaluate(() => (((globalThis as { zhinuBoardProbeLeans?: Record<string, unknown> }).zhinuBoardProbeLeans ?? {})["2d"] ?? []) as Lean[]);
const boardMarks = (page: Page) => page.evaluate(() => (((globalThis as { zhinuBoardMarks?: Record<string, unknown> }).zhinuBoardMarks ?? {})["2d"] ?? []) as { id: string }[]);
const panel = (page: Page) => page.locator(".board-panel");
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project;

test("e8 + e10: the agent's probe pair on R2 doesn't cross in either view; its pills carry the AI mark, restyle and close the marks", async ({ page }) => {
  test.skip(!DEMO, "KiCad demos not installed");
  test.setTimeout(150_000);
  await page.goto("/?design=demo/ecc83");
  await expect(page.locator(".conn-live")).toBeVisible();
  const canvas = page.locator(".schematic canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/, { timeout: 20_000 });
  const person = await connectSession(RPC, ben, WebSocket as never);
  await expect.poll(async () => (await person.call("state.get", {}))?.designId, { timeout: 15_000 }).toBe(await cellIdNow("demo/ecc83"));
  const bot = await connectSession(RPC, agent, WebSocket as never);
  const anchor = async (t: string) => (await bot.call("query.resolve", { target: t })).anchors[0]!;
  await bot.call("dispatch", { commands: [{ type: "probe.show", args: { red: { anchor: await anchor("R2.1") }, black: { anchor: await anchor("R2.2") }, instrument: "dc_volts" } }] as never, why: "where to probe R2" });
  const ids = Object.values((await state(person)).overlays).filter((o) => o.kind === "probe").map((o) => o.uuid);
  expect(ids).toHaveLength(2);

  // e10: both are pills with the AI mark in the schematic window's Find bar.
  const bar = page.locator('.win-bar[data-kind="schematic"]').first();
  await expect(bar.locator(".win-pill.ai")).toHaveCount(2);
  await expect(bar.locator(".win-pill.ai .win-pill-ai").first()).toHaveText("AI");
  await expect(bar.locator(`.win-pill.ai[data-overlay="${ids[0]}"]`)).toContainText("R2.");

  // e8, schematic: placed, not crossing.
  await expect.poll(async () => (await schLeans(page)).length).toBe(2);
  expect((await schLeans(page)).some((l) => l.crosses)).toBe(false);
  if (SHOTS) await canvas.screenshot({ path: `${SHOTS}/schematic-R2-probes.png` });

  // e8, layout: open it (from the board link) and check its placement too.
  await page.evaluate(() => (window as unknown as { zhinuBoard: { reveal(m?: string): void } }).zhinuBoard.reveal("2d"));
  await expect(panel(page)).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => (await boardLeans(page)).length, { timeout: 20_000 }).toBe(2);
  expect((await boardLeans(page)).some((l) => l.crosses)).toBe(false);
  if (SHOTS) {
    // Framed on the probes, with nothing hovered over the board.
    await page.setViewportSize({ width: 1800, height: 1100 });
    await page.mouse.move(0, 0);
    await page.keyboard.press("Escape");
    await page.evaluate(() => (window as unknown as { zhinuBoard: { reveal(m?: string, o?: { frameMarkers?: boolean }): void } }).zhinuBoard.reveal("2d", { frameMarkers: true }));
    await page.waitForTimeout(800);
    await panel(page).screenshot({ path: `${SHOTS}/layout-R2-probes.png` });
    expect((await boardLeans(page)).some((l) => l.crosses)).toBe(false);
  }

  // e10: a colour chosen from the pill changes the overlay itself.
  await bar.locator(`.win-pill.ai[data-overlay="${ids[0]}"] .win-pill-text`).click();
  const form = page.getByRole("dialog").filter({ hasText: "Shown by the agent" });
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "good", exact: true }).click();
  await expect.poll(async () => (await state(person)).overlays[ids[0]!]?.color).toBe("good");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ai-pill-form.png` });
  await form.getByRole("button", { name: "Remove", exact: true }).click();

  // Its removal takes it off the schematic and the layout.
  await expect.poll(async () => (await state(person)).overlays[ids[0]!]).toBeUndefined();
  await expect(bar.locator(".win-pill.ai")).toHaveCount(1);
  await expect.poll(async () => (await boardMarks(page)).some((m) => m.id === ids[0])).toBe(false);
  await expect.poll(async () => (await schLeans(page)).length).toBe(1);

  // The other one's × in the bar.
  await bar.locator(`.win-pill.ai[data-overlay="${ids[1]}"] .win-pill-x`).click();
  await expect.poll(async () => Object.values((await state(person)).overlays).filter((o) => o.kind === "probe").length).toBe(0);
  await expect(bar.locator(".win-pill.ai")).toHaveCount(0);
  bot.close();
  person.close();
});
