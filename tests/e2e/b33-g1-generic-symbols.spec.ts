/**
 * Batch 33 g1 (D0511): the Library view's Style chips for generic cells and the new switch. Generic › Sources › V:
 * Style ANSI / IEC in its Inputs, no Masks row (a source has nothing to buy), the preview redrawn IEC; Capacitors › C:
 * "Same in ANSI and IEC"; Switches › Switch: throws 2 draws the SPDT, IEC redraws it, and Place with these inputs
 * places it bound with poles, throws and form, in the style picked. Screenshots go to tests/e2e/shots/batch-33/g1-shots/.
 *
 * Restores in afterEach: the cell it made (removed with its folder), the person's prefs, the cell that was open.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type Prefs, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = join(import.meta.dirname, "shots/batch-33/g1-shots");

let c: SessionClient | undefined;
let made: string | undefined;
let prefsBefore: Prefs | undefined;
let openBefore: string | undefined;

test.afterEach(async () => {
  if (openBefore) await c?.call("cell.open", { id: openBefore }).catch(() => undefined);
  if (c && made) await c.call("files.delete", { paths: [made], root: "kb", why: "b33-g1 spec cleanup", confirm: true }).catch(() => undefined);
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { symbolStyle: prefsBefore.symbolStyle ?? {}, workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c?.close();
  c = undefined;
  made = undefined;
  prefsBefore = undefined;
  openBefore = undefined;
});

test("library: generic cells show Style chips; the switch is drawn for its poles × throws and placed in the style picked", async ({ page }) => {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  openBefore = (await c.call("state.get", {}))?.designId ?? undefined;
  await c.call("prefs.set", { prefs: { symbolStyle: { symbols: "ansi" } } as Prefs });
  const { designId } = await c.call("cell.create", { name: `g1-generic-${Date.now().toString(36)}` });
  made = (await c.call("sim.model.entries", { cell: designId })).dir;
  const shot = (name: string) => (process.env.ZHINU_SHOT ? (mkdirSync(SHOTS, { recursive: true }), { path: join(SHOTS, name) }) : undefined);

  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  const col = (name: string) => lib.getByLabel(name, { exact: true });
  const inputs = lib.getByLabel("Inputs", { exact: true });
  const preview = lib.getByLabel("Symbol preview");
  await col("Library").locator('[data-library="generic"]').click();

  // Sources › V: Style chips, no masks; IEC redraws it.
  await col("Category").locator('[data-kind="source"]').click();
  await col("Cell").locator('[data-cell="V"]').click();
  const style = inputs.getByRole("group", { name: "Style" });
  await expect(style.getByRole("button", { name: "ANSI", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(inputs.getByRole("group", { name: "Masks on" })).toHaveCount(0);
  await expect(inputs.getByRole("group", { name: /Waveform/ }).getByRole("button", { name: "Sine", exact: true })).toBeVisible();
  await inputs.getByRole("group", { name: /Waveform/ }).getByRole("button", { name: "Sine", exact: true }).click();
  await expect(inputs.getByRole("textbox", { name: /^Value/ })).toHaveValue("SIN(0 1 1k)");
  await expect(preview).toContainText("Zhinu_Generic:V ·");
  await style.getByRole("button", { name: "IEC", exact: true }).click();
  await expect(preview).toContainText("Zhinu_Generic:V_IEC");
  await expect(style.getByRole("button", { name: "Use as my style" })).toBeVisible();
  const s1 = shot("source-iec.png");
  if (s1) await lib.screenshot(s1);
  const p1 = shot("source-iec-symbol.png");
  if (p1) await preview.screenshot(p1);

  // Capacitors › C: drawn the same both ways.
  await col("Category").locator('[data-kind="capacitor"]').click();
  await col("Cell").locator('[data-cell="C"]').click();
  await expect(inputs.locator('[data-param="style"]')).toContainText("Same in ANSI and IEC");

  // Switches › Switch: throws 2 → SPDT; IEC; placed so.
  await col("Category").locator('[data-kind="switch"]').click();
  await col("Cell").locator('[data-cell="Switch"]').click();
  // A switch has a footprint (a pin header per contact, for a panel switch on wires): its Footprint follows the throws too.
  await expect(lib.getByLabel("Footprint preview")).toContainText("PinHeader_1x02");
  await lib.getByRole("button", { name: "Symbol", exact: true }).click();
  await expect(preview).toContainText("Zhinu_Generic:SW_1P1T_TOGGLE");
  await inputs.getByRole("combobox", { name: /Throws/ }).selectOption("2");
  await expect(preview).toContainText("Zhinu_Generic:SW_1P2T_TOGGLE ·");
  await inputs.getByRole("group", { name: "Style" }).getByRole("button", { name: "IEC", exact: true }).click();
  await expect(preview).toContainText("Zhinu_Generic:SW_1P2T_TOGGLE_IEC");
  await expect(preview).toContainText("generated: zhinu.generic-symbol v1");
  const s2 = shot("switch-spdt-iec.png");
  if (s2) await lib.screenshot(s2);
  const p2 = shot("switch-spdt-iec-symbol.png");
  if (p2) await preview.screenshot(p2);
  // DPDT, ANSI, for the shots: the dashed link between the poles.
  await inputs.getByRole("group", { name: "Poles" }).getByRole("button", { name: "2", exact: true }).click();
  await inputs.getByRole("group", { name: "Style" }).getByRole("button", { name: "ANSI", exact: true }).click();
  await expect(preview).toContainText("Zhinu_Generic:SW_2P2T_TOGGLE ·");
  const p3 = shot("switch-dpdt-ansi-symbol.png");
  if (p3) await preview.screenshot(p3);
  await inputs.getByRole("group", { name: "Poles" }).getByRole("button", { name: "1", exact: true }).click();
  await inputs.getByRole("group", { name: "Style" }).getByRole("button", { name: "IEC", exact: true }).click();
  await expect(preview).toContainText("Zhinu_Generic:SW_1P2T_TOGGLE_IEC");
  await lib.getByRole("button", { name: "Layout", exact: true }).click();
  await expect(lib.getByLabel("Footprint preview")).toContainText("PinHeader_1x03");
  await lib.getByRole("button", { name: "Place with these inputs", exact: true }).click();
  const box = (await page.locator("canvas.viewer").first().boundingBox())!;
  const spot = { x: box.x + Math.min(200, box.width / 2), y: box.y + Math.min(160, box.height / 2) };
  await page.mouse.move(spot.x, spot.y);
  await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
  await page.mouse.click(spot.x, spot.y);
  await page.keyboard.press("Escape");
  const placed = async () => Object.values((await c!.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.libId.startsWith("Zhinu_Generic:SW_"));
  await expect.poll(async () => (await placed())?.libId).toBe("Zhinu_Generic:SW_1P2T_TOGGLE_IEC");
  const sw = (await placed())!;
  expect((await c.call("libraries.stack", {})).bindings[sw.uuid]).toMatchObject({ library: "generic", cell: "Switch", parameters: { poles: "1", throws: "2", form: "toggle", position: "1" } });
  expect(sw.fields["Position"]).toBe("1");
});
