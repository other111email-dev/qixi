/**
 * Ink embedded in 3D (batch 25 L4, Niulang D0220), no model: on a 60 × 40 × 10 plate with a Ø8 hole made in Niulang,
 * Ben draws on the 3D view a wavy line on the top face, a circle round the hole, a line from corner to corner and a
 * note in empty space. Each is kept with its reading in the model (ink file v2): on the faces, a ring about the
 * hole's axis, exactly those two corners, hung at the part's depth. Turned away, the view draws them in the model
 * (no 2D ghosts) and still offers Back; "Keep it flat" makes one 2D view ink again (a ghost from other cameras).
 * Niulang 0222: the pill is named by direction ("From front-right, above"), no longer "Back to this view".
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5260 npx playwright test -c niulang/playwright.config.ts --workers=1 ink3d.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { inkOnFaces } from "./ink-faces.ts";
import { connectSession } from "@zhinu/core";
// The clicks on the 3D view were placed for a 3D window about 1000 px wide (its width at 1360 px before batch 34 d1
// opened the Files window at start); 1600 px gives it that room again, with Files open (batch 35 z1).
test.use({ viewport: { width: 1600, height: 820 } });

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
type V3 = [number, number, number];
type T = { project(p: V3): { x: number; y: number }; setCamera(c: unknown): void };
type World = { stroke: string; kind: string; words: string; segment?: { from: number[]; to: number[] }; ring?: { center: number[]; hole: number } };
type Mark = { id: string; strokes: { id: string }[]; world?: World[] };

async function screen(page: Page, pts: V3[]): Promise<{ x: number; y: number }[]> {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const ps = await page.evaluate((p) => p.map((q) => (window as unknown as { niulangTest: T }).niulangTest.project(q)), pts);
  return ps.map((p) => ({ x: box.x + p.x, y: box.y + p.y }));
}
async function stroke(page: Page, pts: { x: number; y: number }[]) {
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 2 });
  await page.mouse.up();
}
async function camera(page: Page, c: { position: V3; target: V3 }) {
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(400);
    await page.evaluate((cc) => (window as unknown as { niulangTest: T }).niulangTest.setCamera({ ...cc, up: [0, 0, 1] }), c);
  }
}
const drawOff = async (page: Page) => { await page.keyboard.press("d"); await expect(page.locator(".uink[data-drawing=on]")).toHaveCount(0); };
const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });

test("Niulang: ink on the 3D view lies on the part, reads holes, corners and notes, and can be kept flat", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-ink3d";
  const marks = async () => {
    const out: Mark[] = [];
    for (const s of ((await ben.call("kb.ink.list", {})) as { spaces: { space: string }[] }).spaces) if (s.space.startsWith(`view:${item}@`)) out.push(...((await ben.call("kb.ink.get", { space: s.space })) as { ink: Mark[] }).ink);
    return out;
  };
  const kinds = async () => (await marks()).flatMap((m) => (m.world ?? []).map((w) => w.kind));
  try {
    const rect = { plane: plane(0), elements: [
      { id: "b", type: "line", from: [-30, -20], to: [30, -20] }, { id: "r", type: "line", from: [30, -20], to: [30, 20] },
      { id: "t", type: "line", from: [30, 20], to: [-30, 20] }, { id: "l", type: "line", from: [-30, 20], to: [-30, -20] },
    ] };
    await ben.call("niulang.feature.add", { item, itemTitle: "E2E ink plate", feature: { feature: "pad", title: "Plate", sketch: rect, length: 10 } });
    await ben.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Hole", type: "through-all", sketch: { plane: plane(10), elements: [{ id: "c", type: "circle", center: [0, 0], radius: 4 }] } } });

    await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
    await page.goto(`/?item=${item}`);
    await loaded(page);
    const drawn = { position: [40, -70, 90] as V3, target: [0, 0, 5] as V3 };
    await camera(page, drawn);

    await inkOnFaces(page);
    // 1. A wavy line on the top face: on the face.
    const wavy: V3[] = Array.from({ length: 16 }, (_, i) => [-22 + (44 * i) / 15, -12 + 2 * Math.sin(i / 2), 10]);
    await stroke(page, await screen(page, wavy));
    await expect.poll(kinds, { timeout: 15_000 }).toEqual(["surface"]);
    await expect(page.getByTestId("ink-read")).toContainText("drawn on the part");
    // 2. A circle round the hole: a ring about its axis.
    const ring: V3[] = Array.from({ length: 33 }, (_, i) => [7 * Math.cos((i / 32) * 2 * Math.PI), 7 * Math.sin((i / 32) * 2 * Math.PI), 10]);
    await stroke(page, await screen(page, ring));
    await expect.poll(kinds, { timeout: 15_000 }).toEqual(["surface", "ring"]);
    await expect(page.getByTestId("ink-read")).toContainText("a ring round the Ø8 hole at (0, 0, 10)");
    // 3. A line from corner to corner (batch 17 item 12): exactly those corners.
    const [a, b] = await screen(page, [[-30, -20, 10], [30, -20, 10]]);
    await stroke(page, Array.from({ length: 14 }, (_, i) => ({ x: a!.x + ((b!.x - a!.x) * i) / 13, y: a!.y + ((b!.y - a!.y) * i) / 13 + (i % 2 ? 1 : -1) })));
    await expect.poll(kinds, { timeout: 15_000 }).toEqual(["surface", "ring", "segment"]);
    const seg = (await marks()).flatMap((m) => m.world ?? []).find((w) => w.kind === "segment")!;
    expect(seg.segment).toMatchObject({ from: [-30, -20, 10], to: [30, -20, 10] });
    await expect(page.getByTestId("ink-read")).toContainText("a line from corner (-30, -20, 10) to corner (30, -20, 10), 60 mm apart");
    // 4. A note in empty space (top left of the view): hung at the part's depth.
    const box = (await page.getByTestId("viewer").boundingBox())!;
    await stroke(page, Array.from({ length: 10 }, (_, i) => ({ x: box.x + 60 + 8 * i, y: box.y + 70 + 4 * Math.sin(i) })));
    await expect.poll(kinds, { timeout: 15_000 }).toEqual(["surface", "ring", "segment", "hung"]);
    await drawOff(page);

    // Turned away: all four drawn in the model (no 2D ghosts), Back still offered.
    await camera(page, { position: [-80, -30, 60], target: [0, 0, 5] });
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-in-model", "4");
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-count", "0");
    // Named by where the camera looked from (Niulang 0222), not "view N".
    await expect(page.getByTestId("back-view")).toHaveText("From front-right, above");

    // Back, and keep the note flat: it is 2D view ink again, a ghost from the other camera.
    await page.getByTestId("back-view").click();
    await expect(page.getByTestId("ink-read")).toContainText("a note off the part");
    await page.getByTestId("ink-keep-flat").click();
    await expect.poll(kinds, { timeout: 15_000 }).toEqual(["surface", "ring", "segment", "flat"]);
    await expect(page.getByTestId("ink-read")).toHaveCount(0);
    await camera(page, { position: [-80, -30, 60], target: [0, 0, 5] });
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-in-model", "3");
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-count", "1");
  } finally {
    for (const s of ((await ben.call("kb.ink.list", {})) as { spaces: { space: string }[] }).spaces) if (s.space.startsWith(`view:${item}@`)) await ben.call("kb.ink.remove", { space: s.space, ids: ((await ben.call("kb.ink.get", { space: s.space })) as { ink: { id: string }[] }).ink.map((i) => i.id) });
    ben.close();
  }
});
