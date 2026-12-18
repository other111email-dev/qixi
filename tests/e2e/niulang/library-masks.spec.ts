/**
 * Masks in Niulang's library (batch 18 item 4, Zhinü D0389): "screws in my drawer": the drawer holds only 100 of
 * ISO 4762 M3 × 10; with "In my drawer" on, the size × length matrix shows M3 × 10 with "100" and every other cell
 * faint and struck through ("not in your drawer" on hover), still pickable; the card says "100 in drawer" for M3 × 10
 * and "Masked: not in your drawer" for M4 × 20; "Used up" on the card masks M3 × 10 too. No network, no keys. The
 * drawer, the masks and the Chips / Matrix choice are put back after (the e2e workspace is shared).
 * Written in the daytime of batch 18, run at the merge.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5272 npx playwright test -c niulang/playwright.config.ts --workers=1 library-masks.spec.ts
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type Mask } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const ben: Actor = { kind: "human", id: "Ben" };
const connect = () => connectSession(`ws://localhost:${PORT}/rpc`, ben, WebSocket as never, 30_000, { app: "niulang" });

let before: Mask | undefined;
test.beforeAll(async () => {
  const c = await connect();
  before = (await c.call("masks.list", {})).masks.find((m) => m.id === "drawer");
  await c.call("masks.put", { mask: { ...before!, items: [{ match: { cell: "ISO4762", inputs: { size: "M3", length: "10" } }, count: 100 }] } });
  await c.call("masks.none", { scope: "kb" });
  await c.call("masks.set", { id: "drawer", on: true, scope: "kb" });
  c.close();
});
test.afterAll(async () => {
  const c = await connect();
  if (before) await c.call("masks.put", { mask: before }).catch(() => undefined);
  await c.call("masks.none", { scope: "kb" }).catch(() => undefined);
  await c.call("prefs.set" as never, { prefs: { library: { inputs: null } } } as never).catch(() => undefined);
  c.close();
});

test("Niulang: the drawer mask greys the screws you don't have; M3 × 10 shows 100 in drawer", async ({ page }) => {
  await page.goto("/?item=ecc83-enclosure");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.locator("header.bar").getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  await lib.getByLabel("Cell", { exact: true }).locator('[data-cell="ISO4762"]').click();
  const inputs = lib.getByLabel("Inputs", { exact: true });

  // The Masks row, "In my drawer" on.
  await expect(inputs.getByRole("group", { name: "Masks on" }).locator('[data-mask="drawer"]')).toHaveAttribute("aria-pressed", "true");

  // The matrix: M3 × 10 has its count; the others faint, struck through, reason on hover, still pickable.
  await inputs.getByRole("group", { name: "Show the table as" }).getByRole("button", { name: "Matrix" }).click();
  const m = inputs.getByRole("table", { name: "Matrix" });
  // A cell by its button (a `has` locator is matched inside the td, so it starts from the page, not from `m`).
  const td = (name: string) => m.locator("td").filter({ has: page.getByRole("button", { name, exact: true }) });
  const m3x10 = m.getByRole("button", { name: "M3 × 10", exact: true });
  await expect(m3x10).toHaveText("100");
  await expect(td("M3 × 10")).toHaveAttribute("data-masked", "0");
  const m4x20 = m.getByRole("button", { name: "M4 × 20", exact: true });
  await expect(td("M4 × 20")).toHaveAttribute("data-masked", "1");
  await expect(m4x20).toHaveAttribute("title", /not in your drawer \(In my drawer\)/);
  await expect(m.locator('td.has[data-masked="0"]')).toHaveCount(1);

  const card = lib.getByLabel("Part info");
  await m3x10.click();
  await expect(card.getByLabel("Masks for this point")).toContainText("Unmasked: 100 in drawer");
  if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-niulang-masks.png") });
  await m4x20.click();
  await expect(card.getByLabel("Masks for this point")).toContainText("Masked: not in your drawer (In my drawer)");
  await expect(lib.getByRole("button", { name: /^Place in/ })).toHaveAttribute("data-masked", "1");

  // Used up on the card: M3 × 10 is masked too.
  await m3x10.click();
  await card.getByRole("button", { name: "Used up" }).click();
  await expect(td("M3 × 10")).toHaveAttribute("data-masked", "1");
  await expect(card.getByLabel("Masks for this point")).toContainText("used up (0 in your drawer)");
});
