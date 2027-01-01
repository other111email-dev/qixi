/**
 * Make an assembly and drive its joint (batch 16 items 1 and 2; Niulang D0086–D0089). Two plates with a pin hole
 * (made through the session, as the chat would), then in the app: New assembly… with both → it opens, the second
 * plate beside the first. Mated into a hinge (concentric on the hole, B's start face on A's end face, then the free
 * turn driven to 30° and kept, then an angle mate there), the Drive row's slider opens it, Y plays and pauses
 * (Loop on), and "Keep this angle" edits the mate.
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 drive.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { cellMenu } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Client = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Client>;
const ben = { kind: "human", id: "Ben" };
// A 40 × 20 plate with a Ø4 pin hole near one end (what rectangleSketch makes, written out: the spec has no workspace imports but @zhinu/core).
const plate = { title: "Rectangle 40 × 20", elements: [
  { id: "bottom", type: "line", from: [0, 0], to: [40, 0] }, { id: "right", type: "line", from: [40, 0], to: [40, 20] },
  { id: "top", type: "line", from: [40, 20], to: [0, 20] }, { id: "left", type: "line", from: [0, 20], to: [0, 0] },
  { id: "hole1", type: "circle", center: [5, 10], radius: 2 },
] };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
/** Plate B's opening as drawn now: the angle its +x makes about z (degrees). */
const drawnOpening = (page: Page) => page.evaluate(() => {
  const t = (window as unknown as { niulangTest: { pose(i: string): { rotate: number[] } | undefined } }).niulangTest.pose("e2e-plate-b")!;
  const [x, y, z, w] = t.rotate as [number, number, number, number];
  return (Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * 180) / Math.PI;
});

test("Niulang: make an assembly of two plates, mate a hinge, drive it with the slider and Y, keep an angle", async ({ page }) => {
  test.setTimeout(240_000);
  const b = await session(ben);
  await b.call("niulang.pad", { item: "e2e-plate-a", itemTitle: "E2E plate A", sketch: plate, length: 2 });
  await b.call("niulang.pad", { item: "e2e-plate-b", itemTitle: "E2E plate B", sketch: plate, length: 2 });

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-plate-a");
  await loaded(page);

  // Item 1: New assembly… from the app (the workspace's right-click on the open part, batch 25 L9).
  await cellMenu(page, "E2E plate A", "New assembly…");
  const form = page.getByRole("form", { name: "New assembly" });
  await form.getByLabel("Assembly title").fill("E2E hinge");
  await expect(form.getByRole("button", { name: "E2E plate A", exact: true })).toHaveAttribute("aria-pressed", "true"); // the open part is picked
  await form.getByRole("button", { name: "E2E plate B", exact: true }).click();
  await form.getByRole("button", { name: "Make it" }).click();
  await expect(page).toHaveURL(/item=e2e-hinge/, { timeout: 30_000 });
  await loaded(page);
  const asm = (await b.call("niulang.assembly.get", { item: "e2e-hinge" })) as { instances: { id: string; transform: { translate: number[] } }[] };
  expect(asm.instances.map((i) => i.id)).toEqual(["e2e-plate-a", "e2e-plate-b"]);
  expect(asm.instances[1]!.transform.translate[0]).toBeCloseTo(50, 3); // beside A (0–40), 10 mm off

  // The hinge, through the session (as the chat or J would).
  const end = (instance: string, ref: string) => ({ instance, ref });
  await b.call("niulang.mate.add", { assembly: "e2e-hinge", mate: { mate: "concentric", title: "Pin", a: end("e2e-plate-b", "Pad 1 side hole1"), b: end("e2e-plate-a", "Pad 1 side hole1") } });
  await b.call("niulang.mate.add", { assembly: "e2e-hinge", mate: { mate: "coincident", title: "B on A", a: end("e2e-plate-b", "Pad 1 start face"), b: end("e2e-plate-a", "Pad 1 end face") } });

  // Item 2: the free turn shows in the Drive row; drive it to 30° and keep the position.
  const row = page.getByTestId("drive-row");
  await expect(row).toBeVisible({ timeout: 30_000 });
  // Both mates in (the second's own choice is listed), and the parts where they put them. The list and the parts are two
  // reads: with the list first, the parts came after the slider's 30°, the turn started anew at 0, and that was kept.
  await expect(row.getByLabel("What to drive").locator("option", { hasText: "B on A" })).toHaveCount(1, { timeout: 30_000 });
  const stands = ((await b.call("niulang.assembly.get", { item: "e2e-hinge" })) as typeof asm).instances[1]!.transform;
  await expect.poll(() => page.evaluate(() => (window as unknown as { niulangTest: { model(): { instances: { id: string; transform: unknown }[] } | undefined } }).niulangTest.model()?.instances.find((i) => i.id === "e2e-plate-b")?.transform), { timeout: 30_000 }).toEqual(stands);
  await row.getByLabel("What to drive").selectOption({ label: "E2E plate B: turn about Pad 1 side hole1's axis" });
  await row.getByTestId("drive-slider").fill("30");
  await expect(row.getByTestId("drive-value")).toHaveText("30°");
  await expect(row.getByTestId("drive-status")).toContainText("ms a frame");
  await row.getByTestId("drive-keep").click();
  await expect.poll(async () => Math.round(Math.abs(((await b.call("niulang.drive", { assembly: "e2e-hinge", instance: "e2e-plate-b", value: 0 })) as { frames: { transforms: Record<string, { rotate: number[] }> }[] }).frames[0]!.transforms["e2e-plate-b"]!.rotate[2]! * 1000)), { timeout: 30_000 }).toBe(Math.round(Math.sin((15 * Math.PI) / 180) * 1000));

  // The angle mate there, then drive it: the slider opens the hinge to 50°. It is added once the keep's own reload and
  // mates read are done, so the page only learns of it as an outside change (kbChanged): it moves nothing (the parts are
  // at 30° already), so the 3D view's quiet reload keeps the model, and the mates must still be read again (batch 37
  // fixD; before, they were read only with a new model, and the option never came when the keep had settled first).
  await page.waitForTimeout(2000);
  await b.call("niulang.mate.add", { assembly: "e2e-hinge", mate: { mate: "angle", title: "Opening", a: end("e2e-plate-b", "Pad 1 side right"), b: end("e2e-plate-a", "Pad 1 side right"), angle: 30 } });
  await expect(row.getByLabel("What to drive").locator("option", { hasText: "Opening (angle)" })).toHaveCount(1, { timeout: 30_000 });
  await row.getByLabel("What to drive").selectOption({ label: "Opening (angle)" });
  await expect(row.getByTestId("drive-value")).toHaveText("30°");
  await row.getByLabel("To (°)").fill("60");
  await row.getByLabel("To (°)").press("Enter");
  // The angle mate's own reload can land after the slider moved and reset the driver to the stored 30° (the race
  // batch 16 met with the second mate; seen again in batch 27's full run under load): move it until it holds.
  await expect(async () => {
    await row.getByTestId("drive-slider").fill("50");
    await expect(row.getByTestId("drive-value")).toHaveText("50°", { timeout: 1000 });
    expect(Math.abs(await drawnOpening(page))).toBeCloseTo(50, 0);
  }).toPass({ timeout: 30_000 });

  // Y plays (Loop is on), Y again pauses; the value moved in between and stays within 0–60°.
  await page.getByTestId("viewer").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("y");
  await expect(row.getByTestId("drive-play")).toHaveText(/Pause/);
  // Until it has moved, not a fixed 1.5 s (batch 41 fx3): Play's first tick moves it by one frame's time only, and
  // under load (the final run's load was ~8 on 4 cores, WebGL drawn in software) that frame's draw alone took longer
  // than 1.5 s, so the second Y was read before the second tick and the value had moved 0.001°.
  await expect.poll(async () => Math.abs(Number(await row.getByTestId("drive-value").getAttribute("data-value")) - 50), { timeout: 30_000 }).toBeGreaterThan(1);
  await page.keyboard.press("y");
  await expect(row.getByTestId("drive-play")).toHaveText(/Play/);
  const v = Number(await row.getByTestId("drive-value").getAttribute("data-value"));
  expect(v).not.toBeCloseTo(50, 0);
  expect(v).toBeGreaterThanOrEqual(0);
  expect(v).toBeLessThanOrEqual(60);

  // Keep this angle: the mate is edited (a normal change by Ben), and the drive reads it from there.
  await row.getByTestId("drive-slider").fill("45");
  await row.getByTestId("drive-keep").click();
  await expect.poll(async () => ((await b.call("niulang.mates.get", { assembly: "e2e-hinge" })) as { mates: { title: string; angle?: number }[] }).mates.find((m) => m.title === "Opening")?.angle, { timeout: 30_000 }).toBeCloseTo(45, 3);
  await expect(row.getByTestId("drive-value")).toHaveText("45°", { timeout: 30_000 });
  b.close();
});
