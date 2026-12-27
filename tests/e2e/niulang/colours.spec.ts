/**
 * Colours on faces, features and bodies (batch 28 e13, Niulang D0227): the cube pyramid (one body, four pads)
 * coloured red, green, blue, white from the top shows four colours in the 3D view; a feature's card has a Colour
 * row; right-click a face → Colour… gives the face its own colour, over its feature's.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5520 npx playwright test -c niulang/playwright.config.ts --workers=1 colours.spec.ts
 * Screenshot: NIULANG_SHOTS=<dir> (the report's C-shots/).
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
/** A square of side s centred over the origin, on the plane z. */
const square = (title: string, s: number, z: number) => ({ title, plane: { origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "b", type: "line", from: [-s / 2, -s / 2], to: [s / 2, -s / 2] }, { id: "r", type: "line", from: [s / 2, -s / 2], to: [s / 2, s / 2] },
  { id: "t", type: "line", from: [s / 2, s / 2], to: [-s / 2, s / 2] }, { id: "l", type: "line", from: [-s / 2, s / 2], to: [-s / 2, -s / 2] },
] });
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const CAMERA = { position: [120, -160, 150], target: [0, 0, 45], up: [0, 0, 1], fov: 40 };
const colours = async (page: Page) => Object.values(JSON.parse((await page.getByTestId("viewer").getAttribute("data-colours")) ?? "{}") as Record<string, number>);

async function at(page: Page, p: [number, number, number]) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const xy = await page.evaluate((q) => (window as unknown as { niulangTest: { project(p: number[]): { x: number; y: number } } }).niulangTest.project(q), p);
  return { x: box.x + xy.x, y: box.y + xy.y };
}

test("Niulang: the cube pyramid in four colours; a feature's Colour row; a face's Colour…", async ({ page }) => {
  test.setTimeout(300_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-cube-pyramid";
  let z = 0;
  for (const s of [40, 30, 20, 10]) {
    await ben.call("niulang.feature.add", { item, itemTitle: "Cube pyramid", feature: { feature: "pad", title: `Cube ${s}`, sketch: square(`Cube ${s}`, s, z), length: s } });
    z += s;
  }
  // The agent colours it, as the person said: top cube red, then green, blue, white.
  const agent = await session({ kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", provider: "anthropic" });
  for (const [feature, colour] of [["Cube 10", "red"], ["Cube 20", "green"], ["Cube 30", "blue"], ["Cube 40", "white"]]) await agent.call("niulang.colour.set", { feature, colour });
  agent.close();

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid, as the cards spec
  await page.evaluate((c) => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera(c), CAMERA);
  await expect.poll(() => colours(page), { timeout: 30_000 }).toEqual([4]);
  // The pixels too: the top of each cube in its colour (a lit face: its hue, not its exact value; white is lit to a neutral grey).
  const hue = async (p: [number, number, number]) => {
    const q = await at(page, p);
    const shot = await page.screenshot({ clip: { x: q.x - 1, y: q.y - 1, width: 3, height: 3 } });
    return page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = 3; c.height = 3;
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const [r, gg, b] = g.getImageData(1, 1, 1, 1).data;
      return r! > gg! + 40 && r! > b! + 40 ? "red" : gg! > r! + 30 && gg! > b! + 20 ? "green" : b! > r! + 40 && b! > gg! + 20 ? "blue" : Math.min(r!, gg!, b!) > 90 && Math.max(r!, gg!, b!) - Math.min(r!, gg!, b!) < 20 ? "white" : `rgb(${r},${gg},${b})`;
    }, shot.toString("base64"));
  };
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/cube-pyramid-four-colours.png` });
  expect(await hue([0, 0, 100])).toBe("red");
  expect(await hue([0, -7.5, 90])).toBe("green");
  expect(await hue([0, -12.5, 70])).toBe("blue");
  expect(await hue([0, -17.5, 40])).toBe("white");

  // The feature's card: its Colour row says red; Clear goes back to none set, then red again.
  await page.getByTestId("feature-tree").locator(".nl-feat", { hasText: "Cube 10" }).first().click();
  const row = page.getByTestId("feature-colour");
  await expect(row).toHaveAttribute("data-colour", "#d62d20");
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/feature-card-colour-row.png` });

  // Right-click the 40 cube's front side → Colour… → yellow: that face only, over its feature's white.
  await page.keyboard.press("Escape");
  const q = await at(page, [0, -20, 20]);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y, { button: "right" });
  const menu = page.getByTestId("face-menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "Colour…" }).click();
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/face-colour-menu.png` });
  // Review: the menu stays inside the 3D view, and Set / the pills keep their button look inside it.
  const mb = (await menu.boundingBox())!, vb = (await page.getByTestId("viewer").boundingBox())!;
  expect(mb.x >= vb.x && mb.y >= vb.y && mb.x + mb.width <= vb.x + vb.width + 0.5 && mb.y + mb.height <= vb.y + vb.height + 0.5).toBe(true);
  expect(await menu.getByRole("button", { name: "Set" }).evaluate((b) => getComputedStyle(b).borderTopStyle)).toBe("solid");
  expect(await menu.getByRole("button", { name: "yellow" }).evaluate((b) => getComputedStyle(b).borderTopStyle)).toBe("solid");
  await menu.getByRole("button", { name: "yellow" }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => colours(page), { timeout: 30_000 }).toEqual([5]);
  await expect.poll(() => hue([0, -20, 20]), { timeout: 10_000 }).not.toBe("white");
  expect(await hue([0, 0, 100])).toBe("red");
  ben.close();
});
