/**
 * Batch 35 n4 (D0518): the right-click menus trimmed, schematic and layout. Ben, 2026-12-12: "when right click on
 * schematic component, pin, net a lot of these feel unneccesary"; agreed menus, and "please apply trim to layout as well".
 *   - Part: Ask about R2 · Mark ▸ · Delete (no Open cell: nothing behind it; no Units with rework: no unit has any).
 *     No Move / Drag / Rotate / Mirror: the keys teach them.
 *   - Pin: Ask · Mark ▸ · No connect only on a pin nothing else joins (then Remove no connect); none on a wired pin.
 *   - Net: Ask · Mark ▸ · Name this net… while it has KiCad's automatic name (a label there, then gone from the menu) ·
 *     Show in Netlist (the Netlist window, grouped by net, its row selected).
 *   - Layout (the viewer): a pad and a part offer Ask and Mark ▸ only; a track Ask, Mark ▸ and Show in Netlist.
 * On its own ecc83 copy (`demo/ecc83-menus`); every edit is taken back in afterEach. Screenshots go to $N4_SHOTS.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5840 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b35-n4-menus.spec.ts
 */
import { cellIdNow } from "./cell-id.ts";
import { existsSync, mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Project, type SessionClient } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { openBoardViewer } from "./open-window.ts";

const SHOTS = process.env.N4_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const DEMO = existsSync("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_sch");
const DESIGN = ecc83("menus");
const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const NAME = "n4_named";

const canvas = (page: Page) => page.locator(".schematic canvas.viewer").first();
const menu = (page: Page) => page.locator(".ask-menu").first();
const entries = async (page: Page) => (await menu(page).getByRole("menuitem").allInnerTexts()).map((t) => t.replace(/\s*▸\s*$/, "").trim());
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
async function toPage(page: Page, p: { x: number; y: number }) {
  const box = (await canvas(page).boundingBox())!;
  const view = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}
async function rightClick(page: Page, at: { x: number; y: number }) {
  if (await page.locator(".ask-menu").count()) await page.keyboard.press("Escape");
  await expect(page.locator(".ask-menu")).toHaveCount(0);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(menu(page)).toBeVisible();
}
const state = async (c: SessionClient) => (await c.call("state.get", {}))!;
const sheetOf = (p: Project, ref: string) => Object.values(p.sheets).find((d) => d.symbols.some((s) => s.annotations[0]?.reference === ref))!;

/** What this spec added, taken back after it (also after a failure). */
let before: { ncs: string[] } | undefined;
test.afterEach(async () => {
  if (!before) return;
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const st = await state(c);
    if (st.designId !== DESIGN) return;
    const commands: unknown[] = [];
    for (const d of Object.values(st.project.sheets)) {
      for (const s of d.symbols) if (s.annotations[0]?.reference === "R99") commands.push({ type: "object.delete", args: { uuid: s.uuid } });
      for (const l of d.labels) if (l.text === NAME) commands.push({ type: "object.delete", args: { uuid: l.uuid } });
      for (const n of d.noConnects) if (!before.ncs.includes(`${d.file}|${n.x},${n.y}`)) commands.push({ type: "noconnect.toggle", args: { sheet: d.file, at: n } });
    }
    if (commands.length) await c.call("dispatch", { commands: commands as never });
  } finally {
    c.close();
    before = undefined;
  }
});

test("n4: trimmed right-click menus for part, pin and net, schematic and layout", async ({ page }) => {
  test.skip(!DEMO, "KiCad demos not installed");
  test.setTimeout(180_000);
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(canvas(page)).toHaveAttribute("data-view", /scale/, { timeout: 20_000 });
  const c = await connectSession(RPC, ben, WebSocket as never);
  await expect.poll(async () => (await state(c)).designId, { timeout: 15_000 }).toBe(await cellIdNow(DESIGN));
  const st = await state(c);
  before = { ncs: Object.values(st.project.sheets).flatMap((d) => d.noConnects.map((n) => `${d.file}|${n.x},${n.y}`)) };
  const doc = sheetOf(st.project, "R2");
  const r2 = doc.symbols.find((s) => s.annotations[0]?.reference === "R2")!;

  // ---- Layout (the viewer): a pad and a part: Ask · Mark ▸ only; a track: Ask · Mark ▸ · Show in Netlist.
  await openBoardViewer(page);
  await expect(page.locator(".board-panel")).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { zhinuBoard: { get(): { board?: unknown } } }).zhinuBoard.get().board !== undefined), { timeout: 20_000 }).toBe(true);
  const two = page.locator(".board-panel").getByRole("button", { name: "2D", exact: true });
  if (await two.isVisible()) await two.click();
  const screenOf = (a: unknown) => page.evaluate((x) => (window as unknown as { zhinuBoard: { screenOf(a: unknown): { x: number; y: number } | undefined } }).zhinuBoard.screenOf(x), a);
  // The 2D view projects once it is drawn and shown.
  // The 2D view projects once it is drawn and shown; wait until it has stopped fitting (the same spot twice).
  let last = "";
  await expect.poll(async () => {
    const now = JSON.stringify(await screenOf({ pad: "R2.2" }) ?? null);
    const same = now !== "null" && now === last;
    last = now;
    return same;
  }, { timeout: 20_000, intervals: [500] }).toBe(true);
  const pad = await screenOf({ pad: "R2.2" });
  await rightClick(page, pad!);
  expect(await entries(page)).toEqual(["Ask about R2 pin 2", "Mark"]);
  await shot(page, "layout-pad-menu");
  await page.keyboard.press("Escape");
  // A track off any part (a part's body wins where they overlap): the longest ones first, until one is a net.
  const tracks = await page.evaluate(() => {
    const b = (window as unknown as { zhinuBoard: { get(): { board?: { tracks: { net: string | null; a: { x: number; y: number }; b: { x: number; y: number } }[] } } } }).zhinuBoard.get().board!;
    return [...b.tracks].filter((x) => x.net).sort((p, q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) - Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y)).slice(0, 12)
      .flatMap((t) => [0.5, 0.25, 0.75].map((f) => ({ x: t.a.x + (t.b.x - t.a.x) * f, y: t.a.y + (t.b.y - t.a.y) * f })));
  });
  let onTrack: string[] | undefined;
  for (const at of tracks) {
    const p = await screenOf({ point: at });
    if (!p) continue;
    await rightClick(page, p);
    const items = await entries(page);
    if (items[0]?.startsWith("Ask about net ")) {
      onTrack = items;
      break;
    }
  }
  expect(onTrack, "a right-click on a track").toBeTruthy();
  expect(onTrack).toContain("Mark");
  expect(onTrack).toContain("Show in Netlist");
  expect(onTrack).not.toContain("Delete"); // the viewer: nothing to delete here
  await shot(page, "layout-track-menu");
  await page.keyboard.press("Escape");
  await canvas(page).click({ position: { x: 5, y: 5 } });

  // ---- Part: Ask · Mark ▸ · Delete; nothing that only repeats a key.
  // Zoom in on R2 (the sheet is narrow beside the layout): the pick slack is in screen px.
  const r2px = await toPage(page, r2.at);
  await page.mouse.move(r2px.x, r2px.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -300);
  await page.waitForTimeout(400);
  // R2's body, off its pin line (the sheet is narrower beside the layout: the centre may count as a pin).
  let part: string[] = [];
  for (const d of [[0, 0], [1, 0], [-1, 0], [0.8, 0.8], [-0.8, -0.8]] as const) {
    await rightClick(page, await toPage(page, { x: r2.at.x + d[0], y: r2.at.y + d[1] }));
    part = await entries(page);
    if (part[0] === "Ask about R2") break;
  }
  expect(part[0]).toBe("Ask about R2");
  expect(part).toContain("Mark");
  expect(part).toContain("Delete");
  for (const gone of ["Rotate", "Mirror", "Move", "Drag", "Schematic behind it"]) expect(part.some((t) => t.startsWith(gone)), `${gone} in ${part.join(" | ")}`).toBe(false);
  expect(part).not.toContain("Open cell");
  await shot(page, "part-menu");

  // ---- Pin, wired: a wire's end on R2's pin: Ask about the pin · Mark ▸, no No connect.
  const near = (p: { x: number; y: number }) => Math.hypot(p.x - r2.at.x, p.y - r2.at.y) < 6;
  const w = doc.wires.find((x) => near(x.a) || near(x.b))!;
  const end = near(w.a) ? w.a : w.b;
  await rightClick(page, await toPage(page, end));
  const pin = await entries(page);
  expect(pin[0]).toMatch(/^Ask about R2\.\d/);
  expect(pin).toContain("Mark");
  expect(pin).not.toContain("No connect");
  expect(pin.some((t) => /^(Delete|Rotate|Move)/.test(t))).toBe(false);

  // ---- Pin, alone: a resistor on its own (R99): No connect sets the flag, then the menu offers Remove no connect.
  const R = await c.call("library.get", { libId: "Device:R" });
  const at = { x: 25.4, y: 25.4 };
  await c.call("dispatch", { commands: { type: "symbol.place", args: { sheet: doc.file, libSymbol: R.symbol, kicad: R.kicad, at, reference: "R99" } } as never });
  await expect.poll(async () => sheetOf((await state(c)).project, "R99")?.file).toBe(doc.file);
  const pinEnd = { x: at.x, y: at.y + 3.81 };
  // Fit the sheet (Home), then zoom in on R99.
  await canvas(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Home");
  await page.waitForTimeout(400);
  const r99px = await toPage(page, at);
  await page.mouse.move(r99px.x, r99px.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -300);
  await page.waitForTimeout(400);
  await expect(async () => {
    await rightClick(page, await toPage(page, pinEnd));
    expect(await entries(page)).toContain("No connect");
  }).toPass({ timeout: 10_000 });
  await shot(page, "pin-menu");
  await menu(page).getByRole("menuitem", { name: "No connect", exact: true }).click();
  await expect.poll(async () => (await state(c)).project.sheets[doc.file]!.noConnects.some((n) => Math.hypot(n.x - pinEnd.x, n.y - pinEnd.y) < 0.01)).toBe(true);
  await expect(async () => {
    await rightClick(page, await toPage(page, pinEnd));
    expect(await entries(page)).toContain("Remove no connect");
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press("Escape");

  // ---- Net with KiCad's automatic name: Name this net… puts a label there; then it's named, so the entry goes.
  // The net of a long wire, from the page: right-click its middle and read "Ask about net …".
  const auto = [...doc.wires].filter((x) => Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y) >= 5);
  let named = false;
  await page.keyboard.press("Escape");
  await canvas(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Home");
  await page.waitForTimeout(400);
  const box = (await canvas(page).boundingBox())!;
  for (const x of auto) {
    const mid = { x: (x.a.x + x.b.x) / 2, y: (x.a.y + x.b.y) / 2 };
    const at = await toPage(page, mid);
    if (at.x < box.x + 20 || at.x > box.x + box.width - 20 || at.y < box.y + 20 || at.y > box.y + box.height - 40) continue;
    await rightClick(page, at);
    const net = await entries(page);
    if (!net[0]?.startsWith("Ask about net ")) continue;
    expect(net).toContain("Show in Netlist");
    expect(net.some((t) => /^(Delete|Rotate|Move|Drag|Mirror)/.test(t))).toBe(false);
    if (!net.includes("Name this net…")) continue;
    await shot(page, "net-menu");
    await menu(page).getByRole("menuitem", { name: "Name this net…" }).click();
    await page.getByLabel("Label name").fill(NAME);
    await page.getByRole("button", { name: "Name", exact: true }).click();
    await expect.poll(async () => (await state(c)).project.sheets[doc.file]!.labels.some((l) => l.text === NAME)).toBe(true);
    await expect.poll(async () => (await c.call("query.netlist", {})).nets.some((n) => n.name.endsWith(NAME))).toBe(true);
    // The new label is selected and its card is open over the spot: close it.
    await page.keyboard.press("Escape");
    await canvas(page).click({ position: { x: 5, y: 5 } });
    await expect(page.locator("aside.panel h2").filter({ hasText: NAME })).toHaveCount(0);
    await expect(async () => {
      await rightClick(page, await toPage(page, mid));
      const again = await entries(page);
      expect(again).toContain("Show in Netlist");
      expect(again).not.toContain("Name this net…");
    }).toPass({ timeout: 10_000 });
    // Show in Netlist: the Netlist window, grouped by net, at this net.
    await menu(page).getByRole("menuitem", { name: "Show in Netlist" }).click();
    await expect(page.getByTestId("netlist-group-net")).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
    await expect(page.locator('tr[aria-selected="true"]').filter({ hasText: NAME })).toHaveCount(1, { timeout: 10_000 });
    await shot(page, "netlist-at-net");
    named = true;
    break;
  }
  expect(named, "a wire of an automatically named net").toBe(true);

  await page.keyboard.press("Escape");
  c.close();
});
