/**
 * The schematic's Tools menu on a phone (D0555; Ben, 2026-12-31: "one merged split pill", one Checks, KiCad in Export… only),
 * with fingers, 360, 390 and 320 px wide and with larger text: even rows with nothing cut off, and every button does what it says.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { addonsOn } from "./features.ts";
import { lines } from "./phone-menus.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
test.skip(!addonsOn("system"), "the rows are checked with every add-on on");
test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("schematic-menu-phone");
let me: SessionClient | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});
const menu = (page: Page) => page.getByRole("group", { name: /^Tools: / });
const button = (page: Page, name: string) => menu(page).getByRole("button", { name, exact: true });
const tools = (page: Page) => page.getByRole("button", { name: /^Tools: / });
async function open(page: Page) {
  await expect(async () => {
    if (!(await menu(page).isVisible())) await tools(page).tap();
    await expect(menu(page)).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 10_000 });
}
const shot = (page: Page, name: string) => page.screenshot({ path: `${process.env["ZHINU_SHOTS"] ?? "shots"}/schematic-menu-${name}.png` });
const LOOK = ["Cell | View only", "Find", "Highlight net | Sheet notes 0", "Checks | Netlist | Fit", "All commands | Export…"];
const ALL = ["Select | Wire | Label | Add part", "Undo | Redo", ...LOOK];

test("the schematic's Tools menu: even rows, Undo | Redo in one pill, one Checks, KiCad one tap into Export…", async ({ page }) => {
  test.setTimeout(120_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);

  // Nothing changed yet: both halves greyed, and both seen.
  await open(page);
  await expect(button(page, "Undo")).toBeDisabled();
  await expect(button(page, "Redo")).toBeDisabled();
  expect(await lines(page)).toEqual(ALL);
  await shot(page, "360");
  await page.setViewportSize({ width: 390, height: 780 });
  expect(await lines(page)).toEqual(ALL);
  await shot(page, "390");
  await page.setViewportSize({ width: 320, height: 640 });
  expect((await lines(page)).join(" | ")).toBe(ALL.join(" | "));
  await shot(page, "320");
  const big = await page.addStyleTag({ content: ".phone-sheet :is(button, input, span) { font-size: 20px !important; }" });
  expect((await lines(page)).join(" | ")).toBe(ALL.join(" | "));
  await big.evaluate((e) => (e as Element).remove());
  await page.setViewportSize({ width: 360, height: 740 });
  await tools(page).tap();
  await expect(menu(page)).toHaveCount(0);

  // A part picked: what can be done with it stands under the tools; what is pressed again keeps the menu.
  const sheet = async () => Object.values((await me!.call("state.get", {}))!.project.sheets)[0]!;
  // With the whole sheet in view a finger is on the pin; its card names the part.
  const part = (await sheet()).symbols.find((s) => /^U\d/.test(s.fields["Reference"] ?? ""))!, ref = part.fields["Reference"]!;
  const turned = async () => (await sheet()).symbols.find((s) => s.uuid === part.uuid)!.rotation;
  const v = JSON.parse((await page.locator("canvas.viewer").first().getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  const box = (await page.locator("canvas.viewer").first().boundingBox())!;
  await page.touchscreen.tap(box.x + part.at.x * v.scale + v.ox, box.y + part.at.y * v.scale + v.oy);
  await page.getByRole("complementary", { name: `Pin ${ref}.` }).getByRole("button", { name: new RegExp(`^${ref} `) }).tap();
  await expect(page.getByRole("button", { name: `Tools: ${ref}` })).toBeVisible();
  await open(page);
  for (const name of ["Value", "Rotate", "Delete", "Let go"]) await expect(button(page, name)).toBeVisible();
  const picked = await lines(page);
  expect([picked[0], ...picked.slice(1 - ALL.length)]).toEqual([ALL[0], ...ALL.slice(1)]);
  await shot(page, "picked");
  await button(page, "Rotate").tap();
  await expect.poll(turned).not.toBe(part.rotation);
  await expect(button(page, "Undo")).toBeEnabled();
  await expect(button(page, "Redo")).toBeDisabled();
  await button(page, "Undo").tap();
  await expect.poll(turned).toBe(part.rotation);
  await expect(button(page, "Undo")).toBeDisabled();
  await expect(button(page, "Redo")).toBeEnabled();
  await shot(page, "redo");
  await button(page, "Redo").tap();
  await expect.poll(turned).not.toBe(part.rotation);
  await expect(button(page, "Redo")).toBeDisabled();
  await button(page, "Undo").tap();
  await expect.poll(turned).toBe(part.rotation);
  await button(page, "Let go").tap();

  // Checks, once, lit while the findings show.
  await open(page);
  await expect(button(page, "Checks")).toHaveAttribute("aria-pressed", "false");
  await button(page, "Checks").tap();
  await expect(page.locator(".toast")).toContainText("Electrical check");
  await expect(menu(page)).toHaveCount(0);
  await open(page);
  await expect(button(page, "Checks")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Checks").tap();

  // View only takes the drawing tools away, and gives them back.
  await open(page);
  await button(page, "View only").tap();
  expect(await lines(page)).toEqual(LOOK);
  await shot(page, "view-only");
  await button(page, "View only").tap();
  await expect(button(page, "Wire")).toBeVisible();

  // Export…: KiCad is in sight, one tap away.
  await button(page, "Export…").tap();
  await expect(menu(page)).toHaveCount(0);
  const kicad = page.getByRole("dialog", { name: "Export" }).locator('[data-export="kicad"]').getByRole("button", { name: "Write" });
  await expect(kicad).toBeInViewport({ ratio: 1 });
  await shot(page, "export");
  await kicad.tap();
  await expect(page.getByRole("dialog", { name: "Export" })).toHaveCount(0);
  await expect(page.locator(".toast")).toContainText(/KiCad|export/i, { timeout: 30_000 });
});
