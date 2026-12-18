/**
 * 4-layer boards in the board view (batch 14 item 18, D0321–D0323), on KiCad's ecc83 demo as Zhinü's own board:
 * Layout settings… (batch 28 e7, D0492; the side panel's Stackup select went), opened from the Workspace tree's Layout
 * row, turns it into a 4-layer board (In1.Cu and In2.Cu appear in the layer list, empty), a GND plane on In1.Cu
 * fills, going back to 2 layers is refused with the reason while it's there, undo brings back 2 layers once it's
 * gone; the board settings show the layer count read-only, from the stackup. In view only the form is read only.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { ecc83 } from "./demos.ts";
import { openBoardViewer } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("multilayer"); // its own copy (demos.ts)

let me: Awaited<ReturnType<typeof connectSession>> | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

test("Layout settings: 2 → 4 layers from the tree, a GND plane on In1.Cu, going down refused while it's there; read only in view only", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(240_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  const layers = editor.getByRole("region", { name: "Layers" });
  await expect(layers.locator('[data-layer="In1.Cu"]')).toHaveCount(0);
  // No Stackup select in the side panel any more; its header keeps the technology's name.
  await expect(layers.getByLabel("Copper layers")).toHaveCount(0);
  await expect(layers.locator("button.layout-tech")).toBeVisible();

  // The Workspace tree's Layout row → Layout settings… (the change is confirmed).
  page.on("dialog", (d) => void d.accept());
  await page.locator('[data-files-tab="workspace"]').click();
  await page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^Layout(,|$)/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Layout settings…" }).click();
  const form = page.getByRole("dialog", { name: "Layout settings" });
  await expect(form).toBeVisible();
  await expect(form).toContainText("Or ask the chat");
  const stackup = form.getByRole("region", { name: "Stackup" }).getByLabel("Copper layers");
  await expect(stackup).toHaveValue("2");
  await stackup.selectOption("4");
  await expect(layers.locator('[data-layer="In1.Cu"]')).toBeVisible({ timeout: 30_000 });
  await expect(layers.locator('[data-layer="In2.Cu"]')).toBeVisible();
  await expect(layers).toContainText("JLCPCB 4-layer");
  await expect(stackup).toHaveValue("4");
  expect((await me.call("layout.get", {})).layout!.technology.id).toBe("jlc-4layer-1.6mm");
  // The layout rules' layer count followed (one source).
  await expect.poll(async () => (await me!.call("state.get", {}))?.project.layout?.settings?.layers, { timeout: 10_000 }).toBe(4);
  await page.locator(".help").screenshot({ path: "shots/batch-28/P-shots/e7-layout-settings.png" }).catch(() => undefined);

  // A GND plane on In1.Cu, through the command API (as the agent's add_pour does), then filled.
  const db = (await me.call("layout.get", {})).layout!;
  const top = db.cells.find((c) => c.name === db.top)!;
  const pts = top.shapes.filter((x) => x.layer === "Edge.Cuts").flatMap((x) => {
    const g = x.geom as { points?: { x: number; y: number }[]; start?: { x: number; y: number }; end?: { x: number; y: number } };
    return g.points ?? (g.start && g.end ? [g.start, g.end] : []);
  });
  const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
  await me.call("layout.edit", { ops: [{ op: "add_zone", zone: { net: "GND", layers: ["In1.Cu"], fills: [], plane: true, clearance: 300_000, outline: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] } }] as never, why: "GND plane" });
  await me.call("layout.pour.fill", {});
  const plane = (await me.call("layout.pour.list", {})).zones.find((z) => z.net === "GND" && z.layers.includes("In1.Cu"));
  expect(plane?.area["In1.Cu"] ?? 0).toBeGreaterThan(100);

  // Back to 2 layers: refused, saying what's on In1.Cu.
  await stackup.selectOption("2");
  await expect(form.getByRole("alert")).toContainText(/In1\.Cu: 1 zone \(GND\)/, { timeout: 10_000 });
  expect((await me.call("layout.get", {})).layout!.technology.id).toBe("jlc-4layer-1.6mm");
  await expect(stackup).toHaveValue("4");

  // The board settings show the layer count read-only. from the stackup.
  await expect(form.getByRole("region", { name: "Board settings" }).getByLabel("Copper layers")).toBeDisabled();
  await form.getByRole("button", { name: "Close" }).click();
  await expect(form).toHaveCount(0);

  // Undo the fill and the plane, then the stackup: 2 layers again.
  for (let k = 0; k < 3; k++) await me.call("layout.undo", {});
  await expect(layers.locator('[data-layer="In1.Cu"]')).toHaveCount(0, { timeout: 30_000 });

  // View only: the form opens from the layer header, read only, saying why.
  await page.locator(".board-panel").getByRole("button", { name: "View only", exact: true }).click();
  await layers.locator("button.layout-tech").click();
  await expect(form).toBeVisible();
  await expect(form.locator("[data-read-only]")).toContainText("View only");
  await expect(stackup).toBeDisabled();
  await expect(form.getByRole("region", { name: "Technology" }).getByLabel("Technology")).toBeDisabled();
  await expect(form.getByLabel("Outer copper")).toBeDisabled();
  await page.locator(".help").screenshot({ path: "shots/batch-28/P-shots/e7-layout-settings-view-only.png" }).catch(() => undefined);
});
