/**
 * Batch 14 items 19–22 in a real browser (D0331–D0335): written by the symbols-power session, run by the
 * coordinator with the full e2e (not run in daytime).
 *
 * - Settings → Symbol style: IEC, then a newly placed resistor is a box; "Switch this design" turns the
 *   existing ones (one undo step).
 * - A net's card: "Powered from outside", toggled, and ERC's undriven power finding goes away.
 * - Library view: an unbound part opens with no library or category selected; a part placed from
 *   KiCad's installed libraries opens KiCad 9 › its library › its cell (skips without KiCad).
 */
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, genericLibrary, pinLocation, placeCell } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const KICAD = existsSync(process.env["KICAD9_SYMBOL_DIR"] ?? "/usr/share/kicad/symbols");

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

/**
 * A design with R1 (generic, ANSI) and a +5V rail wired to its top pin: placed through the session. The wire is
 * what makes the net clickable (and what Find selects for a net): a power symbol on a pin alone has no net card.
 */
async function design(name: string) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const made = await c.call("cell.create", { name });
  const root = (await c.call("state.get", {}))!.project.rootFile;
  const r = await c.call("libraries.place", { sheet: root, library: "generic", cell: "R", parameters: { value: "6k8" }, at: { x: 101.6, y: 76.2 } });
  const vcc = placeCell(genericLibrary(), genericLibrary().cells["VCC"]!, { parameters: { value: "+5V" } });
  await c.call("dispatch", { commands: [
    { type: "libraries.place", args: { sheet: root, libSymbol: vcc.symbol, at: { x: 101.6, y: 66.04 }, fields: vcc.fields, binding: vcc.binding } },
    { type: "wire.add", args: { sheet: root, a: { x: 101.6, y: 66.04 }, b: { x: 101.6, y: 72.39 } } },
  ] as never });
  return { c, designId: made.designId, root, r1: r.uuid! };
}

test("symbol style: IEC for new parts, Switch this design turns the existing ones, undo puts them back", async ({ page }) => {
  test.setTimeout(120_000);
  const { c, designId, r1 } = await design("style-e2e");
  try {
    await page.goto(`/?design=${encodeURIComponent(designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    // The Settings window (@qixi/workbench): Symbol style is under Display.
    await page.getByRole("tab", { name: "Display" }).click();
    const style = page.getByRole("group", { name: "Symbol style" });
    await style.getByRole("button", { name: "IEC (Europe, Asia)" }).click();
    await expect(style.getByRole("button", { name: "IEC (Europe, Asia)" })).toHaveAttribute("aria-pressed", "true");
    expect((await c.call("prefs.get", {})).symbolStyle?.symbols).toBe("iec");
    // A new resistor from the library, placed by Ben: drawn as a box (its IEC symbol).
    const root = (await c.call("state.get", {}))!.project.rootFile;
    const r2 = await c.call("libraries.place", { sheet: root, library: "generic", cell: "R", at: { x: 127, y: 76.2 } });
    const libIdOf = async (u: string) => (await c.call("state.get", {}))!.project.sheets[root]!.symbols.find((s) => s.uuid === u)!.libId;
    expect(await libIdOf(r2.uuid!)).toBe("Zhinu_Generic:R_IEC");
    expect(await libIdOf(r1)).toBe("Zhinu_Generic:R");
    // Switch this design: R1 too, in one step.
    await page.getByRole("button", { name: "Switch this cell" }).click();
    await expect.poll(() => libIdOf(r1)).toBe("Zhinu_Generic:R_IEC");
    await c.call("undo", {});
    await expect.poll(() => libIdOf(r1)).toBe("Zhinu_Generic:R");
  } finally {
    await c.call("prefs.set", { prefs: { symbolStyle: {} } });
    c.close();
  }
});

test("a net's card: Powered from outside, set and shown, and ERC stops reporting it undriven", async ({ page }) => {
  test.setTimeout(120_000);
  const { c, designId } = await design("powered-e2e");
  try {
    await page.goto(`/?design=${encodeURIComponent(designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    const info = await card(page, "+5V");
    const chip = info.getByRole("group", { name: "Powered from outside" }).getByRole("button");
    await expect(chip).toHaveAttribute("aria-pressed", "false");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(chip).toHaveText(/Powered from outside ✓/);
    await expect.poll(async () => (await c.call("state.get", {}))!.project.nets?.["+5V"]?.powered?.by).toBe("Ben");
    // No PWR_FLAG on the sheet: the property is the net's.
    const syms = (await c.call("state.get", {}))!.project.sheets;
    expect(Object.values(syms).flatMap((d) => d.symbols).some((s) => /PWR_FLAG/.test(s.libId))).toBe(false);
  } finally {
    c.close();
  }
});

test("library view: an unbound part selects no library or category; Choose a library part… picks them", async ({ page }) => {
  test.setTimeout(120_000);
  const { c, designId, root } = await design("unbound-e2e");
  try {
    // R9: a resistor placed as a symbol only (no library binding), as old imports are.
    const r = genericLibrary().cells["R"]!;
    await c.call("dispatch", { commands: [{ type: "symbol.place", args: { sheet: root, libSymbol: { ...r.symbol, libId: "Old:R" }, at: { x: 152.4, y: 76.2 }, reference: "R9" } }] as never });
    await page.goto(`/?design=${encodeURIComponent(designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    const info = await card(page, "R9");
    await info.getByRole("button", { name: /Old:R ↗/ }).click();
    const lib = page.getByLabel("Library view");
    await expect(lib.getByLabel("Path")).toContainText("no library chosen");
    await expect(lib.getByLabel("Path")).toContainText("R9 in this cell");
    await expect(lib.getByLabel("Library", { exact: true }).locator('.libview-row[aria-pressed="true"]')).toHaveCount(0);
    await expect(lib.getByLabel("Category", { exact: true }).locator('.libview-row[aria-pressed="true"]')).toHaveCount(0);
    await lib.getByRole("button", { name: "Choose a library part for R9…" }).click();
    await expect(lib.getByLabel("Library", { exact: true }).locator('[data-library="generic"]')).toHaveAttribute("aria-pressed", "true");
    await expect(lib.getByLabel("Category", { exact: true }).locator('[data-kind="resistor"]')).toHaveAttribute("aria-pressed", "true");
  } finally {
    c.close();
  }
});

test("KiCad 9 (installed): in the stack; a KiCad part's link opens KiCad 9 › Oscillator › XO32", async ({ page }) => {
  test.skip(!KICAD, "needs KiCad 9's symbol libraries");
  test.setTimeout(150_000);
  const { c, designId, root } = await design("kicad9-e2e");
  try {
    const k = await c.call("library.get", { libId: "Oscillator:XO32" });
    await c.call("dispatch", { commands: [{ type: "libraries.place", args: { sheet: root, libSymbol: k.symbol, kicad: k.kicad, at: { x: 152.4, y: 101.6 }, fields: { Value: "1MHz" }, binding: { library: "kicad9", cell: "Oscillator:XO32", parameters: {} } } }] as never });
    await page.goto(`/?design=${encodeURIComponent(designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    const info = await card(page, "Y1");
    await info.getByRole("button", { name: /Oscillator:XO32 · from KiCad 9/ }).click();
    const lib = page.getByLabel("Library view");
    await expect(lib.getByLabel("Library", { exact: true }).locator('[data-library="kicad9"]')).toHaveAttribute("aria-pressed", "true");
    await expect(lib.getByLabel("Library", { exact: true }).locator('[data-library="kicad9"]')).toContainText("KiCad 9 (installed)");
    await expect(lib.getByLabel("Category", { exact: true }).locator('[data-kind="Oscillator"]')).toHaveAttribute("aria-pressed", "true");
    await expect(lib.getByLabel("Cell", { exact: true }).locator('[data-cell="Oscillator:XO32"]')).toHaveAttribute("aria-pressed", "true");
    await expect(lib.getByLabel("Footprint preview")).toContainText(/XO32/, { timeout: 45_000 });
  } finally {
    c.close();
  }
});

// ---------- Batch 16 item 10 (D0359): every connection has a wire, so every net can be clicked ----------

async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}

/** J1 (generic 2-pin connector) with +12V straight on pin 1, as Ben's test clock amp had it before: no wire, no net to click. */
async function bareJ1(name: string) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const made = await c.call("cell.create", { name });
  const root = (await c.call("state.get", {}))!.project.rootFile;
  await c.call("libraries.place", { sheet: root, library: "generic", cell: "Conn_1x", at: { x: 101.6, y: 76.2 } });
  const p1 = pinLocation((await c.call("state.get", {}))!.project, "J1", "1")!;
  const vcc = placeCell(genericLibrary(), genericLibrary().cells["VCC"]!, { parameters: { value: "+12V" } });
  await c.call("dispatch", { commands: [
    { type: "libraries.place", args: { sheet: root, libSymbol: vcc.symbol, at: p1.at, fields: vcc.fields, binding: vcc.binding } },
    { type: "net.setPowered", args: { net: "+12V", powered: true, source: "J1" } },
  ] as never });
  return { c, designId: made.designId, root, p1 };
}

test("J1's +12V straight on the pin: the check finds it, Add a wire puts a stub in, and the stub opens the net's card", async ({ page }) => {
  test.setTimeout(120_000);
  const { c, designId, root, p1 } = await bareJ1("net-wires-e2e");
  try {
    await page.goto(`/?design=${encodeURIComponent(designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
    // The electrical check (its hotkey, as a person runs it without AI).
    await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+Alt+c");
    const marker = page.locator('.note-min[title*="can\'t be clicked"]');
    await expect(marker).toHaveCount(1);
    await marker.click();
    const note = page.locator(".note", { hasText: "join with no wire" });
    await expect(note).toContainText("+12V and J1.1 join with no wire: net +12V can't be clicked");
    await note.getByRole("button", { name: "Add a wire" }).click();
    // One grid step out along the pin (J1's pins point left); the symbol moved there.
    const out = { x: Math.round((p1.at.x + (p1.outward === 180 ? -2.54 : p1.outward === 0 ? 2.54 : 0)) * 1e4) / 1e4, y: Math.round((p1.at.y + (p1.outward === 90 ? -2.54 : p1.outward === 270 ? 2.54 : 0)) * 1e4) / 1e4 };
    const wires = async () => (await c.call("state.get", {}))!.project.sheets[root]!.wires.map((w) => [w.a, w.b]);
    await expect.poll(wires).toEqual([[p1.at, out]]);
    await expect(page.locator('.note-min[title*="can\'t be clicked"]')).toHaveCount(0);
    // Click the stub's middle: the net's card, with its flag.
    const mid = await toPage(page, { x: (p1.at.x + out.x) / 2, y: (p1.at.y + out.y) / 2 });
    await page.mouse.click(mid.x, mid.y);
    const info = page.locator(".panel.info", { has: page.locator("h2", { hasText: "+12V" }) });
    await expect(info.getByRole("group", { name: "Powered from outside" }).getByRole("button")).toHaveText(/Powered from outside ✓/);
    // One undo step takes the stub out again.
    await c.call("undo", {});
    await expect.poll(wires).toEqual([]);
  } finally {
    c.close();
  }
});

test("the L tool on a bare pin end: the label goes out on a short wire, pointing away from the part", async ({ page }) => {
  test.setTimeout(120_000);
  const { c, designId, root } = await bareJ1("net-wires-label-e2e");
  try {
    const p2 = pinLocation((await c.call("state.get", {}))!.project, "J1", "2")!;
    await page.goto(`/?design=${encodeURIComponent(designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
    await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("l");
    await page.getByLabel("Label name").fill("SIG");
    await page.getByLabel("Label name").press("Enter");
    const at = await toPage(page, p2.at);
    await page.mouse.move(at.x, at.y, { steps: 4 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.mouse.click(at.x, at.y);
    const doc = async () => (await c.call("state.get", {}))!.project.sheets[root]!;
    await expect.poll(async () => (await doc()).labels.map((l) => ({ text: l.text, angle: l.angle }))).toEqual([{ text: "SIG", angle: p2.outward }]);
    const d = await doc();
    const l = d.labels[0]!;
    expect(Math.hypot(l.at.x - p2.at.x, l.at.y - p2.at.y)).toBeCloseTo(2.54, 3);
    expect(d.wires.map((w) => [w.a, w.b])).toEqual([[p2.at, l.at]]);
  } finally {
    c.close();
  }
});
