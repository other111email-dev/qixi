/**
 * Generic library parts and an n-port block on a sheet (batch 7 item D; D0206 rule 4 and 5, D0208, D0212):
 * placed with `libraries.place`, drawn on the schematic canvas where they were put (clicking each one's
 * spot selects it and its card names it), and the n-port has the pins its layout asked for.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}

test("generic R, C, NPN, NMOS, op-amp and a 3-left / 2-right / 1-top n-port render and can be picked", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const { designId } = await c.call("cell.create", { name: `generic parts ${Date.now().toString(36)}` });
    const parts: { cell: string; at: { x: number; y: number }; parameters?: Record<string, string> }[] = [
      { cell: "R", at: { x: 50.8, y: 50.8 }, parameters: { value: "10k" } },
      { cell: "C", at: { x: 76.2, y: 50.8 }, parameters: { value: "100n" } },
      { cell: "Q_NPN", at: { x: 101.6, y: 50.8 } },
      { cell: "Q_NMOS", at: { x: 127, y: 50.8 } },
      { cell: "OpAmp", at: { x: 152.4, y: 50.8 } },
      { cell: "NPort", at: { x: 101.6, y: 88.9 }, parameters: { value: "HUB", ports: "top: VDD:power_in; left: A, B, C; right: OUT1:output, OUT2:output" } },
    ];
    const refs: string[] = [];
    for (const p of parts) refs.push((await c.call("libraries.place", { library: "generic", cell: p.cell, at: p.at, ...(p.parameters ? { parameters: p.parameters } : {}) })).reference!);
    expect(refs).toEqual(["R1", "C1", "Q1", "Q2", "U1", "U2"]);

    // The n-port's pins follow its layout: 1 on top, 2–4 left, 5–6 right, named.
    const project = (await c.call("state.get", {}))!.project;
    const hub = Object.values(project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]?.reference === "U2")!;
    const lib = project.sheets[project.rootFile]!.libSymbols[hub.libId]!;
    expect(lib.pins.map((p) => [p.number, p.name, p.angle])).toEqual([["1", "VDD", 270], ["2", "A", 0], ["3", "B", 0], ["4", "C", 0], ["5", "OUT1", 180], ["6", "OUT2", 180]]);

    await page.goto(`/?design=${encodeURIComponent(designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator(`.app[data-design="${designId}"]`)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);

    // Each part is drawn where it was placed: clicking there opens its card.
    for (const [i, p] of parts.entries()) {
      const at = await toPage(page, p.at);
      await page.mouse.move(at.x, at.y);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.mouse.click(at.x, at.y);
      await expect(page.getByRole("heading", { name: new RegExp(`^${refs[i]}\\b`) })).toBeVisible();
    }
    // The n-port's card: its value and six pins.
    await expect(page.getByText("HUB", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Pins 6" })).toBeVisible();
    if (process.env.ZHINU_SHOT) await page.locator("canvas.viewer").first().screenshot({ path: process.env.ZHINU_SHOT });
  } finally {
    c.close();
  }
});
