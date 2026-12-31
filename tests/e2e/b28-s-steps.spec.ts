/**
 * Batch 28 S: step cards (e9, D0493) and the answer check (e12, D0494), on a copy of KiCad's ecc83 demo, with a
 * scripted stand-in for a local model (OpenAI-compatible, no real model):
 *   - "help! the LED doesn't light up" → the agent calls make_steps: the card shows each step with Where to probe;
 *     step 1's two probes are the only ones up (an earlier pair is gone), on the schematic and the layout;
 *   - Next / Previous step through and show; a step with its black probe on another cell opens a schematic window
 *     there, and the next one-cell step closes it; a window the person opened is never closed by a step;
 *   - the card comes back from the chat after a reload;
 *   - an answer naming probe places with no card gets one retry, then a Make steps button.
 * Screenshots go to $S_SHOTS when set (tests/e2e/shots/batch-28/S-shots/).
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5570 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b28-s-steps.spec.ts
 */
import { ask as toAi } from "./ask.ts";
import { cellIdNow, cellIds } from "./cell-id.ts";
import { existsSync, mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient, stepOfGroup } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { removeNewChats } from "./chat-clean.ts";

// This spec sends to a model: its chats go after each test, so the next spec on the worker opens no leftover chat (s3).
removeNewChats();

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const SHOTS = process.env.S_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const DEMO = existsSync("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_sch");
const CELL = ecc83("steps");
const OTHER = "fixture/rc_filter";
const ben: Actor = { kind: "human", id: "Ben" };

const STEPS = {
  title: "The heater doesn't light",
  kind: "debug",
  steps: [
    { title: "Across R2", text: "Is there current through R2?", bullets: ["About 1 V: go to step 2", "0 V: check the supply"], marks: [{ type: "probe", red: "R2.1", black: "R2.2", instrument: "dc_volts" }] },
    { title: "To the filter board", text: "Continuity from R2 to the filter's R1.", bullets: ["Beep: the cable is fine"], marks: [{ type: "probe", red: "R2.1", black: `${OTHER}/R1.1`, instrument: "continuity" }] },
    { title: "Across R3", text: "And R3.", bullets: ["About 1 V: fine"], marks: [{ type: "probe", red: "R3.1", black: "R3.2", instrument: "dc_volts" }] },
  ],
};

type Msg = { role: string; content: string | null };
let model: Server, modelUrl = "";
test.beforeAll(async () => {
  model = createServer((req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fake-steps" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { messages } = JSON.parse(body) as { messages: Msg[] };
      const last = messages.at(-1)!;
      // The question itself: the last line (the server puts where the person is and a recap of the chat before it).
      const user = String([...messages].reverse().find((m) => m.role === "user")?.content ?? "").split("\n").at(-1)!;
      const message =
        last.role === "tool"
          ? { role: "assistant", content: "Start with step 1 of the card." }
          : /show me R4/.test(user) && last.role === "user"
            ? { role: "assistant", content: "Across R4:", tool_calls: [{ id: "call-0", type: "function", function: { name: "show_probe", arguments: JSON.stringify({ red: "R4.1", black: "R4.2", instrument: "dc_volts" }) } }] }
          : /light up/.test(user) && last.role === "user"
            ? { role: "assistant", content: "Let's go from the supply to the heater, one reading at a time.", tool_calls: [{ id: "call-1", type: "function", function: { name: "make_steps", arguments: JSON.stringify(STEPS) } }] }
            : { role: "assistant", content: "Set the meter to DC volts. Put the red probe on R4.1 and the black on R4.2." };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message, finish_reason: "stop" }] }));
    });
  });
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
});
test.afterAll(async () => {
  model.close();
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } });
  c.close();
});

const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project;
const stepProbes = async (c: SessionClient) => Object.values((await state(c)).overlays).filter((o) => o.kind === "probe").map((o) => stepOfGroup(o.group)?.n ?? 0);
const schematicBars = (page: Page) => page.locator('.win-bar[data-kind="schematic"]');
const boardMarks = (page: Page) => page.evaluate(() => (((globalThis as { zhinuBoardMarks?: Record<string, unknown> }).zhinuBoardMarks ?? {})["2d"] ?? []) as { id: string }[]);

async function ask(page: Page, text: string) {
  const box = page.getByLabel("Message");
  await box.fill(toAi(text));
  await box.press("Enter");
}

test("e9: the step card, one step's probes at a time, windows that follow the step, back after a reload", async ({ page }) => {
  test.skip(!DEMO, "KiCad demos not installed");
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1800, height: 1100 });
  const person = await connectSession(RPC, ben, WebSocket as never);
  await person.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-steps" } });
  await page.goto(`/?design=${encodeURIComponent(CELL)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 20_000 });
  await expect.poll(async () => (await person.call("state.get", {}))?.designId, { timeout: 15_000 }).toBe(await cellIdNow(CELL));
  await person.call("cell.open", { id: CELL }); // this connection stays on the demo when another cell opens
  // The other cell is open in the session (as a system's other board would be): marks can go there.
  const other = await connectSession(RPC, ben, WebSocket as never);
  await other.call("cell.open", { id: OTHER });
  // An earlier question's probes are up (the pile-up Ben saw: four probes at once): a one-step card of its own.
  await ask(page, "show me R4");
  await expect(page.locator(".step-card")).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator(".step-card").getByRole("button", { name: "Where to probe" })).toHaveCount(1);
  await expect.poll(() => stepProbes(person)).toEqual([1, 1]);
  const r4 = Object.values((await state(person)).overlays).filter((o) => o.kind === "probe").map((o) => o.uuid);

  await ask(page, "let's say i build the board: help! the heater doesn't light up");
  const card = page.locator(".step-card", { hasText: STEPS.title });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.locator(".step-item")).toHaveCount(3);
  await expect(card.getByRole("button", { name: "Where to probe" })).toHaveCount(3);
  await expect(card.locator(".step-item").first()).toContainText("Red: R2 pin 1");
  await expect(card.locator(".step-item").first()).toContainText("Black: R2 pin 2");
  await expect(card.locator(".step-item").nth(1)).toContainText(new RegExp(`Black: (?:${cellIds(OTHER).join("|")}): R1 pin 1`));
  // The agent showed step 1: only its pair is up (R4's are gone), and the card marks it.
  await expect.poll(() => stepProbes(person)).toEqual([1, 1]);
  expect(Object.values((await state(person)).overlays).filter((o) => r4.includes(o.uuid))).toEqual([]);
  await expect(card.locator(".step-item.on")).toHaveCount(1);
  await expect(card.locator(".step-foot")).toContainText("step 1 of 3");
  // The layout came up with the two probes (the page's cell, top side).
  await expect(page.locator(".board-panel").first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => (await boardMarks(page)).length, { timeout: 20_000 }).toBe(2);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/step-1-card-schematic-layout.png` });

  // Next: step 2 has its black probe on the other cell: a schematic window opens there, saying what it shows.
  const before = await schematicBars(page).count();
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card.locator(".step-foot")).toContainText("step 2 of 3");
  await expect(schematicBars(page)).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(page.locator(".win-step-note", { hasText: "black probe" })).toBeVisible();
  await expect.poll(() => stepProbes(person)).toEqual([2]);
  await expect.poll(async () => Object.values((await state(other)).overlays).filter((o) => o.kind === "probe" && stepOfGroup(o.group)?.n === 2).map((o) => o.probe!.polarity)).toEqual(["black"]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/step-2-second-cell-window.png` });

  // Next: a one-cell step closes the window step 2 opened; only step 3's pair is up.
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card.locator(".step-foot")).toContainText("step 3 of 3");
  await expect(schematicBars(page)).toHaveCount(before, { timeout: 20_000 });
  await expect.poll(() => stepProbes(person)).toEqual([3, 3]);
  await expect.poll(async () => (await state(other)).overlays && Object.values((await state(other)).overlays).filter((o) => o.kind === "probe").length).toBe(0);

  // Previous, and Where to probe on a step: exactly that step's two probes.
  await card.getByRole("button", { name: "Previous" }).click();
  await expect(card.locator(".step-foot")).toContainText("step 2 of 3");
  await card.locator(".step-item").first().getByRole("button", { name: "Where to probe" }).click();
  await expect(card.locator(".step-foot")).toContainText("step 1 of 3");
  await expect.poll(() => stepProbes(person)).toEqual([1, 1]);
  await expect(schematicBars(page)).toHaveCount(before, { timeout: 20_000 });

  // A window the person opens on the other cell is used by step 2 and never closed by step 3.
  await page.evaluate((cell) => window.dispatchEvent(new CustomEvent("zhinu-open-cell", { detail: cell })), OTHER);
  await expect(schematicBars(page)).toHaveCount(before + 1, { timeout: 20_000 });
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card.locator(".step-foot")).toContainText("step 2 of 3");
  await expect(schematicBars(page)).toHaveCount(before + 1);
  await card.getByRole("button", { name: "Next" }).click();
  await expect(card.locator(".step-foot")).toContainText("step 3 of 3");
  await page.waitForTimeout(500);
  await expect(schematicBars(page)).toHaveCount(before + 1);

  // The step's marks are pills (D0491), grouped as the step.
  await expect(page.locator('.win-bar[data-kind="schematic"]').first().locator(".win-pill.ai")).not.toHaveCount(0);

  // After a reload the card is back in the chat, from the saved exchange.
  await page.reload();
  await expect(page.locator(".conn-live")).toBeVisible();
  const again = page.locator(".step-card", { hasText: STEPS.title });
  await expect(again).toBeVisible({ timeout: 20_000 });
  await expect(again.locator(".step-item")).toHaveCount(3);
  await expect(page.locator(".step-card")).toHaveCount(2);
  if (SHOTS) await again.screenshot({ path: `${SHOTS}/card-after-reload.png` });
  person.close();
  other.close();
});

test("e12: probe places in the text and no card: one retry, then Make steps", async ({ page }) => {
  test.skip(!DEMO, "KiCad demos not installed");
  test.setTimeout(90_000);
  const person = await connectSession(RPC, ben, WebSocket as never);
  await person.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-steps" } });
  person.close();
  await page.goto(`/?design=${encodeURIComponent(CELL)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await ask(page, "where do I measure R4?");
  await expect(page.getByText("Making the steps…")).toBeVisible({ timeout: 20_000 });
  const make = page.getByRole("button", { name: "Make steps" });
  await expect(make).toBeVisible({ timeout: 20_000 });
  if (SHOTS) await page.locator(".chat").first().screenshot({ path: `${SHOTS}/make-steps-button.png` });
});
