/**
 * g2 (batch 32): the Simulation window lists, per part, the model ports with no pin, the wired pins no port uses
 * and the ports matched only by position ("V1: …  Ask"). The divider has none (nothing false); a copy whose V1
 * Sim.Pins names only one port shows V1's note, with the details in place when no chat model is chosen.
 * Each test works on its own copy of the divider in the (throwaway) knowledge base; afterEach removes the copy (its
 * folder), opens the cell that was open before and puts Recent and the Workspace back.
 */
import { byCell } from "./cell-id.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Prefs, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const FIXTURE = "fixture/sim_divider";
const SHOTS = process.env["ZHINU_G2_SHOTS"];

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
let openBefore: string | undefined;
let made: string | undefined;
test.afterEach(async () => {
  if (openBefore) await c?.call("cell.open", { id: openBefore }).catch(() => undefined);
  if (c && made) await c.call("files.delete", { paths: [made], root: "kb", why: "b32-g2 spec cleanup", confirm: true }).catch(() => undefined);
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c?.close();
  c = undefined;
  prefsBefore = undefined;
  openBefore = undefined;
  made = undefined;
});

async function open(page: Page, edit?: (c: SessionClient) => Promise<void>): Promise<Locator> {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  openBefore = (await c.call("state.get", {}))?.designId ?? undefined;
  await c.call("cell.open", { id: FIXTURE });
  const project = (await c.call("state.get", {}))!.project;
  const { designId: cell } = await c.call("cell.importProject", { name: `divider_g2_${Date.now().toString(36)}`, project, ref: "b32 g2 e2e" });
  made = (await c.call("sim.model.entries", { cell })).dir;
  await c.call("cell.open", { id: cell });
  await edit?.(c);
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", cell)}`)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  const w = page.locator(".simw");
  await expect(w.getByLabel("Data View")).toBeVisible();
  return w;
}

test("the divider: no pin notes, in the netlist or in the window, before and after a run", async ({ page }) => {
  const w = await open(page);
  const n = await c!.call("sim.netlist", {});
  expect(n.pinChecks ?? []).toEqual([]);
  await expect(w.getByRole("note", { name: /^Model pins of/ })).toHaveCount(0);
  if ((await c!.call("sim.status", {})).available) {
    const r = await c!.call("sim.run", { analysis: { kind: "op" }, why: "g2 e2e" });
    expect(r.run.warnings.filter((x) => /model port|isn't in the model|only by position/.test(x))).toEqual([]);
    await expect(w.getByRole("note", { name: /^Model pins of/ })).toHaveCount(0);
  }
});

test("a Sim.Pins that names only one port: V1's note in the window, its details in place", async ({ page }) => {
  const w = await open(page, async (c) => {
    const p = (await c.call("state.get", {}))!.project;
    const v1 = Object.values(p.sheets).flatMap((s) => s.symbols).find((s) => s.annotations.some((a) => a.reference === "V1"))!;
    await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: v1.uuid, name: "Sim.Pins", value: "1=-" } } } as never);
  });
  const n = await c!.call("sim.netlist", {});
  expect(n.pinChecks?.map((x) => x.ref)).toEqual(["V1"]);
  const note = w.getByRole("note", { name: "Model pins of V1" });
  await expect(note).toBeVisible({ timeout: 15_000 });
  await expect(note).toContainText("V1");
  await expect(note).toContainText("only by position");
  // Not listed twice under the other notes.
  const other = w.getByRole("note", { name: "Other notes" });
  if (await other.count()) await expect(other).not.toContainText("only by position");
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/g2-window-note.png` });
  // No chat model in this run: Ask shows the details in place.
  await note.getByRole("button", { name: "Ask" }).click();
  const details = note.getByLabel("Model pins of V1: details");
  await expect(details).toContainText("Pin 2 is wired but no model port uses it");
  await expect(details).toContainText("Port + is on pin 1 only by its position");
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/g2-window-details.png` });
});
