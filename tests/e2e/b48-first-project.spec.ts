/**
 * Batch 48, D0540: an example's guided first project (its steps come up as it is added and go on when they are done),
 * adding a missing Arduino library from the build's message (Arduino's server is never asked: the page's three arduino.*
 * calls are answered here; the server's side is library-add.test.ts), and Make it real.
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { TOOLS, type ToolContext } from "../../packages/agent/src/tools.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const CELL = "blink", P = "blink", INO = "blink.ino";

/** Pictures to look at: ZHINU_SHOTS=<folder>. */
const shot = async (page: Page, name: string) => void (process.env["ZHINU_SHOTS"] && (await page.screenshot({ path: `${process.env["ZHINU_SHOTS"]}/${name}.png` })));
const botOf: Actor = { kind: "agent", id: "b48-agent", model: "test-model", provider: "none", onBehalfOf: "Ben" };
const runTool = (agent: SessionClient, name: string, args: Record<string, unknown>) => TOOLS.find((t) => t.name === name)!.run(args as never, { call: agent.call.bind(agent), project: async () => (await agent.call("state.get", {}))?.project } as unknown as ToolContext);
const card = (page: Page) => page.getByRole("dialog", { name: "Walkthrough" });
/** The card is inside its window, and its × and Next can be pressed where they are; gives how much of its text is scrolled away (px). */
const whole = async (page: Page) => {
  const look = () => card(page).evaluate((el) => {
    const inside = el.closest("main")!.getBoundingClientRect(), d = el.ownerDocument, body = el.querySelector(".walk-body")!;
    const seen = (b: Element) => { const r = b.getBoundingClientRect(); return b.contains(d.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); };
    const r = el.getBoundingClientRect();
    return { fits: r.top >= inside.top && r.bottom <= inside.bottom, close: seen(el.querySelector(".close")!), next: seen(el.querySelector(".walk-nav button:last-child")!), hidden: body.scrollHeight - body.clientHeight };
  });
  await expect.poll(async () => ({ ...(await look()), hidden: 0 })).toEqual({ fits: true, close: true, next: true, hidden: 0 });
  return (await look()).hidden;
};

/** Blink under Add a cell…, Example, when it is there already. */
const pickAgain = async (page: Page) => {
  await page.locator('[data-files-tab="workspace"]').click();
  await page.getByRole("button", { name: "Add a cell…" }).first().click();
  const form = page.getByRole("dialog", { name: "Add a cell" });
  await form.getByText("Example", { exact: true }).first().click();
  await form.getByText("Blink", { exact: true }).click();
  await form.getByRole("button", { name: "Open", exact: true }).click();
  await expect(form).toHaveCount(0);
};

test("Blink: its steps come up, and go on as the program runs", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  await page.goto("/?design=fixture/knob_dimmer");
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.locator('[data-files-tab="workspace"]').click(); // the search is on this tab
  await page.getByRole("combobox", { name: "Find a cell" }).click();
  await page.locator('[data-value="__example__blink"]').click();
  await expect(card(page)).toContainText("First project: Blink", { timeout: 30_000 });
  await shot(page, "guide-1");
  await card(page).getByRole("button", { name: /Next/ }).click();
  await expect(card(page)).toContainText("Run it");
  await expect(page.getByTestId("guide-line")).toContainText("Waiting for the program to run");
  await card(page).getByRole("button", { name: "Open the Code window" }).click();
  const code = page.getByTestId("code-window");
  await expect(code).toBeVisible();
  await code.getByRole("button", { name: /^Run/ }).click();
  // Said where the person is, in the Code window's tab too; then the step after it is there.
  await expect(page.getByText("Run it: done. Next, See it blink")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("guide-line")).toContainText("Waiting for the assembly to be open");
  await card(page).getByRole("button", { name: "Open the assembly" }).click();
  await expect(page.getByText("See it blink: done. Next, Make it faster")).toBeVisible({ timeout: 30_000 });
  await shot(page, "guide-code");

  // Picked again under Add a cell…, Example, while it is open, its card put away: the card is there again, at the step where they were (batch 49).
  // With Layout and Code open the schematic is low: the card's text scrolls, its × can still be pressed.
  await page.setViewportSize({ width: 1360, height: 900 });
  await whole(page);
  await shot(page, "guide-step4-light");
  if (process.env["ZHINU_SHOTS"]) {
    const was = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await shot(page, "guide-step4-dark");
    await page.evaluate((t) => (t === null ? document.documentElement.removeAttribute("data-theme") : document.documentElement.setAttribute("data-theme", t)), was);
  }
  // Low enough that the step's words can't all show, whatever the windows around it take: × and Next are pressed all the same.
  await page.setViewportSize({ width: 1280, height: 640 });
  await expect.poll(() => whole(page)).toBeGreaterThan(0); // the first look may still see the layout from before
  await card(page).getByRole("button", { name: "Close walkthrough" }).click();
  await expect(card(page)).toHaveCount(0);
  await pickAgain(page);
  await expect(card(page)).toContainText("Make it faster", { timeout: 15_000 });
  await c.call("cell.open", { id: CELL });
  await c.call("live.do", { do: "stop" }).catch(() => undefined);
  c.close();
});

test("Blink, there already: its card when it is picked, not when it is only opened; whole in a low window of its own", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const blink = (await c.call("examples.add", { id: "blink" })).designId;
  // On a page that knows of no step: opened by itself no card, picked from the list the first one.
  await page.goto(`/?design=${encodeURIComponent(blink)}`);
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  await page.waitForTimeout(1500);
  await expect(card(page)).toHaveCount(0);
  await pickAgain(page);
  await expect(card(page)).toContainText("What is here", { timeout: 15_000 });
  // Popped out, in a low window.
  for (let k = 0; k < 3; k++) await card(page).getByRole("button", { name: /Next/ }).click();
  await expect(card(page)).toContainText("Make it faster");
  const popup = page.waitForEvent("popup");
  await page.locator(".dv-groupview", { has: page.locator(".schematic") }).getByRole("button", { name: "Pop out", exact: true }).click();
  const pop = await popup;
  await expect(card(pop)).toContainText("Make it faster", { timeout: 15_000 });
  await pop.setViewportSize({ width: 700, height: 360 });
  expect(await whole(pop)).toBeGreaterThan(0);
  await shot(pop, "guide-step4-popped-out");
  await card(pop).getByRole("button", { name: "Close walkthrough" }).click();
  await expect(card(pop)).toHaveCount(0);
  await c.call("cell.open", { id: CELL });
  c.close();
});

test("a missing library is looked up and added from the build's message, only when it is pressed", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("examples.add", { id: "blink" });
  await c.call("cell.open", { id: CELL });
  const f = await c.call("code.read", { program: P, file: INO });
  await c.call("code.write", { program: P, files: { [INO]: `#include <Qixi_Nowhere.h>\n${f.text}` }, fileHashes: { [INO]: f.hash }, why: "e2e" });
  const built = await c.call("code.build", { program: P }).then((r) => JSON.stringify(r), (e: Error) => e.message);
  test.skip(/AVR core isn't on this computer/.test(built), "needs the Arduino tools");

  const asked: string[] = [];
  const row = { name: "Qixi Nowhere", version: "1.2.0", author: "Ann", license: "MIT", bytes: 12_000, text: "Finds nothing.", needs: [{ name: "Base", version: "2.0.0", author: "Bob", bytes: 900 }], unknown: [] };
  const answers: Record<string, unknown> = {
    "arduino.find": { into: "/home/ann/Arduino/libraries", from: "downloads.arduino.cc", list: { at: "2026-12-01T00:00:00Z", count: 1 }, rows: [row] },
    "arduino.add": { added: [{ name: "Qixi Nowhere", version: "1.2.0" }, { name: "Base", version: "2.0.0" }], into: "/home/ann/Arduino/libraries" },
  };
  await page.routeWebSocket(/\/rpc/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      let mine: { id: unknown; method: string } | undefined;
      try { const x = JSON.parse(String(m)) as { id: unknown; method?: string }; if (x.method?.startsWith("arduino.")) mine = x as never; } catch { /* not JSON */ }
      if (!mine) return server.send(m);
      asked.push(mine.method);
      ws.send(JSON.stringify({ id: mine.id, result: answers[mine.method] }));
    });
    server.onMessage((m) => ws.send(m));
  });
  await page.goto(`/?design=${CELL}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", CELL)}`)).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-code", { detail: { line: 1, v: Date.now() } })));
  await page.getByTestId("code-window").getByRole("button", { name: "Summary", exact: true }).click();
  const missing = page.getByTestId("missing-library");
  await expect(missing).toBeVisible();
  expect(asked).toEqual([]);
  await missing.getByRole("button", { name: "Look up Qixi_Nowhere.h" }).click();
  await expect(missing).toContainText(/Qixi Nowhere 1\.2\.0.*Author: Ann.*Licence: MIT.*Size: 12 KB/);
  await expect(missing).toContainText(/Base 2\.0\.0.*Author: Bob.*Licence: not said in the list/);
  await shot(page, "library");
  expect(asked).toEqual(["arduino.find"]);
  await missing.getByRole("button", { name: "Add Qixi Nowhere" }).click();
  await expect(missing).toContainText("Added Qixi Nowhere 1.2.0, Base 2.0.0");
  c.close();
});

test("Make it real says what is done and what is next, and follows the cell", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("examples.add", { id: "blink" });
  await c.call("cell.open", { id: CELL });
  // The guide's test above kept a breadboard in this same cell: taken away, which needs the hash it was read at.
  const { hash } = await c.call("wiring.get", {});
  await c.call("wiring.write", { wiring: null, ...(hash ? { baseHash: hash } : {}) });
  expect((await c.call("wiring.get", {})).kept).toBeFalsy();
  await page.goto(`/?design=${CELL}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", CELL)}`)).toBeVisible({ timeout: 15_000 });
  // From the chat only (Ben: "unneeded, since user can just ask in chat"): the card, as the agent's make_it_real shows it.
  const agent = await connectSession(RPC, botOf, WebSocket as never);
  await agent.call("cell.open", { id: CELL });
  await runTool(agent, "make_it_real", { show: true });
  await expect(card(page)).toContainText("Step 1 of 7");
  await expect(page.getByTestId("real-line")).toContainText("Not laid out yet");
  await card(page).getByRole("button", { name: "Open the assembly" }).click();
  // The breadboard is kept now: the step is done without asking again, and the next one is marked.
  await expect(card(page).locator('[data-state="done"]', { hasText: "Breadboard" })).toBeVisible({ timeout: 15_000 });
  await card(page).getByRole("button", { name: "Footprints: next" }).click();
  await expect(page.getByTestId("real-line")).toContainText("No footprint: A1, D1, R1");
  await shot(page, "real");
  agent.close();
  c.close();
});

test("asked in the chat: an agent starts the first project, and asks on a card before it downloads anything", async ({ page }) => {
  test.setTimeout(120_000);
  let id: string | undefined;
  page.on("websocket", (ws) => ws.on("framereceived", (f) => {
    const m = /"connection":"([\w-]+)"/.exec(String(f.payload));
    if (m) id ??= m[1];
  }));
  await page.goto("/?design=fixture/knob_dimmer");
  await expect(page.locator('.app:is([data-design="fixture/knob_dimmer"], [data-design="knob_dimmer"])')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => id).toBeTruthy();
  const agent = await connectSession(RPC, botOf, WebSocket as never, 5000, undefined, { follow: id! });

  expect(await runTool(agent, "first_project", { example: "blink" })).toContain("First project: Blink");
  await expect(page.locator(`.app${byCell("data-design", CELL)}`)).toBeVisible({ timeout: 15_000 });
  await expect(card(page)).toContainText("First project: Blink");

  // The card is the cell's: it doesn't come along to another.
  await agent.call("cell.open", { id: "fixture/knob_dimmer" });
  await expect(page.locator('.app:is([data-design="fixture/knob_dimmer"], [data-design="knob_dimmer"])')).toBeVisible({ timeout: 15_000 });
  await expect(card(page)).toBeHidden();

  // Refused here, so nothing is fetched; allowed is library-ask.test.ts's, against a stand-in.
  const said = agent.call("arduino.getList", { why: "Your program needs a sensor library" }).then(() => "fetched", (e: Error) => e.message);
  const ask = page.getByRole("group", { name: "The agent asks: Get Arduino's list of libraries" });
  await expect(ask).toContainText("The agent says: “Your program needs a sensor library”");
  await expect(ask.getByRole("button")).toHaveText(["Allow", "Deny"]);
  await ask.scrollIntoViewIfNeeded();
  await shot(page, "ask");
  await ask.getByRole("button", { name: "Deny" }).click();
  expect(await said).toContain("Ben said no in the chat");
  await expect(ask).toContainText("Deny (Ben)");
  agent.close();
});
