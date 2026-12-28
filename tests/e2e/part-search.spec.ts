/**
 * Part search (D0092, D0101) in a real browser, against the mock distributors
 * the config starts (no real keys): without keys it says so; a Mouser key
 * added in Keys is tested and saved; results land in the Table tab, merged per
 * part and sortable; for C1 (a capacitor) the op amp is left out until asked
 * for, and Use this part asks first (D0209); it sets its fields through a
 * command, and Undo takes them back.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.ZHINU_E2E_PORT ?? 5190);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

test("part search: no keys → add a key → search → Use this part → undo", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });

  // Part search at distributors is reached from the library view (D0216; it replaced the Parts button).

  await page.getByRole("button", { name: "Library", exact: true }).click();

  await page.getByRole("button", { name: "Search distributors" }).click();
  const panel = page.locator(".parts-panel");
  await expect(panel).toBeVisible();
  await panel.getByLabel("Search parts").fill("LM358");
  await panel.getByRole("button", { name: "Search", exact: true }).click();
  await expect(panel.locator(".parts-status")).toContainText("No distributor keys set up");

  // Add the (mock) Mouser key: tested, then saved; it isn't shown again.
  await panel.getByRole("button", { name: "Keys" }).click();
  const mouser = panel.locator('.parts-key[data-provider="mouser"]');
  await mouser.getByLabel("Mouser Search API key").fill("not-a-key-0000");
  await mouser.getByRole("button", { name: "Save" }).click();
  await expect(mouser).toContainText("Invalid unique identifier");
  await mouser.getByLabel("Mouser Search API key").fill("mouser-test-key");
  await mouser.getByRole("button", { name: "Save" }).click();
  await expect(mouser).toContainText("Saved and working.");
  await expect(mouser.getByLabel("Mouser Search API key")).toHaveValue("");
  await expect(mouser.locator(".chip")).toHaveText("set up");
  await panel.getByRole("button", { name: "Keys" }).click();

  // Search at 10 pieces; sort by stock, most first.
  await panel.getByLabel("Quantity").fill("10");
  await panel.getByRole("button", { name: "Search", exact: true }).click();
  await expect(panel.locator(".parts-status")).toContainText("Mouser 1");
  const row = panel.locator('tr[data-key^="LM358DR|"]');
  await expect(row).toContainText("Texas Instruments");
  await expect(row).toContainText("9012");
  await expect(row).toContainText("0.3");
  await panel.getByRole("button", { name: /^Stock/ }).click();
  await panel.getByRole("button", { name: /^Stock/ }).click();
  await expect(panel.locator("tbody tr").first()).toHaveAttribute("data-key", /^LM358DR\|/);

  // Offers of the row.
  await row.getByRole("button", { name: "▸" }).click();
  await expect(panel.locator(".parts-detail")).toContainText("595-LM358DR");

  // For C1, a capacitor: the op amp is left out (D0209), shown on request, marked "other kind", and
  // Use this part asks first. (Any symbol would do for the fields; this one shows the kind check.)
  await panel.getByLabel("Use this part for").selectOption("C1");
  const narrowed = panel.getByTestId("parts-for");
  await expect(narrowed).toContainText("Only parts that fit C1 (capacitor, 2 pins).");
  await expect(narrowed).toContainText("of another kind left out");
  await expect(row).toHaveCount(0);
  await narrowed.getByRole("button", { name: "show them" }).click();
  await expect(row.getByText("other kind")).toBeVisible();
  let asked = "";
  page.once("dialog", (d) => ((asked = d.message()), void d.accept()));
  await row.getByRole("button", { name: "Use this part" }).click();
  await expect.poll(() => asked).toContain("LM358DR is an IC, C1 is a capacitor");
  await expect(row.getByRole("button", { name: "Use this part" })).toBeDisabled();
  const fields = async () => {
    const s = (await c.call("state.get", {}))!;
    return Object.values(s.project.sheets).flatMap((x) => x.symbols).find((x) => x.fields["Reference"] === "C1")!.fields;
  };
  await expect.poll(async () => (await fields())["MPN"]).toBe("LM358DR");
  expect(await fields()).toMatchObject({ Manufacturer: "Texas Instruments", Mouser_PN: "595-LM358DR", Value: "100n" });
  const hist = JSON.stringify(await c.call("query.history", {}));
  expect(hist).toMatch(/C1 uses LM358DR \([^)]*\) from Mouser, fetched/);

  // Undo puts it back.
  await c.call("undo", {});
  await expect.poll(async () => (await fields())["MPN"]).toBeUndefined();
  await expect(row.getByRole("button", { name: "Use this part" })).toBeEnabled();
  c.close();
});
