/**
 * Routing in the board view (D0281–D0283) on KiCad's ecc83 demo as Zhinü's own board: take one track off,
 * route it again by hand with the Path tool (W: click a pad, the path follows its net round the others,
 * click where it joins), then Autoroute through find a command (/): the result shows as ghost tracks with
 * Keep / Drop in the Route section, and Keep puts them on the board.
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
const DESIGN = ecc83("route"); // its own copy (demos.ts)

let me: Awaited<ReturnType<typeof connectSession>> | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

async function screenOf(page: Page, mm: { x: number; y: number }) {
  const canvas = page.locator(".layout-editor canvas.board-2d");
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas.boundingBox())!;
  return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
}

type Shape = { id?: string; layer: string; net?: string | null; purpose: string; geom: { type: string; points?: { x: number; y: number }[] } };
const tracksOf = async (net: string) => {
  const s = await me!.call("layout.get", {});
  const top = s.layout!.cells.find((c) => c.name === s.layout!.top)!;
  return (top.shapes as Shape[]).filter((x) => x.purpose === "track" && x.net === net);
};

test("route a track by hand with W, then autoroute and keep the proposal", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(240_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const s = await me.call("layout.get", {});
  const top = s.layout!.cells.find((c) => c.name === s.layout!.top)!;
  // A two-pad net joined by a chain of tracks on one layer (not a zone's net): take its tracks off; the chain's
  // two loose ends are the pads' centres (KiCad's tracks end there).
  const shapes = top.shapes as Shape[];
  const zoned = new Set(((top as { zones?: { net?: string | null }[] }).zones ?? []).map((z) => z.net));
  const nets = new Map<string, number[]>();
  shapes.forEach((x, i) => x.purpose === "track" && x.net && !zoned.has(x.net) && nets.set(x.net, [...(nets.get(x.net) ?? []), i]));
  const key = (p: { x: number; y: number }) => `${p.x},${p.y}`;
  const ends = (l: number[]) => {
    const n = new Map<string, { x: number; y: number; k: number }>();
    for (const i of l) for (const p of [shapes[i]!.geom.points![0]!, shapes[i]!.geom.points!.at(-1)!]) n.set(key(p), { ...p, k: (n.get(key(p))?.k ?? 0) + 1 });
    return [...n.values()].filter((e) => e.k === 1);
  };
  const [net, idx] = [...nets].find(([, l]) => new Set(l.map((i) => shapes[i]!.layer)).size === 1 && ends(l).length === 2)!;
  const track = shapes[idx[0]!]!;
  const [a, b] = ends(idx);
  await me.call("layout.edit", { ops: [...idx].reverse().map((index) => ({ op: "command" as const, command: { op: "remove_shape_at" as const, cell: top.name, index } })), why: "e2e: take one net's tracks off" });
  expect(await tracksOf(net)).toHaveLength(0);

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  await editor.getByRole("region", { name: "Layers" }).locator(`[data-layer="${track.layer}"]`).click();

  // W: the Path tool routes; click the first pad, move to the second: the preview follows the net.
  await page.keyboard.press("w");
  await expect(editor.locator(".layout-hud")).toContainText("Path");
  // The route's state is in the status line, its proposals on the proposals card (batch 28 e6, D0492).
  const route = page.locator('.board-status [data-status="route"]');
  const from = await screenOf(page, { x: a!.x / 1e6, y: a!.y / 1e6 });
  const to = await screenOf(page, { x: b!.x / 1e6, y: b!.y / 1e6 });
  await page.mouse.click(from.x, from.y);
  await expect(route).toContainText(`routing ${net}`);
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await expect(route).toContainText("connected", { timeout: 20_000 });
  await page.locator(".board-panel").screenshot({ path: "test-results/route-by-hand.png" }).catch(() => undefined);
  await page.mouse.click(to.x, to.y);
  await expect.poll(async () => (await tracksOf(net)).length, { timeout: 20_000 }).toBe(1);
  const mine = (await tracksOf(net))[0]!;
  expect(mine.layer).toBe(track.layer);
  await page.keyboard.press("Escape");

  // Autoroute from the hotkey index (find a command folded in, D0373), after taking every track off: a proposal with ghosts, Keep puts it on.
  await page.keyboard.press("Shift+?");
  await page.getByLabel("Type what you want").fill("autoroute from scratch");
  await page.getByRole("dialog", { name: "Hotkeys" }).getByRole("option").first().click();
  const row = editor.locator(".proposal-bar");
  await expect(row).toBeVisible({ timeout: 180_000 });
  await expect(row).toContainText(/proposes .*track/);
  await page.locator(".board-panel").screenshot({ path: "test-results/route-autoroute-proposal.png" }).catch(() => undefined);
  const before = (await me.call("layout.get", {})).proposals.filter((p) => p.opsStatus === "pending").length;
  expect(before).toBe(1);
  await row.getByRole("button", { name: "Keep the proposal" }).click();
  await expect.poll(async () => (await me!.call("layout.get", {})).proposals.filter((p) => p.opsStatus === "pending").length, { timeout: 30_000 }).toBe(0);
  expect((await tracksOf(net)).length).toBeGreaterThan(0);
  await page.locator(".board-panel").screenshot({ path: "test-results/route-autoroute-kept.png" }).catch(() => undefined);
});
