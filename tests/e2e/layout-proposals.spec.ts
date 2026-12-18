/**
 * Layout proposals drawn as they will be, with the schematic's proposals card (D0309, D0310), on KiCad's
 * ecc83 demo as Zhinü's own board: take one net's tracks off, autoroute that net → the card says what is
 * proposed, the proposed copper is drawn in its layer's colour (F.Cu red / B.Cu blue, not the old teal),
 * holding [ shows the board without it, Keep on the card makes it plain copper. Then a placement proposal:
 * the same card, Before / After, Drop.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { ecc83 } from "./demos.ts";
import { openBoardViewer } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("layout-proposals"); // its own copy (demos.ts)

let me: Awaited<ReturnType<typeof connectSession>> | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

type P = { x: number; y: number };
type Shape = { id?: string; layer: string; net?: string | null; purpose: string; geom: { type: string; points?: P[]; width?: number } };

/** The canvas pixel (r, g, b) under a board point (mm). */
async function pixelAt(page: Page, mm: P): Promise<[number, number, number]> {
  return page.locator(".layout-editor canvas.board-2d").evaluate((c: HTMLCanvasElement, q) => {
    const v = JSON.parse(c.getAttribute("data-view")!) as { scale: number; ox: number; oy: number; flip: boolean };
    const k = c.width / c.clientWidth;
    const sx = ((v.flip ? -q.x : q.x) * v.scale + v.ox) * k, sy = (q.y * v.scale + v.oy) * k;
    const d = c.getContext("2d")!.getImageData(Math.round(sx), Math.round(sy), 1, 1).data;
    return [d[0]!, d[1]!, d[2]!] as [number, number, number];
  }, mm);
}

/** Points along the proposed tracks (mm): the midpoints of their segments longer than 1 mm. */
const midpoints = (shapes: Shape[]) =>
  shapes.flatMap((s) => (s.geom.points ?? []).slice(1).map((b, i) => ({ a: s.geom.points![i]!, b, layer: s.layer })))
    .filter(({ a, b }) => Math.hypot(a.x - b.x, a.y - b.y) > 1e6)
    .map(({ a, b, layer }) => ({ at: { x: (a.x + b.x) / 2e6, y: (a.y + b.y) / 2e6 }, layer }));
/** The copper colour of a layer seen in a pixel: F.Cu red, B.Cu blue (geometry.ts layerColor), never teal. */
const looksLike = (layer: string, [r, g, b]: [number, number, number]) => (layer === "F.Cu" ? r > g + 40 && r > b + 40 : layer === "B.Cu" ? b > r + 30 && b > g - 10 : true);

test("an autoroute proposal: copper in its layer's colour, the card, [ held, Keep", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(240_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const s = await me.call("layout.get", {});
  const top = s.layout!.cells.find((c) => c.name === s.layout!.top)!;
  const shapes = top.shapes as Shape[];
  // A net with tracks and no pour: take its tracks off, then autoroute only it.
  const zoned = new Set(((top as { zones?: { net?: string | null }[] }).zones ?? []).map((z) => z.net));
  const counts = new Map<string, number[]>();
  shapes.forEach((x, i) => x.purpose === "track" && x.net && !zoned.has(x.net) && counts.set(x.net, [...(counts.get(x.net) ?? []), i]));
  const [net, idx] = [...counts].sort((a, b) => b[1].length - a[1].length)[0]!;
  await me.call("layout.edit", { ops: [...idx].reverse().map((index) => ({ op: "command" as const, command: { op: "remove_shape_at" as const, cell: top.name, index } })), why: "e2e: take one net's tracks off" });

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });

  // Bigger board, so the tracks are wide on screen.
  await page.locator(".dv-groupview", { has: page.locator(".board-panel") }).getByRole("button", { name: "Maximise" }).click();
  const r = await me.call("layout.route.autoroute", { nets: [net] });
  expect(r.proposal, r.text).toBeTruthy();
  const card = editor.getByRole("status", { name: "Proposals" });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText(/proposes \d+ tracks?/);
  const pending = (await me.call("layout.get", {})).proposals.find((p) => p.opsStatus === "pending")!;
  const proposed = (pending.ops ?? []).flatMap((o) => (o.op === "add_shape" && o.shape.purpose === "track" ? [o.shape as Shape] : []));
  const spots = midpoints(proposed);
  expect(spots.length).toBeGreaterThan(0);
  // Fit is in the key strip (batch 26 d16, D0470).
  await page.locator(".board-panel .key-strip").getByRole("button", { name: /^Fit/ }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: "test-results/layout-proposals-fit.png" }).catch(() => undefined);
  // Frame the first proposed track from the card's list (click a line: it's shown), so its copper is wide on screen.
  await card.getByRole("button", { name: "▾" }).click();
  await card.locator("[data-change]").first().click();
  await page.mouse.move(5, 400);
  await page.waitForTimeout(500);
  await page.locator(".board-panel").screenshot({ path: "test-results/layout-proposals-route.png" }).catch(() => undefined);
  await page.screenshot({ path: "test-results/layout-proposals-page.png" }).catch(() => undefined);

  const seen = async () => Promise.all(spots.map(async (q) => looksLike(q.layer, await pixelAt(page, q.at))));
  // Proposed copper looks like copper on its layer (the old ghosts were teal).
  await expect.poll(async () => (await seen()).filter(Boolean).length, { timeout: 10_000 }).toBeGreaterThan(spots.length / 2);

  // Hold [ : the board without the proposal (where the track would be, no copper of that layer).
  await editor.getByRole("region", { name: "Layers" }).locator(".layout-hint").click(); // the header's technology name opens Layout settings (e7)
  await page.keyboard.down("[");
  await expect(card.getByRole("button", { name: "Before" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await seen()).filter(Boolean).length, { timeout: 10_000 }).toBeLessThan(spots.length / 2);
  await page.locator(".board-panel").screenshot({ path: "test-results/layout-proposals-before.png" }).catch(() => undefined);
  await page.keyboard.up("[");
  await expect(card.getByRole("button", { name: "Before" })).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await seen()).filter(Boolean).length, { timeout: 10_000 }).toBeGreaterThan(spots.length / 2);

  // Keep on the card: plain copper, no card.
  await card.getByRole("button", { name: "Keep the proposal" }).click();
  await expect.poll(async () => (await me!.call("layout.get", {})).proposals.filter((p) => p.opsStatus === "pending").length, { timeout: 30_000 }).toBe(0);
  await expect(card).toBeHidden();
  const kept = (await me.call("layout.get", {})).layout!.cells.find((c) => c.name === s.layout!.top)!.shapes as Shape[];
  expect(kept.filter((x) => x.purpose === "track" && x.net === net).length).toBe(proposed.length);
  expect((await seen()).filter(Boolean).length).toBeGreaterThan(spots.length / 2);
});

test("a placement proposal: the same card, Before / After, Drop", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(180_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });

  const s = await me.call("layout.get", {});
  const top = s.layout!.cells.find((c) => c.name === s.layout!.top)!;
  const part = top.instances.find((i) => !i.locked)!;
  await me.call("layout.autoplace", { names: [part.name] });
  const card = editor.getByRole("status", { name: "Proposals" });
  const pending = (await me.call("layout.get", {})).proposals.filter((p) => p.parts.some((x) => x.status === "pending"));
  test.skip(!pending.length, "the rule set had nothing to propose for this part");
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText(/proposes \d+ parts?/);
  await card.getByRole("button", { name: "▾" }).click();
  await expect(card.locator("[data-change]").first()).toContainText("→");
  // Before / After are held on the card too.
  const before = card.getByRole("button", { name: "Before" });
  const box = (await before.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(before).toHaveAttribute("aria-pressed", "true");
  await page.mouse.up();
  await expect(before).toHaveAttribute("aria-pressed", "false");
  await page.locator(".board-panel").screenshot({ path: "test-results/layout-proposals-place.png" }).catch(() => undefined);
  // × hides the card ("N pending" brings it back); Drop decides.
  await card.getByRole("button", { name: "Hide the proposals card" }).click();
  await editor.getByRole("button", { name: /\d+ pending/ }).click();
  await card.getByRole("button", { name: "Drop the proposal" }).click();
  await expect.poll(async () => (await me!.call("layout.get", {})).proposals.filter((p) => p.parts.some((x) => x.status === "pending")).length, { timeout: 30_000 }).toBe(0);
  await expect(card).toBeHidden();
});
