/**
 * Drawings step 1 (batch 20 item E, Niulang D0174–D0178): a plate with a hole made through the commands; Shift+O
 * on its 3D view opens its drawing in its own window (made on the way: front, top, right, iso); clicking the
 * plate's top and bottom lines in the front view adds its 10 mm thickness; a circle in the top view, then Enter,
 * its Ø8; the strip shows the window's keys; P writes the PDF; a Chinese note added through the session shows in the window (batch 22 J).
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5325 npx playwright test -c niulang/playwright.config.ts --workers=1 drawing.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const plate = { title: "Plate 40 × 20", plane: plane(0), elements: [
  { id: "bottom", type: "line", from: [-20, -10], to: [20, -10] }, { id: "right", type: "line", from: [20, -10], to: [20, 10] },
  { id: "top", type: "line", from: [20, 10], to: [-20, 10] }, { id: "left", type: "line", from: [-20, 10], to: [-20, -10] },
] };
const hole = { title: "Hole", plane: plane(10), elements: [{ id: "c", type: "circle", center: [0, 0], radius: 4 }] };

/** A view line's centre on the page, by what it is: the highest / lowest horizontal line, or the largest circle. */
async function linePoint(page: Page, view: string, which: "top" | "bottom" | "circle") {
  return page.evaluate(([v, w]) => {
    const els = [...document.querySelectorAll(`[data-testid=drawing-window] [data-view="${v}"].hit`)] as SVGGraphicsElement[];
    const boxes = els.map((e) => ({ e, r: e.getBoundingClientRect(), tag: e.tagName.toLowerCase() }));
    const pick = w === "circle"
      ? boxes.filter((b) => b.tag === "circle").sort((a, b) => b.r.width - a.r.width)[0]
      : boxes.filter((b) => b.tag === "line" && b.r.height < 4 && b.r.width > 20).sort((a, b) => (w === "top" ? a.r.top - b.r.top : b.r.top - a.r.top))[0];
    if (!pick) return undefined;
    return pick.tag === "circle" ? { x: pick.r.left + pick.r.width / 2, y: pick.r.top + 1 } : { x: pick.r.left + pick.r.width / 2, y: pick.r.top + pick.r.height / 2 };
  }, [view, which] as const);
}

test("Niulang drawing: Shift+O opens the part's drawing; two clicks dimension the thickness, a circle and Enter its Ø", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item: "e2e-drawing", itemTitle: "Drawing plate", feature: { feature: "pad", title: "Plate", sketch: plate, length: 10 } });
  await ben.call("niulang.feature.add", { item: "e2e-drawing", feature: { feature: "pocket", title: "Hole", sketch: hole, type: "through-all", length: 10 } });
  ben.close();
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-drawing");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  // The 3D view's strip offers it; Shift+O opens it.
  await expect(page.getByTestId("key-strip")).toContainText("Drawing");
  await page.getByTestId("viewer").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Shift+O");
  const win = page.getByTestId("drawing-window");
  await expect(win).toBeVisible({ timeout: 60_000 });
  await expect(win.locator("svg")).toBeVisible();
  await expect(page.getByTestId("drawing-info")).toContainText("A4 third-angle");
  await expect(win.locator('[data-view="iso"]').first()).toBeAttached();

  // Two clicks in the front view: the plate's top and bottom → 10.
  const top = await linePoint(page, "front", "top");
  const bottom = await linePoint(page, "front", "bottom");
  expect(top && bottom).toBeTruthy();
  await page.mouse.click(top!.x, top!.y);
  await expect(page.getByTestId("drawing-strip")).toContainText("Dimension");
  await page.mouse.click(bottom!.x, bottom!.y);
  await expect(page.getByTestId("drawing-info")).toContainText("Added 10 in the front view", { timeout: 30_000 });
  await expect(win.locator("text", { hasText: /^10$/ })).toHaveCount(1);

  // The hole in the top view: a circle, then Enter → Ø8.
  const c = await linePoint(page, "top", "circle");
  expect(c).toBeTruthy();
  await page.mouse.click(c!.x, c!.y);
  await expect(page.getByTestId("drawing-info")).toContainText("Enter for its Ø");
  await win.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("drawing-info")).toContainText("Added Ø8 in the top view", { timeout: 30_000 });

  // Esc leaves the tool; P writes the PDF next to the part.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("drawing-strip")).toContainText("PDF");
  await page.keyboard.press("p");
  await expect(page.getByTestId("drawing-info")).toContainText(/Wrote .*views\/drawing\/derived\/drawing-e2e-drawing\.pdf \(PDF/, { timeout: 30_000 });

  // A Chinese note through the session (batch 22 item J, Niulang D0201): the window shows it in the notes block,
  // and P writes the PDF with the CJK font embedded.
  const ben2 = await session({ kind: "human", id: "Ben" });
  await ben2.call("niulang.drawing.edit", { drawing: "drawing-e2e-drawing", addNote: "未注倒角 C0.5" });
  ben2.close();
  await expect(win.locator("text", { hasText: "未注倒角 C0.5" })).toHaveCount(1, { timeout: 30_000 });
  await expect(win.locator("text", { hasText: /^NOTES$/ })).toHaveCount(1);
  await win.focus();
  await page.keyboard.press("p");
  await expect(page.getByTestId("drawing-info")).toContainText(/Wrote .*drawing-e2e-drawing\.pdf \(PDF/, { timeout: 30_000 });
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/drawing.png` });
});
