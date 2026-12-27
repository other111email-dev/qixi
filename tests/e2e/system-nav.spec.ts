/**
 * Moving around a system (D0120): double-click a block to open its board, the
 * breadcrumb back (block selected again), the system net selected on the
 * system lit on the board, and a block whose board changed marked stale with a
 * one-click update.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type Project } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { expectDesign } from "./design-picker.ts";
import { openInterconnect } from "./open-window.ts";

// An add-on's spec (D0127): skipped in the core-only pass.
test.skip(!addonsOn("system"), offReason("system"));

const ben: Actor = { kind: "human", id: "Ben" };
const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;

test.setTimeout(90_000);
test("double-click a block opens its board, Back returns with the block selected; stale blocks update in one click", async ({ page, baseURL }) => {
  const RPC = `${baseURL!.replace(/^http/, "ws")}/rpc`;
  const s = await connectSession(RPC, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "navmain", text: part("J1", "Conn") + part("U1", "MCU") + net("VBAT", "J1-1", "U1-1") + net("GND", "J1-2", "U1-2") });
  await s.call("cell.importNetlist", { another: true, name: "navmotor", text: part("J5", "Conn") + part("U9", "DRV") + net("VIN", "J5-1", "U9-1") + net("GND", "J5-2", "U9-2") });
  const rig = await s.call("cell.create", { name: "navrig" });
  const items = await s.call("system.items", {});
  const main = items.find((i) => i.name === "navmain")!, motor = items.find((i) => i.name === "navmotor")!;
  // One pin per contact (contacts: true): this spec wires single contacts; connector pins (D0508) are b32-g6-bundles.spec.ts.
  const a = await s.call("system.placeBlock", { item: main.item, at: { x: 101.6, y: 63.5 }, contacts: true });
  const b = await s.call("system.placeBlock", { item: motor.item, at: { x: 101.6, y: 139.7 }, contacts: true });
  const st = (await s.call("state.get", {}))!.project as Project;
  const sheet = st.sheets[st.rootFile]!;
  const pinEnd = (uuid: string, pin: string) => {
    const sym = sheet.symbols.find((x) => x.uuid === uuid)!;
    const lp = sheet.libSymbols[sym.libId]!.pins.find((p) => p.number === pin)!;
    return { x: sym.at.x + lp.at.x, y: sym.at.y - lp.at.y };
  };
  // A wire from A1's J1.1 out to the left, down, and into A2's J5.1: the system net PWR.
  const p1 = pinEnd(a.uuid, "J1.1"), p2 = pinEnd(b.uuid, "J5.1");
  const xl = p1.x - 12.7;
  await s.call("dispatch", { commands: [
    { type: "wire.add", args: { sheet: st.rootFile, a: p1, b: { x: xl, y: p1.y } } },
    { type: "wire.add", args: { sheet: st.rootFile, a: { x: xl, y: p1.y }, b: { x: xl, y: p2.y } } },
    { type: "wire.add", args: { sheet: st.rootFile, a: { x: xl, y: p2.y }, b: p2 } },
    { type: "label.add", args: { sheet: st.rootFile, kind: "local", text: "PWR", at: { x: xl, y: (p1.y + p2.y) / 2 }, angle: 0 } },
  ] });
  const symA = sheet.symbols.find((x) => x.uuid === a.uuid)!, symB = sheet.symbols.find((x) => x.uuid === b.uuid)!;

  await page.goto(`/?design=${encodeURIComponent(rig.designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const canvas = page.locator("canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/);
  await page.keyboard.press("Home"); // Fit: Home / F (the white row with its Fit button went, D0458)
  const at = async (p: { x: number; y: number }) => {
    const box = (await canvas.boundingBox())!;
    const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
    return { x: box.x + p.x * v.scale + v.ox, y: box.y + p.y * v.scale + v.oy };
  };
  // The wire's vertical run: select the system net PWR, then open the motor board from its block.
  const wire = await at({ x: xl, y: (p1.y + p2.y) / 2 + 2.54 });
  await page.mouse.click(wire.x, wire.y);
  await page.waitForTimeout(300);
  const blockB = await at(symB.at);
  await page.mouse.dblclick(blockB.x, blockB.y);
  await expectDesign(page, motor.id!);
  const bar = page.getByLabel("System navigation");
  await expect(bar).toContainText("navrig");
  await expect(bar).toContainText("A2 navmotor");
  // The system net lights up on the board: "PWR on A2" is what was lit.
  await expect(bar).toContainText("on A2");
  await page.keyboard.press("Home"); // Fit: Home / F (the white row with its Fit button went, D0458)
  await page.screenshot({ path: test.info().outputPath("board-with-cross-board-net.png") });

  // Back: the system again, with the block selected.
  await bar.getByRole("button", { name: "← Back" }).click();
  await expectDesign(page, rig.designId);
  await expect(page.getByLabel("System navigation")).toHaveCount(0);

  // Right-click a block: Open cell (D0513).
  // The block we came from is selected (its info card shows); clear it and fit before right-clicking another.
  await expect(page.getByText("A2 navmotor").or(page.locator(".info").getByRole("heading", { name: "A2" })).filter({ visible: true }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Home"); // Fit: Home / F (the white row with its Fit button went, D0458)
  await page.waitForTimeout(500);
  const blockA = await at(symA.at);
  await page.mouse.click(blockA.x, blockA.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Open cell" }).click();
  await expectDesign(page, main.id!);
  await page.getByLabel("System navigation").getByRole("button", { name: "← Back" }).click();
  await expectDesign(page, rig.designId);

  // The board's interface changes (U9 is marked as a connector): the block goes stale, one click updates it.
  await s.call("cell.open", { id: motor.id! });
  const mp = (await s.call("state.get", {}))!.project as Project;
  const lib = Object.values(mp.sheets).flatMap((d) => d.symbols).find((x) => x.annotations[0]?.reference === "U9")!;
  await s.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: lib.uuid, name: "Zhinu_Interface", value: "yes" } } });
  await s.call("cell.open", { id: rig.designId });
  await s.call("system.items", {});
  // The page reads the system netlist when its own design changes or opens, not when a board is saved from another
  // connection: open the system again so it reads it after the board's change (before, it passed only when the page's
  // read after Back happened to land after this connection's edit, which a busy full run doesn't give).
  await page.goto(`/?design=${encodeURIComponent(rig.designId)}`);
  await expectDesign(page, rig.designId);
  const stale = page.getByLabel("System navigation").getByText("its board's connectors changed");
  await expect(stale).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Update part" }).click();
  await expect(page.getByText("its board's connectors changed")).toHaveCount(0, { timeout: 15_000 });
  s.close();
});

test("a system is an ordinary schematic: boards come from Add part, problems show in /check in the chat, no System panel (D0125)", async ({ page, baseURL }) => {
  const RPC = `${baseURL!.replace(/^http/, "ws")}/rpc`;
  const s = await connectSession(RPC, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "partsboard", text: part("J1", "Conn") + part("U1", "MCU") + net("VBAT", "J1-1", "U1-1") + net("GND", "J1-2", "U1-2") });
  await s.call("cell.importNetlist", { another: true, name: "partsboard2", text: part("J2", "Conn") + net("VIN", "J2-1") });
  const rig = await s.call("cell.create", { name: "partsrig" });
  // One block placed through the API so the design opens on its schematic.
  await s.call("system.placeBlock", { item: (await s.call("system.items", {})).find((i) => i.name === "partsboard")!.item });
  await page.goto(`/?design=${encodeURIComponent(rig.designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.getByRole("button", { name: "System", exact: true })).toHaveCount(0);

  // Add part lists the workspace's designs with connectors, like library parts.
  await page.locator("canvas.viewer").first().click({ position: { x: 20, y: 20 } });
  await page.keyboard.press("a");
  await expect(page.getByText("Cells in this knowledge base")).toBeVisible();
  await page.getByLabel("Search parts").fill("partsboard2");
  await page.getByRole("button", { name: /projects\/(.+\/)?partsboard2/ }).click();
  await expect(page.getByText(/Placed partsboard2 as A2/)).toBeVisible();

  // The board's connectors change: the block is stale, and /check in the chat lists it with the other design problems.
  await s.call("cell.open", { id: (await s.call("system.items", {})).find((i) => i.name === "partsboard")!.id! });
  const mp = (await s.call("state.get", {}))!.project as Project;
  const u1 = Object.values(mp.sheets).flatMap((d) => d.symbols).find((x) => x.annotations[0]?.reference === "U1")!;
  await s.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: u1.uuid, name: "Zhinu_Interface", value: "yes" } } });
  await s.call("cell.open", { id: rig.designId });
  // The server sees A1's board change first (then /check in the page asks it for the system problems).
  await expect.poll(async () => (await s.call("system.netlist", {})).netlist.problems.map((p) => p.message).join(" | "), { timeout: 15_000 }).toMatch(/A1 \(partsboard\)/);
  // And the page is back on the system (it followed the server to the board and back).
  await expect(page.locator(`.app[data-design="${rig.designId}"]`)).toBeVisible({ timeout: 15_000 });
  const box = page.locator(".chat").getByLabel("Message");
  await box.fill("/check all");
  await box.press("Enter");
  await expect(page.locator(".chat .msg.msg-ai").last()).toContainText(/System warning: A1 \(partsboard\)/, { timeout: 15_000 });
  s.close();
});

test("interconnect table: open it, drill into A1 J1 → A2 J5 and verify a pin (D0126, D0154)", async ({ page, baseURL }) => {
  const RPC = `${baseURL!.replace(/^http/, "ws")}/rpc`;
  const s = await connectSession(RPC, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "icmain", text: part("J1", "Conn") + part("U1", "MCU") + net("VBAT", "J1-1", "U1-1") + net("CAN_TX", "J1-2", "U1-2") });
  await s.call("cell.importNetlist", { another: true, name: "icmotor", text: part("J5", "Conn") + part("U9", "DRV") + net("VBAT", "J5-1", "U9-1") + net("C3_net5", "J5-2", "U9-2") });
  const rig = await s.call("cell.create", { name: "icrig" });
  const items = await s.call("system.items", {});
  const a = await s.call("system.placeBlock", { item: items.find((i) => i.name === "icmain")!.item, contacts: true });
  const b = await s.call("system.placeBlock", { item: items.find((i) => i.name === "icmotor")!.item, contacts: true });
  const st = (await s.call("state.get", {}))!.project as Project;
  const sheet = st.sheets[st.rootFile]!;
  const end = (uuid: string, pin: string) => {
    const sym = sheet.symbols.find((x) => x.uuid === uuid)!;
    const lp = sheet.libSymbols[sym.libId]!.pins.find((p) => p.number === pin)!;
    return { x: sym.at.x + lp.at.x, y: sym.at.y - lp.at.y };
  };
  const label = (n: string, uuid: string, pin: string) => ({ type: "label.add", args: { sheet: st.rootFile, kind: "global", text: n, at: end(uuid, pin), angle: 0, shape: "passive" } });
  await s.call("dispatch", { commands: [label("S1", a.uuid, "J1.1"), label("S1", b.uuid, "J5.1"), label("S2", a.uuid, "J1.2"), label("S2", b.uuid, "J5.2")] as never });
  // A ported rig (batch 35 n2, D0517): verification shows only on a cell ported from a drawing. The note link_connectors
  // saves for a link's `source` marks it so.
  await s.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "net", name: "S1" }, kind: "note", text: "Link A1.J1 ↔ A2.J5 (2 pins) came from: harness drawing rev B", because: [], sources: ["harness drawing rev B"] } } as never });

  await page.goto(`/?design=${encodeURIComponent(rig.designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  // The cell open in the page before its window is opened: opening the cell lays out its windows, and a table opened
  // a moment before it loaded was gone after (batch 32 e2e fixes 2; the full run's trace: the command ran 0.3 s after
  // the page joined, then "Chat opened" and no Interconnect window).
  await expect(page.locator(`.app[data-design="${rig.designId}"]`)).toBeVisible({ timeout: 15_000 });
  await openInterconnect(page);
  const tab = page.locator(".interconnect");
  await expect(tab.getByText("0 of 2 pins verified")).toBeVisible({ timeout: 15_000 });
  // The overview: A1's connector J1 goes to A2's J5.
  await expect(tab.getByRole("heading", { name: /Table: A1 · icmain/ })).toBeVisible();
  await expect(tab.getByRole("button", { name: "A2 · icmotor" })).toBeVisible();
  // Ref and Board are separate columns; two connectors plugged into each other say "Mated" (D0154).
  for (const h of ["Connection", "Target ref", "Target board", "Target header"]) await expect(tab.getByRole("columnheader", { name: h }).first()).toBeVisible();
  await tab.getByRole("row", { name: /Mated.*J1.*A2.*icmotor.*J5/ }).first().click();
  await expect(tab.getByRole("heading", { name: /A1 · icmain J1 → A2 · icmotor J5 \(mated\)/ })).toBeVisible();
  const pins = tab.getByLabel("Pins");
  await expect(pins.getByRole("row", { name: /J1\.2.*CAN_TX.*J5\.2.*C3_net5.*different/ })).toBeVisible();
  await expect(pins.getByRole("row", { name: /J1\.1.*VBAT.*J5\.1.*VBAT.*exact/ })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("interconnect-pins.png") });
  // Keyboard: V verifies the selected row.
  await pins.getByRole("row", { name: /J1\.1/ }).click();
  await tab.press("v");
  await expect(tab.getByText("1 of 2 pins verified")).toBeVisible({ timeout: 10_000 });

  s.close();
});
