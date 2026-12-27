/**
 * Batch 38 b8 (Qixi Q0044): showing something never moves the view. Ben, 2026-12-15: "for walkthrough and probes and
 * anything else where it might show me stuff, i don't like how it zooms in. i'd like my big picture view to stay where
 * it is. i can zoom in myself if need me. applies to schematic and layout and any other windows".
 *
 * The schematic and the layout: set a zoom and pan, then an agent's show, a walkthrough step, a probe and a highlight;
 * the view (scale and offset) is exactly as it was and the thing is marked (selected, lit, step card); off screen, the
 * edge marker appears and its Go to is what moves the view. Find still goes. Another sheet: the window stays, a line
 * says where, Go to opens it.
 */
import { expectCell } from "./cell-id.ts";
import { existsSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { TOOLS, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { ecc83, KICAD_DEMOS } from "./demos.ts";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const agent: Actor = { kind: "agent", id: "e2e-no-zoom", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const DESIGN = ecc83("no-zoom");

const run = (name: string, args: unknown, c: SessionClient) => {
  const t = TOOLS.find((x) => x.name === name)!;
  const ctx: ToolContext = { call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project };
  return t.run(t.input.parse(args) as never, ctx);
};
/** The same view: the same scale, the offset within a pixel (a sub-pixel window resize moves a centred view's offset by half of it, not the person's view). */
const same = (a: { scale: number; ox: number; oy: number } | null, b: { scale: number; ox: number; oy: number } | null) =>
  !!a && !!b && a.scale === b.scale && Math.abs(a.ox - b.ox) < 1 && Math.abs(a.oy - b.oy) < 1;
const viewOf = async (el: Locator) => JSON.parse((await el.getAttribute("data-view")) ?? "null") as { scale: number; ox: number; oy: number } | null;

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expectCell(page, design, 30_000);
  const canvas = page.locator(".schematic canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/);
  await canvas.click({ position: { x: 5, y: 5 } }); // the schematic is in front, used last
  return canvas;
}

/** The person's own zoom and pan: zoom in at the top-left, then pan the drawing far off (Shift+wheel). */
async function zoomAndPanAway(page: Page, canvas: Locator) {
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  // The page counts the wheel's turns it got: a slow one took the last after two reads of the view had been the same, and
  // the view was off by just that turn.
  await page.evaluate(() => {
    const w = window as unknown as { __turns?: number };
    if (w.__turns === undefined) window.addEventListener("wheel", () => void (w.__turns = w.__turns! + 1), { capture: true, passive: true });
    w.__turns = 0;
  });
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -200);
  await page.keyboard.down("Shift");
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -1500);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __turns: number }).__turns)).toBe(10);
  await page.keyboard.up("Shift");
  await expect.poll(async () => (await viewOf(canvas))?.scale ?? 0).toBeGreaterThan(0);
  // Settled: two reads the same.
  let v = await viewOf(canvas);
  await expect.poll(async () => { const n = await viewOf(canvas); const same = JSON.stringify(n) === JSON.stringify(v); v = n; return same; }).toBe(true);
  return v!;
}

test.describe("b8: showing never moves the view (Q0044)", () => {
  test("schematic: an agent's show, a walkthrough step, a probe, a highlight leave the zoom and pan exactly; the edge marker's Go to moves it; Find still goes", async ({ page }) => {
    test.skip(!existsSync(`${KICAD_DEMOS}/ecc83`), "KiCad demos not installed");
    test.setTimeout(120_000);
    const canvas = await open(page, DESIGN);
    const before = await zoomAndPanAway(page, canvas);
    const ai = await connectSession(RPC, agent, WebSocket as never, 20_000, undefined, { design: DESIGN });
    const walks: string[] = [];
    try {
      // An agent's show (show_details, D0032): selected (its card), the view unchanged, the edge marker points at it.
      expect(await run("show_details", { target: "R1" }, ai)).toContain("Showing R1");
      await expect(page.getByRole("complementary").filter({ hasText: "R1" }).first()).toBeVisible();
      const marker = page.getByTestId("edge-marker");
      await expect(marker).toBeVisible();
      await expect(marker).toContainText("R1");
      expect(await viewOf(canvas)).toEqual(before);

      // A walkthrough step: its card, the view unchanged.
      await run("create_walkthrough", { title: "E2E b8 tour", steps: [{ target: "R2", text: "First" }, { target: "C1", text: "Second" }] }, ai);
      const card = page.getByRole("dialog", { name: "Walkthrough" });
      await expect(card).toContainText("Step 1 of 2");
      await page.waitForTimeout(400);
      expect(await viewOf(canvas)).toEqual(before);
      await card.getByRole("button", { name: "Next →" }).click();
      await expect(card).toContainText("Step 2 of 2");
      await page.waitForTimeout(400);
      expect(await viewOf(canvas)).toEqual(before);
      await page.getByRole("button", { name: "Close walkthrough" }).click();
      for (const w of Object.values((await ai.call("state.get", {}))!.project.walkthroughs)) if (w.title === "E2E b8 tour") walks.push(w.uuid);

      // A probe and a highlight: drawn, the view unchanged.
      // The layout window opens for it: no edge marker may show there, not even while it opens (batch 46: one flashed
      // for a pin that was in view, its place worked out from a guessed window size).
      await page.evaluate(() => {
        const seen: string[] = ((window as unknown as { b46Markers: string[] }).b46Markers = []);
        new MutationObserver(() => {
          for (const m of document.querySelectorAll('.board-panel [data-testid="edge-marker"]')) seen.push(m.textContent ?? "");
        }).observe(document.body, { childList: true, subtree: true });
      });
      await run("show_probe", { red: "R1.1", instrument: "dc_volts" }, ai);
      await run("highlight", { targets: ["U1"] }, ai);
      await page.waitForTimeout(600);
      expect(await viewOf(canvas)).toEqual(before);
      if (addonsOn("layout")) await expect(page.locator(".board-panel canvas.board-2d").first()).toHaveAttribute("data-view", /scale/, { timeout: 15_000 });
      expect(await page.evaluate(() => (window as unknown as { b46Markers: string[] }).b46Markers)).toEqual([]);

      // Go to (the person's click): now the view moves, to R1.
      await run("show_details", { target: "R1" }, ai);
      await expect(marker).toContainText("R1");
      // A card opens over the marker between the press and the release (a stand-in here): the marker, which keeps clear
      // of cards, waits for the release, or the click is lost (batch 46 item 1).
      // R1's own card opens first, and the marker makes room for it: pressed only once the pointer is on Go to, or the
      // press lands on the sheet beside it, which ends the show (seen on GitHub).
      let go!: { x: number; y: number; width: number; height: number };
      await expect(async () => {
        const b = marker.getByRole("button", { name: "Go to" });
        go = (await b.boundingBox({ timeout: 1000 }))!;
        await page.mouse.move(go.x + go.width / 2, go.y + go.height / 2);
        await page.waitForTimeout(200); // two looks of the marker
        expect(await b.evaluate((x) => x.matches(":hover"))).toBe(true);
        expect(await b.boundingBox({ timeout: 1000 })).toEqual(go);
      }).toPass({ timeout: 15_000 });
      await page.mouse.down();
      await canvas.evaluate((cv, g) => {
        const host = cv.parentElement!, h = host.getBoundingClientRect(), d = document.createElement("div");
        d.className = "ask b46-card";
        d.style.cssText = `position:absolute;pointer-events:none;left:${g.x - h.x - 40}px;top:${g.y - h.y - 20}px;width:${g.width + 80}px;height:${g.height + 40}px`;
        host.append(d);
      }, go);
      await page.waitForTimeout(300); // over three looks of the marker
      await page.mouse.up();
      await page.evaluate(() => document.querySelector(".b46-card")?.remove());
      await expect.poll(async () => JSON.stringify(await viewOf(canvas))).not.toBe(JSON.stringify(before));
      await expect(marker).toHaveCount(0);

      // Find (Ctrl+F, the person asking to go there) still goes.
      const moved = await zoomAndPanAway(page, canvas);
      await canvas.click({ position: { x: 5, y: 5 } });
      await page.keyboard.press("Control+f");
      const field = page.locator('.win-bar[data-kind="schematic"]').first().getByLabel("Find a part, pin or net in this cell");
      await field.fill("C2");
      await expect(page.locator('[role="listbox"][aria-label="Matches"]').getByRole("option").first()).toContainText("C2");
      await page.keyboard.press("Enter");
      await expect.poll(async () => JSON.stringify(await viewOf(canvas))).not.toBe(JSON.stringify(moved));
    } finally {
      if (walks.length) await ai.call("dispatch", { commands: walks.map((uuid) => ({ type: "walkthrough.remove", args: { uuid } })) as never }).catch(() => undefined);
      await run("clear_probes", {}, ai).catch(() => undefined);
      await run("clear_my_overlays", {}, ai).catch(() => undefined);
      ai.close();
    }
  });

  test("layout: an agent's show with the layout and a probe leave the board's zoom and pan; the edge marker's Go to frames it", async ({ page }) => {
    test.skip(!existsSync(`${KICAD_DEMOS}/ecc83`), "KiCad demos not installed");
    test.skip(!addonsOn("layout"), offReason("layout"));
    test.setTimeout(120_000);
    await open(page, DESIGN);
    await openBoardViewer(page);
    // The cell's own layout, with its parts: until it is read, a blank board shows, on a canvas that goes when it comes
    // (batch 46 item 1: that one was taken, here and on GitHub).
    await expect(page.locator(".board-panel")).toContainText(/[1-9]\d* parts · /, { timeout: 30_000 });
    const board = page.locator(".board-panel .layout-editor canvas.board-2d").first();
    await expect(board).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
    const before = await zoomAndPanAway(page, board);
    const ai = await connectSession(RPC, agent, WebSocket as never, 20_000, undefined, { design: DESIGN });
    try {
      await run("show_details", { target: "R1", layout: "2d" }, ai);
      await expect(page.locator(".board-panel")).toHaveAttribute("data-highlight", /R1/, { timeout: 15_000 });
      await page.waitForTimeout(800); // the old framing ran 150 + 100 ms after
      expect(same(await viewOf(board), before), JSON.stringify([await viewOf(board), before])).toBe(true);
      await run("show_probe", { red: "R1.1", instrument: "dc_volts", view: "2d" }, ai);
      await page.waitForTimeout(800);
      expect(same(await viewOf(board), before), JSON.stringify([await viewOf(board), before])).toBe(true);

      const marker = page.locator(".board-panel").getByTestId("edge-marker");
      await expect(marker).toBeVisible();
      await marker.getByRole("button", { name: "Go to" }).click();
      await expect.poll(async () => JSON.stringify(await viewOf(board))).not.toBe(JSON.stringify(before));
    } finally {
      await run("clear_probes", {}, ai).catch(() => undefined);
      ai.close();
    }
  });

  test("layout 3D (fixABV): the person's turn is kept when the same board changes", async ({ page }) => {
    test.skip(!existsSync(`${KICAD_DEMOS}/ecc83`), "KiCad demos not installed");
    test.skip(!addonsOn("layout"), offReason("layout"));
    test.setTimeout(120_000);
    await open(page, DESIGN);
    await openBoardViewer(page);
    const panel = page.locator(".board-panel").first();
    await panel.getByRole("button", { name: "3D", exact: true }).click();
    const overlay = panel.locator(".board-overlay").first();
    await expect(overlay).toHaveAttribute("data-camera", /z/, { timeout: 30_000 });
    const settled = async () => {
      let v = await overlay.getAttribute("data-camera");
      await expect.poll(async () => { const n = await overlay.getAttribute("data-camera"); const same = n === v; v = n; return same; }, { intervals: [300] }).toBe(true);
      return v;
    };
    const fitted = await settled();
    // A left-drag turn (Zhinü's free orbit, which OrbitControls doesn't see) and nothing else.
    const box = (await panel.locator(".board-3d canvas.board-canvas").first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + box.width / 2 + i * 15, box.y + box.height / 2 + i * 5);
    await page.mouse.up();
    const turned = await settled();
    expect(turned).not.toBe(fitted);
    // The same board again as a new object (what an edit, an agent's route or a refill does): the camera stays.
    await page.evaluate(() => {
      const v = (window as unknown as { zhinuBoard: { get(): { board?: object; designId?: string; from?: string }; openBoard(b: object, o: object): void } }).zhinuBoard;
      const s = v.get();
      v.openBoard({ ...s.board }, { reveal: false, ...(s.designId ? { designId: s.designId } : {}), ...(s.from ? { from: s.from } : {}) });
    });
    await page.waitForTimeout(800);
    expect(await overlay.getAttribute("data-camera")).toBe(turned);
  });

  test("another sheet: the window stays on its sheet; a line says where with Go to, which opens it", async ({ page }) => {
    test.skip(!existsSync(`${KICAD_DEMOS}/complex_hierarchy`), "KiCad demos not installed");
    test.setTimeout(120_000);
    const design = "demo/complex_hierarchy";
    const canvas = await open(page, design);
    const bar = page.locator('.win-bar[data-kind="schematic"]').first();
    const sheetBefore = await bar.locator(".win-now").textContent();
    const before = await viewOf(canvas);
    const ai = await connectSession(RPC, agent, WebSocket as never, 20_000, undefined, { design });
    try {
      await run("show_details", { target: "Q301" }, ai);
      const line = page.getByTestId("elsewhere-line");
      await expect(line).toBeVisible();
      await expect(line).toContainText("Q301 is on sheet");
      await page.waitForTimeout(400);
      expect(await bar.locator(".win-now").textContent()).toBe(sheetBefore);
      expect(await viewOf(canvas)).toEqual(before);
      await line.getByRole("button", { name: "Go to" }).click();
      await expect(bar.locator(".win-now")).toHaveText(/ampli_ht/);
      await expect(line).toHaveCount(0);
    } finally {
      ai.close();
    }
  });
});
