/**
 * 3D model records in the library's 3D output (batch 22 H1, D0425, D0426): a model the agent recorded (from KiCad's
 * installed models: no network in tests) shows its record line (source, date, checks, verification) under the 3D
 * view; a footprint whose KiCad model isn't on this computer offers "Fetch KiCad's model" (not clicked here: that
 * would fetch from gitlab.com; the session test fetches from a file:// mirror). Needs KiCad's libraries.
 */
import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-agent", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const KICAD = existsSync("/usr/share/kicad/3dmodels/LED_SMD.3dshapes/LED_0603_1608Metric.step") && existsSync("/usr/share/kicad/footprints/Package_DFN_QFN.pretty/QFN-16-1EP_3x3mm_P0.5mm_EP1.75x1.75mm.kicad_mod");
const MISSING = !existsSync("/usr/share/kicad/3dmodels/Package_DFN_QFN.3dshapes/QFN-16-1EP_3x3mm_P0.5mm_EP1.75x1.75mm.step");

test("library 3D output: a recorded model's line; a missing KiCad model can be fetched", async ({ page }) => {
  test.skip(!KICAD, "needs KiCad's footprint and 3D model libraries");
  test.setTimeout(150_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  const a = await connectSession(RPC, agent, WebSocket as never);
  try {
    const made = await c.call("cell.create", { name: "model-records-e2e" });
    await c.call("libraries.create", { name: "mrec", title: "Model records test (test data)" }).catch(() => undefined);
    const gc = (await c.call("libraries.cell", { library: "generic", cell: "R" })).cell;
    await c.call("libraries.putCell", {
      library: "mrec",
      cell: {
        ...gc, name: "MREC-TEST", description: "Model records test (test data)", symbol: { ...gc.symbol, libId: "Mrec:MREC-TEST" },
        packages: {
          "LED-0603": { footprint: "LED_SMD:LED_0603_1608Metric" },
          "QFN-16-EP1.75": { footprint: "Package_DFN_QFN:QFN-16-1EP_3x3mm_P0.5mm_EP1.75x1.75mm" },
        },
        defaultPackage: "LED-0603",
      },
    });
    // The agent records KiCad's LED model and checks it (code computes the checks).
    const r = await a.call("models3d.fetchKicad", { footprint: "LED_SMD:LED_0603_1608Metric", from: "installed" });
    expect(r.record.source.kind).toBe("kicad");
    expect((await a.call("models3d.check", { footprint: "LED_SMD:LED_0603_1608Metric", model: r.record.id })).check.ok).toBe(true);

    await c.call("prefs.set", { prefs: { footprintView: "3d" } });
    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view");
    const col = (name: string) => lib.getByLabel(name, { exact: true });
    await col("Library").locator('[data-library="mrec"]').click();
    await col("Cell").locator('[data-cell="MREC-TEST"]').click();
    const box = lib.getByLabel("Footprint preview");
    const gl = await page.evaluate(() => {
      const cv = document.createElement("canvas");
      return !!(cv.getContext("webgl2") ?? cv.getContext("webgl"));
    });
    test.skip(!gl, "no WebGL in this browser");

    const status = box.locator(".fp-3d-status");
    await expect(status.locator(".fp-3d-record")).toContainText(/LED_0603_1608Metric\.step: KiCad installed library, \d{4}-\d\d-\d\d by test-model; checks pass; candidate; unverified/, { timeout: 60_000 });
    await box.screenshot({ path: test.info().outputPath("led-record.png") });

    if (MISSING) {
      await lib.getByLabel("Inputs", { exact: true }).getByRole("group", { name: "Package" }).getByRole("button", { name: "QFN-16-EP1.75", exact: true }).click();
      await expect(box.locator(".fp-3d")).toHaveAttribute("data-state", "box", { timeout: 60_000 });
      const fetch = status.getByRole("button", { name: "Fetch KiCad's model" });
      await expect(fetch).toBeVisible();
      await expect(fetch).toHaveAttribute("title", /CC-BY-SA 4\.0/);
      await box.screenshot({ path: test.info().outputPath("qfn-fetchable.png") });
    }
  } finally {
    a.close();
    c.close();
  }
});
