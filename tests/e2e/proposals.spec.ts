/**
 * An agent's pending proposal on the sheet (D0041, D0162): the card names the agent readably and
 * says what its numbers count; × hides it without deciding (a chip brings it back, a new proposal
 * too, and the keys still work); Before / After held show one version; hovering a change on the
 * card lights it up. ZHINU_SHOTS=<dir> saves screenshots of a proposal that replaces a part.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { removeNewChats } from "./chat-clean.ts";

// This spec sends to a model: its chats go after each test, so the next spec on the worker opens no leftover chat (s3).
removeNewChats();

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const session = (actor: Actor = ben) => connectSession(RPC, actor, WebSocket as never);
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project;
const SHOTS = process.env["ZHINU_SHOTS"];

/** A fresh copy of a fixture, so what earlier specs did to the shared fixture (they run in one server) can't change this one. */
let n = 0;
async function copyOf(fixture: string): Promise<string> {
  const c = await session();
  await c.call("cell.open", { id: fixture });
  const project = await state(c);
  const { designId } = await c.call("cell.importProject", { name: `proposals-${Date.now().toString(36)}-${n++}`, project, ref: "proposals e2e" });
  c.close();
  return designId;
}

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const watcher = await session();
  await expect.poll(async () => (await watcher.call("state.get", {}))?.designId, { timeout: 15_000 }).toMatch(cellIdRe(design));
  watcher.close();
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.locator("canvas.viewer").first().locator("..").screenshot({ path: `${SHOTS}/${name}.png` });
}

test("a proposal that replaces a part: card, Before / After, hover, × and the pending chip (D0162)", async ({ page }) => {
  await open(page, await copyOf("fixture/rc_filter"));
  const agent = await session({ kind: "agent", id: "claude-code-ee2dafe1", model: "claude-opus-5-5", provider: "anthropic (cloud) via Claude Code, Zhinü chat", onBehalfOf: "Ben" });
  // The sheet with R1: earlier specs may have added a sub-sheet to the fixture (app.spec draws one), and it can come first.
  const doc = Object.values((await state(agent)).sheets).find((d) => d.symbols.some((s) => s.annotations[0]?.reference === "R1"))!;
  const r1 = doc.symbols.find((s) => s.annotations[0]?.reference === "R1")!;
  const cap = doc.symbols.find((s) => s.annotations[0]?.reference.startsWith("C"))!;
  // Replace R1 with a capacitor at the same place: one change removes, one adds.
  await agent.call("dispatch", { commands: { type: "object.delete", args: { uuid: r1.uuid } } as never, why: "R1 becomes a cap" });
  await agent.call("dispatch", { commands: { type: "symbol.place", args: { sheet: doc.file, libSymbol: doc.libSymbols[cap.libId], at: r1.at, rotation: r1.rotation } } as never, why: "the cap in R1's place" });
  const bar = page.locator(".proposal-bar");
  await expect(bar).toContainText("Claude (chat) proposes 2 changes: 1 added, 1 removed");
  await expect(bar).not.toContainText("claude-code-");
  // The view frames R1's spot, so the screenshots show the change.
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  await page.mouse.move(box.x + r1.at.x * view.scale + view.ox, box.y + r1.at.y * view.scale + view.oy);
  for (let i = 0; i < 2; i++) await page.mouse.wheel(0, -200);
  await page.mouse.move(box.x + 5, box.y + box.height - 5);
  await shot(page, "1-both");

  // Before (held, with the key): only the old version; released, both again.
  await canvas.click({ position: { x: 5, y: box.height - 5 } });
  await page.keyboard.down("[");
  await expect(bar.getByRole("button", { name: "Before" })).toHaveAttribute("aria-pressed", "true");
  await shot(page, "2-before");
  await page.keyboard.up("[");
  await expect(bar.getByRole("button", { name: "Before" })).toHaveAttribute("aria-pressed", "false");
  // After (held, with the mouse on its button).
  const after = bar.getByRole("button", { name: "After" });
  const ab = (await after.boundingBox())!;
  await page.mouse.move(ab.x + ab.width / 2, ab.y + ab.height / 2);
  await page.mouse.down();
  await expect(after).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(box.x + 5, box.y + box.height - 5);
  await shot(page, "3-after");
  await page.mouse.up();
  await expect(after).toHaveAttribute("aria-pressed", "false");

  // Hovering a change on the card lights it up.
  await bar.getByRole("button", { name: "▾" }).click();
  const items = bar.locator(".proposal-list li");
  await expect(items).toHaveCount(2);
  await items.nth(1).hover();
  await expect(items.nth(1)).toHaveClass(/on/);
  await shot(page, "4-hover-added");

  // × hides the card without deciding; the chip says what waits; keys still work.
  await bar.getByRole("button", { name: "Hide the proposals card" }).click();
  await expect(bar).toHaveCount(0);
  const chip = page.locator(".proposal-pending");
  await expect(chip).toHaveText("2 pending");
  const mine = Object.values((await state(agent)).proposals).filter((p) => p.agent === "claude-code-ee2dafe1").flatMap((p) => p.changes);
  expect(mine.map((c) => c.decision.status)).toEqual(["pending", "pending"]);
  await chip.click();
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Hide the proposals card" }).click();
  // A new proposal brings the card back.
  await agent.call("dispatch", { commands: { type: "wire.add", args: { sheet: doc.file, a: { x: 20.32, y: 20.32 }, b: { x: 30.48, y: 20.32 } } } as never, why: "a wire" });
  await expect(bar).toContainText("3 changes: 2 added, 1 removed");
  await bar.getByRole("button", { name: "Hide the proposals card" }).click();
  await expect(chip).toHaveText("3 pending");
  // Dropped with the key while hidden: R1 is back.
  await canvas.click({ position: { x: 5, y: box.height - 5 } });
  await page.keyboard.press("Control+Backspace");
  await expect(chip).toHaveCount(0);
  await expect.poll(async () => (await state(agent)).sheets[doc.file]!.symbols.some((s) => s.uuid === r1.uuid)).toBe(true);
  agent.close();
});

test("a big proposal reads at a glance: counts by kind, short lines grouped and folded, hover lights one (D0191)", async ({ page }) => {
  await open(page, await copyOf("fixture/rc_filter"));
  const agent = await session({ kind: "agent", id: "claude-code-0b1g0b1g", model: "claude-opus-5-5", provider: "anthropic (cloud) via Claude Code, Zhinü chat", onBehalfOf: "Ben" });
  const doc = Object.values((await state(agent)).sheets).find((d) => d.symbols.some((s) => s.annotations[0]?.reference === "R1"))!;
  const r1 = doc.symbols.find((s) => s.annotations[0]?.reference === "R1")!;
  // One agent action: 2 parts and 9 wires (the kind of proposal that used to be one comma-joined paragraph).
  const parts = [0, 1].map((i) => ({ type: "symbol.place", args: { sheet: doc.file, libSymbol: doc.libSymbols[r1.libId], at: { x: 120 + i * 10.16, y: 120 } } }));
  const wires = Array.from({ length: 9 }, (_, i) => ({ type: "wire.add", args: { sheet: doc.file, a: { x: 100, y: 140 + i * 2.54 }, b: { x: 110.16, y: 140 + i * 2.54 } } }));
  await agent.call("dispatch", { commands: [...parts, ...wires] as never, why: "a block" });
  const bar = page.locator(".proposal-bar");
  await expect(bar.locator("b").first()).toHaveText("Claude (chat) proposes 2 parts, 9 wires");
  await bar.getByRole("button", { name: "▾" }).click();
  const groups = bar.locator(".proposal-group");
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(0).locator(".proposal-group-head")).toHaveText("Parts 2");
  await expect(groups.nth(1).locator(".proposal-group-head")).toHaveText("Wires 9");
  // Parts are short, with the library id on hover; wires fold past five.
  const part = groups.nth(0).locator("li").first();
  await expect(part).toHaveAttribute("title", r1.libId);
  expect(((await part.textContent()) ?? "").length).toBeLessThan(20);
  await expect(groups.nth(1).locator("li")).toHaveCount(5);
  await groups.nth(1).getByRole("button", { name: "4 more" }).click();
  await expect(groups.nth(1).locator("li")).toHaveCount(9);
  // The list scrolls inside a capped height; hovering a line lights it.
  const list = bar.locator(".proposal-groups");
  expect((await list.boundingBox())!.height).toBeLessThanOrEqual(241);
  await groups.nth(1).locator("li").nth(6).hover();
  await expect(groups.nth(1).locator("li").nth(6)).toHaveClass(/on/);
  await shot(page, "5-big-grouped");
  agent.close();
});
