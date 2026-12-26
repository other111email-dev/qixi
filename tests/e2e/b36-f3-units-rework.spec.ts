/**
 * Batch 36 f3 (batch 35's left-out e2e): right-click › Units with rework… (D0119; batch 35 n4, D0518; fix C). The entry
 * is in a part's menu only while some unit has rework in effect on that part, on the schematic and on the layout; it
 * lists the units, and a unit opens its as-built layer. A part with no rework has no entry.
 * On its own ecc83 copy (`demo/ecc83-rework`). Unit records can't be deleted, so afterEach reverts the rework the test
 * logged (nothing is in effect after it) and clears the person's unit context.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5820 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b36-f3-units-rework.spec.ts
 */
import { cellIdNow } from "./cell-id.ts";
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Project, type SessionClient } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";

test.skip(!addonsOn("units"), offReason("units"));
const DEMO = existsSync("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_sch");
const DESIGN = ecc83("rework");
const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const ENTRY = "Units with rework…";

const canvas = (page: Page) => page.locator(".schematic canvas.viewer").first();
const menu = (page: Page) => page.locator(".ask-menu").first();
const entries = async (page: Page) => (await menu(page).getByRole("menuitem").allInnerTexts()).map((t) => t.replace(/\s*▸\s*$/, "").trim());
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
const withRework = async (c: SessionClient, target: string) => (await c.call("units.withRework", { target })).units;

/** What this test logged, reverted after it (also after a failure). */
let logged: { serial: string; ref: string } | undefined;
test.afterEach(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    if (logged) {
      const u = (await withRework(c, logged.ref)).find((x) => x.serial === logged!.serial);
      for (const e of u?.events ?? []) await c.call("units.log", { serial: logged.serial, event: { kind: "rework", action: "value", ref: logged.ref, value: "as designed", text: "f3 test: reverted", reverts: e.id } as never });
      expect((await withRework(c, logged.ref)).some((x) => x.serial === logged!.serial)).toBe(false);
    }
    await c.call("unit.clear", {}).catch(() => undefined);
  } finally {
    c.close();
    logged = undefined;
  }
});

test("f3: Units with rework… on a reworked part, schematic and layout; none on a part without rework", async ({ page }) => {
  test.skip(!DEMO, "KiCad demos not installed");
  test.setTimeout(180_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: DESIGN });
  const st = (await c.call("state.get", {}))!;
  expect(st.designId).toBe(await cellIdNow(DESIGN));
  // Two resistors with no rework in effect on any unit (other specs' units may have some on other parts): one gets a
  // value change on a new unit, the other stays without.
  const refs = Object.values((st.project as Project).sheets).flatMap((d) => d.symbols.map((s) => s.annotations[0]?.reference ?? "")).filter((r) => /^R\d+$/.test(r)).sort();
  const free: string[] = [];
  for (const r of refs) if (!(await withRework(c, r)).length) free.push(r);
  expect(free.length).toBeGreaterThanOrEqual(2);
  const [on, off] = free as [string, string];
  const serial = `F3-${Date.now().toString(36).slice(-5).toUpperCase()}`;
  await c.call("units.create", { type: "board", serial });
  logged = { serial, ref: on };
  await c.call("units.log", { serial, event: { kind: "rework", action: "value", ref: on, value: "4k7", text: "f3 test bodge" } as never });
  expect((await withRework(c, on)).map((u) => u.serial)).toEqual([serial]);
  const doc = Object.values(st.project.sheets).find((d) => d.symbols.some((s) => s.annotations[0]?.reference === on))!;
  const symOn = doc.symbols.find((s) => s.annotations[0]?.reference === on)!;
  const docOff = Object.values(st.project.sheets).find((d) => d.symbols.some((s) => s.annotations[0]?.reference === off))!;
  const symOff = docOff.symbols.find((s) => s.annotations[0]?.reference === off)!;
  c.close();

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(canvas(page)).toHaveAttribute("data-view", /scale/, { timeout: 20_000 });

  /** Right-click the part's body on the sheet (zoomed in; off its pin line), the menu's entries once the answer came. */
  async function partMenu(ref: string, at: { x: number; y: number }) {
    await canvas(page).click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Home");
    await page.waitForTimeout(300);
    const px = await toPage(page, at);
    await page.mouse.move(px.x, px.y);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -300);
    await page.waitForTimeout(400);
    let items: string[] = [];
    for (const d of [[0, 0], [1, 0], [-1, 0], [0.8, 0.8], [-0.8, -0.8]] as const) {
      await rightClick(page, await toPage(page, { x: at.x + d[0], y: at.y + d[1] }));
      items = await entries(page);
      if (items[0] === `Ask about ${ref}`) break;
    }
    expect(items[0]).toBe(`Ask about ${ref}`);
    // The entry comes with the server's answer, a moment after the menu.
    await page.waitForTimeout(800);
    return entries(page);
  }

  // Schematic, the reworked part: the entry, its list names the unit, the unit opens its as-built layer.
  expect(doc.file).toBe(docOff.file); // ecc83: one sheet, the one shown
  await expect(async () => expect(await partMenu(on, symOn.at)).toContain(ENTRY)).toPass({ timeout: 20_000 });
  await menu(page).getByRole("menuitem", { name: ENTRY }).click();
  const list = page.getByRole("dialog", { name: `Units with rework on ${on}` });
  await expect(list).toBeVisible();
  await expect(list.getByRole("button", { name: new RegExp(serial) })).toContainText("1 rework");
  // Escape closes the list; open it again and pick the unit.
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(async () => expect(await partMenu(on, symOn.at)).toContain(ENTRY)).toPass({ timeout: 20_000 });
  await menu(page).getByRole("menuitem", { name: ENTRY }).click();
  await list.getByRole("button", { name: new RegExp(serial) }).click();
  await expect(list).toHaveCount(0);
  await expect(page.getByRole("region", { name: `As built: ${serial}` })).toBeVisible();
  await expect(page.getByRole("region", { name: `As built: ${serial}` })).toContainText(`${on}: 4k7`);

  // Schematic, a part without rework: no entry.
  await page.keyboard.press("Escape");
  const offItems = await partMenu(off, symOff.at);
  expect(offItems).not.toContain(ENTRY);
  await page.keyboard.press("Escape");

  // Layout (the viewer): the reworked part's body has the entry too.
  await openBoardViewer(page);
  await expect(page.locator(".board-panel")).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { zhinuBoard: { get(): { board?: unknown } } }).zhinuBoard.get().board !== undefined), { timeout: 20_000 }).toBe(true);
  const two = page.locator(".board-panel").getByRole("button", { name: "2D", exact: true });
  if (await two.isVisible()) await two.click();
  type Fp = { refdes: string; at: { x: number; y: number }; pads: { at: { x: number; y: number } }[] };
  const fpOf = (ref: string) => page.evaluate((r) => ((window as unknown as { zhinuBoard: { get(): { board?: { footprints: Fp[] } } } }).zhinuBoard.get().board!.footprints.find((f) => f.refdes === r)), ref);
  const screenOf = (a: unknown) => page.evaluate((x) => (window as unknown as { zhinuBoard: { screenOf(a: unknown): { x: number; y: number } | undefined } }).zhinuBoard.screenOf(x), a);
  // Wait until the 2D view has stopped fitting (the same spot twice).
  let last = "";
  await expect.poll(async () => {
    const now = JSON.stringify((await screenOf({ point: { x: 0, y: 0 } })) ?? null);
    const same = now !== "null" && now === last;
    last = now;
    return same;
  }, { timeout: 20_000, intervals: [500] }).toBe(true);
  async function layoutPartMenu(ref: string) {
    const fp = (await fpOf(ref))!;
    expect(fp, `${ref} on the board`).toBeTruthy();
    // The body between its pads (a pad is a pin: its menu has no part entries).
    const mid = fp.pads.length >= 2 ? { x: (fp.pads[0]!.at.x + fp.pads[1]!.at.x) / 2, y: (fp.pads[0]!.at.y + fp.pads[1]!.at.y) / 2 } : fp.at;
    for (const p of [mid, fp.at]) {
      const at = await screenOf({ point: p });
      if (!at) continue;
      await rightClick(page, at);
      if ((await entries(page))[0] === `Ask about ${ref}`) break;
    }
    expect((await entries(page))[0]).toBe(`Ask about ${ref}`);
    await page.waitForTimeout(800);
    return entries(page);
  }
  await expect(async () => expect(await layoutPartMenu(on)).toContain(ENTRY)).toPass({ timeout: 20_000 });
  await menu(page).getByRole("menuitem", { name: ENTRY }).click();
  await expect(page.getByRole("dialog", { name: `Units with rework on ${on}` }).getByRole("button", { name: new RegExp(serial) })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: `Units with rework on ${on}` })).toHaveCount(0);
  expect(await layoutPartMenu(off)).not.toContain(ENTRY);
  await page.keyboard.press("Escape");
});
