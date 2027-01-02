/**
 * The shared part views (batch 13 items 1 and 3, D0300–D0302) in a real browser:
 * - BOM of KiCad's ecc83 demo (imported, no library cells): click the ECC83 row → its symbol from the
 *   sheet, footprint and card below; the 1.5K row lists R1, R2, each clickable; Parts table too; the
 *   divider hides the strip and that is remembered after a reload.
 * - A part's library link: an unbound part (P1, ecc83's CONN_2) opens "P1 in this design, not in a
 *   library" with its own symbol and footprint; "Choose a library part for P1…" shows the generic
 *   Conn_1x below P1 as it is now. A bound part whose Footprint field was changed gets the note.
 */
import { expectCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { openBomTable } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("part-views"); // its own copy (demos.ts)

// The divider's height and Hide are remembered for the person (prefs): put back what was there, so a repeat (or the
// next spec) starts from the same strip. Batch 41 fx2: with the taller height left behind, every second
// `--repeat-each` run started at the tallest the strip goes and the drag up couldn't make it taller (5 in 10).
let partViewsBefore: { hidden?: boolean; height?: number } | undefined;
test.beforeEach(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    partViewsBefore = (await c.call("prefs.get", {})).partViews;
  } finally {
    c.close();
  }
});
test.afterEach(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    // prefs.set merges partViews by key, so a height can't be unset: none before is the strip's default height
    // (DEFAULT_HEIGHT, 280 px, in table/sources/design.tsx), which draws the same.
    await c.call("prefs.set", { prefs: { partViews: { hidden: partViewsBefore?.hidden ?? false, height: partViewsBefore?.height ?? 280 } } });
  } finally {
    c.close();
  }
});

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

test("BOM and Parts: the selected row's symbol, footprint and card below; refs clickable; hide remembered", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expectCell(page, DESIGN, 30_000);

  await openBomTable(page);
  const bom = page.locator('.table-panel[data-kind="bom"]');
  await expect(bom.locator("tbody tr").first()).toBeVisible();
  await page.locator(".dv-groupview", { has: bom }).getByRole("button", { name: "Maximise" }).click();
  const views = page.getByLabel("Part views", { exact: true });
  // The part views open on a click (batch 54, Qixi Q0115).
  await expect(views).toHaveCount(0);

  // The valve: its symbol from the sheet (no library cell), its footprint field, the card.
  await bom.locator("tbody tr", { hasText: "ECC83" }).first().click();
  const info = views.getByLabel("Part in the cell");
  await expect(info).toContainText("U1");
  await expect(info).toContainText("not in a library");
  await expect(info).toContainText("ECC83");
  await expect(views.getByRole("img", { name: /^U1's symbol ecc83-pp:ECC83/ })).toBeVisible();
  await expect(views.getByLabel("Footprint in the cell")).toContainText("Valve_ECC-83-1");
  await expect(info.getByRole("button", { name: "Open in library" })).toBeVisible();
  await expect(info.getByRole("button", { name: "Add to library" })).toBeVisible();

  // A resistor row groups R1 and R2: both listed and clickable, the first one's symbol and KiCad footprint drawn.
  await bom.locator("tbody tr", { hasText: "1.5K" }).first().click();
  await expect(info.locator("h3")).toHaveText("R1, R2 (2)");
  await expect(views.getByLabel("Footprint in the cell")).toContainText("R_Axial_DIN0207");
  await expect(views.getByRole("img", { name: /^Footprint R_Axial_DIN0207/ })).toBeVisible({ timeout: 45_000 });
  if (process.env.ZHINU_SHOT) await page.screenshot({ path: process.env.ZHINU_SHOT });
  await info.getByRole("button", { name: "R2", exact: true }).click();
  await expect(page.locator(".panel.info h2", { hasText: "R2" })).toBeVisible();
  // R2 selected on the session too, before the Parts tab opens: since batch 32 g10 that tab mounts fresh, and a late
  // R2 selection arriving after the R3 click below would select R2 again (1 run in 8 before this wait).
  const probe = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
  try {
    await probe.call("cell.open", { id: DESIGN });
    const r2 = (await probe.call("query.resolve", { target: "R2" })).anchors.find((a) => a.type === "symbol")!;
    await expect.poll(async () => JSON.stringify((await probe.call("selection.get", {}))?.anchors ?? [])).toContain(`"id":"${r2.id}"`);
  } finally {
    probe.close();
  }

  // The Parts table: one part per row, the same strip. Since batch 32 g10 (Qixi Q0022) the BOM's Fields button opens it.
  await page.locator('.table-panel[data-kind="bom"]').getByRole("button", { name: "Fields", exact: true }).click();
  const parts = page.locator('.table-panel[data-kind="parts"]');
  await parts.locator("tbody tr", { hasText: "R3" }).first().click();
  await expect(info.locator("h3")).toHaveText("R3");
  await expect(info).toContainText("100K");

  // The divider: drag it up (taller), hide the strip; both remembered for the person.
  const handle = page.getByRole("separator", { name: "Part views divider" });
  const before = (await views.boundingBox())!.height;
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + 20, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + 20, hb.y - 80, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await views.boundingBox())!.height).toBeGreaterThan(before + 40);
  await handle.getByRole("button", { name: "Hide" }).click();
  await expect(views).toBeHidden();
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    await expect.poll(async () => (await c.call("prefs.get", {})).partViews?.hidden).toBe(true);
    expect((await c.call("prefs.get", {})).partViews?.height).toBeGreaterThan(before + 40);
  } finally {
    c.close();
  }
  await page.reload();
  await expect(page.locator(".conn-live")).toBeVisible();
  // The design, too, before the BOM (batch 29 c1: late in a full run the reload took longer, and the BOM said "Open a design first").
  await expectCell(page, DESIGN, 30_000);
  await openBomTable(page);
  await page.locator('.table-panel[data-kind="bom"] tbody tr').first().click();
  await expect(page.getByRole("separator", { name: "Part views divider" }).getByRole("button", { name: "Show" })).toBeVisible();
  await expect(page.getByLabel("Part views", { exact: true })).toBeHidden();
  await page.getByRole("separator", { name: "Part views divider" }).getByRole("button", { name: "Show" }).click();
  await expect(page.getByLabel("Part views", { exact: true })).toBeVisible();
  // Shown again for the person, on the server too, before the page closes: the strip shows at once (local state) and
  // the prefs.set goes after; a page closed right away could drop it, and the later tests (and other specs) found the
  // strip hidden (every full run of batch 27 night B; a flake in night A).
  const c2 = await connectSession(RPC, ben, WebSocket as never);
  try {
    await expect.poll(async () => (await c2.call("prefs.get", {})).partViews?.hidden).toBe(false);
  } finally {
    c2.close();
  }
});

test("a part's library link shows the part as it is in the design; choosing a library part is its own step", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expectCell(page, DESIGN, 30_000);

  // P1 (ecc83's own CONN_2, unbound): its library link.
  const p1 = await card(page, "P1");
  await p1.locator(".info-part").getByRole("button", { name: /↗$/ }).click();
  const lib = page.getByLabel("Library view");
  await expect(lib.getByLabel("Path")).toContainText("P1 in this cell");
  await expect(lib.getByLabel("Path")).toContainText("not in a library");
  await expect(lib.getByLabel("Path")).not.toContainText("choosing a part");
  const here = lib.getByLabel("Part in the cell");
  await expect(here.locator("h3")).toHaveText("P1 in this cell");
  await expect(lib.getByRole("img", { name: /^P1's symbol ecc83-pp:CONN_2/ })).toBeVisible();
  await expect(lib.getByLabel("Footprint in the cell")).toContainText("Altech_AK300_1x02");
  // Nothing from the library is shown as if it were P1.
  await expect(lib.getByLabel("Part info")).toHaveCount(0);

  // Choosing is a separate step: the generic connector shows below P1 as it is now.
  await here.getByRole("button", { name: "Choose a library part for P1…" }).click();
  await expect(lib.getByLabel("Path")).toContainText("choosing a part for P1");
  await expect(lib.getByLabel("Part in the cell").locator("h3")).toHaveText("P1 now");
  await lib.getByLabel("Cell", { exact: true }).locator('[data-cell="Conn_1x"]').click();
  await expect(lib.getByLabel("Part info")).toContainText("Conn_1x");
  await expect(lib.getByLabel("Part in the cell").locator("h3")).toHaveText("P1 now");
  await expect(lib.getByLabel("Footprint preview")).toContainText("PinHeader_1x02_P2.54mm_Vertical");
  await expect(lib.getByLabel("Footprint in the cell")).toContainText("Altech_AK300_1x02");
  await expect(lib.getByRole("button", { name: "Bind P1 to this" })).toBeVisible();
  if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-choose.png") });
});

test("a bound part whose footprint was changed to one its cell doesn't have: its cell says so", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const made = await c.call("cell.create", { name: "part-views-e2e" });
    await c.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "330" }, package: "0603", at: { x: 50.8, y: 50.8 } });
    const r1 = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols)[0]!;
    await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r1.uuid, name: "Footprint", value: "Resistor_SMD:R_2010_5025Metric" } } as never, why: "part-views e2e: a changed footprint" });

    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    const card1 = await card(page, "R1");
    await card1.locator(".info-part").getByRole("button", { name: "generic:R ↗" }).click();
    const lib = page.getByLabel("Library view");
    await expect(lib.getByLabel("Path")).toContainText("Zhinü generic parts › Resistors › R");
    // The generic cell's caution notice (D0383) is a note too: this one is the footprint's.
    await expect(lib.getByLabel("Part info").getByRole("note").filter({ hasText: "R1 uses" })).toHaveText("R1 uses Resistor_SMD:R_2010_5025Metric; this cell's package is Resistor_SMD:R_0603_1608Metric.");

    // The same note in the BOM strip.
    await openBomTable(page);
    await page.locator(".dv-groupview", { has: page.locator('.table-panel[data-kind="bom"]') }).getByRole("button", { name: "Maximise" }).click();
    await page.locator('.table-panel[data-kind="bom"] tbody tr', { hasText: "R1" }).first().click();
    // The strip may be hidden for Ben (remembered per person, the first test hides it and shows it again): show it.
    const show = page.getByRole("separator", { name: "Part views divider" }).getByRole("button", { name: "Show" });
    if (await show.isVisible()) await show.click();
    await expect(page.getByLabel("Part in the cell").getByRole("note").filter({ hasText: "R1 uses" })).toContainText("R1 uses Resistor_SMD:R_2010_5025Metric; this cell's package is Resistor_SMD:R_0603_1608Metric");

    // A footprint the cell has: the part is that package now (D0557), and there is nothing to note.
    await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r1.uuid, name: "Footprint", value: "Resistor_SMD:R_0805_2012Metric" } } as never });
    await expect(page.getByLabel("Part in the cell")).toContainText("R_0805_2012Metric");
    await expect(page.getByLabel("Part in the cell").getByRole("note").filter({ hasText: "R1 uses" })).toHaveCount(0);
    expect((await c.call("state.get", {}))!.project.libraries!.bindings[r1.uuid]!.package).toBe("0805");
  } finally {
    c.close();
  }
});

test("a row picked while an older selection is still on its way stays picked (batch 41 fx2)", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(120_000);
  // Everything the server sends this page arrives 800 ms late (in order), as on a busy machine.
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => void setTimeout(() => ws.send(m), 800));
    ws.onMessage((m) => server.send(m));
  });
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expectCell(page, DESIGN, 60_000);
  await openBomTable(page);
  const bom = page.locator('.table-panel[data-kind="bom"]');
  await expect(bom.locator("tbody tr").first()).toBeVisible({ timeout: 30_000 });
  await page.locator(".dv-groupview", { has: bom }).getByRole("button", { name: "Maximise" }).click();
  await bom.getByRole("button", { name: "Fields", exact: true }).click();
  const parts = page.locator('.table-panel[data-kind="parts"]');
  await expect(parts.locator("tbody tr", { hasText: "R3" }).first()).toBeVisible({ timeout: 30_000 });
  const info = page.getByLabel("Part views", { exact: true }).getByLabel("Part in the cell");
  // R2, then R3 at once: R2's echo comes back after R3 was picked (but before R3's answer). It must not take R3 back.
  await parts.locator("tbody tr", { hasText: "R2" }).first().click();
  await parts.locator("tbody tr", { hasText: "R3" }).first().click();
  await expect(info.locator("h3")).toHaveText("R3");
  for (let t = 0; t < 30; t++) {
    await expect(info.locator("h3"), `${t * 100} ms after the R3 click`).toHaveText("R3", { timeout: 50 });
    await page.waitForTimeout(100);
  }
});
