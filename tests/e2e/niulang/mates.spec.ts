/**
 * Draw to mate (batch 12 item 11, Niulang D0039–D0042): the ecc83 board, lifted and turned out of its
 * enclosure ("ecc83-loose", real-server.ts), mated in from scratch by three arrows drawn in the 3D view
 * with J: P5 → Standoff 2 and P7 → Standoff 4 (concentric), then the board → Standoff 1's top (coincident;
 * it asks "Flush, or keep the gap?", Tab shows the other reading, F flips). Each arrow's ends are named by
 * the server's hit test; Ctrl+Enter keeps. Then it's fully placed and the fit check passes.
 * NIULANG_SHOTS=<dir> writes screenshots.
 */
import { expect, type Page, test } from "@playwright/test";
import { HAS_ECC83_BOARD, NO_ECC83_BOARD } from "../standalone.ts";

const shots = process.env.NIULANG_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const loaded = async (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

type V3 = [number, number, number];
/** Screen points (page px) of model points, through the dev hook the view sets (panels.tsx). */
async function screen(page: Page, what: { hole?: string; standoff?: string; boardMiddle?: true }): Promise<{ x: number; y: number }> {
  const p = await page.evaluate((w) => {
    type T = { translate: V3; rotate: [number, number, number, number] };
    const t = (window as unknown as { niulangTest: { project(p: V3): { x: number; y: number }; model(): { instances: { id: string; transform: T; view: { board?: { holes: { ref: string; at: [number, number]; diameter: number }[]; outline: [number, number][][]; thickness: number }; bodies: { refs: { name: string; geometry: { type: string; origin: V3 } }[] }[] } }[] } } }).niulangTest;
    const rot = (q: T["rotate"], v: V3): V3 => {
      const [x, y, z, s] = q;
      const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
      return [v[0] + s * tx + (y * tz - z * ty), v[1] + s * ty + (z * tx - x * tz), v[2] + s * tz + (x * ty - y * tx)];
    };
    const ap = (tr: T, v: V3): V3 => { const r = rot(tr.rotate, v); return [r[0] + tr.translate[0], r[1] + tr.translate[1], r[2] + tr.translate[2]]; };
    const m = t.model();
    const board = m.instances.find((i) => i.id === "board")!, box = m.instances.find((i) => i.id === "enclosure")!;
    let at: V3;
    if (w.hole) {
      const h = board.view.board!.holes.find((x) => x.ref === w.hole)!;
      at = ap(board.transform, [h.at[0], -h.at[1], board.view.board!.thickness]);
    } else if (w.standoff) {
      const r = box.view.bodies.flatMap((b) => b.refs).find((x) => x.name === w.standoff)!;
      at = ap(box.transform, [r.geometry.origin[0] + 0.8, r.geometry.origin[1] + 0.4, r.geometry.origin[2]]);
    } else {
      const pts = board.view.board!.outline.flat();
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      at = ap(board.transform, [(Math.min(...xs) + Math.max(...xs)) / 2, -(Math.min(...ys) + Math.max(...ys)) / 2, board.view.board!.thickness]);
    }
    return t.project(at);
  }, what);
  const box = (await page.getByTestId("viewer").boundingBox())!;
  return { x: box.x + p.x, y: box.y + p.y };
}

/** Do something that moves the board, and wait until the view shows it moved (its STEP bodies and plates shown again). */
async function andShown(page: Page, f: () => Promise<void>) {
  const before = await page.getByTestId("viewer").getAttribute("data-loaded");
  await f();
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", before ?? "0", { timeout: 20_000 });
}

/** The item's card has the mates, the proposal and the fit (Niulang D0109); closed while drawing so it covers nothing. */
async function openCard(page: Page) {
  if (!(await page.getByTestId("item-card").count())) await page.getByTestId("item-header").click();
  await expect(page.getByTestId("item-card")).toBeVisible();
}
async function closeCard(page: Page) {
  const c = page.getByTestId("item-card");
  if (await c.count()) await c.getByRole("button", { name: "Close" }).click();
  await expect(c).toHaveCount(0);
}

async function arrow(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.getByTestId("viewer").hover();
  await page.keyboard.press("j");
  await expect(page.getByTestId("mate-capture")).toBeVisible();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2 + 12, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

/** Look straight down on the enclosure with the lid hidden, so arrows can reach the standoffs. */
async function topView(page: Page) {
  // The 3D view's show/hide chip (not any button with "lid" in it: draw-model.spec.ts adds an item "E2E lid" to Items).
  await page.locator(".nl-view .nl-tools").getByRole("button", { name: /lid/ }).first().click();
  // Twice, a moment apart: a view still settling after loading frames everything once more.
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(400);
    await page.evaluate(() => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera({ position: [28, 25, 260], target: [28, 25, 0], up: [0, 1, 0] }));
  }
}

test("Niulang: draw to mate, the board into its enclosure from scratch", async ({ page }) => {
  test.skip(!HAS_ECC83_BOARD, NO_ECC83_BOARD);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=ecc83-loose");
  await loaded(page);
  await openCard(page);
  const mates = page.getByTestId("mates");
  await expect(mates).toContainText("None yet");
  await expect(page.getByTestId("key-strip")).not.toContainText("Mate"); // mates are drawn by the agent; the key M stays (Niulang D0189)
  await page.getByRole("button", { name: "Fit check" }).click();
  await expect(page.getByTestId("fit")).toContainText("Doesn't fit");
  await topView(page);

  // Arrow 1: P5 → Standoff 2.
  await closeCard(page);
  // A pick at a hole's centre is the board, also when the board is its STEP body (kicad-cli's, where the hole is
  // empty) and when the enclosure is in front of it seen through (batch 27 night B: "The arrow's tail isn't on a part").
  for (const hole of ["P5", "P7"]) {
    const q = await screen(page, { hole });
    expect(await page.evaluate(([x, y]) => (window as unknown as { niulangTest: { pick(x: number, y: number): { instance: string } | undefined } }).niulangTest.pick(x!, y!)?.instance, [q.x, q.y]), hole).toBe("board");
  }
  // Solid as it opens; seen through while a mate is drawn and proposed, and solid again after (Qixi Q0099).
  const clear = page.getByRole("button", { name: "See through" });
  await expect(clear).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("viewer").hover();
  await page.keyboard.press("j");
  await expect(clear).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(clear).toHaveAttribute("aria-pressed", "false");
  await arrow(page, await screen(page, { hole: "P5" }), await screen(page, { standoff: "Standoff 2" }));
  await openCard(page);
  const prop = page.getByTestId("mate-proposal");
  await expect(prop).toContainText("P5 ⟷ Standoff 2");
  await expect(prop.locator(".chip.on")).toHaveText("concentric");
  await expect(page.getByTestId("mate-hud")).toContainText("Arrow: P5 ⟷ Standoff 2 · concentric");
  await expect(page.getByTestId("mate-arrow")).toBeVisible();
  await shot(page, "mate-1-proposal");
  await page.getByTestId("viewer").hover();
  await andShown(page, () => page.keyboard.press("Control+Enter"));
  await openCard(page);
  await expect(mates.locator(".nl-mate")).toHaveCount(1);
  await expect(clear).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("mates-status")).toContainText("can still slide along z, turn about P5's axis");

  // Arrow 2: P7 → Standoff 4 (the board moved: the points are read again).
  await shot(page, "mate-1-kept");
  await closeCard(page);
  await arrow(page, await screen(page, { hole: "P7" }), await screen(page, { standoff: "Standoff 4" }));
  await openCard(page);
  await expect(prop).toContainText("P7 ⟷ Standoff 4");
  // Ctrl+⌫ drops a drawn proposal; draw it again.
  await page.getByTestId("viewer").hover();
  await page.keyboard.press("Control+Backspace");
  await expect(prop).toHaveCount(0);
  await expect(mates.locator(".nl-mate")).toHaveCount(1);
  await closeCard(page);
  await arrow(page, await screen(page, { hole: "P7" }), await screen(page, { standoff: "Standoff 4" }));
  await openCard(page);
  await expect(prop).toContainText("P7 ⟷ Standoff 4");
  await andShown(page, () => prop.getByRole("button", { name: /Keep/ }).click());
  await openCard(page);
  await expect(mates.locator(".nl-mate")).toHaveCount(2);
  await expect(page.getByTestId("mates-status")).toContainText("can still slide along z");

  // Arrow 3: the board → Standoff 1's top: the board's bottom goes on it; a gap, so it asks.
  await closeCard(page);
  await arrow(page, await screen(page, { boardMiddle: true }), await screen(page, { standoff: "Standoff 1" }));
  await openCard(page);
  await expect(prop).toContainText("ECC83 board bottom ⟷ Standoff 1 · top");
  await expect(page.getByTestId("mate-question")).toContainText(/Flush, or keep the \d+\.\d\d mm gap\?/);
  await expect(page.getByTestId("mate-after")).toContainText("Fully placed");
  await expect(page.getByTestId("mate-fit")).toContainText("✓ Fits");
  await page.getByTestId("viewer").hover();
  await page.keyboard.press("Tab"); // the other reading: keep the gap
  await expect(prop.locator(".chip.on")).toHaveText("distance");
  await expect(prop.getByLabel("Gap in mm")).toHaveClass(/nl-inferred/);
  await page.keyboard.press("Tab"); // parallel faces: an angle reading too (Niulang D0118)
  await expect(prop.locator(".chip.on")).toHaveText("angle");
  await page.keyboard.press("Tab"); // back to flush
  await expect(prop.locator(".chip.on")).toHaveText("coincident");
  await page.keyboard.press("Shift+F"); // flipped (Shift+F since batch 18 item 7; F fits): faces the same way can't hold with the two axes
  await expect(prop).toContainText("flipped");
  await expect(page.getByTestId("mate-after")).toContainText("Over-constrained");
  await page.keyboard.press("Shift+F");
  await expect(page.getByTestId("mate-after")).toContainText("Fully placed");
  await shot(page, "mate-3-proposal");
  await andShown(page, () => page.keyboard.press("Control+Enter"));
  await openCard(page);
  await expect(mates.locator(".nl-mate")).toHaveCount(3);
  await expect(mates).toContainText("fully placed");
  await expect(page.getByTestId("mates-status")).toContainText("Fully placed: ECC83 board on ECC83 enclosure, 0 free movements");

  // Placed: the fit check passes on the mated positions.
  await page.getByRole("button", { name: "Fit check" }).click();
  await expect(page.getByTestId("fit")).toContainText("✓ Fits");
  await expect(page.getByTestId("fit").locator('.nl-finding[data-level="fail"]')).toHaveCount(0);
  await shot(page, "mate-placed");

  // Esc leaves drawing.
  await page.getByTestId("viewer").hover();
  await closeCard(page);
  await page.keyboard.press("j");
  await expect(page.getByTestId("mate-capture")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mate-capture")).toHaveCount(0);
});
