/**
 * Any stroke that starts on the 3D window is in 3D (Qixi Q0088, batch 50 item 6). Ben, 2026-12-26: "Sometimes i might
 * draw circle that doesn't start touching part. So instead, have any stroke that starts on 3d window be 3d." Drawn with
 * D on a 60 × 40 × 10 plate with a Ø8 hole: circles started beside the part, round a corner, round the hole and in empty
 * space, one that runs out of the window and one that starts in another; then the camera turns. Flat ink stays flat
 * through Undo and a new colour until "Put it in 3D".
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5405 npx playwright test -c niulang/playwright.config.ts --workers=1 b50-c-ink-3d-window.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

test.use({ viewport: { width: 1600, height: 820 } });
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = process.env.ZHINU_SHOTS;
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Call>;
type V3 = [number, number, number];
type Pt = { x: number; y: number };
type T = { project(p: V3): Pt; setCamera(c: unknown): void; camera(): { position: V3 }; ink3d(): { ghosts: number } };
type World = { kind: string; words: string; points: number[][]; marker?: { at: number[] }; ring?: { center: number[] } };
type Mark = { id: string; at: string; strokes: { id: string; color: string; points: Pt[] }[]; space: { size: [number, number] }; world?: World[] };
type Across = { id: string; anchors: { space: { type: string } }[] };
/** A plate of its own for each test. */
let item = "";
const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const FRONT = { position: [40, -70, 90] as V3, target: [0, 0, 5] as V3 };
const LEFT = { position: [-80, -30, 60] as V3, target: [0, 0, 5] as V3 };

let ben: Call;
const marks = async () => {
  const out: Mark[] = [];
  for (const s of ((await ben.call("kb.ink.list", {})) as { spaces: { space: string }[] }).spaces) if (s.space.startsWith(`view:${item}@`)) out.push(...((await ben.call("kb.ink.get", { space: s.space })) as { ink: Mark[] }).ink);
  return out.sort((a, b) => (a.at < b.at ? -1 : 1));
};
const kinds = async () => (await marks()).map((m) => (m.world ?? []).map((w) => w.kind).join() || "none");
const across = async () => ((await ben.call("kb.ink.across.list", {})) as { across: Across[] }).across;
const clear = async () => {
  for (const s of ((await ben.call("kb.ink.list", {})) as { spaces: { space: string }[] }).spaces) {
    if (!s.space.startsWith(`view:${item}@`)) continue;
    const ids = ((await ben.call("kb.ink.get", { space: s.space })) as { ink: Mark[] }).ink.map((m) => m.id);
    if (ids.length) await ben.call("kb.ink.remove", { space: s.space, ids });
  }
  const ids = (await across()).map((a) => a.id);
  if (ids.length) await ben.call("kb.ink.across.remove", { ids });
};

test.beforeEach(async ({ page }, info) => {
  item = `e2e-b50-ink-${info.line}`;
  ben = await session();
  const rect = { plane: plane(0), elements: [
    { id: "b", type: "line", from: [-30, -20], to: [30, -20] }, { id: "r", type: "line", from: [30, -20], to: [30, 20] },
    { id: "t", type: "line", from: [30, 20], to: [-30, 20] }, { id: "l", type: "line", from: [-30, 20], to: [-30, -20] },
  ] };
  await ben.call("niulang.feature.add", { item, itemTitle: "E2E b50 plate", feature: { feature: "pad", title: "Plate", sketch: rect, length: 10 } });
  await ben.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Hole", type: "through-all", sketch: { plane: plane(10), elements: [{ id: "c", type: "circle", center: [0, 0], radius: 4 }] } } });
  await clear();
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await camera(page, FRONT);
});
test.afterEach(async () => {
  await clear();
  ben.close();
});

async function camera(page: Page, c: { position: V3; target: V3 }) {
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(400);
    await page.evaluate((cc) => (window as unknown as { niulangTest: T }).niulangTest.setCamera({ ...cc, up: [0, 0, 1] }), c);
  }
}
async function at(page: Page, p: V3): Promise<Pt> {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const q = await page.evaluate((v) => (window as unknown as { niulangTest: T }).niulangTest.project(v), p);
  return { x: box.x + q.x, y: box.y + q.y };
}
async function stroke(page: Page, pts: Pt[]) {
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 2 });
  await page.mouse.up();
}
/** A circle on screen, from `from` (radians, 0 = right, π = left) all the way round. */
const circle = (c: Pt, r: number, from = 0): Pt[] => Array.from({ length: 33 }, (_, i) => ({ x: c.x + r * Math.cos(from + (i / 32) * 2 * Math.PI), y: c.y + r * Math.sin(from + (i / 32) * 2 * Math.PI) }));
const draw = async (page: Page, on: boolean) => {
  await page.keyboard.press("d");
  await expect(page.locator(".uink")).toHaveAttribute("data-drawing", on ? "on" : "off");
};
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
/** Does a loop of points on screen go round a point (its turning about it)? */
const goesRound = (loop: Pt[], p: Pt) => {
  let turn = 0;
  for (let i = 1; i <= loop.length; i++) {
    const a = loop[i - 1]!, b = loop[i % loop.length]!;
    const d = Math.atan2(b.y - p.y, b.x - p.x) - Math.atan2(a.y - p.y, a.x - p.x);
    turn += Math.atan2(Math.sin(d), Math.cos(d));
  }
  return Math.abs(turn) > 5.5;
};

test("circles drawn with D, started beside the part, round a corner, round a hole and in empty space, turn with the camera", async ({ page }) => {
  test.setTimeout(180_000);
  await draw(page, true);
  await expect(page.locator(".uink")).toHaveAttribute("data-scope", "in3d");
  // 1. Round part of the back edge, started in empty space above it.
  const edge: V3 = [-14, 20, 10], corner: V3 = [30, -20, 10];
  const start = circle(await at(page, edge), 48, -Math.PI / 2);
  await stroke(page, start);
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["surface"]);
  await expect(page.getByTestId("ink-read")).toContainText("a loop on the plane of");
  // 2. Round a corner, started beside it.
  await stroke(page, circle(await at(page, corner), 30));
  await expect.poll(async () => (await kinds()).at(-1), { timeout: 15_000 }).toBe("marker");
  // 3. Round the hole.
  await stroke(page, circle(await at(page, [0, 0, 10]), 45));
  await expect.poll(async () => (await kinds()).at(-1), { timeout: 15_000 }).toBe("ring");
  // 4. In empty space.
  const box = (await page.getByTestId("viewer").boundingBox())!;
  await stroke(page, circle({ x: box.x + 110, y: box.y + box.height - 110 }, 35));
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["surface", "marker", "ring", "hung"]);
  // Turned with Draw still on: what hangs in space stays in sight too.
  const ghosts = () => page.evaluate(() => (window as unknown as { niulangTest: T }).niulangTest.ink3d().ghosts);
  await camera(page, LEFT);
  await expect.poll(ghosts).toBe(1);
  await camera(page, FRONT);
  await draw(page, false);
  await shot(page, "2-drawn-with-d");

  // Turned: all four in the model, none a 2D ghost, and each still round what it was drawn round.
  await camera(page, LEFT);
  await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-in-model", "4");
  await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-count", "0");
  await shot(page, "3-turned");
  const list = (await marks()).map((m) => m.world![0]!);
  const seen = async (w: World) => Promise.all(w.points.map((p) => at(page, p as V3)));
  expect(goesRound(await seen(list[0]!), await at(page, edge)), "round the edge").toBe(true);
  expect(list[1]!.marker!.at).toEqual(corner);
  expect(goesRound(await seen(list[2]!), await at(page, [0, 0, 10])), "round the hole").toBe(true);

  // Undo and Redo: the last one goes and comes back in 3D.
  await draw(page, true);
  await page.keyboard.press("u");
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["surface", "marker", "ring"]);
  await page.keyboard.press("r");
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["surface", "marker", "ring", "hung"]);
  await draw(page, false);
});

test("the eraser takes a stroke from any camera, where it is seen, and Undo brings it back", async ({ page }) => {
  test.setTimeout(180_000);
  // Parts are clear by default, and ink is seen through them: solid here.
  await page.keyboard.press("t");
  const BELOW = { position: [40, -70, -80] as V3, target: [0, 0, 5] as V3 };
  await draw(page, true);
  await stroke(page, circle(await at(page, [30, -20, 10]), 30));
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["marker"]);
  await stroke(page, [await at(page, [-24, -12, 10]), await at(page, [-20, -4, 10]), await at(page, [-24, 4, 10]), await at(page, [-20, 12, 10])]);
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["marker", "surface"]);
  const over = async (p: V3) => { const q = await at(page, p); await stroke(page, [{ x: q.x - 14, y: q.y - 14 }, q, { x: q.x + 4, y: q.y + 4 }]); };
  // From below, the stroke on the top face is behind the plate: nothing to erase there.
  await camera(page, BELOW);
  await page.keyboard.press("e");
  await over([-20, -4, 10]);
  await page.waitForTimeout(1500);
  expect(await kinds()).toEqual(["marker", "surface"]);
  // From the left it is seen: it goes, and only it.
  await camera(page, LEFT);
  await shot(page, "5-before-erase");
  await over([-20, -4, 10]);
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["marker"]);
  await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-in-model", "1");
  await shot(page, "6-erased");
  await page.keyboard.press("u");
  await expect.poll(async () => (await kinds()).sort(), { timeout: 15_000 }).toEqual(["marker", "surface"]);
  await draw(page, false);
});

test("the wheel doesn't zoom in the middle of a stroke, and does after it", async ({ page }) => {
  const eye = () => page.evaluate(() => (window as unknown as { niulangTest: T }).niulangTest.camera().position);
  await draw(page, true);
  const c = circle(await at(page, [30, -20, 10]), 30), before = await eye();
  await page.mouse.move(c[0]!.x, c[0]!.y);
  await page.mouse.down();
  for (const [i, p] of c.slice(1).entries()) {
    await page.mouse.move(p.x, p.y);
    if (i === 15) await page.mouse.wheel(0, -300);
  }
  await page.waitForTimeout(300);
  expect(await eye()).toEqual(before);
  await page.mouse.up();
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["marker"]);
  await page.mouse.wheel(0, -300);
  await expect.poll(eye).not.toEqual(before);
  await draw(page, false);
});

test("a stroke that runs out of the 3D window is that window's, whole; one started in another window stays flat", async ({ page }) => {
  test.setTimeout(180_000);
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const files = page.locator(".dv-groupview").filter({ hasNot: page.getByTestId("viewer") }).first();
  const other = (await files.boundingBox())!;
  const inOther = { x: other.x + other.width / 2, y: other.y + other.height / 2 };
  const from = await at(page, [10, 5, 10]);
  const line = (a: Pt, b: Pt) => Array.from({ length: 21 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / 20, y: a.y + ((b.y - a.y) * i) / 20 + 6 * Math.sin(i) }));
  await draw(page, true);
  await stroke(page, line(from, inOther));
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["hung"]);
  expect(await across()).toEqual([]);
  // Every point is kept, also those past the window's edge.
  const m = (await marks())[0]!;
  const xs = m.strokes[0]!.points.map((p) => p.x);
  expect(Math.min(...xs) < -20 || Math.max(...xs) > m.space.size[0] + 20, "runs past the edge").toBe(true);
  await shot(page, "4-ran-out");

  // The other way round: kept once across the two windows, its 3D piece flat, as before.
  await stroke(page, line(inOther, { x: box.x + box.width / 2, y: box.y + 60 }));
  await expect.poll(async () => (await across()).length, { timeout: 15_000 }).toBe(1);
  expect((await across())[0]!.anchors.map((a) => a.space.type)).toContain("view");
  expect(await kinds()).toEqual(["hung"]);
  await draw(page, false);
});

test("flat ink stays flat through a new colour, Clear and Undo, until Put it in 3D", async ({ page }) => {
  test.setTimeout(180_000);
  await draw(page, true);
  await page.keyboard.press("Shift+D");
  await expect(page.locator(".uink")).toHaveAttribute("data-scope", "flat");
  const ring = circle(await at(page, [0, 0, 10]), 45);
  await stroke(page, ring);
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["flat"]);
  await expect(page.getByTestId("ink-flat")).toContainText("1 flat stroke");
  // Back in 3D: what is there doesn't change, not by a new colour nor by Clear and Undo.
  await page.keyboard.press("Shift+D");
  await expect(page.locator(".uink")).toHaveAttribute("data-scope", "in3d");
  await page.keyboard.press("v");
  await page.mouse.click(ring[0]!.x, ring[0]!.y);
  await page.keyboard.press("2");
  await expect.poll(async () => (await marks()).map((m) => m.strokes[0]!.color), { timeout: 15_000 }).toEqual(["blue"]);
  expect(await kinds()).toEqual(["flat"]);
  await page.keyboard.press("c");
  await expect.poll(kinds, { timeout: 15_000 }).toEqual([]);
  await page.keyboard.press("u");
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["flat"]);
  await page.keyboard.press("p");
  await draw(page, false);
  await shot(page, "5-put-it-in-3d");

  // Put it in 3D: read from its own camera, where it is; Keep it flat takes it back.
  await page.getByTestId("ink-put-3d").click();
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["ring"]);
  await expect(page.getByTestId("ink-read")).toContainText("a ring round the Ø8 hole");
  await expect(page.getByTestId("ink-put-3d")).toHaveCount(0);
  await page.getByTestId("ink-keep-flat").click();
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["flat"]);
  await page.getByTestId("ink-put-3d").click();
  await expect.poll(kinds, { timeout: 15_000 }).toEqual(["ring"]);
  // Undo of the colour, made while it was flat: red again, and still in 3D.
  await draw(page, true);
  await page.keyboard.press("u");
  await expect.poll(async () => (await marks()).map((m) => m.strokes[0]!.color), { timeout: 15_000 }).toEqual(["red"]);
  expect(await kinds()).toEqual(["ring"]);
  await draw(page, false);
  await camera(page, LEFT);
  await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-in-model", "1");
  await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-count", "0");
});
