/**
 * The Draw toolbar (D0084), like the Claude app's: Select, Pen, Shapes (line, arrow, rectangle,
 * ellipse, step), Text. Two rectangles with words in them and an arrow between read as a block
 * diagram in plain code; Select moves a drawing and Delete removes it; steps count up.
 */
import { expect, type Page, test } from "@playwright/test";
import { computeNetlist, connectSession, describeInk, type Overlay, type Project, type Stroke } from "@zhinu/core";

const session = () => connectSession(`ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
const strokesOf = (p: Project) => Object.values(p.overlays).filter((o): o is Overlay => o.kind === "ink").flatMap((o) => o.ink!.strokes);

async function drag(page: Page, a: { x: number; y: number }, b: { x: number; y: number }) {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

test("shapes and text make a block diagram; select moves and deletes; steps count up", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  const c = await session();
  const state = async () => (await c.call("state.get", {}))!.project as Project;
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });

  await page.getByRole("button", { name: "Draw", exact: true }).first().click();
  const bar = page.getByRole("toolbar", { name: "Ink" });
  // No Blocks mode any more; the tools are Select, Pen, Shapes, Text.
  await expect(bar.getByRole("button", { name: "Blocks" })).toHaveCount(0);
  for (const name of ["Select", "Pen", "Text"]) await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();

  const cv = (await page.locator("canvas.viewer").first().boundingBox())!;
  const at = (fx: number, fy: number) => ({ x: cv.x + cv.width * fx, y: cv.y + cv.height * fy });

  // The Shapes ▾ button shows the shape in use; it opens the menu.
  const shape = async (name: string) => {
    const menu = page.getByRole("menu", { name: "Shapes" });
    if (!(await menu.isVisible())) await bar.getByRole("button", { name: /^(Shapes|Line|Arrow|Rectangle|Ellipse|Step) ▾$/ }).click();
    await menu.getByRole("menuitemradio", { name }).click();
    await expect(menu).toHaveCount(0);
  };
  await shape("Rectangle");
  await drag(page, at(0.15, 0.6), at(0.35, 0.8));
  await drag(page, at(0.6, 0.6), at(0.85, 0.8));
  // Words in each.
  await bar.getByRole("button", { name: "Text", exact: true }).click();
  for (const [p, words] of [[at(0.18, 0.66), "MCU"], [at(0.63, 0.66), "CAN transceiver"]] as const) {
    await page.mouse.click(p.x, p.y);
    const box = page.getByLabel("Text to write");
    await box.fill(words);
    await box.press("Enter");
    await expect(box).toHaveCount(0);
  }
  // An arrow from one to the other.
  await shape("Arrow");
  await drag(page, at(0.34, 0.7), at(0.61, 0.7));

  await expect.poll(async () => strokesOf(await state()).length).toBe(5);
  const strokes = strokesOf(await state());
  expect(strokes.map((s) => s.shape).sort()).toEqual(["arrow", "rect", "rect", "text", "text"]);
  const p = await state();
  const ink = Object.values(p.overlays).filter((o) => o.kind === "ink");
  expect(describeInk(p, ink, computeNetlist(p)).text).toContain('As a block diagram: "MCU" → "CAN transceiver".');

  // Select the first box and drag it: it moves (a new copy, the old one gone), as one undo step.
  // The MCU box: the rectangle left of the MCU text.
  const rect = (s: Stroke) => s.shape === "rect" && s.points[0]!.x < strokes.find((x) => x.text === "MCU")!.points[0]!.x;
  const before = strokesOf(await state()).find(rect)!;
  await bar.getByRole("button", { name: "Select", exact: true }).click();
  await drag(page, at(0.25, 0.79), at(0.25, 0.89));
  await expect.poll(async () => strokesOf(await state()).find(rect)?.points[0]!.y ?? 0).toBeGreaterThan(before.points[0]!.y + 1);
  expect(strokesOf(await state())).toHaveLength(5);
  // Delete removes the picked one.
  await bar.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(async () => strokesOf(await state()).length).toBe(4);
  // Undo brings it back (where it was moved to).
  await page.keyboard.press("Control+z");
  await expect.poll(async () => strokesOf(await state()).length).toBe(5);

  // Steps: 1, then 2.
  await shape("Step");
  await page.mouse.click(at(0.5, 0.3).x, at(0.5, 0.3).y);
  await page.mouse.click(at(0.55, 0.3).x, at(0.55, 0.3).y);
  await expect.poll(async () => strokesOf(await state()).filter((s) => s.shape === "step").map((s) => s.text).sort()).toEqual(["1", "2"]);

  await page.keyboard.press("Escape");
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  c.close();
});
