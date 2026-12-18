/**
 * A person sets up an n-port block without the chat (batch 10 item 7, D0232). Ben, 2026-11-26: "i tried
 * placing generic nblock but wasn't able to config, though the agent was able to". Place-configured:
 * the Library view's generic NPort with "buck 12→5 V", VIN and EN left, VOUT right, GND bottom.
 * Edit-after: from U1's card, Edit block…, EN renamed ENABLE and PG added; the wire on VOUT stays.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, pinLocation, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const project = async (c: SessionClient) => (await c.call("state.get", {}))!.project;
const libOf = async (c: SessionClient) => {
  const p = await project(c);
  const sheet = Object.values(p.sheets)[0]!;
  const u = sheet.symbols.find((s) => (s.annotations[0]?.reference ?? s.fields["Reference"]) === "U1");
  return u ? { u, lib: sheet.libSymbols[u.libId]!, p } : undefined;
};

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

test("place a configured n-port block from the Library view, then edit it after wiring", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const made = await c.call("cell.create", { name: "nport-editor-e2e" });
    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const lib = page.getByLabel("Library view");
    const col = (n: string) => lib.getByLabel(n, { exact: true });
    await col("Library").locator('[data-library="generic"]').click();
    await col("Cell").locator('[data-cell="NPort"]').click();

    // Configure: the name, then the pins in the text form, checked in the table.
    const ed = lib.getByLabel("N-port block");
    await ed.getByLabel("Block name").fill("buck 12→5 V");
    await ed.getByRole("button", { name: "Text" }).click();
    await ed.getByLabel("Port layout").fill("left: VIN:power_in, EN:input; right: VOUT:power_out; bottom: GND:power_in");
    await ed.getByRole("button", { name: "Table" }).click();
    await expect(ed.getByLabel("Pin 2 name")).toHaveValue("EN");
    await expect(ed.getByLabel("Pin 4 side")).toHaveValue("bottom");
    await expect(lib.getByRole("img", { name: /^Symbol Zhinu_Generic:NPort_buck/ })).toBeVisible();

    // Place it on the sheet.
    await lib.getByRole("button", { name: "Place", exact: true }).click();
    const canvas = page.locator("canvas.viewer").first();
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.4);
    await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.4);
    await expect.poll(async () => (await libOf(c))?.lib.pins.map((p) => p.name).join(",")).toBe("VIN,EN,VOUT,GND");
    expect((await libOf(c))!.u.fields["Value"]).toBe("buck 12→5 V");

    // A wire on VOUT.
    const first = (await libOf(c))!;
    const vout = pinLocation(first.p, "U1", "3")!.at;
    await c.call("dispatch", { commands: [{ type: "wire.add", args: { sheet: first.p.rootFile, a: vout, b: { x: vout.x + 10.16, y: vout.y } } }] as never });

    // Edit after placing: from its card.
    const u1 = await card(page, "U1");
    await u1.getByRole("button", { name: "Edit block…" }).click();
    await expect(ed.getByLabel("Pin 2 name")).toHaveValue("EN");
    await ed.getByLabel("Pin 2 name").fill("ENABLE");
    await ed.getByRole("button", { name: "＋ pin" }).click();
    await ed.getByLabel("Pin 5 name").fill("PG");
    await ed.getByLabel("Pin 5 side").selectOption("right");
    await lib.getByRole("button", { name: "Save U1…" }).click();
    const change = lib.getByLabel("Block change");
    await expect(change).toContainText("new PG");
    await change.getByRole("button", { name: "Save: change U1" }).click();
    await expect.poll(async () => (await libOf(c))?.lib.pins.map((p) => p.name).join(",")).toBe("VIN,ENABLE,VOUT,GND,PG");
    // The wire still ends on VOUT (pin 3), wherever it is now.
    const after = (await libOf(c))!;
    const at = pinLocation(after.p, "U1", "3")!.at;
    const ends = Object.values(after.p.sheets)[0]!.wires.flatMap((w) => [w.a, w.b]);
    expect(ends.some((e) => Math.abs(e.x - at.x) < 1e-6 && Math.abs(e.y - at.y) < 1e-6)).toBe(true);
    // One undo step puts it back.
    await c.call("undo", {});
    await expect.poll(async () => (await libOf(c))?.lib.pins.map((p) => p.name).join(",")).toBe("VIN,EN,VOUT,GND");
  } finally {
    c.close();
  }
});
