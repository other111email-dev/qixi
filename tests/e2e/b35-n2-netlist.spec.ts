/**
 * Batch 35 n2 (Zhinü D0517): one Netlist window, Nets and Interconnect merged, with pivots.
 *  - The Y harness drawn in Zhinü (boards from netlists, the system drawn with link_connectors, no source): the window
 *    groups by Net, Connector / board and Part, scope This cell and The system; it shows no verification anywhere
 *    (no Verified column, no "pins verified", no Next unverified, no Verify / Dispute). The bar has no Interconnect chip.
 *  - The same harness ported from a drawing (link_connectors with `source`): Ported, "0 of 8 pins verified", the
 *    Verified column in Net / The system, Next unverified goes to the connector grouping.
 * Screenshots go to ZHINU_SHOTS when set. Each test deletes the cells it made and puts the prefs and the open cell back
 * in afterEach. Parts and cells are TEST DATA.
 */
import { expect, type Page, test } from "@playwright/test";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type Prefs, type Project, type SessionClient } from "@zhinu/core";
import { addonsOn } from "./features.ts";
import { openNetlist } from "./open-window.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const SHOTS = process.env["ZHINU_SHOTS"];
const ben: Actor = { kind: "human", id: "Ben" };
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project as Project;
const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
const TRUNK = ["v12", "gnd_pwr", "v3v3", "gnd", "sda", "scl", "int_n", "rst_n"];

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
let openBefore: string | undefined;
const made: string[] = [];
test.afterEach(async () => {
  if (c) {
    if (openBefore) await c.call("cell.open", { id: openBefore }).catch(() => undefined);
    if (prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
    for (const path of made) await c.call("files.delete", { paths: [path], root: "kb", why: "b35-n2 spec cleanup", confirm: true, name: path.split("/").pop()! }).catch(() => undefined);
  }
  made.length = 0;
  c?.close();
  c = undefined;
  prefsBefore = undefined;
  openBefore = undefined;
});

async function connect(): Promise<SessionClient> {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  openBefore = (await c.call("state.get", {}))?.designId ?? undefined;
  return c;
}
const folderOf = async (cl: SessionClient, id: string) => (await cl.call("cell.symbol", { id })).file!.replace(/\/views\/symbol\/symbol\.json$/, "");

/** The Y harness (as b32-g6, b33-x2): boards A, B, C and the harness W1, linked with link_connectors; `source` ports it. */
async function yHarness(cl: SessionClient, tag: string, source?: string) {
  const name = (n: string) => `n2${tag}_${n}`;
  await cl.call("cell.importNetlist", { another: true, name: name("boarda"), text: part("J1", "Trunk") + part("U1", "MCU") + TRUNK.map((n, i) => net(n, `J1-${i + 1}`, `U1-${i + 1}`)).join("") });
  await cl.call("cell.importNetlist", { another: true, name: name("harness"), text: part("J1", "trunk") + part("J2", "to B") + part("J3", "to C") + TRUNK.map((n, i) => net(n, `J1-${i + 1}`, i < 2 ? `J2-${i + 1}` : `J3-${i - 1}`)).join("") });
  await cl.call("cell.importNetlist", { another: true, name: name("boardb"), text: part("J1", "Pwr") + part("U1", "Reg") + TRUNK.slice(0, 2).map((n, i) => net(n, `J1-${i + 1}`, `U1-${i + 1}`)).join("") });
  await cl.call("cell.importNetlist", { another: true, name: name("boardc"), text: part("J1", "Bus") + part("U1", "Sensor") + TRUNK.slice(2).map((n, i) => net(n, `J1-${i + 1}`, `U1-${i + 1}`)).join("") });
  const sys = await cl.call("cell.create", { name: name("system") });
  const items = await cl.call("system.items", {});
  for (const it of items.filter((i) => i.name.startsWith(`n2${tag}_`))) if (it.id) made.push(await folderOf(cl, it.id));
  made.push(await folderOf(cl, sys.designId));
  const at = (n: string) => items.find((i) => i.name === name(n))!.item;
  await cl.call("system.placeBlock", { item: at("boarda"), at: { x: 50.8, y: 101.6 } });
  await cl.call("system.placeBlock", { item: at("harness"), at: { x: 152.4, y: 101.6 } });
  await cl.call("system.placeBlock", { item: at("boardb"), at: { x: 254, y: 63.5 } });
  await cl.call("system.placeBlock", { item: at("boardc"), at: { x: 254, y: 139.7 } });
  const ctx = { call: (m: never, p: never) => cl.call(m, p), project: async () => state(cl) } as unknown as ToolContext;
  for (const [from, to] of [["A1.J1", "W1.J1"], ["W1.J2", "A2.J1"], ["W1.J3", "A3.J1"]] as const) {
    const r = await runTool("link_connectors", { from, to, ...(source ? { source } : {}) }, ctx);
    expect(r.isError, r.text).toBe(false);
  }
  return sys.designId;
}

async function openCell(page: Page, id: string) {
  await page.goto(`/?design=${encodeURIComponent(id)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${id}"]`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
}
const shot = async (page: Page, name: string) => void (SHOTS && (await page.screenshot({ path: `${SHOTS}/${name}.png` })));

test.setTimeout(150_000);

test("a cell drawn in Zhinü: Net, Connector / board and Part, This cell and The system, and no verification anywhere", async ({ page }) => {
  test.skip(!addonsOn("system"), "the system add-on is off");
  const cl = await connect();
  const id = await yHarness(cl, Date.now().toString(36));
  if (SHOTS) await page.setViewportSize({ width: 1600, height: 950 });
  await openCell(page, id);
  // The Interconnect chip is gone from the schematic bar (D0517).
  await expect(page.getByTestId("view-bar-interconnect")).toHaveCount(0);
  await openNetlist(page);
  const win = page.locator('.table-viewer[data-table="nets"]');
  await expect(win).toBeVisible({ timeout: 15_000 });
  const noVerification = async () => {
    await expect(win.getByText(/pins verified/)).toHaveCount(0);
    await expect(win.getByRole("button", { name: "Next unverified" })).toHaveCount(0);
    await expect(win.getByRole("columnheader", { name: /^Verifi/ })).toHaveCount(0);
    await expect(win.getByTestId("netlist-ported")).toHaveCount(0);
  };

  // Net, This cell: the system sheet's own nets (the link buses' members).
  await expect(win.getByTestId("netlist-group-net")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByTestId("netlist-scope-cell")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByRole("row", { name: /A1\.J1\.5/ }).first()).toBeVisible({ timeout: 15_000 });
  await noVerification();
  await shot(page, "n2-net-this-cell");

  // Net, The system: the boards' nets joined through W1.
  await win.getByTestId("netlist-scope-system").click();
  await expect(win.getByRole("row", { name: /A1:sda = .*A3:sda/ }).first()).toBeVisible({ timeout: 15_000 });
  await noVerification();
  await shot(page, "n2-net-the-system");

  // Connector / board, The system: the old Interconnect table, per board, no Verified column.
  await win.getByTestId("netlist-group-connector").click();
  await expect(win.getByRole("button", { name: /^A1 · / })).toBeVisible({ timeout: 15_000 });
  await expect(win.getByRole("columnheader", { name: "Target ref" }).first()).toBeVisible();
  await win.getByRole("row", { name: /W1.*J1/ }).first().click();
  await expect(win.getByLabel("Pins").getByRole("row", { name: /J1\.\d+ \w+ W1 J/ }).first()).toBeVisible();
  await expect(win.getByLabel("Pins").getByRole("button", { name: "Verify" })).toHaveCount(0);
  await noVerification();
  await shot(page, "n2-connector-the-system");

  // Connector / board, This cell: each block's connectors and their contacts.
  await win.getByTestId("netlist-scope-cell").click();
  await expect(win.getByRole("row", { name: /^W1 J3/ }).first()).toBeVisible({ timeout: 15_000 });
  await noVerification();
  await shot(page, "n2-connector-this-cell");

  // Part: This cell (the blocks' contacts), The system (one row per board and cable).
  await win.getByTestId("netlist-group-part").click();
  await expect(win.getByRole("row", { name: /^A2 / }).first()).toBeVisible({ timeout: 15_000 });
  await win.getByTestId("netlist-scope-system").click();
  await expect(win.getByRole("row", { name: /^W1 .*harness/ }).first()).toBeVisible({ timeout: 15_000 });
  await noVerification();
  await shot(page, "n2-part-the-system");
});

test("a cell ported from a drawing: Ported, pins verified, the Verified column, Next unverified", async ({ page }) => {
  test.skip(!addonsOn("system"), "the system add-on is off");
  const cl = await connect();
  const id = await yHarness(cl, Date.now().toString(36), "harness drawing H-100 rev B");
  if (SHOTS) await page.setViewportSize({ width: 1600, height: 950 });
  await openCell(page, id);
  await openNetlist(page);
  // The links' source notes are on the cell (link_connectors, batch 35 n2 fix: they never attached before).
  expect(Object.values((await state(cl)).knowledge).filter((f) => /^Link .* came from: harness drawing H-100 rev B$/.test(f.text))).toHaveLength(3);
  const win = page.locator('.table-viewer[data-table="nets"]');
  await expect(win.getByTestId("netlist-ported")).toBeVisible({ timeout: 15_000 });
  await expect(win.getByTestId("netlist-ported")).toHaveAttribute("title", /links read from harness drawing H-100 rev B/);
  await win.getByTestId("netlist-scope-system").click();
  await expect(win.getByRole("columnheader", { name: "Verified" })).toBeVisible({ timeout: 15_000 });
  await expect(win.getByText(/0 of \d+ pins verified/)).toBeVisible();
  await shot(page, "n2-ported-net-the-system");
  // Next unverified from the Net grouping: the connector grouping, a pin row open.
  await win.getByRole("button", { name: "Next unverified" }).click();
  await expect(win.getByTestId("netlist-group-connector")).toHaveAttribute("aria-pressed", "true");
  await expect(win.getByLabel("Pins").getByRole("button", { name: "Verify" }).first()).toBeVisible({ timeout: 15_000 });
  await expect(win.getByRole("columnheader", { name: "Verified" }).first()).toBeVisible();
  await shot(page, "n2-ported-connector");
});
