/**
 * A generic part in the library says what it is, instead of listing real parts (batch 18 item 13, D0383):
 * generic › Resistors › R shows the ⚠ notice (place it, then bind each placed part to a real one) with the
 * families that implement R, and no "Bind to a real part…" list; from placed R1's card → bind → the library
 * opens choosing for R1 with only the families implementing R in the Cell column; binding works as before.
 * Written in the daytime of batch 18, run at the merge.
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

test("library: a generic R shows the caution notice and its families; binding R1 lists only the families implementing R", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const made = await c.call("cell.create", { name: "generic-notice-e2e" });
    // A family that implements generic:R (the test cell, marked so), and one that doesn't (a capacitor).
    await c.call("libraries.create", { name: "impl-test", title: "Implements test (test data)" }).catch(() => undefined);
    await c.call("libraries.putCell", { library: "impl-test", cell: { ...TEST_CELL, name: "IMPL-R330", implements: [{ library: "generic", cell: "R" }], symbol: { ...(TEST_CELL["symbol"] as object), libId: "Impl:IMPL-R330" } } });
    const gc = (await c.call("libraries.cell", { library: "generic", cell: "C" })).cell;
    await c.call("libraries.putCell", { library: "impl-test", cell: { ...gc, name: "IMPL-C100N", description: "Not a resistor (test data)", symbol: { ...gc.symbol, libId: "Impl:IMPL-C100N" } } });
    await c.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "impl-test", policy: "prefer" }, { library: "generic", policy: "fallback" }] } } });
    await c.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "330" }, package: "0603", at: { x: 50.8, y: 50.8 } });

    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view");
    const col = (name: string) => lib.getByLabel(name, { exact: true });
    await col("Library").locator('[data-library="generic"]').click();
    await col("Category").locator('[data-kind="resistor"]').click();
    await col("Cell").locator('[data-cell="R"]').click();

    // The notice, with its family; no bind list here.
    const note = lib.getByLabel("Part info").getByRole("note", { name: "Generic part" });
    await expect(note).toContainText("Generic part: a placeholder for the schematic. After you place it, bind each placed part to a real part that implements it");
    await expect(note).toContainText("The release check lists parts still generic.");
    // The e2e workspace is shared (library-domain.spec's TEST-RC implements R too): IMPL-R330 is among them.
    await expect(note.getByLabel("Families implementing it")).toContainText(/(1 family implements|\d+ families implement) R: .*IMPL-R330/);
    await expect(lib.getByRole("button", { name: "Bind to a real part…" })).toHaveCount(0);
    if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-generic-notice.png") });
    // The family link opens it.
    await note.getByRole("button", { name: "IMPL-R330" }).click();
    await expect(lib.getByLabel("Path")).toContainText("IMPL-R330");
    await expect(lib.getByRole("note", { name: "Generic part" })).toHaveCount(0);

    // From R1's card: the library opens choosing for R1, the Cell column lists only the families implementing R.
    const r1 = await card(page, "R1");
    await r1.getByRole("status").getByRole("button", { name: "Generic part: bind to a real one" }).click();
    await expect(lib.getByLabel("Path")).toContainText("choosing a part for R1");
    await expect(col("Cell").locator(".libview-head")).toHaveText("Families implementing R");
    await expect(col("Cell").locator('[data-cell="IMPL-R330"]')).toBeVisible();
    await expect(col("Cell").locator('[data-cell="IMPL-C100N"]')).toHaveCount(0);
    await expect(col("Cell").locator('[data-cell="ZT0603-330R"]')).toHaveCount(0);
    await col("Cell").locator('[data-cell="IMPL-R330"]').click();
    await lib.getByRole("button", { name: "Bind R1 to this" }).click();
    await lib.getByLabel("Bind proposal").getByRole("button", { name: "Accept: bind R1" }).click();
    await expect.poll(async () => (await c.call("libraries.stack", {})).bindings[(await symbols(c))[0]!.uuid]).toMatchObject({ library: "impl-test", cell: "IMPL-R330" });
  } finally {
    c.close();
  }
});
