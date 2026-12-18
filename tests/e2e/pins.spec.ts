/**
 * Pins you can click (batch 18 item 10, D0385). Ben, 2026-11-28: "Right now in schematic i can only click on
 * component, can't separate recognize and give me card for when i click on just a pin on a component", "cadence
 * virtuoso does this well where each pin itself is red block that you can click on".
 * - Click R1's pin 1 (its end, where a wire ends on it) → the pin card with its net; a click on R1's body still
 *   gives R1's card.
 * - An n-port block (P1 input, P2 output, P3 tri-state, P4 passive): click P3's end → the card says tri-state; no
 *   type markers anywhere, its unwired ends show KiCad's circle (the canvas's data-pin-marks lists what it drew; D0390).
 * - Batch 19 item 5 (D0390): a click mid-stick picks the pin; by default a connected pin shows nothing, a dangling one
 *   a circle; "always": squares on connected ends, the same with the pointer moved over the part.
 * - Shift+click two pins → both in the card, and Ask about these puts both chips in the chat's input.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, findSymbols, GENERIC_LIBRARY, NPORT_CELL, pinLocation, type Project, type SessionClient, symbolBox } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project;

type View = { scale: number; ox: number; oy: number };
async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const v = JSON.parse((await canvas.getAttribute("data-view"))!) as View;
  return { x: box.x + p.x * v.scale + v.ox, y: box.y + p.y * v.scale + v.oy };
}
async function pinEnd(page: Page, project: Project, ref: string, pin: string) {
  const loc = pinLocation(project, ref, pin);
  if (!loc) throw new Error(`no pin ${ref}.${pin}`);
  return toPage(page, loc.at);
}
async function open(page: Page, c: SessionClient, designId: string) {
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await c.call("state.get", {}))?.designId, { timeout: 15_000 }).toBe(designId);
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  // Let the fit settle before turning sheet mm into page px.
  await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
}
let n = 0;
async function rcFilter(page: Page) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  const project = await state(c);
  const { designId } = await c.call("cell.importProject", { name: `pins-${Date.now().toString(36)}-${n++}`, project, ref: "pins e2e" });
  await open(page, c, designId);
  return { c, project: await state(c) };
}

const pinCard = (page: Page) => page.locator(".panel.pin-card");

test("click R1's pin 1: the pin card with its net; a click on R1's body still gives R1's card", async ({ page }) => {
  const { c, project } = await rcFilter(page);
  try {
    const at = await pinEnd(page, project, "R1", "1");
    await page.mouse.click(at.x, at.y);
    const card = pinCard(page);
    await expect(card.locator("h2")).toHaveText("R1.1");
    await expect(card).toContainText("passive");
    await expect(card).toContainText("on net");
    await expect(card.getByRole("button", { name: "Ask about R1.1" })).toBeVisible();
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-pin-marks", /R1\.1:square/); // selected

    // The part, as before.
    const hit = findSymbols(project, "R1")[0]!;
    const doc = project.sheets[hit.file]!;
    const b = symbolBox(doc, doc.symbols.find((s) => s.uuid === hit.id)!);
    const mid = await toPage(page, { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 });
    await page.mouse.click(mid.x, mid.y);
    await expect(pinCard(page)).toHaveCount(0);
    await expect(page.locator(".panel.info h2").first()).toHaveText("R1");
  } finally {
    c.close();
  }
});

test("an n-port's P3: the card says tri-state; no type markers, KiCad's circle on unwired ends", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const { designId } = await c.call("cell.create", { name: `pins-nport-${Date.now().toString(36)}` });
    await c.call("cell.open", { id: designId });
    const p0 = await state(c);
    await c.call("libraries.place", { sheet: p0.rootFile, library: GENERIC_LIBRARY, cell: NPORT_CELL, at: { x: 100, y: 80 }, parameters: { ports: "left: P1:input, P2:output; right: P3:tri_state, P4:passive", value: "pins e2e" }, why: "pins e2e" });
    await expect.poll(async () => findSymbols(await state(c), "U1").length).toBe(1);
    await open(page, c, designId);
    const project = await state(c);
    const at = await pinEnd(page, project, "U1", "3");
    await page.mouse.click(at.x, at.y);
    const card = pinCard(page);
    await expect(card.locator("h2")).toHaveText("U1.3");
    await expect(card).toContainText("P3");
    await expect(card).toContainText("tri-state");
    // The pin end was unconnected: the click picked the pin, it didn't start a wire.
    expect((await state(c)).sheets[project.rootFile]!.wires).toHaveLength(0);
    const marks = page.locator("canvas.viewer").first();
    await expect(marks).toHaveAttribute("data-pin-marks", /U1\.3:circle/);
    await expect(marks).toHaveAttribute("data-pin-marks", /U1\.1:circle/);
    await expect(marks).not.toHaveAttribute("data-pin-marks", /input|output|tri_state/);
  } finally {
    c.close();
  }
});

test("Shift+click two pins: both in the card, and Ask about these puts both chips in the chat", async ({ page }) => {
  const { c, project } = await rcFilter(page);
  try {
    const a = await pinEnd(page, project, "R1", "1"), b = await pinEnd(page, project, "R1", "2");
    await page.mouse.click(a.x, a.y);
    await expect(pinCard(page).locator("h2")).toHaveText("R1.1");
    await page.keyboard.down("Shift");
    await page.mouse.click(b.x, b.y);
    await page.keyboard.up("Shift");
    const card = pinCard(page);
    await expect(card.locator("h2")).toHaveText("2 pins");
    await expect(card).toContainText("R1.1");
    await expect(card).toContainText("R1.2");
    await card.getByRole("button", { name: "Ask about these 2 pins" }).click();
    const refs = page.getByLabel("References in your next message");
    await expect(refs).toContainText("⟨R1.1⟩");
    await expect(refs).toContainText("⟨R1.2⟩");
    // The person's selection, as the agent's get_selection sees it: two pins.
    await expect.poll(async () => (await c.call("presence.list", {})).filter((p) => p.actor.kind === "human").flatMap((p) => p.focus ?? []).filter((f) => f.type === "pin").length, { timeout: 5000 }).toBe(2);
  } finally {
    c.close();
  }
});

test("D0390: a click mid-stick picks the pin; off by default (connected: nothing), always: squares, steady on hover", async ({ page }) => {
  const { c, project } = await rcFilter(page);
  try {
    const canvas = page.locator("canvas.viewer").first();
    // Default (off): rc_filter's parts' pins are all wired, so none of them shows anything. The only mark allowed is
    // the circle on the unwired pin of the empty "Power supply" box app.spec leaves in rc_filter earlier in a full run
    // (a box's pins get the marks too, D0455).
    await expect(canvas).toHaveAttribute("data-pin-marks", /^(Power supply\.\S+:circle ?)*$/);
    const loc = pinLocation(project, "R1", "1")!;
    const hit = findSymbols(project, "R1")[0]!;
    const doc = project.sheets[hit.file]!;
    const b = symbolBox(doc, doc.symbols.find((s) => s.uuid === hit.id)!);
    const centre = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
    // A third of the way from the end towards the body: on the stick, not the end.
    const mid = await toPage(page, { x: loc.at.x + (centre.x - loc.at.x) * 0.15, y: loc.at.y + (centre.y - loc.at.y) * 0.15 });
    await page.mouse.click(mid.x, mid.y);
    await expect(pinCard(page).locator("h2")).toHaveText("R1.1");
    // "always": squares on every connected end, and nothing pops in or out when the pointer moves over a part.
    await c.call("prefs.set", { prefs: { pinMarks: "always" } });
    await expect(canvas).toHaveAttribute("data-pin-marks", /R1\.2:square/);
    const before = await canvas.getAttribute("data-pin-marks");
    const body = await toPage(page, centre);
    await page.mouse.move(body.x, body.y);
    await page.mouse.move(body.x + 200, body.y + 200);
    await expect(canvas).toHaveAttribute("data-pin-marks", before!);
  } finally {
    await c.call("prefs.set", { prefs: { pinMarks: "off" } }).catch(() => undefined);
    c.close();
  }
});
