/**
 * A board in 3D where KiCad's models aren't on the computer (0550): its LED, resistor and header are drawn by Qixi from
 * their footprints, the LED in its value's colour, and the view says so (Ben, 2026-12-31: "in 3d I don't see step for
 * parts. It is bare board."). Skipped where KiCad's own models are installed, unless KICAD9_3DMODEL_DIR hides them
 * (KICAD9_3DMODEL_DIR=/none npx playwright test b58-drawn-parts.spec.ts).
 */
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { openBoardViewer } from "./open-window.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const panel = (page: Page) => page.locator(".board-panel");
const hidden = process.env["KICAD9_3DMODEL_DIR"];
type PartInfo = { as: string; colours?: string[] };

test("3D board without KiCad's models: common parts are drawn from their footprints", async ({ page }) => {
  test.skip(hidden ? existsSync(hidden) : existsSync("/usr/share/kicad/3dmodels"), "KiCad's own 3D models are here");
  test.setTimeout(110_000);
  const me = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never, 20_000);
  try {
    test.skip(!(await me.call("footprint.libraries", {})).available, "needs KiCad's footprints");
    await me.call("cell.open", { id: "fixture/rc_filter" });
    const project = { ...(await me.call("state.get", {}))!.project, proposals: {} };
    const { designId } = await me.call("cell.importProject", { name: `drawn-${Date.now().toString(36)}`, project, ref: "drawn parts e2e" });
    await page.goto(`/?design=${encodeURIComponent(designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await openBoardViewer(page);
    await panel(page).getByRole("button", { name: "show the example board" }).click();
    await expect(panel(page).locator(".board-status")).toContainText("6 parts");
    const gl = await page.evaluate(() => { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") ?? c.getContext("webgl")); });
    test.skip(!gl, "needs WebGL");
    await page.evaluate(() => {
      const w = window as unknown as { zhinuBoard: { get(): { board: unknown }; openBoard(b: unknown, o: unknown): void } };
      const b = structuredClone(w.zhinuBoard.get().board) as { footprints: Record<string, unknown>[]; source: { files: string[] } };
      const as = (ref: string, lib: string, name: string, value: string) => Object.assign(b.footprints.find((f) => f["refdes"] === ref)!, {
        libId: `${lib}:${name}`, value, side: "top", models: [{ path: `\${KICAD9_3DMODEL_DIR}/${lib}.3dshapes/${name}.step`, offset: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }],
      });
      as("R1", "Resistor_SMD", "R_0603_1608Metric", "330");
      as("C1", "LED_SMD", "LED_0603_1608Metric", "red");
      b.source.files = ["drawn.json"];
      w.zhinuBoard.openBoard(b, { from: "file", title: "drawn.json" });
    });
    await expect(panel(page).locator(".board-status")).toContainText("drawn.json");
    await panel(page).getByRole("button", { name: "3D", exact: true }).click();
    const view = page.locator(".board-3d");
    await expect(view).toHaveAttribute("data-models", /"reading":0/, { timeout: 60_000 });
    const p = await view.evaluate((el) => (el as HTMLElement & { partsIn3d(): Record<string, PartInfo> }).partsIn3d());
    expect(p["R1"]!.as).toBe("model");
    expect(p["C1"]!.as).toBe("model");
    expect((p["C1"]!.colours ?? []).some((c) => parseInt(c.slice(0, 2), 16) > 200 && parseInt(c.slice(2, 4), 16) < 60), "a red lens").toBe(true);
    await expect(panel(page)).toContainText("drawn by Qixi from the footprints");
    await page.screenshot({ path: `${process.env["ZHINU_SHOTS"] ?? "shots"}/drawn-parts.png` });
  } finally {
    me.close();
  }
});
