/**
 * Batch 16 item 17 (D0362, D0363) in a real browser: Ctrl+Z undoes Ben's own change, not the agent's later
 * one, and the toast says what it undid. When the agent has wired the part Ben placed, Ctrl+Z is refused
 * with the reason, and the toast's "Undo anyway" takes both.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, genericLibrary, placeCell } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-undo", model: "claude-opus-5-5", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

test("Ctrl+Z undoes your own change and says so; refused when the agent wired your part, Undo anyway takes both", async ({ page }) => {
  test.setTimeout(120_000);
  const me = await connectSession(RPC, ben, WebSocket as never);
  const made = await me.call("cell.create", { name: "undo-own-e2e" });
  const ai = await connectSession(RPC, agent, WebSocket as never);
  await ai.call("cell.open", { id: made.designId });
  const root = (await me.call("state.get", {}))!.project.rootFile;
  const r = placeCell(genericLibrary(), genericLibrary().cells["R"]!, {});
  const place = (who: typeof me, x: number, ref: string) =>
    who.call("dispatch", { commands: { type: "libraries.place", args: { sheet: root, libSymbol: r.symbol, at: { x, y: 76.2 }, fields: r.fields, binding: r.binding, reference: ref } } as never });
  const r1 = (await place(me, 101.6, "R1")).created[0]!;
  const r2 = (await place(me, 152.4, "R2")).created[0]!;
  const at = async (u: string) => (await me.call("state.get", {}))!.project.sheets[root]!.symbols.find((s) => s.uuid === u)?.at;
  try {
    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } }); // the schematic is in front
    // Ben moves R1, then the agent moves R2.
    await me.call("dispatch", { commands: { type: "symbol.move", args: { uuid: r1, at: { x: 101.6, y: 101.6 } } } });
    await ai.call("dispatch", { commands: { type: "symbol.move", args: { uuid: r2, at: { x: 152.4, y: 101.6 } } } });
    await page.keyboard.press("Control+z");
    await expect(page.locator(".toast")).toContainText("Undid: moved R1 to (101.6, 101.6) (you)");
    await expect.poll(() => at(r1)).toEqual({ x: 101.6, y: 76.2 });
    expect(await at(r2)).toEqual({ x: 152.4, y: 101.6 });

    // Ben places R3; the agent wires its pin. Ctrl+Z is refused with the reason; Undo anyway takes both.
    const r3 = (await place(me, 203.2, "R3")).created[0]!;
    const pins = (await me.call("state.get", {}))!.project.sheets[root]!.libSymbols[r.symbol.libId]!.pins;
    const p = pins[0]!.at;
    // A symbol's pin y is flipped onto the sheet (KiCad's library y is up).
    const end = { x: 203.2 + p.x, y: 76.2 - p.y };
    await ai.call("dispatch", { commands: { type: "wire.add", args: { sheet: root, a: end, b: { x: end.x + 10.16, y: end.y } } } });
    await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+z");
    const toast = page.locator(".toast");
    await expect(toast).toContainText(/Can't undo placed R3 .*: Claude has since added wire/);
    await toast.getByRole("button", { name: "Undo anyway" }).click();
    await expect(page.locator(".toast")).toContainText(/Undid: placed R3 .* \(you\), and with it added wire .* \(Claude\)/);
    const doc = (await me.call("state.get", {}))!.project.sheets[root]!;
    expect(doc.symbols.some((s) => s.uuid === r3)).toBe(false);
    expect(doc.wires).toHaveLength(0);
  } finally {
    await me.call("design.delete" as never, { id: made.designId } as never).catch(() => undefined);
  }
});
