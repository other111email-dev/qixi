/**
 * Layout rules and review (D0093, D0095): the rules in Layout settings…, the review in the Checks card (batch 28 e7,
 * D0492; before, the layout editor's side pane, D0260: the old "PCB layout" window is gone), on KiCad's routed pic_programmer demo made the design's own board: the rules derived from a fact
 * (with the fact and its provenance), and the review of the board, putting findings on the board view and the
 * schematic. Placement from a board sketch (D0094) is the editor's proposals now (layout-editor.spec.ts).
 */
import { byCell } from "./cell-id.ts";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, sketchParts } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer, openLayoutChecks, runCommand } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

// An add-on's spec (D0127): skipped in the core-only pass.
test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = "demo/pic_programmer";

// The connection is closed after the test, even when it fails (batch-6 A).
let me: Awaited<ReturnType<typeof connectSession>> | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

test("layout rules from a fact and a review on both views, in the layout editor", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(180_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  const p = (await me.call("state.get", {}))!.project;
  const id = (ref: string) => sketchParts(p).find((x) => x.ref === ref)!.symbol.uuid;
  await me.call("dispatch", {
    commands: [
      { type: "knowledge.group.create", args: { name: "PIC socket decoupling", kind: "decoupling", members: [{ type: "symbol", id: id("U5") }, { type: "symbol", id: id("C6") }, { type: "symbol", id: id("C7") }] } },
      { type: "knowledge.add", args: { target: { type: "net", name: "VCC" }, kind: "expected", text: "VCC carries up to 3 A", expected: { quantity: "current", unit: "A", max: 3, method: "estimated" } } },
    ] as never,
  });
  // The routed board as the design's own (D0260).
  await me.call("layout.start", { from: "board", replace: true });

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  // A cold dev server compiles the app on first load: allow it time.
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`.app${byCell("data-design", DESIGN)}`)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "PCB layout", exact: true })).toHaveCount(0);
  await openBoardViewer(page);
  // Rules are in Layout settings… now (e7, D0492): find-a-command opens it.
  await expect(page.locator(".layout-editor")).toBeVisible({ timeout: 60_000 });
  await runCommand(page, "Layout settings…");
  const form = page.getByRole("dialog", { name: "Layout settings" });

  // Rules: the fact became a net class, with the fact and who wrote it, and the formula on request.
  const rules = form.getByRole("region", { name: "Layout rules" });
  const rule = rules.locator('[data-rule="current:3 A"]');
  await expect(rule).toContainText("VCC: tracks ≥ 1.40 mm (3 A)");
  await expect(rule).toContainText("Zhinu-3A");
  await expect(rule).toContainText("“VCC carries up to 3 A”");
  await expect(rule).toContainText("human (Ben) · unverified");
  await rule.getByRole("button", { name: "Why?" }).click();
  await expect(rule).toContainText("IPC-2221A §6.2");

  await form.getByRole("button", { name: "Close" }).click();

  // Review: the design's routed board against the knowledge, in the Checks card (e7, D0492), from find-a-command.
  await openLayoutChecks(page);
  const panel = page.locator(".layout-cards .check-pane");
  await panel.locator('details[aria-label="Layout review"] > summary').click();
  const review = panel.getByRole("region", { name: "Layout review" });
  await review.getByRole("button", { name: "Review the board" }).click();
  await expect(review.locator('[data-finding="width:VCC"]')).toContainText(/VCC: \d+ tracks narrower than 1\.4 mm \(down to 0\.8 mm\)/);
  const c7 = review.locator('[data-finding="decoupling:C7"]');
  await expect(c7).toContainText(/C7 is [\d.]+ mm from U5\.14/);
  await c7.getByRole("button", { name: "Why?" }).click();
  await expect(c7).toContainText("FITTED threshold");
  // The findings are overlays on both views, by Ben.
  const overlays = Object.values((await me.call("state.get", {}))!.project.overlays).filter((o) => o.group === "layout-review");
  expect(overlays.some((o) => o.anchor.type === "pad" && o.anchor.key === "C7.2" || o.anchor.type === "pad" && o.anchor.key.startsWith("C7."))).toBe(true);
  expect(overlays.some((o) => o.anchor.type === "net" && o.anchor.name === "VCC")).toBe(true);
  // Show: the board view comes forward with a ring on C7's pad.
  await c7.getByRole("button", { name: "Show" }).click();
  await expect(page.locator(".board-panel")).toBeVisible();
  await expect
    .poll(async () => page.evaluate(() => {
      const m = ((window as unknown as { zhinuBoard: { get(): { markers: Record<string, { at: { pad?: string }; label?: string; style?: string }[]> } } }).zhinuBoard.get().markers.overlays ?? []);
      return m.filter((x) => x.style === "ring" && x.label === "Decoupling" && x.at.pad?.startsWith("C7.")).length;
    }))
    .toBe(1);
  await page.locator(".board-panel").screenshot({ path: "test-results/pcb-layout-review-board.png" }).catch(() => undefined);
});
