/**
 * Standard hardware in Niulang (batch 17 item 15, Niulang D0130 / D0131, Zhinü D0377): two 3 mm plates with a
 * Ø3.4 hole each, stacked in an assembly (made through the session in the throwaway workspace). Open Library (Shift+?, "library"; or the bar button),
 * Standard hardware › Socket head cap screw, M3 × 10: the 3D preview and the card ("generated: qixi.fasteners
 * v1"); M2 × 30 isn't offered (the length moves to M2's longest, said in words). Place → the screw is in the assembly; mated
 * through both holes (shank axis on the hole, head underside on the top plate), the clash check says touching,
 * not clashing. The spec's files are taken out again after.
 */
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const PROJECTS = ["e2e-lib-plate-a", "e2e-lib-plate-b", "e2e-screwed"];

const plate = (title: string) => ({
  title,
  elements: [
    { id: "bottom", type: "line", from: [0, 0], to: [20, 0] },
    { id: "right", type: "line", from: [20, 0], to: [20, 20] },
    { id: "top", type: "line", from: [20, 20], to: [0, 20] },
    { id: "left", type: "line", from: [0, 20], to: [0, 0] },
    { id: "hole1", type: "circle", center: [10, 10], radius: 1.7 },
  ],
});

const connect = () => connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
const call = <T,>(c: Awaited<ReturnType<typeof connect>>, m: string, p: unknown) => c.call(m as never, p as never) as Promise<T>;

test.beforeAll(async () => {
  const c = await connect();
  for (const [id, title] of [["e2e-lib-plate-a", "Lib plate A"], ["e2e-lib-plate-b", "Lib plate B"]] as const)
    await call(c, "niulang.feature.add", { item: id, itemTitle: title, feature: { feature: "pad", title: "Pad 1", sketch: plate(`${title} sketch`), length: 3 } });
  await call(c, "niulang.assembly.create", { title: "Screwed plates (e2e)", id: "e2e-screwed", parts: [{ item: "e2e-lib-plate-a" }, { item: "e2e-lib-plate-b" }] });
  const end = (instance: string, ref: string) => ({ instance, ref });
  await call(c, "niulang.mate.add", { assembly: "e2e-screwed", mate: { mate: "coincident", title: "B on A", a: end("e2e-lib-plate-b", "Pad 1 start face"), b: end("e2e-lib-plate-a", "Pad 1 end face") } });
  await call(c, "niulang.mate.add", { assembly: "e2e-screwed", mate: { mate: "concentric", title: "Holes", a: end("e2e-lib-plate-b", "Pad 1 side hole1"), b: end("e2e-lib-plate-a", "Pad 1 side hole1") } });
  c.close();
});

test.afterAll(() => {
  for (const p of PROJECTS) rmSync(join(root(), "projects", p), { recursive: true, force: true });
});

test("Niulang: Library › Standard hardware › M3 × 10 socket head screw, preview, Place into the plates, mate, touching not clashing", async ({ page }) => {
  await page.goto("/?item=e2e-screwed");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  // Opened by words from ? (the one list of keys and commands, Niulang D0120); the bar has a Library button too (D0134, library-bar.spec.ts).
  await page.keyboard.press("Shift+?");
  const index = page.getByRole("dialog", { name: "Hotkeys" });
  await index.getByLabel("Type what you want").fill("library");
  await index.getByRole("option", { name: /Open the library/ }).click();
  const lib = page.getByLabel("Library view");
  const col = (n: string) => lib.getByLabel(n, { exact: true });
  await expect(col("Library").locator('[data-library="standard-hardware"]')).toHaveAttribute("aria-pressed", "true");
  // Zhinü's electrical libraries aren't here: only the ones with 3D parts.
  await expect(col("Library").locator('[data-library="generic"]')).toHaveCount(0);
  await col("Cell").locator('[data-cell="ISO4762"]').click();
  const inputs = lib.getByLabel("Inputs", { exact: true });
  await inputs.getByRole("group", { name: "Size" }).getByRole("button", { name: "M3", exact: true }).click();
  // More than six lengths: a dropdown (batch 18 item 3, Zhinü D0382).
  await inputs.getByLabel("Length", { exact: true }).selectOption("10");
  const preview = lib.locator('[data-recipe="iso4762-m3x10-a2-70"]');
  await expect(preview).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await expect(lib.getByLabel("3D preview", { exact: true })).toContainText("Socket head cap screw M3 × 10 A2-70 (ISO 4762)");
  // Batch 19 item 1 (Niulang D0141): no refs line in the caption; key dimensions drawn on the model, on by default;
  // X (pointer in the pane) or the bar's "dims" hides / shows them; F homes the view.
  await expect(lib.getByLabel("3D preview", { exact: true }).locator("figcaption")).not.toContainText("Refs for mates");
  await expect(preview).toHaveAttribute("data-dim-list", /length under head=10/);
  await expect(preview).toHaveAttribute("data-dims", "on");
  await expect(preview.locator(".libview-dim").first()).toBeVisible();
  const pb = (await preview.boundingBox())!;
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await page.keyboard.press("x");
  await expect(preview).toHaveAttribute("data-dims", "off");
  await expect(preview.locator(".libview-dim").first()).toBeHidden();
  await preview.getByRole("button", { name: "dims" }).click();
  await expect(preview).toHaveAttribute("data-dims", "on");
  await page.keyboard.press("f");
  await expect(preview).toHaveAttribute("data-dims", "on");
  // The main view's cube, bottom-left with the pointer in the pane: a click on it looks from there.
  const cb = (await preview.boundingBox())!;
  const half = (cb.height < 340 ? 64 : 104) / 2; // ViewCube LOW, SMALL and SIZE (Qixi Q0099): its centre, MARGIN 26 from the edges
  await page.mouse.click(cb.x + 26 + half, cb.y + cb.height - 26 - half);
  await expect(preview).toHaveAttribute("data-view", /.+/);
  // M measures between two snap points (not kept): across the head's rim (ISO 4762 M3: dk 5.5 mm), top face z = k = 3.
  await page.keyboard.press("f");
  await page.keyboard.press("m");
  await expect(preview).toHaveAttribute("data-measuring", "on");
  const at = async (p: number[]) => {
    const s = await preview.evaluate((el, q) => (el as HTMLDivElement & { screenOf: (p: number[]) => { x: number; y: number } }).screenOf(q), p);
    const b = (await preview.boundingBox())!;
    return { x: b.x + s.x, y: b.y + s.y };
  };
  for (const p of [[2.75, 0, 3], [-2.75, 0, 3]]) {
    const q = await at(p);
    await page.mouse.click(q.x, q.y);
  }
  await expect(preview).toHaveAttribute("data-measure", "5.50");
  await expect(preview.locator(".libview-measure")).toHaveText("5.5 mm");
  await page.keyboard.press("m");
  await expect(preview).not.toHaveAttribute("data-measure", /./);
  await expect(lib.getByLabel("Part info").getByLabel("Function")).toContainText("3D modelgenerated: qixi.fasteners v2");
  await expect(lib.getByLabel("Part info").getByLabel("Function")).toContainText("SourceISO 4762");
  // M2 has no 30 mm length in ISO 4762's range: 30 is marked, and picking it moves the length to the nearest
  // M2 has (batch 18 item 3: no combination that doesn't exist), said in a line.
  await inputs.getByRole("group", { name: "Size" }).getByRole("button", { name: "M2", exact: true }).click();
  await expect(inputs.getByLabel("Length", { exact: true }).locator('option[value="30"]')).toHaveAttribute("data-ok", "0");
  await inputs.getByLabel("Length", { exact: true }).selectOption("30");
  await expect(inputs.getByRole("status", { name: "Inputs moved" })).toHaveText("M2 comes from 3 to 20: length moved to 20.");
  await expect(inputs.getByLabel("Length", { exact: true })).toHaveValue("20");
  const place = lib.getByRole("button", { name: "Place in Screwed plates (e2e)" });
  await expect(place).toBeEnabled();
  await inputs.getByRole("group", { name: "Size" }).getByRole("button", { name: "M3", exact: true }).click();
  await inputs.getByLabel("Length", { exact: true }).selectOption("10");
  if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-niulang-library.png") });
  await place.click();
  await expect(lib.getByRole("status", { name: "Placed" })).toContainText("Socket head cap screw M3 × 10 A2-70 (ISO 4762): built", { timeout: 120_000 });

  const c = await connect();
  try {
    const asm = await call<{ instances: { id: string; view: { item: { id: string } } }[] }>(c, "niulang.assembly.get", { item: "e2e-screwed" });
    expect(asm.instances.map((i) => i.view.item.id)).toContain("iso4762-m3x10-a2-70");
    const end = (instance: string, ref: string) => ({ instance, ref });
    await call(c, "niulang.mate.add", { assembly: "e2e-screwed", mate: { mate: "concentric", title: "Screw in the holes", a: end("iso4762-m3x10-a2-70", "shank axis"), b: end("e2e-lib-plate-b", "Pad 1 side hole1"), flip: true } });
    await call(c, "niulang.mate.add", { assembly: "e2e-screwed", mate: { mate: "coincident", title: "Head on B", a: end("iso4762-m3x10-a2-70", "head underside"), b: end("e2e-lib-plate-b", "Pad 1 end face") } });
    const clash = await call<{ clashes: unknown[]; touching: { aAlias: string; bAlias: string }[] }>(c, "niulang.clash.check", { assembly: "e2e-screwed" });
    expect(clash.clashes).toEqual([]);
    expect(clash.touching.map((p) => [p.aAlias, p.bAlias].sort().join("/"))).toContain("Lib plate B/Socket head cap screw M3 × 10 A2-70 (ISO 4762)");
  } finally {
    c.close();
  }
  // The 3D view shows the screw among the parts.
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  if (process.env.ZHINU_SHOT) await page.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-niulang-screwed.png") });
});
