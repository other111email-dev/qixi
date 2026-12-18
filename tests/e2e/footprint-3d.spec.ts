/**
 * The footprint box's 2D / 3D chips (D0305, batch 13 item 2), in a real browser: a cell whose packages are
 * KiCad's axial resistor (R_Axial_DIN0207…, a STEP model), a QFN-16 (STEP) and an M3 mounting hole (no
 * model). 3D shows the model on its pads, or the courtyard box with its note; the choice is remembered.
 * Needs KiCad's footprint and 3D model libraries (skips without them). Without WebGL the box says so.
 */
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const KICAD = existsSync("/usr/share/kicad/footprints/Resistor_THT.pretty") && existsSync("/usr/share/kicad/3dmodels/Resistor_THT.3dshapes");

test("footprint view: 2D / 3D chips, the model on its pads, the courtyard box without one, the choice remembered", async ({ page }) => {
  test.skip(!KICAD && !process.env["KICAD9_3DMODEL_DIR"], "needs KiCad's footprint and 3D model libraries");
  test.setTimeout(150_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const made = await c.call("cell.create", { name: "fp3d-e2e" });
    await c.call("libraries.create", { name: "fp3d", title: "Footprint 3D test (test data)" }).catch(() => undefined);
    const gc = (await c.call("libraries.cell", { library: "generic", cell: "R" })).cell;
    await c.call("libraries.putCell", {
      library: "fp3d",
      cell: {
        ...gc, name: "FP3D-TEST", description: "Footprint 3D test (test data)", symbol: { ...gc.symbol, libId: "Fp3d:FP3D-TEST" },
        packages: {
          "THT-0207": { footprint: "Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal" },
          "QFN-16": { footprint: "Package_DFN_QFN:QFN-16-1EP_3x3mm_P0.5mm_EP1.7x1.7mm" },
          "M3": { footprint: "MountingHole:MountingHole_3.2mm_M3" },
          "LED-0603": { footprint: "LED_SMD:LED_0603_1608Metric" },
        },
        defaultPackage: "THT-0207",
      },
    });
    await c.call("prefs.set", { prefs: { footprintView: "2d" } });

    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view");
    const col = (name: string) => lib.getByLabel(name, { exact: true });
    await col("Library").locator('[data-library="fp3d"]').click();
    await col("Cell").locator('[data-cell="FP3D-TEST"]').click();
    const box = lib.getByLabel("Footprint preview");
    await expect(box.getByRole("img", { name: /^Footprint R_Axial_DIN0207.*: 2 pads/ })).toBeVisible({ timeout: 45_000 });

    const modes = box.getByRole("group", { name: "Footprint view" });
    await expect(modes.getByRole("button", { name: "2D" })).toHaveAttribute("aria-pressed", "true");
    await modes.getByRole("button", { name: "3D" }).click();
    await expect(modes.getByRole("button", { name: "3D" })).toHaveAttribute("aria-pressed", "true");

    const gl = await page.evaluate(() => {
      const cv = document.createElement("canvas");
      return !!(cv.getContext("webgl2") ?? cv.getContext("webgl"));
    });
    if (!gl) {
      await expect(box.locator('[data-state="nogl"]')).toContainText("WebGL");
    } else {
      // The resistor: its STEP on its pads (the .step KiCad names).
      const view = box.locator(".fp-3d");
      await expect(view).toHaveAttribute("data-state", "model", { timeout: 60_000 });
      await expect(box.locator(".fp-3d-status")).toContainText("R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal.step");
      await box.screenshot({ path: test.info().outputPath("resistor-3d.png") });
      // Something was drawn besides the background (the board, pads and the body).
      const colours = await view.locator("canvas").evaluate((cv: HTMLCanvasElement) => {
        const g = document.createElement("canvas");
        g.width = 64;
        g.height = 64;
        const ctx = g.getContext("2d")!;
        ctx.drawImage(cv, 0, 0, 64, 64);
        const d = ctx.getImageData(0, 0, 64, 64).data;
        const seen = new Set<string>();
        for (let i = 0; i < d.length; i += 4) seen.add(`${d[i]! >> 4},${d[i + 1]! >> 4},${d[i + 2]! >> 4}`);
        return seen.size;
      });
      expect(colours).toBeGreaterThan(8);

      // The QFN: its body.
      await lib.getByLabel("Inputs", { exact: true }).getByRole("group", { name: "Package" }).getByRole("button", { name: "QFN-16", exact: true }).click();
      await expect(box.locator(".fp-3d-status")).toContainText("QFN-16-1EP_3x3mm_P0.5mm_EP1.7x1.7mm.step", { timeout: 60_000 });
      await expect(view).toHaveAttribute("data-state", "model");
      await box.screenshot({ path: test.info().outputPath("qfn-3d.png") });

      // The 0603 LED: KiCad's model has its own colours, a green lens among them (batch 19 item 7, D0391).
      await lib.getByLabel("Inputs", { exact: true }).getByRole("group", { name: "Package" }).getByRole("button", { name: "LED-0603", exact: true }).click();
      await expect(box.locator(".fp-3d-status")).toContainText("LED_0603_1608Metric.step", { timeout: 60_000 });
      await expect.poll(async () => {
        const hex = ((await view.getAttribute("data-colours")) ?? "").split(" ").filter(Boolean);
        return hex.some((h) => { const [r = 0, g = 0, b = 0] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); return g > r * 1.3 && g > b * 1.3; });
      }, { timeout: 20_000 }).toBe(true);
      await box.screenshot({ path: test.info().outputPath("led-0603-3d.png") });

      // The mounting hole names no model and no height: no box (D0392), said so.
      await lib.getByLabel("Inputs", { exact: true }).getByRole("group", { name: "Package" }).getByRole("button", { name: "M3", exact: true }).click();
      await expect(view).toHaveAttribute("data-state", "box", { timeout: 30_000 });
      await expect(box.locator(".fp-3d-status")).toHaveText("no 3D model");
      await box.screenshot({ path: test.info().outputPath("hole-3d.png") });
    }

    // Remembered for the person, and back to 2D.
    await expect.poll(async () => (await c.call("prefs.get", {})).footprintView).toBe("3d");
    await page.reload();
    await expect(page.locator(".conn-live")).toBeVisible();
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await col("Library").locator('[data-library="fp3d"]').click();
    await col("Cell").locator('[data-cell="FP3D-TEST"]').click();
    await expect(modes.getByRole("button", { name: "3D" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await modes.getByRole("button", { name: "2D" }).click();
    await expect(box.getByRole("img", { name: /^Footprint R_Axial_DIN0207.*: 2 pads/ })).toBeVisible();
    await expect(box.locator(".fp-3d")).toHaveCount(0);
  } finally {
    c.close();
  }
});
