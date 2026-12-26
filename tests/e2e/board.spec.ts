/**
 * The board viewer (D0066) in a real browser: open the example board, hide a
 * layer, flip to the bottom, switch to 3D, pick pads in both views, see the
 * highlight, draw a probe marker, and open a board JSON file.
 */
import { expect, type Page, test } from "@playwright/test";
import { addonsOn } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";
import { viewStill } from "./view-settled.ts";

type Anchor = { pad: string } | { point: { x: number; y: number } };
const screenOf = (page: Page, a: Anchor) =>
  page.evaluate((a) => (window as unknown as { zhinuBoard: { screenOf(a: unknown): { x: number; y: number } | undefined } }).zhinuBoard.screenOf(a), a);

async function clickPad(page: Page, key: string) {
  const p = await screenOf(page, { pad: key });
  expect(p, `${key} on screen`).toBeTruthy();
  await page.mouse.move(p!.x, p!.y);
  await page.mouse.click(p!.x, p!.y);
}

const panel = (page: Page) => page.locator(".board-panel");

test("board viewer: layers, flip, 3D, pick and highlight, markers, open a board file", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await openBoardViewer(page);
  await panel(page).getByRole("button", { name: "show the example board" }).click();
  await expect(panel(page).locator(".board-status")).toContainText("6 parts");
  // Room to work: maximise the board's group.
  await page.locator(".dv-groupview", { has: page.locator(".board-panel") }).getByRole("button", { name: "Maximise" }).click();
  await expect(page.locator("canvas.board-2d")).toHaveAttribute("data-view", /scale/);
  await viewStill(page, "canvas.board-2d"); // fitted to the maximised window: a click aimed before that lands beside the pad

  // Picks reach onPick listeners.
  await page.evaluate(() => {
    const w = window as unknown as { picks: unknown[]; zhinuBoard: { onPick(f: (p: unknown) => void): void } };
    w.picks = [];
    w.zhinuBoard.onPick((p) => w.picks.push(p));
  });
  const picks = () => page.evaluate(() => (window as unknown as { picks: unknown[] }).picks);

  // 2D: pick a pad; it's highlighted and reported; hover says what it is.
  await clickPad(page, "TP1.1");
  await expect(panel(page)).toHaveAttribute("data-highlight", "TP1.1");
  await expect(panel(page).locator(".board-status")).toContainText("TP1 (VOUT) · pad 1 · net VOUT");
  expect(await picks()).toEqual([{ refdes: "TP1", pad: "1", net: "VOUT" }]);

  // Hide the top copper (the layout editor's layer list, batch 28 e3: one look, view only for a board file): the
  // same click now finds the part, not the pad.
  // Core only (no layout add-on): the viewer's own Layers pop-up.
  const toggleFCu = async () => {
    if (addonsOn("layout")) return panel(page).getByRole("region", { name: "Layers" }).getByRole("button", { name: "Show F.Cu" }).click();
    await panel(page).getByRole("button", { name: "Layers", exact: true }).click();
    await panel(page).getByRole("dialog", { name: "Layers" }).getByLabel("F.Cu").click();
    await panel(page).getByRole("button", { name: "Layers", exact: true }).click();
  };
  await toggleFCu();
  await clickPad(page, "TP1.1");
  await expect(panel(page)).toHaveAttribute("data-highlight", "TP1");
  await toggleFCu();

  // Flip: the view is mirrored, and the bottom part's pad is picked.
  await panel(page).getByRole("button", { name: "Flip board" }).click();
  await expect(page.locator("canvas.board-2d")).toHaveAttribute("data-side", "bottom");
  await expect(page.locator("canvas.board-2d")).toHaveAttribute("data-view", /"flip":true/);
  await clickPad(page, "C1.1");
  await expect(panel(page)).toHaveAttribute("data-highlight", "C1.1");

  // Highlight from the API (what schematic selection sync calls).
  await page.evaluate(() => (window as unknown as { zhinuBoard: { highlight(k: string[]): void } }).zhinuBoard.highlight(["U1.3", "R1"]));
  await expect(panel(page)).toHaveAttribute("data-highlight", "U1.3 R1");

  // 3D, top side again.
  await panel(page).getByRole("button", { name: "Flip board" }).click();
  await panel(page).getByRole("button", { name: "3D", exact: true }).click();
  await expect(page.locator(".board-3d")).toHaveAttribute("data-side", "top");
  await expect(page.locator(".board-overlay")).toHaveAttribute("data-camera", /z/);
  await clickPad(page, "TP2.1");
  await expect(panel(page)).toHaveAttribute("data-highlight", "TP2.1");
  expect((await picks()).at(-1)).toEqual({ refdes: "TP2", pad: "1", net: "GND" });
  // A part body in 3D (the SOIC's box).
  const u1 = await screenOf(page, { point: { x: 25, y: 18 } });
  await page.mouse.click(u1!.x, u1!.y);
  await expect(panel(page)).toHaveAttribute("data-highlight", "U1");

  // A red probe on TP1, the same glyph as the schematic's (item 10), drawn at a fixed size over the 3D view.
  await page.evaluate(() =>
    (window as unknown as { zhinuBoard: { setMarkers(s: string, m: unknown[]): void } }).zhinuBoard.setMarkers("test", [{ id: "red", at: { pad: "TP1.1" }, color: "#dc2626", polarity: "red", label: "+" }]),
  );
  const tp1 = (await screenOf(page, { pad: "TP1.1" }))!;
  await expect
    .poll(() =>
      page.evaluate(({ x, y }) => {
        const c = document.querySelector<HTMLCanvasElement>(".board-overlay")!;
        const r = c.getBoundingClientRect(), k = c.width / r.width;
        // The probe's solid body leans up and right of the tip at 45° (50 px along it: inside the body).
        const d = c.getContext("2d")!.getImageData(Math.round((x - r.left + 35.4) * k), Math.round((y - r.top - 35.4) * k), 1, 1).data;
        return [d[0], d[1], d[2]];
      }, tp1),
    )
    .toEqual([220, 38, 38]);

  // Open a board file (JSON in the board model): here the example with a changed value.
  const json = await page.evaluate(() => {
    const b = structuredClone((window as unknown as { zhinuBoard: { get(): { board: { footprints: { refdes: string; value: string }[] } } } }).zhinuBoard.get().board);
    b.footprints.find((f) => f.refdes === "R1")!.value = "22k";
    (b as unknown as { source: { files: string[] } }).source.files = ["my-board.json"];
    return JSON.stringify(b);
  });
  // Opening a board file with a design open attaches it to the design (D0071): rc_filter is shared by other specs
  // (model-gen, items-views) that expect it to have no board, so the board goes to the trash again afterwards.
  try {
    await panel(page).locator('input[type="file"]').setInputFiles({ name: "my-board.json", mimeType: "application/json", buffer: Buffer.from(json) });
    await expect(panel(page).locator(".board-status")).toContainText("my-board.json");
    await panel(page).getByRole("button", { name: "2D", exact: true }).click();
    await expect.poll(() => screenOf(page, { pad: "R1.1" })).toBeTruthy(); // the 2D view is there a moment after the click
    const r1 = await screenOf(page, { pad: "R1.1" });
    await page.mouse.move(r1!.x, r1!.y);
    await expect(panel(page).locator(".board-status")).toContainText("R1 (22k)");
  } finally {
    const { connectSession } = await import("@zhinu/core");
    const c = await connectSession(`ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
    try {
      await c.call("cell.open", { id: "fixture/rc_filter" });
      await c.call("layout.remove", { confirm: true, why: "e2e: board.spec's attached my-board.json" }).catch(() => undefined); // none attached: nothing to remove
    } finally {
      c.close();
    }
  }
});

test("a design with a board never shows the empty board's hint on the way to it (D0205)", async ({ page }) => {
  // A design no other spec uses, with a board attached through the session.
  const { connectSession } = await import("@zhinu/core");
  const { readFileSync } = await import("node:fs");
  const c = await connectSession(`ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
  await c.call("cell.open", { id: "fixture/no_connect_names" });
  const pcb = readFileSync(new URL("../../fixtures/board/tiny/tiny.kicad_pcb", import.meta.url));
  await c.call("layout.attach", { files: [{ name: "tiny.kicad_pcb", base64: pcb.toString("base64") }] });
  c.close();
  await page.goto("/?design=fixture/no_connect_names");
  await expect(page.locator(".conn-live")).toBeVisible();
  // The cell itself, not only the connection: the layout viewer opened before the cell has arrived shows its
  // "No layout open" panel (no cell yet), a different thing from D0205's hint (batch 31: failed under a full run).
  await expect(page.locator('.app:is([data-design="fixture/no_connect_names"], [data-design="no_connect_names"])')).toBeVisible({ timeout: 15_000 });
  // Everything the panel shows from the click on, until the design's board is there.
  await page.evaluate(() => {
    const w = window as unknown as { sawHint: boolean };
    w.sawHint = false;
    new MutationObserver(() => {
      if ([...document.querySelectorAll(".board-panel button")].some((b) => b.textContent === "show the example board" || b.textContent === "Draw it here")) w.sawHint = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await openBoardViewer(page);
  await expect(panel(page).locator(".board-status")).toContainText(/\d+ parts · tiny\.kicad_pcb/);
  expect(await page.evaluate(() => (window as unknown as { sawHint: boolean }).sawHint)).toBe(false);
});
