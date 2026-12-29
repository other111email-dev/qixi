/**
 * 3D ink, next step (batch 26 N6, Niulang 0222), no model: on a 60 × 40 × 10 plate with a Ø8 hole made in Niulang,
 * Ben draws a circle round the hole, writes "test" on the top face and draws a cross through the hole. They are read
 * as a ring, text lying on the top face and two marks on the hole (drawn at both ends). The plate gets thicker and
 * then the hole moves: the ring and the text follow (written back to the ink file). Turned away, a click selects the
 * ring and right-click → Show through keeps it in the file. The Older-ink pill is named by direction, with a dot,
 * and its hover lights that view's ink. Screenshots for the report go to $NIULANG_SHOTS when set.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5250 npx playwright test -c niulang/playwright.config.ts --workers=1 ink3d-follow.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { inkOnFaces } from "./ink-faces.ts";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = process.env.NIULANG_SHOTS;
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
type V3 = [number, number, number];
type T = { project(p: V3): { x: number; y: number }; setCamera(c: unknown): void };
type World = { stroke: string; kind: string; words: string; ring?: { center: number[] }; text?: { at: number[]; on: string }; hole?: { ends: number[][]; through: boolean }; through?: { by: string }; lost?: boolean };
type Mark = { id: string; strokes: { id: string; shape?: string }[]; world?: World[] };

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
const shot = async (page: Page, name: string) => { if (SHOTS) await page.getByTestId("viewer").screenshot({ path: `${SHOTS}/${name}.png` }); };

test("Niulang: 3D ink follows its face, text lies on it, a hole is marked, Show through per stroke, named pills (0222)", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-ink-follow";
  const marks = async () => {
    const out: Mark[] = [];
    for (const s of ((await ben.call("kb.ink.list", {})) as { spaces: { space: string }[] }).spaces) if (s.space.startsWith(`view:${item}@`)) out.push(...((await ben.call("kb.ink.get", { space: s.space })) as { ink: Mark[] }).ink);
    return out;
  };
  const worlds = async () => (await marks()).flatMap((m) => m.world ?? []);
  const kinds = async () => (await worlds()).map((w) => w.kind);
  try {
    const rect = { plane: plane(0), elements: [
      { id: "b", type: "line", from: [-30, -20], to: [30, -20] }, { id: "r", type: "line", from: [30, -20], to: [30, 20] },
      { id: "t", type: "line", from: [30, 20], to: [-30, 20] }, { id: "l", type: "line", from: [-30, 20], to: [-30, -20] },
    ] };
    await ben.call("niulang.feature.add", { item, itemTitle: "E2E ink follow", feature: { feature: "pad", title: "Plate", sketch: rect, length: 10 } });
    await ben.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Hole", type: "through-all", sketch: { plane: plane(10), elements: [{ id: "c", type: "circle", center: [0, 0], radius: 4 }] } } });

    await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
    await page.goto(`/?item=${item}`);
    await loaded(page);
    const drawn = { position: [30, -60, 110] as V3, target: [0, 0, 5] as V3 };
    await camera(page, drawn);

    await inkOnFaces(page);
    // 1. A circle round the hole: a ring, anchored on the hole.
    const ring: V3[] = Array.from({ length: 33 }, (_, i) => [7 * Math.cos((i / 32) * 2 * Math.PI), 7 * Math.sin((i / 32) * 2 * Math.PI), 10]);
    await stroke(page, await screen(page, ring));
    await expect.poll(kinds, { timeout: 15_000 }).toEqual(["ring"]);
    // 2. "test" with the Text tool on the top face: text lying on it.
    const [at] = await screen(page, [[10, -14, 10]]);
    await page.getByRole("toolbar", { name: "Ink" }).getByRole("button", { name: "Text", exact: true }).click();
    await page.mouse.click(at!.x, at!.y);
    await page.getByLabel("Text to write").fill("test");
    await page.keyboard.press("Enter");
    await expect.poll(kinds, { timeout: 15_000 }).toEqual(["ring", "text"]);
    expect((await worlds())[1]!.text).toMatchObject({ on: "face" });
    expect((await worlds())[1]!.text!.at[2]).toBeCloseTo(10, 2);
    // 3. A cross through the hole (two strokes, the pen again): marks on the hole, at both ends.
    await page.getByRole("toolbar", { name: "Ink" }).getByRole("button", { name: "Pen", exact: true }).click();
    for (const [p, q] of [[[-3, -3, 10], [3, 3, 10]], [[-3, 3, 10], [3, -3, 10]]] as [V3, V3][]) {
      const [a, b] = await screen(page, [p, q]);
      await stroke(page, Array.from({ length: 10 }, (_, i) => ({ x: a!.x + ((b!.x - a!.x) * i) / 9, y: a!.y + ((b!.y - a!.y) * i) / 9 })));
    }
    await expect.poll(kinds, { timeout: 15_000 }).toEqual(["ring", "text", "hole", "hole"]);
    const hole = (await worlds())[2]!;
    expect(hole.hole).toMatchObject({ through: true, ends: [[0, 0, 10], [0, 0, 0]] });
    expect(hole.words).toContain("a mark on the Ø8 hole at (0, 0, 10), axis Z, through (10 mm)");
    await drawOff(page);
    await shot(page, "1-drawn");
    // Solid (See through off), so what is behind the part is hidden unless shown through.
    await page.getByRole("button", { name: "See through" }).click();

    // The plate gets thicker: the ring stays on the hole's top rim, the text on the top face.
    await ben.call("niulang.feature.edit", { feature: `${item}-pad-1`, set: { length: 14 } });
    // (the hole's sketch sits on the top face: it goes up with it)
    await ben.call("niulang.feature.edit", { feature: `${item}-pocket-1`, set: { sketch: { plane: plane(14), elements: [{ id: "c", type: "circle", center: [0, 0], radius: 4 }] } } });
    await expect.poll(async () => (await worlds())[0]?.ring?.center, { timeout: 30_000 }).toEqual([0, 0, 14]);
    await expect.poll(async () => (await worlds())[1]?.text?.at[2], { timeout: 15_000 }).toBeCloseTo(14, 2);
    // Thinner and thicker again: they come back to a place they were in before (batch 46 item 1: written once only, they
    // stayed at 10 the second time, as in a run on GitHub).
    for (const z of [10, 14]) {
      await ben.call("niulang.feature.edit", { feature: `${item}-pocket-1`, set: { sketch: { plane: plane(z), elements: [{ id: "c", type: "circle", center: [0, 0], radius: 4 }] } } });
      await ben.call("niulang.feature.edit", { feature: `${item}-pad-1`, set: { length: z } });
      await expect.poll(async () => (await worlds())[0]?.ring?.center, { timeout: 30_000 }).toEqual([0, 0, z]);
      await expect.poll(async () => (await worlds())[1]?.text?.at[2], { timeout: 15_000 }).toBeCloseTo(z, 2);
    }
    // The hole moves: the ring and the marks on it go with it.
    await ben.call("niulang.feature.edit", { feature: `${item}-pocket-1`, set: { sketch: { plane: plane(14), elements: [{ id: "c", type: "circle", center: [12, 5], radius: 4 }] } } });
    await expect.poll(async () => (await worlds())[0]?.ring?.center, { timeout: 30_000 }).toEqual([12, 5, 14]);
    await expect.poll(async () => (await worlds())[2]?.hole?.ends, { timeout: 15_000 }).toEqual([[12, 5, 14], [12, 5, 0]]);
    expect((await worlds())[2]!.words).toContain("a mark on the Ø8 hole at (12, 5, 14), axis Z, through (14 mm)");
    expect((await worlds())[0]!.words).toBe("a ring round the Ø8 hole at (12, 5, 14), about its axis (Z)");
    expect((await worlds()).some((w) => w.lost)).toBe(false);

    // Turned away: everything in the model, the text as a picture on its face; still readable from here.
    const away = { position: [-90, -40, 70] as V3, target: [0, 0, 5] as V3 };
    await camera(page, away);
    const faded = page.getByTestId("faded-ink");
    await expect(faded).toHaveAttribute("data-in-model", "4");
    await expect(faded).toHaveAttribute("data-texts", "1");
    await shot(page, "2-followed-from-another-view");

    // The pill: named by direction, a colour dot, a description on hover that lights that view's ink.
    const pill = page.getByTestId("back-view");
    await expect(pill).toHaveText("From front-right, above");
    await expect(pill.locator(".dot")).toHaveCount(1);
    await expect(pill).toHaveAttribute("title", /^From front-right, above: 4 strokes by Ben/);
    await expect(pill).toHaveAttribute("title", /a ring round the Ø8 hole/);
    await pill.hover();
    await expect(pill).toHaveClass(/\bon\b/);
    if (SHOTS) {
      await page.screenshot({ path: `${SHOTS}/3-pill-hover.png` });
      await page.getByTestId("back-views").screenshot({ path: `${SHOTS}/3b-pill-close-up.png` });
    }
    await page.mouse.move(5, 5);

    // Select the ring (click on it) and right-click → Show through: kept in the ink file, with who.
    const ringNow: V3[] = Array.from({ length: 16 }, (_, i) => [12 + 5 * Math.cos((i / 16) * 2 * Math.PI), 5 + 5 * Math.sin((i / 16) * 2 * Math.PI), 14]);
    const pts = await screen(page, ringNow);
    const near = pts.reduce((a, b) => (b.x < a.x ? b : a));
    const ringPoints = (await worlds())[0]!;
    expect(ringPoints.kind).toBe("ring");
    // The ring's own drawn points (the circle Ben drew, as wide as drawn) projected now.
    const [p0] = await screen(page, [(ringPoints as unknown as { points: V3[] }).points?.[0] ?? ringNow[0]!]);
    const target = p0 ?? near;
    await page.mouse.click(target.x, target.y);
    await expect(faded).toHaveAttribute("data-selected", "1");
    await page.mouse.click(target.x, target.y, { button: "right" });
    // (the ink's menu only: no face card opens under it)
    await expect(page.locator("aside.nl-card")).toHaveCount(0);
    await page.getByTestId("ink-show-through").click();
    await expect.poll(async () => (await worlds())[0]?.through?.by, { timeout: 15_000 }).toBe("Ben");
    await expect(faded).toHaveAttribute("data-through", "1");
    // From below the ring on the top rim is behind the plate: shown through, it is drawn faint through it.
    await camera(page, { position: [20, -40, -90], target: [0, 0, 5] });
    await shot(page, "4-show-through-from-below");
    await camera(page, away);
    // And off again.
    await page.mouse.click(target.x, target.y, { button: "right" });
    await expect(page.getByTestId("ink-show-through")).toHaveText("Stop showing through");
    await page.getByTestId("ink-show-through").click();
    await expect.poll(async () => (await worlds())[0]?.through, { timeout: 15_000 }).toBeUndefined();
    await page.keyboard.press("Escape");
    await expect(faded).toHaveAttribute("data-selected", "0");

    // From below, Show through off: the ring is hidden; the hole mark is drawn at the bottom end too.
    await camera(page, { position: [20, -40, -90], target: [0, 0, 5] });
    await shot(page, "5-hole-mark-from-below");
    // From straight above: the text lies on the top face, readable; the ring and the cross on the moved hole.
    await camera(page, { position: [0, -1, 120], target: [0, 0, 5] });
    await shot(page, "6-from-top");
  } finally {
    for (const s of ((await ben.call("kb.ink.list", {})) as { spaces: { space: string }[] }).spaces) if (s.space.startsWith(`view:${item}@`)) await ben.call("kb.ink.remove", { space: s.space, ids: ((await ben.call("kb.ink.get", { space: s.space })) as { ink: { id: string }[] }).ink.map((i) => i.id) });
    ben.close();
  }
});
