/**
 * BOM & configs on the one Qixi server (Qixi Q0115, batch 54), where Niulang's side is there too: the link Niulang's page
 * opens the window with, and To buy's files of the parts to make. The rest is in ../b54-whole-bom.spec.ts.
 */
import { type Actor, connectSession } from "@zhinu/core";
import { expect, test } from "@playwright/test";

const RPC = `ws://localhost:${process.env.QIXI_E2E_PORT ?? "5208"}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

test("a link opens the window, and the parts to make are saved as STEP files", async ({ page }) => {
  test.setTimeout(180_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    await c.call("examples.add", { id: "knob-arm" }).catch(() => undefined);
    await page.goto("/?bom=knob-arm");
    const w = page.locator('.bc[data-cell="knob-arm"]');
    await expect(w.getByRole("button", { name: "Servo FS90", exact: true })).toBeVisible({ timeout: 30_000 });
    expect(new URL(page.url()).searchParams.has("bom")).toBe(false);
    await w.getByRole("button", { name: "To buy" }).click();
    await w.getByRole("button", { name: "One more Knob arm" }).click();
    const files: string[] = [];
    page.on("download", (d) => files.push(d.suggestedFilename()));
    const make = w.getByRole("region", { name: "Parts to make" });
    await make.getByRole("button", { name: "Export files…" }).click();
    await make.getByRole("button", { name: "Files for a workshop" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved Arm (STEP); Stand (STEP); Weight (STEP)." })).toBeVisible({ timeout: 90_000 });
    await expect.poll(() => files.filter((f) => /\.step$/.test(f)).length).toBe(3);
  } finally {
    await c.call("bom.setPlan", { cell: "knob-arm", change: { build: { "As drawn": null } } }).catch(() => undefined);
    c.close();
  }
});
