/**
 * Generated 3D models in the board's 3D view (batch 22 H2, D0430–D0432): the agent generates a marked 0603 resistor
 * (chosen for one part number) and a red 0603 LED (chosen for the footprint), and the board view draws them in place
 * of the footprints' own model lines (models3d.chosenFor, D0431), with their colours. The example board's parts are
 * given those footprints in the page. Needs KiCad's footprint library (the generators build from its pads) and WebGL.
 */
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { openBoardViewer } from "./open-window.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-agent", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const KICAD = existsSync("/usr/share/kicad/footprints/Resistor_SMD.pretty/R_0603_1608Metric.kicad_mod") && existsSync("/usr/share/kicad/footprints/LED_SMD.pretty/LED_0603_1608Metric.kicad_mod");
const panel = (page: Page) => page.locator(".board-panel");
type PartInfo = { as: string; colours?: string[]; min: number[]; max: number[] };

test("3D board: generated models chosen in the records are drawn, marked and coloured", async ({ page }) => {
  test.skip(!KICAD, "needs KiCad's footprint library");
  test.setTimeout(150_000);
  const a = await connectSession(RPC, agent, WebSocket as never);
  try {
    const r = await a.call("models3d.generate", { footprint: "Resistor_SMD:R_0603_1608Metric", value: "1k", mpn: "E2E-1K", choose: { reason: "e2e: the marked 1k" } });
    expect(r.check.ok).toBe(true);
    expect(r.record.name).toBe("R_0603_1608Metric_102.step");
    const led = await a.call("models3d.generate", { footprint: "LED_SMD:LED_0603_1608Metric", colour: "red", choose: { reason: "e2e: red LED" } });
    expect(led.chosen?.model).toBe(led.record.id);

    // A fresh copy of rc_filter: earlier specs in a full run attach a board to the shared fixture, and then there's no
    // "show the example board" to click.
    const b = await connectSession(RPC, ben, WebSocket as never);
    await b.call("cell.open", { id: "fixture/rc_filter" });
    const project = { ...(await b.call("state.get", {}))!.project, proposals: {} };
    const { designId } = await b.call("cell.importProject", { name: `model-gen-${Date.now().toString(36)}`, project, ref: "model-gen e2e" });
    b.close();
    await page.goto(`/?design=${encodeURIComponent(designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await openBoardViewer(page);
    await panel(page).getByRole("button", { name: "show the example board" }).click();
    await expect(panel(page).locator(".board-status")).toContainText("6 parts");
    await page.locator(".dv-groupview", { has: page.locator(".board-panel") }).getByRole("button", { name: "Maximise" }).click();
    const gl = await page.evaluate(() => {
      const cv = document.createElement("canvas");
      return !!(cv.getContext("webgl2") ?? cv.getContext("webgl"));
    });
    test.skip(!gl, "needs WebGL");
    // R1 becomes the 1k 0603 (its part number in its fields), C1 a red LED with no model line of its own.
    await page.evaluate(() => {
      const w = window as unknown as { zhinuBoard: { get(): { board: unknown }; openBoard(b: unknown, o: unknown): void } };
      const b = structuredClone(w.zhinuBoard.get().board) as { footprints: { refdes: string; side: string; libId?: string; fields?: Record<string, string>; models: unknown[] }[]; source: { files: string[] } };
      const by = (r: string) => b.footprints.find((f) => f.refdes === r)!;
      Object.assign(by("R1"), { libId: "Resistor_SMD:R_0603_1608Metric", fields: { MPN: "E2E-1K" } });
      Object.assign(by("C1"), { libId: "LED_SMD:LED_0603_1608Metric", side: "top", models: [] });
      b.source.files = ["generated-models.json"];
      w.zhinuBoard.openBoard(b, { from: "file", title: "generated-models.json" });
    });
    await expect(panel(page).locator(".board-status")).toContainText("generated-models.json");
    await panel(page).getByRole("button", { name: "3D", exact: true }).click();
    await expect(page.locator(".board-3d")).toHaveAttribute("data-models", /"reading":0/, { timeout: 120_000 });
    const p = await page.locator(".board-3d").evaluate((el) => (el as HTMLElement & { partsIn3d(): Record<string, PartInfo> }).partsIn3d());
    expect(p["R1"]!.as).toBe("model");
    expect(p["C1"]!.as).toBe("model");
    // R1: 1.6 × 0.8 mm, 0.45 mm high (plus its marking); the overcoat black, tin terminals, the white marking.
    const size = (i: PartInfo) => i.max.map((v, k) => v - i.min[k]!);
    const [rx, ry, rz] = size(p["R1"]!);
    expect(Math.max(rx!, ry!)).toBeCloseTo(1.6, 1);
    expect(Math.min(rx!, ry!)).toBeCloseTo(0.8, 1);
    expect(rz!).toBeGreaterThan(0.4);
    expect(rz!).toBeLessThan(0.5);
    expect(p["R1"]!.colours?.length ?? 0).toBeGreaterThanOrEqual(3);
    // C1 as the LED: a red lens among its colours.
    const red = (p["C1"]!.colours ?? []).some((c) => parseInt(c.slice(0, 2), 16) > 200 && parseInt(c.slice(2, 4), 16) < 60);
    expect(red, (p["C1"]!.colours ?? []).join(" ")).toBe(true);
    await page.locator(".board-3d").screenshot({ path: test.info().outputPath("generated-models.png") });
  } finally {
    a.close();
  }
});
