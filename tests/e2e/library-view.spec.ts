/**
 * The library view (D0216–D0218, batch 7 item 1, carried over A and B), in a
 * real browser: the toolbar's Library button; Library › Category › Cell ›
 * View over the generic library, the test library (fixtures/libraries/zhinu-test,
 * made-up TEST DATA) and another workspace library; the symbol and footprint
 * previews; Place puts a cell on the sheet with its binding; from generic R1's
 * card the view opens on its kind, choosing a part for R1 (the bind list in the Cell column, D0383), the bind's dry run
 * shown, accepted: R1 gets the real part's footprint, MPN and LCSC.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const REPO = join(import.meta.dirname, "../..");
const TEST_CELL = JSON.parse(readFileSync(join(REPO, "fixtures/libraries/zhinu-test/cells/ZT0603-330R.json"), "utf8")) as Record<string, unknown>;

const symbols = async (c: SessionClient) => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols);

async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}

async function card(page: Page, ref: string) {
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  // Ctrl+F focuses the find in the front window's bar (D0458); its matches list under it.
  const find = page.locator('[role="listbox"][aria-label="Matches"]');
  await page.locator(".win-find-field input:focus").fill(ref);
  await expect(find.getByRole("option").first()).toContainText(ref);
  await page.keyboard.press("Enter");
  return page.locator(".panel.info", { has: page.locator("h2", { hasText: ref }) });
}

test("library view: browse three libraries, previews, place a cell, bind generic R1 from its card", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const made = await c.call("cell.create", { name: "libview-e2e" });
    // The test library and another workspace library (a capacitor copied from the generic one), both workspace folders.
    await c.call("libraries.create", { name: "zhinu-test", title: "Zhinü test parts" }).catch(() => undefined);
    // It implements generic R (D0383): choosing a part for R1 lists only families implementing R. The e2e workspace is shared,
    // so other specs' families may be listed too; this one is always among them.
    await c.call("libraries.putCell", { library: "zhinu-test", cell: { ...TEST_CELL, implements: [{ library: "generic", cell: "R" }] } });
    await c.call("libraries.create", { name: "bench", title: "Bench parts" }).catch(() => undefined);
    const gc = (await c.call("libraries.cell", { library: "generic", cell: "C" })).cell;
    await c.call("libraries.putCell", { library: "bench", cell: { ...gc, name: "BENCH-100N", description: "Bench 100 nF 0603 (test data)", symbol: { ...gc.symbol, libId: "Bench:BENCH-100N" } } });
    await c.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "zhinu-test", policy: "prefer" }, { library: "generic", policy: "fallback" }] } } });
    // Generic R1, 330 Ω 0603.
    await c.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "330" }, package: "0603", at: { x: 50.8, y: 50.8 } });

    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);

    // The toolbar's Library button (it replaced Parts).
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view");
    await expect(lib).toBeVisible();
    const col = (name: string) => lib.getByLabel(name, { exact: true });
    // The stack in order with policies, then the workspace's other library.
    // Not an exact count: the e2e workspace is shared, and library-stack.spec adds a library to it.
    await expect(col("Library").locator('[data-library="bench"]')).toBeVisible();
    await expect(col("Library").locator("[data-library]").nth(0)).toHaveAttribute("data-library", "zhinu-test");
    await expect(col("Library").locator('[data-library="zhinu-test"]')).toContainText("prefer");
    await expect(col("Library").locator('[data-library="generic"]')).toContainText("fallback");
    await expect(col("Library").locator('[data-library="bench"]')).toHaveAttribute("title", /not in this cell's stack/);

    // Generic › Resistors › R › its views.
    await col("Library").locator('[data-library="generic"]').click();
    await col("Category").locator('[data-kind="resistor"]').click();
    await expect(col("Category").locator('[data-kind="resistor"]')).toContainText("1");
    const r = col("Cell").locator('[data-cell="R"]');
    await expect(r.locator("img.libview-icon")).toBeVisible();
    await r.click();
    await expect(lib.getByLabel("Path")).toContainText("Qixi generic parts › Resistors › R › Footprint");
    await expect(col("View").locator('[data-view="symbol"]')).toContainText("✓");
    await expect(col("View").locator('[data-view="model"]')).toContainText("✓");
    await expect(col("View").locator('[data-view="sourcing"]')).toContainText("–");
    // One output pane, the view picked in View (batch 18, D0382): the footprint by the board's drawing first.
    await expect(lib.getByLabel("Footprint preview")).toContainText("Resistor_SMD:R_0603_1608Metric");
    await expect(lib.getByLabel("Symbol preview")).toHaveCount(0);
    // Generic R's chip footprint is generated for the inputs (D0376): IPC-7351B, placed as KiCad's own of that size.
    await expect(lib.getByLabel("Footprint preview")).toContainText("generated: zhinu.ipc7351b v1");
    const mode2d = lib.getByLabel("Footprint preview").getByRole("group", { name: "Footprint view" }).getByRole("button", { name: "2D" });
    if (await mode2d.count()) await mode2d.click();
    await expect(lib.getByRole("img", { name: /^Footprint R_0603: 2 pads/ })).toBeVisible({ timeout: 45_000 });
    // Symbol: the sheet's renderer, alone in the pane; another view replaces it.
    await col("View").locator('[data-view="symbol"]').click();
    await expect(lib.getByRole("img", { name: /^Symbol / })).toBeVisible();
    await expect(lib.getByLabel("Footprint preview")).toHaveCount(0);
    await col("View").locator('[data-view="model"]').click();
    await expect(lib.getByLabel("Model")).toContainText("from its value");
    await expect(lib.getByLabel("Symbol preview")).toHaveCount(0);
    await col("View").locator('[data-view="footprint"]').click();
    await expect(lib.getByLabel("Part info").locator(".badge")).toHaveText("generic");
    await expect(lib.getByLabel("Part info")).toContainText("In this cell: R1");

    // The other workspace library, and search over all of them.
    await col("Library").locator('[data-library="bench"]').click();
    await col("Cell").locator('[data-cell="BENCH-100N"]').click();
    await expect(lib.getByLabel("Part info")).toContainText("Bench 100 nF");
    await lib.getByLabel("Search the libraries").fill("330");
    await expect(col("Cell").locator('[data-cell="ZT0603-330R"]')).toBeVisible();
    await col("Cell").locator('[data-cell="ZT0603-330R"]').click();
    await expect(col("View").locator('[data-view="sourcing"]')).toContainText("✓");
    await expect(lib.getByLabel("Part info").locator(".badge")).toHaveText("unverified");
    await lib.getByLabel("Search the libraries").fill("");

    // Place: it follows the cursor on the schematic; a click places it with its fields and binding.
    await lib.getByRole("button", { name: "Place with these inputs", exact: true }).click();
    // Inside the schematic window, beside R1 (the library window takes part of the screen).
    const box = (await page.locator("canvas.viewer").first().boundingBox())!;
    const r1At = await toPage(page, { x: 50.8, y: 50.8 });
    const spot = { x: Math.min(r1At.x + 120, box.x + box.width - 30), y: Math.min(Math.max(r1At.y, box.y + 30), box.y + box.height - 30) };
    await page.mouse.move(spot.x, spot.y);
    await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    await page.mouse.click(spot.x, spot.y);
    await expect.poll(async () => (await symbols(c)).length).toBe(2);
    const placed = (await symbols(c)).find((s) => s.fields["MPN"] === "ZT0603-330R")!;
    expect(placed.fields).toMatchObject({ LCSC: "C0000330", Footprint: "Resistor_SMD:R_0603_1608Metric" });
    expect((await c.call("libraries.stack", {})).bindings[placed.uuid]).toMatchObject({ library: "zhinu-test", cell: "ZT0603-330R" });

    // From R1's card (carried over A): the library view on its cell, the main button binds it.
    const r1 = await card(page, "R1");
    await r1.getByRole("status").getByRole("button", { name: "Generic part: bind to a real one" }).click();
    await expect(lib.getByLabel("Path")).toContainText("choosing a part for R1");
    await expect(lib.getByLabel("Path")).toContainText("Qixi generic parts › Resistors › R");
    // The bind list opens by itself in the Cell column (D0383): only families implementing R.
    await expect(col("Cell").locator(".libview-head")).toContainText("Families implementing R");
    await col("Cell").locator('[data-cell="ZT0603-330R"]').click();
    await lib.getByRole("button", { name: "Bind R1 to this" }).click();
    const dry = lib.getByLabel("Bind proposal");
    await expect(dry).toContainText("R1 → zhinu-test:ZT0603-330R");
    await expect(dry).toContainText("C0000330");
    const r1now = async () => (await symbols(c)).find((s) => s.annotations[0]?.reference === "R1" || s.fields["Reference"] === "R1")!;
    expect((await r1now()).fields["LCSC"]).toBeUndefined(); // a dry run changes nothing
    await dry.getByRole("button", { name: "Accept: bind R1" }).click();
    await expect.poll(async () => (await r1now()).fields["LCSC"]).toBe("C0000330");
    expect((await r1now()).fields).toMatchObject({ Footprint: "Resistor_SMD:R_0603_1608Metric", MPN: "ZT0603-330R" });
    await expect(lib.getByLabel("Part info")).toContainText(/In this cell: R1, R2|In this cell: R2, R1/);

    // The card's library link now names the cell and opens it there (carried over B).
    await r1.getByRole("button", { name: "zhinu-test:ZT0603-330R ↗" }).click();
    await expect(lib.getByLabel("Path")).toContainText(/Zhinü test parts( \(made up\))? › Resistors › ZT0603-330R/);
    await expect(lib.getByLabel("Path")).not.toContainText("choosing a part");
    await expect(lib.getByRole("button", { name: "Place with these inputs", exact: true })).toBeVisible();
    if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT });
  } finally {
    c.close();
  }
});

// Batch 10 item 2 (D0230): the view fills its window as in the D0216 mockup; All is the default category.
test("library view layout: four columns in one row, symbol | footprint | card below, All chosen by default", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const made = await c.call("cell.create", { name: "libview-layout-e2e" });
    await c.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "1k" }, package: "0603", at: { x: 50.8, y: 50.8 } });
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view");
    await expect(lib).toBeVisible();
    // Not the floating side card any more: it fills its window.
    await expect(lib).not.toHaveClass(/\bpanel\b/);
    const col = (name: string) => lib.getByLabel(name, { exact: true });
    // Next to Files, the design and Chat its tile is ~600 px, which folds (below); the wide layout is checked maximised.
    await page.locator(".dv-groupview", { has: lib }).getByRole("button", { name: "Maximise" }).click();
    await expect.poll(async () => (await lib.boundingBox())!.width).toBeGreaterThan(1000);
    const all = col("Category").getByRole("button", { name: /^All/ });
    // All is the first category and chosen on open.
    await expect(col("Category").locator(".libview-row").first()).toHaveText(/^All/);
    await expect(all).toHaveAttribute("aria-pressed", "true");
    // The stack in order, numbered.
    await expect(col("Library").locator("[data-library]").first().locator(".libview-num")).toHaveText("1");
    await expect(col("Library")).toContainText("stack order");

    await col("Cell").locator('[data-cell="R"]').click();
    // Picking a cell keeps All chosen; the path still names its kind.
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await expect(lib.getByLabel("Path")).toContainText("Qixi generic parts › Resistors › R");

    // Four columns in one row, left to right.
    const boxes = await Promise.all(["Library", "Category", "Cell", "View"].map(async (n) => (await col(n).boundingBox())!));
    for (const b of boxes) expect(Math.abs(b.y - boxes[0]!.y)).toBeLessThan(2);
    for (let i = 1; i < 4; i++) expect(boxes[i]!.x).toBeGreaterThan(boxes[i - 1]!.x);
    // Inputs | Output (one pane) | card in one row below them (D0376, D0382); the pane fills the output box's width.
    const bottom = await Promise.all([lib.getByLabel("Inputs", { exact: true }), lib.getByLabel("Output", { exact: true }), lib.getByLabel("Part info")].map(async (l) => (await l.boundingBox())!));
    const pane = (await lib.getByLabel("Footprint preview").boundingBox())!;
    expect(pane.width).toBeGreaterThan(bottom[1]!.width - 30);
    for (const b of bottom) {
      expect(Math.abs(b.y - bottom[0]!.y)).toBeLessThan(2);
      expect(b.y).toBeGreaterThan(boxes[0]!.y + boxes[0]!.height - 2);
    }
    for (let i = 1; i < 3; i++) expect(bottom[i]!.x).toBeGreaterThan(bottom[i - 1]!.x);
    // The window's width is used: nothing squeezed to the right.
    const whole = (await lib.boundingBox())!;
    expect(boxes[0]!.x - whole.x).toBeLessThan(40);

    // Choosing a category, then searching, comes back to All when the search clears.
    await col("Category").locator('[data-kind="resistor"]').click();
    await lib.getByLabel("Search the libraries").fill("cap");
    await lib.getByLabel("Search the libraries").fill("");
    await expect(all).toHaveAttribute("aria-pressed", "true");
    // Changing library goes back to All.
    await col("Category").locator('[data-kind="resistor"]').click();
    await col("Library").locator('[data-library="generic"]').click();
    await expect(all).toHaveAttribute("aria-pressed", "true");
    if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-layout.png") });

    // Narrow (popped out small): folds without losing the order.
    await page.setViewportSize({ width: 700, height: 1000 });
    await expect(col("Cell")).toBeVisible();
    // Once it has folded: the four boxes are read one after another, and in between the columns were still moving.
    await expect.poll(async () => {
      const narrow = await Promise.all(["Library", "Category", "Cell", "View"].map(async (n) => (await col(n).boundingBox())!));
      return narrow.map((b, i) => ({ i, k: Math.round(b.y / 10) * 100000 + b.x })).sort((a, b) => a.k - b.k).map((x) => x.i);
    }).toEqual([0, 1, 2, 3]);
    // Folded, the drawings keep a sensible height: the card stays just under them, not a window away.
    await col("Cell").locator('[data-cell="R"]').click();
    await expect(lib.getByLabel("Part info")).toBeVisible();
    const sym = (await lib.getByLabel("Footprint preview").boundingBox())!, card = (await lib.getByLabel("Part info").boundingBox())!, output = (await lib.getByLabel("Output", { exact: true }).boundingBox())!;
    expect(sym.height).toBeLessThan(400);
    expect(card.y - (output.y + output.height)).toBeLessThan(20);
  } finally {
    c.close();
  }
});
