/**
 * Buses with the keyboard and mouse, as in KiCad (D0089): B draws a bus, L puts
 * a bus label on it, C unfolds a member (entry, label, wire), clicking the
 * bus shows the nets it carries, and Ctrl+C / Ctrl+V / Ctrl+D copy buses and entries. Checked through the live session.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, computeNetlist, connectSession, type SessionClient } from "@zhinu/core";
import { pickDesign } from "./design-picker.ts";
import { andDrawn } from "./view-settled.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const session = (actor: Actor = ben) => connectSession(RPC, actor, WebSocket as never);

async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}

/** Move there (the tools follow the pointer), let the view draw, then click. */
async function hoverClick(page: Page, mm: { x: number; y: number }, opts: { double?: boolean } = {}) {
  const p = await toPage(page, mm);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  if (opts.double) await page.mouse.dblclick(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
}

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const watcher = await session();
  await expect.poll(async () => (await watcher.call("state.get", {}))?.designId, { timeout: 15_000 }).toMatch(cellIdRe(design));
  watcher.close();
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  const c = page.locator("canvas.viewer").first();
  const b = (await c.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.press("Home");
}

const sheet = async (c: SessionClient) => Object.values((await c.call("state.get", {}))!.project.sheets)[0]!;

test("B draws a bus, L labels it D[0..1], C breaks D0 out to a wire; the bus shows what it carries", async ({ page }) => {
  // A new, empty design, so nothing earlier tests drew is in the way.
  await open(page, "fixture/rc_filter");
  await pickDesign(page, "__add__"); // the Add a cell form, New (d9, D0471)
  await page.getByLabel("Cell name").fill("E2E buses");
  await page.getByLabel("Cell name").press("Enter");
  await expect(page).toHaveURL(/[?&]design=e2e-buses(?:&|$)/);
  const c = await session();
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  // Everything is drawn around the middle of the view, on the 1.27 mm grid.
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  const g = (v: number) => Math.round(Math.round(v / 1.27) * 1.27 * 1e4) / 1e4;
  const X0 = g((box.width / 2 - view.ox) / view.scale), Y0 = g((box.height / 2 - view.oy) / view.scale);
  const P = (dx: number, dy: number) => ({ x: g(X0 + dx), y: g(Y0 + dy) });

  // B: click the start, click the end, double-click to finish (as with wires).
  await page.keyboard.press("b");
  await hoverClick(page, P(0, -6.35));
  await hoverClick(page, P(0, 6.35));
  await andDrawn(page, () => hoverClick(page, P(0, 6.35), { double: true }));
  await expect.poll(async () => (await sheet(c)).buses.map((b) => [b.a, b.b])).toEqual([[P(0, -6.35), P(0, 6.35)]]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // L with a bus name, placed on the bus's end.
  await page.keyboard.press("l");
  await page.getByLabel("Label name").fill("D[0..1]");
  await page.getByLabel("Label name").press("Enter");
  await andDrawn(page, () => hoverClick(page, P(0, -6.35)));
  await expect.poll(async () => (await sheet(c)).labels.some((l) => l.text === "D[0..1]" && l.at.x === P(0, -6.35).x && l.at.y === P(0, -6.35).y)).toBe(true);

  // C over the bus: the member prompt offers D0 first; the entry turns toward the mouse; the click puts the label there.
  const over = await toPage(page, P(0, -2.54));
  await page.mouse.move(over.x, over.y, { steps: 4 });
  await page.keyboard.press("c");
  await expect(page.getByLabel("Bus member")).toHaveValue("D0");
  await page.getByLabel("Bus member").press("Enter");
  await andDrawn(page, () => hoverClick(page, P(-10.16, 0)));
  await expect.poll(async () => (await sheet(c)).busEntries.length).toBe(1);
  const doc = await sheet(c);
  expect(doc.busEntries[0]).toMatchObject({ at: P(0, -2.54), size: { x: -2.54, y: 2.54 } });
  expect(doc.labels.find((l) => l.text === "D0")?.at).toEqual(P(-10.16, 0));
  expect(doc.wires.some((w) => w.a.x === P(-2.54, 0).x && w.a.y === P(0, 0).y && w.b.x === P(-10.16, 0).x && w.b.y === P(0, 0).y)).toBe(true);
  // Drawing goes on from the label like KiCad's; Esc drops the rest.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // The wire's net is the bus member, and the bus carries both members.
  const project = (await c.call("state.get", {}))!.project;
  const n = computeNetlist(project);
  const bus = doc.buses[0]!;
  const path = [...n.busNets.keys()].find((k) => k.endsWith(`|${bus.uuid}`))!;
  expect(n.busNets.get(path)).toEqual(["/D0", "/D1"]);

  // Clicking the bus selects it; the panel lists its members.
  await hoverClick(page, P(0, 5.08));
  await expect(page.locator("aside.panel")).toContainText("2 members");

  // Ctrl+C / Ctrl+V the selected bus: the copy follows the cursor and lands, same length, where clicked (D0043).
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await expect(page.locator(".hint", { hasText: "Pasting" })).toBeVisible();
  await andDrawn(page, () => hoverClick(page, P(5.08, 0)));
  await expect.poll(async () => (await sheet(c)).buses.length).toBe(2);
  const pasted = (await sheet(c)).buses[1]!;
  expect(pasted.uuid).not.toBe(bus.uuid);
  expect(pasted.a.x).toBe(P(5.08, 0).x);
  expect(Math.abs(pasted.b.y - pasted.a.y)).toBeCloseTo(12.7, 4);

  // Ctrl+D the bus entry: a second one, same direction.
  await hoverClick(page, P(-1.27, -1.27));
  await page.keyboard.press("Control+d");
  await andDrawn(page, () => hoverClick(page, P(3.81, -1.27)));
  await expect.poll(async () => (await sheet(c)).busEntries.length).toBe(2);
  expect((await sheet(c)).busEntries[1]!.size).toEqual({ x: -2.54, y: 2.54 });
  c.close();
});
