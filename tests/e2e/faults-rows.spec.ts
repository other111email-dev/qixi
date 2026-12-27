/**
 * A Faults row's details (batch 5 items 1–3, Ben 2026-11-23): the ▾ shows
 * only what the row's columns don't ("this dropdown is redundant, just saying
 * stuff already in that row"), what was solved in a few lines with a quiet
 * "ngspice deck ↗" link (his choice, "Summary + quiet link"), and Ask as the
 * main way in ("ask the chat is much more useful"), which needs a model
 * (D0009). The narrow side panel, whose columns are cut off, says the whole row.
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { openFaults } from "./open-window.ts";
import { removeNewChats } from "./chat-clean.ts";

// This spec sends to a model: its chats go after each test, so the next spec on the worker opens no leftover chat (s3).
removeNewChats();

test.skip(!addonsOn("faults"), offReason("faults"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const NO_MODEL = { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } as const;

// The specs after this one expect no chat model.
test.afterAll(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: NO_MODEL });
  c.close();
});

/** A copy of the divider of our own (it gets a folder, so the deck is a saved file; the fixture stays clean). */
async function setup(page: Page): Promise<SessionClient> {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: NO_MODEL });
  await c.call("cell.open", { id: "fixture/sim_divider" });
  const project = (await c.call("state.get", {}))!.project;
  const { designId } = await c.call("cell.importProject", { name: `faults-rows-${Date.now().toString(36)}`, project, ref: "faults-rows e2e" });
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app${byCell("data-design", designId)}`)).toBeVisible({ timeout: 15_000 });
  await c.call("faults.generate", {});
  return c;
}

test("a row's ▾: only what the row doesn't show, what was solved + ngspice deck ↗, Ask with and without a model", async ({ page }) => {
  const c = await setup(page);
  await openFaults(page);
  const panel = page.locator(".bench.faults");
  await expect(panel.getByLabel("Summary")).toContainText("rows", { timeout: 20_000 });

  // The Faults window maximised: wide, the columns in view.
  const win = page.locator(".dv-groupview").filter({ has: panel });
  await win.getByRole("button", { name: "Maximise" }).click();
  const table = panel.getByRole("table", { name: "FMEA table" });
  await panel.getByLabel("Filter rows").fill("R1.open");
  const r1 = table.locator('tr[data-row="R1.open"]');
  await expect(r1).toBeVisible({ timeout: 15_000 });
  // Ask stands out (a primary button beside the row's id, always in view); no Show circuit button any more.
  await expect(r1.getByRole("button", { name: "Ask", exact: true })).toHaveClass(/primary/);
  await expect(r1.getByRole("button", { name: "Show circuit" })).toHaveCount(0);
  // (The page may be fetched again right after the filter: open until it stays open.)
  await expect(async () => {
    if ((await r1.getByTitle("Details").getAttribute("aria-expanded")) !== "true") await r1.getByTitle("Details").click();
    await expect(panel.getByLabel("R1.open: explanation")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  const d = panel.getByLabel("R1.open: explanation");
  // Only what the columns don't say: the measured predictions and the source (FITTED); not the scores or "What fails".
  await expect(d).toContainText("Measured:");
  await expect(d).toContainText("FITTED");
  await expect(d).not.toContainText("What fails");
  await expect(d).not.toContainText("RPN");
  // What was solved, in a few lines, before the deck.
  const solved = panel.getByLabel("R1.open: what was solved");
  await expect(solved).toContainText("Changed R1: 10 kΩ → 1 TΩ (open)");
  await expect(solved).toContainText("Measure VIN to GND, power off: good 14.7 kΩ vs fault open (tells them apart)");
  // The power-on line depends on how the shared fixture's rails were set by earlier specs on this server: only that there is one.
  await expect(solved).toContainText(/power on/i);
  // No model here: no Ask in the opened row; the row's Ask says what it needs.
  await expect(d.getByRole("button", { name: /^Ask about/ })).toHaveCount(0);
  await expect(r1.getByRole("button", { name: "Ask", exact: true })).toHaveAttribute("title", /needs a chat model/);
  // The quiet link opens the deck at the row's block: in the file viewer once saved, or here until then.
  await d.getByRole("button", { name: "R1.open: ngspice deck" }).click();
  await expect(panel.getByLabel("R1.open: circuit").or(page.getByRole("note").filter({ hasText: "Read-only: the circuits the fault library solved" })).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("* ==== row R1.open:", { exact: false }).first()).toBeVisible();

  // The side panel back to its size, narrow (its columns cut off): the whole row in words, and the solve.
  // (Opening the deck may already have taken the window out of maximised.)
  const restore = win.getByRole("button", { name: "Restore" });
  if (await restore.isVisible()) await restore.click();
  const sr = panel.getByRole("table", { name: "FMEA table" }).locator('tr[data-row="R1.open"]');
  await expect(sr).toBeVisible();
  const sd = panel.getByLabel("R1.open: explanation");
  await expect(async () => {
    if ((await sr.getByTitle("Details").getAttribute("aria-expanded")) !== "true") await sr.getByTitle("Details").click();
    await expect(sd).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await expect(sd).toContainText("What fails: R1");
  await expect(sd).toContainText(/RPN \d+ × \d+ × \d+ = \d+/);
  await expect(sd).toContainText("What was solved: Changed R1: 10 kΩ → 1 TΩ (open)");
  await expect(panel.getByLabel("R1.open: ngspice deck")).toBeVisible();

  // With a model (one that isn't there: the question is what's checked), Ask sends the row, its solve and the deck to the chat.
  await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", model: "fake-text" } });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(sr.getByRole("button", { name: "Ask", exact: true })).not.toHaveAttribute("title", /needs a chat model/, { timeout: 10_000 });
  await expect(sd.getByRole("button", { name: "Ask about R1.open" })).toBeVisible();
  await sd.getByRole("button", { name: "Ask about R1.open" }).click();
  const sent = page.locator(".chat").getByText(/What was solved: Changed R1: 10 kΩ → 1 TΩ \(open\)/).first();
  await expect(sent).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".chat").getByText(/ngspice deck sims\/faults\/\S+\.cir/).first()).toBeVisible();
  c.close();
});
