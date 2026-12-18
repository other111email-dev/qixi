/**
 * The library view's inputs → output → card (Zhinü D0347 step 3, D0376; batch 17 item 14), in a real
 * browser. Generic › Resistors › R: picking 0603 / 0805 in the inputs changes the generated footprint
 * ("generated: zhinu.ipc7351b v1", from the cache when asked again), THT is stored. The family fixture of
 * library-domain.spec.ts (range + table + constraint, made-up test data): a value out of range is refused in
 * words and Place is off, a table row that breaks the constraint says why, a good point shows its row's MPN,
 * and Place with these inputs places a part bound with them.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const symbols = async (c: SessionClient) => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols);

test("library view: inputs → output → card (generic R's generated footprint; a family's domain; place with inputs)", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const made = await c.call("cell.create", { name: "libinputs-e2e" });
    await c.call("libraries.create", { name: "families-in", title: "Families (inputs test data)" }).catch(() => undefined);
    const r = (await c.call("libraries.cell", { library: "generic", cell: "R" })).cell;
    await c.call("libraries.putCell", {
      library: "families-in",
      cell: {
        ...r, name: "TEST-RC2", role: "family", implements: [{ library: "generic", cell: "R" }], description: "Made-up thick film family (test data)", symbol: { ...r.symbol, libId: "Families:TEST-RC2" },
        source: { kind: "datasheet", ref: "made-up datasheet" },
        parameters: {
          value: { type: "range", min: "1", max: "10M", unit: "Ω", default: "10k", field: "Value", description: "Resistance" },
          size: { type: "table", default: "0603", description: "Size code" },
          package: { type: "choice", choices: ["0402", "0603"], default: "0603" },
        },
        table: { columns: ["size", "power"], rows: [{ values: { size: "0402", power: "0.0625" }, identity: { mpn: "TRC0402", manufacturer: "Made-up" } }, { values: { size: "0603", power: "0.1" }, identity: { mpn: "TRC0603", manufacturer: "Made-up", lcsc: "C000001" } }] },
        constraints: [{ expr: "size == 603 or package == 402", message: "size matches the package" }],
        views: { footprint: { byPackage: { "0402": { footprint: "Resistor_SMD:R_0402_1005Metric" }, "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } } } },
        revision: 1, revisions: [],
      },
    });
    await c.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "families-in", policy: "prefer" }, { library: "generic", policy: "fallback" }] } } });

    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view");
    const col = (name: string) => lib.getByLabel(name, { exact: true });
    const inputs = lib.getByLabel("Inputs", { exact: true });
    const fp = lib.getByLabel("Footprint preview");
    const facts = lib.getByLabel("Part info").getByLabel("Function");

    // Generic › Resistors › R: the package is an input; chip packages are generated.
    await col("Library").locator('[data-library="generic"]').click();
    await col("Category").locator('[data-kind="resistor"]').click();
    await col("Cell").locator('[data-cell="R"]').click();
    const pkg = inputs.getByRole("group", { name: "Package" });
    await pkg.getByRole("button", { name: "0603", exact: true }).click();
    // 2D (another spec may have left the remembered choice on 3D).
    await fp.getByRole("group", { name: "Footprint view" }).getByRole("button", { name: "2D" }).click();
    await expect(fp.getByRole("img", { name: /^Footprint R_0603: 2 pads/ })).toBeVisible({ timeout: 45_000 });
    await expect(fp).toContainText("generated: zhinu.ipc7351b v1");
    await expect(facts).toContainText("Footprintgenerated: zhinu.ipc7351b v1");
    await pkg.getByRole("button", { name: "0805", exact: true }).click();
    await expect(fp.getByRole("img", { name: /^Footprint R_0805: 2 pads/ })).toBeVisible({ timeout: 20_000 });
    await expect(fp).toContainText("placed as Resistor_SMD:R_0805_2012Metric");
    // Asked again: the same inputs come from the generator's cache.
    await pkg.getByRole("button", { name: "0603", exact: true }).click();
    await expect(fp).toContainText("from the cache");
    await pkg.getByRole("button", { name: "THT-0207", exact: true }).click();
    await expect(fp).toContainText("stored · Resistor_THT:R_Axial_DIN0207");
    await expect(facts).toContainText("Footprintstored");
    if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-generic-r.png") });

    // The family: range, table, constraint checked live, in words.
    await col("Library").locator('[data-library="families-in"]').click();
    await col("Cell").locator('[data-cell="TEST-RC2"]').click();
    await expect(facts).toContainText("Sourcemade-up datasheet");
    await expect(facts).toContainText("MPNTRC0603");
    await expect(facts).toContainText("LCSCC000001");
    const place = lib.getByRole("button", { name: "Place with these inputs", exact: true });
    await inputs.getByLabel("Resistance").fill("20M");
    await expect(inputs.getByRole("alert")).toHaveText("Value must be at most 10M (not 20M).");
    await expect(place).toBeDisabled();
    await inputs.getByLabel("Resistance").fill("1k");
    await expect(inputs.getByRole("alert")).toHaveCount(0);
    // The 0402 row with the 0603 package breaks the constraint.
    await inputs.getByLabel("Table").locator("tbody tr").first().click();
    await expect(inputs.getByRole("alert")).toHaveText("Size matches the package.");
    await pkg.getByRole("button", { name: "0402", exact: true }).click();
    await expect(inputs.getByRole("alert")).toHaveCount(0);
    await expect(inputs.getByLabel("Table").locator("tbody tr").first()).toHaveAttribute("aria-selected", "true");
    await expect(facts).toContainText("MPNTRC0402");
    await expect(fp).toContainText("Resistor_SMD:R_0402_1005Metric");
    if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-family.png") });

    // Place with these inputs: it follows the cursor; a click places it bound with them.
    await expect(place).toBeEnabled();
    await place.click();
    const box = (await page.locator("canvas.viewer").first().boundingBox())!;
    const spot = { x: box.x + Math.min(200, box.width / 2), y: box.y + Math.min(160, box.height / 2) };
    await page.mouse.move(spot.x, spot.y);
    await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    await page.mouse.click(spot.x, spot.y);
    await expect.poll(async () => (await symbols(c)).length).toBe(1);
    const placed = (await symbols(c))[0]!;
    expect(placed.fields).toMatchObject({ Value: "1k", Footprint: "Resistor_SMD:R_0402_1005Metric" });
    expect((await c.call("libraries.stack", {})).bindings[placed.uuid]).toMatchObject({ library: "families-in", cell: "TEST-RC2", package: "0402", parameters: { value: "1k", size: "0402" } });
  } finally {
    c.close();
  }
});
