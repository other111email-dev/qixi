/**
 * The footprint chooser (D0176–D0178) in a real browser: from R1's info card,
 * search KiCad's footprint libraries narrowed by its symbol (footprint filters
 * R_*, 2 pins), see the preview and the pad ↔ pin check, assign through a
 * command; a wrong footprint (a 3-pad SOT-23) is flagged on the card.
 * Needs KiCad's footprint library, an install's or the copy Qixi ships (D0523; skips otherwise; the fixture
 * library covers the rest in packages/mcp/src/footprint-tools.test.ts).
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { HAS_KICAD_FOOTPRINTS, NO_KICAD_FOOTPRINTS } from "./standalone.ts";

const PORT = Number(process.env.ZHINU_E2E_PORT ?? 5190);
const RPC = `ws://localhost:${PORT}/rpc`;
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

test.skip(!HAS_KICAD_FOOTPRINTS, NO_KICAD_FOOTPRINTS);

test("footprint chooser: filtered search, preview, pad/pin check, assign, a mismatch flagged", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);

  // No footprint: the card's status line says so and opens the chooser (D0210); once assigned, the part line's Footprint link.
  const r1 = await card(page, "R1");
  await r1.getByRole("status").getByRole("button", { name: "No footprint" }).click();
  const chip = r1.getByRole("button", { name: /^Footprint/ });
  const dialog = page.getByRole("dialog", { name: "Footprint for R1" });
  await expect(dialog).toBeVisible();
  // Narrowed by the symbol, as KiCad's chooser: R_* and 2 pins, both on.
  await expect(dialog.getByRole("button", { name: "Filters: R_*" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: "2 pins" })).toHaveAttribute("aria-pressed", "true");
  await dialog.getByLabel("Search footprints").fill("0603 1608");
  // The first search may still be reading KiCad's ~15,000 footprints (a few seconds, longer on a busy machine): it says so meanwhile.
  await expect(dialog.locator(".chooser-item").first()).toContainText("R_0603_1608Metric", { timeout: 45_000 });
  await expect(dialog.getByRole("img", { name: "Footprint R_0603_1608Metric: 2 pads" })).toBeVisible();
  await expect(dialog.getByLabel("Pad and pin check")).toContainText("Every pin has a pad and every pad a pin.");
  await dialog.getByRole("button", { name: "Assign" }).click();
  await expect(dialog).toBeHidden();
  await expect(chip).toHaveText("Footprint ✓");
  const r1sym = () => c.call("state.get", {}).then((s) => Object.values(s!.project.sheets).flatMap((d) => d.symbols).find((x) => x.fields.Reference === "R1")!);
  expect((await r1sym()).fields.Footprint).toBe("Resistor_SMD:R_0603_1608Metric");

  // A wrong one: SOT-23 (3 pads) on the resistor, with the filters off.
  await chip.click();
  await dialog.getByRole("button", { name: "Filters: R_*" }).click();
  await dialog.getByRole("button", { name: "2 pins" }).click();
  await dialog.getByLabel("Search footprints").fill("SOT-23");
  await expect(dialog.locator(".chooser-item").first()).toContainText("SOT-23 ·");
  await expect(dialog.getByLabel("Pad and pin check")).toContainText("Pad 3 of Package_TO_SOT_SMD:SOT-23 has no symbol pin");
  await expect(dialog.locator(".fp-pad-bad")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(chip).toHaveText("Footprint · 2 warnings"); // the unconnected pad, and outside R_*
  await expect(r1.locator(".fp-check .fp-warn").first()).toContainText("Pad 3");

  c.close();
});

test("a part with its maker's pads (D0556): placed with them, KiCad's chosen and back in the chooser", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.create", { name: "makers-pads-e2e" });
  await c.call("libraries.create", { name: "makers-e2e", title: "Made-up (test data)" }).catch(() => undefined);
  const { cell: d } = await c.call("libraries.cell", { library: "generic", cell: "D" });
  await c.call("libraries.putCell", { library: "makers-e2e", cell: {
    ...d, name: "TD1", role: "family", description: "Made-up diode (test data)", source: { kind: "datasheet", ref: "made-up datasheet" }, revision: 1, revisions: [],
    parameters: { package: { type: "choice", choices: ["SOD-123FL"], default: "SOD-123FL" } },
    views: { footprint: { byPackage: { "SOD-123FL": { footprint: "Diode_SMD:D_SMF" } }, generator: { id: "zhinu.ipc7351b", version: 1, settings: { packages: { "SOD-123FL": { maker: { page: 3, land: { G: 2, Y: 1.2, X: 1.2 }, body: { L: 2.8, W: 1.8, over: [3.5, 4] } } } } } } } },
  } });
  const placed = await c.call("libraries.place", { library: "makers-e2e", cell: "TD1", at: { x: 76.2, y: 76.2 } });
  const footprint = async () => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((s) => s.symbols).find((x) => x.uuid === placed.uuid)!.fields.Footprint;
  const makers = await footprint();
  expect(makers).toMatch(/^Qixi_Parts:TD1_SOD-123FL_/);

  await page.goto("/");
  await expect(page.locator('.app[data-design$="makers-pads-e2e"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  const info = await card(page, placed.reference!);
  await info.getByRole("button", { name: /^Footprint/ }).click();
  const dialog = page.getByRole("dialog", { name: `Footprint for ${placed.reference}` });
  const whose = dialog.getByRole("group", { name: "Whose pads" });
  await expect(whose.getByRole("button", { name: /^The maker's pads/ })).toContainText("current");
  await whose.getByRole("button", { name: "KiCad's D_SMF" }).click();
  await expect(dialog.getByRole("img", { name: /Footprint D_SMF: 2 pads/ })).toBeVisible({ timeout: 45_000 });
  await dialog.getByRole("button", { name: "Assign" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(footprint).toBe("Diode_SMD:D_SMF");

  await info.getByRole("button", { name: /^Footprint/ }).click();
  await whose.getByRole("button", { name: /^The maker's pads/ }).click();
  await expect(dialog.getByLabel("Pad and pin check")).toContainText("Every pin has a pad and every pad a pin.");
  // On a phone both choices stay within the screen.
  const shot = process.env.QIXI_SHOT, wide = page.viewportSize()!;
  if (shot) await page.screenshot({ path: shot });
  await page.setViewportSize({ width: 360, height: 740 });
  for (const b of await whose.getByRole("button").all()) {
    const box = (await b.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
  }
  if (shot) await page.screenshot({ path: shot.replace(/\.png$/, "-360.png") });
  await page.setViewportSize(wide);
  await dialog.getByRole("button", { name: "Assign" }).click();
  await expect.poll(footprint).toBe(makers);
  c.close();
});

test("another value typed into a library part: its order number goes with it, in words the person sees (D0557)", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.create", { name: "order-number-e2e" });
  await c.call("libraries.create", { name: "order-e2e", title: "Made-up (test data)" }).catch(() => undefined);
  const { cell: r } = await c.call("libraries.cell", { library: "generic", cell: "R" });
  await c.call("libraries.putCell", { library: "order-e2e", cell: {
    ...r, name: "TR1", role: "family", description: "Made-up resistors (test data)", source: { kind: "datasheet", ref: "made-up" }, revision: 1, revisions: [],
    parameters: { package: { type: "table", default: "0603" }, value: { type: "table", default: "10k", field: "Value" } },
    table: { columns: ["package", "value"], rows: [["10k", "T-10K", "C1"], ["4.7k", "T-4K7", "C2"]].map(([value, mpn, lcsc]) => ({ values: { package: "0603", value: value! }, identity: { mpn: mpn!, lcsc: lcsc! } })) },
    views: { footprint: { byPackage: { "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } } } },
  } });
  const placed = await c.call("libraries.place", { library: "order-e2e", cell: "TR1", at: { x: 76.2, y: 76.2 } });
  const lcsc = async () => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((s) => s.symbols).find((x) => x.uuid === placed.uuid)!.fields.LCSC || "none";
  await page.goto("/");
  await expect(page.locator('.app[data-design$="order-number-e2e"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  const info = await card(page, placed.reference!), toast = page.locator(".toast");
  const value = info.getByLabel("Value", { exact: true });
  if (!(await value.isVisible())) await info.getByRole("button", { name: /^Fields/ }).click();
  const type = async (v: string) => {
    await value.fill(v);
    await value.press("Enter");
  };
  await type("4.7k");
  await expect(toast).toContainText("LCSC number C2 (was C1)");
  await expect.poll(lcsc).toBe("C2");
  await type("3k3");
  await expect(toast).toContainText("TR1 has no 3k3, 0603, so");
  await expect(toast).toContainText("Undo brings them back.");
  await expect.poll(lcsc).toBe("none");
  // Without its library record (an old copy) the number stays, and the card says so until Enter on the same number says it was checked.
  await type("10k");
  await expect.poll(lcsc).toBe("C1");
  await c.call("dispatch", { commands: { type: "libraries.unbind", args: { uuid: placed.uuid! } } as never });
  await type("4.7k");
  const check = info.getByText(/LCSC number C1.* given for 10k, and it is 4.7k now/);
  await expect(check).toBeVisible();
  await expect(toast).toContainText("given for 10k");
  const shot = process.env.QIXI_SHOT;
  if (shot) await page.screenshot({ path: shot.replace(/\.png$/, "-order.png") });
  await info.getByLabel("LCSC", { exact: true }).press("Enter");
  await expect(info.getByText(/^R\d+'s part number T-10K was given for 10k/)).toBeVisible();
  await info.getByLabel("MPN", { exact: true }).press("Enter");
  await expect(info.getByText(/given for 10k/)).toHaveCount(0);
  await expect.poll(lcsc).toBe("C1");
  c.close();
});

test("a value typed while the answer to the one before is still on its way isn't lost", async ({ page }) => {
  // What the server sends this page arrives 800 ms late (in order), as on a slow line.
  await page.routeWebSocket(/\/rpc/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => void setTimeout(() => ws.send(m), 800));
    ws.onMessage((m) => server.send(m));
  });
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.create", { name: "typed-fast-e2e" });
  const placed = await c.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "330" }, package: "0603", at: { x: 76.2, y: 76.2 } });
  const saved = async () => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((s) => s.symbols).find((x) => x.uuid === placed.uuid)!.fields["Value"];
  await page.goto("/");
  await expect(page.locator('.app[data-design$="typed-fast-e2e"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  const info = await card(page, placed.reference!), value = info.getByLabel("Value", { exact: true });
  if (!(await value.isVisible())) await info.getByRole("button", { name: /^Fields/ }).click();
  await value.fill("1k");
  await value.press("Enter");
  await expect.poll(saved).toBe("1k");
  // The page hasn't heard of the 1k yet: it arrives while this is being typed.
  await value.fill("2k2");
  await expect(info.getByText("1k", { exact: true })).toBeVisible();
  await expect(value).toHaveValue("2k2");
  await value.press("Enter");
  await expect.poll(saved).toBe("2k2");
  // Back to what the page still has as saved: that is a change too.
  await value.fill("1k");
  await value.press("Enter");
  await expect.poll(saved).toBe("1k");
  await expect(value).toHaveValue("1k");
  c.close();
});
