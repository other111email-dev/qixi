/**
 * People make libraries and add parts from the UI (batch 10 item 6, D0231), the same methods the
 * agent's create_library / add_library_cell use: ＋ New library in the Library column, ＋ Add a part…
 * (a box from a pin list, with a footprint and an MPN typed in), and Save as a cell… on a placed
 * part's card. The MPN is TEST DATA.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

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

test("New library, Add a part from a pin list, Save a placed part as a cell", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const name = `ui-parts-${Date.now().toString(36)}`;
  try {
    const made = await c.call("cell.create", { name: "lib-author-e2e" });
    await c.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "4k7" }, package: "0603", at: { x: 50.8, y: 50.8 } });
    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view");
    const col = (n: string) => lib.getByLabel(n, { exact: true });

    // ＋ New library, put in the stack.
    await col("Library").getByRole("button", { name: "＋ New library" }).click();
    const form = lib.getByRole("form", { name: "New library" });
    await form.getByLabel("Library name").fill(name);
    await form.getByLabel("Library title").fill("UI parts");
    await form.getByRole("button", { name: "Make library" }).click();
    await expect(col("Library").locator(`[data-library="${name}"]`)).toContainText("prefer");
    await expect(col("Library").locator(`[data-library="${name}"]`)).toHaveAttribute("aria-pressed", "true");
    // KiCad 9's installed libraries stay last, as fallback, where KiCad is installed (D0335).
    const kicad = (await c.call("libraries.list", {})).libraries.some((l) => l.name === "kicad9") ? ["kicad9"] : [];
    expect((await c.call("libraries.stack", {})).stack.map((e) => e.library)).toEqual([name, "generic", ...kicad]);

    // ＋ Add a part…: a box from its pins, a footprint, previewed before saving.
    await col("Cell").getByRole("button", { name: "＋ Add a part…" }).click();
    const add = lib.getByRole("form", { name: "Add to library" });
    await add.getByLabel("Cell name").fill("TEST-XO-1M");
    await add.getByLabel("Kind").selectOption("ic");
    await add.getByRole("button", { name: "Box from pins" }).click();
    await add.getByLabel("Pins").fill("left: OE:input; right: OUT:output; top: VDD:power_in; bottom: GND:power_in");
    await add.getByLabel("Footprint").fill("Oscillator:Oscillator_SMD_SiTime_SiT8008-2.0x1.6mm");
    await add.getByLabel("Package").fill("2016");
    await expect(add.getByRole("img", { name: "Preview of TEST-XO-1M" })).toBeVisible();
    await expect(add).toContainText("TEST-XO-1M · ic · 4 pins");
    await add.getByRole("button", { name: `Add to ${name}` }).click();
    await expect(col("Cell").locator('[data-cell="TEST-XO-1M"]')).toHaveAttribute("aria-pressed", "true");
    await expect(lib.getByLabel("Part info").locator(".badge")).toHaveText("unverified");
    const xo = (await c.call("libraries.cell", { library: name, cell: "TEST-XO-1M" })).cell;
    expect(xo.views.footprint?.byPackage["2016"]?.footprint).toBe("Oscillator:Oscillator_SMD_SiTime_SiT8008-2.0x1.6mm");
    expect(xo.provenance.createdBy).toMatchObject({ kind: "human", id: "Ben" });

    // Save as a cell… on R1's card: its symbol, footprint and value.
    const r1 = await card(page, "R1");
    await r1.getByRole("button", { name: "Save as a cell…" }).click();
    const save = lib.getByRole("form", { name: "Add to library" });
    await expect(save).toContainText("Add to library: R1");
    await save.getByLabel("Library to add to").selectOption(name);
    await save.getByLabel("Cell name").fill("R-4k7-0603");
    await expect(save).toContainText("R-4k7-0603 · resistor · 2 pins");
    await save.getByRole("button", { name: `Add to ${name}` }).click();
    await expect(col("Cell").locator('[data-cell="R-4k7-0603"]')).toBeVisible();
    expect((await c.call("libraries.cell", { library: name, cell: "R-4k7-0603" })).cell).toMatchObject({ kind: "resistor", views: { footprint: { byPackage: { "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } } } }, parameters: { value: { default: "4k7" }, package: { type: "choice", default: "0603" } } });
  } finally {
    c.close();
  }
});
