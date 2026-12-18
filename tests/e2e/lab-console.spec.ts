/**
 * The Lab console (D0463) with simulated devices: the device bar's dots
 * (green connected, grey not), Connect ＋ → Add new device (the form), Edit…
 * (read only), Delete; the terminal grouped by device and writer, its filter
 * pills, ▸ details on an agent's bench action; the send pill's states (green
 * sends, grey says why); opening Lab opens only the console, and an agent
 * asking to plot opens a Plot window.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";

// An add-on's spec (D0127): skipped in the core-only pass.
test.skip(!addonsOn("lab"), offReason("lab"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "lab-e2e", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

test("device bar, connect list and form, grouped terminal with details, send pill, plot in its own window", async ({ page }) => {
  const s = await connectSession(RPC, ben, WebSocket as never);
  const bot = await connectSession(RPC, agent, WebSocket as never);
  const dmm = await s.call("lab.simulate", { model: "34465A", id: "e2e-dmm", name: "Bench DMM", signals: { 1: { shape: "dc", offset: 3.3, noise: 0 } } });
  await s.call("lab.simulate", { model: "DPO2014B", id: "e2e-scope", name: "Scope A" });

  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.getByRole("button", { name: "Lab", exact: true }).click();
  const lab = page.locator('.bench[aria-label="Lab bench"]');
  // Lab opens only the console: no Plot window.
  await expect(lab).toBeVisible();
  await expect(page.locator(".plot-panel")).toHaveCount(0);

  // The bar: both simulated devices, green.
  const bar = lab.getByRole("toolbar", { name: "Devices" });
  const dmmPill = bar.getByRole("button", { name: /^Bench DMM, connected/ });
  await expect(dmmPill).toBeVisible();
  await expect(dmmPill.locator(".lab-dot")).toHaveClass(/good/);
  await expect(bar.getByRole("button", { name: /^Scope A, connected/ })).toBeVisible();

  // Connect ＋ → Add new device…: the form; an address nobody answers is grey, with why.
  await bar.getByRole("button", { name: "Connect ＋" }).click();
  await lab.getByRole("menuitem", { name: "＋ Add new device…" }).click();
  const form = lab.getByRole("region", { name: "Add new device" });
  await form.getByLabel("Name").fill("Old meter");
  await form.getByLabel("IP address").fill("127.0.0.1");
  await form.getByLabel("Port").fill("1");
  await form.getByLabel("Asset number").fill("A-77");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await bar.getByRole("button", { name: "Connect ＋" }).click();
  await lab.getByRole("menu", { name: "Saved devices" }).getByRole("menuitem", { name: /Old meter/ }).click();
  const old = bar.getByRole("button", { name: /^Old meter, not connected/ });
  await expect(old).toBeVisible();
  await expect(old.locator(".lab-dot")).toHaveClass(/off/);

  // … → Edit…: read only. … → Delete: gone (to the trash).
  await bar.getByRole("button", { name: "Connect ＋" }).click();
  const list = lab.getByRole("menu", { name: "Saved devices" });
  await list.getByRole("button", { name: "More for Old meter" }).click();
  await list.getByRole("menuitem", { name: "Edit…" }).click();
  const edit = lab.getByRole("region", { name: "Edit Old meter" });
  await expect(edit.getByLabel("Asset number")).toHaveValue("A-77");
  await edit.getByLabel("Access").selectOption("read-only");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await s.call("lab.instruments", {})).instruments.find((i) => i.name === "Old meter")?.access).toBe("read-only");
  await bar.getByRole("button", { name: "Connect ＋" }).click();
  await list.getByRole("button", { name: "More for Old meter" }).click();
  page.once("dialog", (d) => void d.accept());
  await list.getByRole("menuitem", { name: "Delete" }).click();
  await expect(bar.getByRole("button", { name: /^Old meter/ })).toHaveCount(0);
  await expect.poll(async () => (await s.call("lab.instruments", {})).instruments.some((i) => i.name === "Old meter")).toBe(false);

  // The send pill: green for the DMM; Ben's query and its answer, grouped once under the DMM and Ben.
  const send = lab.getByLabel("Send", { exact: true });
  await send.getByLabel("Send to").selectOption(dmm.id);
  await expect(send.locator(".lab-dot")).toHaveClass(/good/);
  await send.getByLabel("Command").fill("*IDN?");
  await send.getByLabel("Command").press("Enter");
  const lines = lab.getByRole("log", { name: "Terminal lines" });
  const benGroup = lines.locator(`.lab-group[data-device="${dmm.id}"]`).filter({ hasText: "Ben" }).last();
  await expect(benGroup.locator(".lab-line")).toHaveCount(2);
  await expect(benGroup.locator(".lab-line.rx")).toContainText("34465A");
  await expect(benGroup.locator(".lab-badge")).toHaveText("Bench DMM");

  // The agent reads the meter: a new group (another writer), marked AI, its traffic under ▸.
  await bot.call("lab.read", { id: dmm.id, function: "vdc" });
  const aiGroup = lines.locator(".lab-group").filter({ hasText: "test-model" }).last();
  await expect(aiGroup.getByLabel("written by an AI")).toBeVisible();
  const more = aiGroup.getByRole("button", { name: "Show what was sent around it" });
  await expect(aiGroup.getByLabel("Details")).toHaveCount(0);
  await more.click();
  await expect(aiGroup.getByLabel("Details")).toContainText("*IDN?");
  await expect(aiGroup.locator(".lab-line.rx").last()).toContainText("3.3");

  // Filters: only the scope's lines (none yet), then all again.
  await lab.getByRole("group", { name: "Show" }).getByRole("button", { name: /Scope A/ }).click();
  await expect(lines.locator(".lab-group")).toHaveCount(0);
  await lab.getByRole("group", { name: "Show" }).getByRole("button", { name: "All" }).click();
  await expect(lines.locator(".lab-group").first()).toBeVisible();

  // The writer filter (M3 mark 3): only what agents wrote, then everyone again.
  const writers = lab.getByRole("group", { name: "Written by" });
  await writers.getByRole("button", { name: "AI", exact: true }).click();
  const byBen = lines.locator(".lab-group .lab-by", { hasText: /^Ben$/ });
  await expect(byBen).toHaveCount(0);
  await expect(lines.locator(".lab-group").filter({ hasText: "test-model" }).first()).toBeVisible();
  await writers.getByRole("button", { name: "AI", exact: true }).click();
  await expect(byBen.first()).toBeVisible();

  // Grey with why: the DMM taken off the bar (its pill's menu) can't be sent to.
  await dmmPill.click();
  await lab.getByRole("menu", { name: "Bench DMM" }).getByRole("menuitem", { name: "Take off the bar" }).click();
  await expect(bar.getByRole("button", { name: /^Bench DMM/ })).toHaveCount(0);
  // The send pill doesn't fall back to another device by itself (batch 26 G review): nothing is sent until one is picked.
  await expect(send.getByLabel("Send to")).toHaveValue("");
  await send.getByLabel("Command").fill("*IDN?");
  await send.getByLabel("Command").press("Enter");
  await expect(send.getByRole("alert")).toContainText("left the bar: pick one");
  await expect(send.getByLabel("Command")).toHaveValue("*IDN?");
  await send.getByLabel("Send to").selectOption("e2e-scope");
  await s.call("lab.instrument.save", { card: { ...(await s.call("lab.instruments", {})).instruments.find((i) => i.id === "e2e-scope")!, access: "read-only" } });
  await send.getByLabel("Command").fill("CH1:SCALE 1");
  await send.getByRole("button", { name: "Send" }).click();
  await expect(send.getByRole("alert")).toContainText("read only");

  // Asking the agent to plot opens the Plot window docked to the console's right (M3).
  await bot.call("view.openTab", { tab: "plot", title: "DMM log", data: { schemaVersion: 1, x: { name: "time", unit: "s", values: [0, 1, 2] }, traces: [{ name: "VIN", unit: "V", y: [3.3, 3.31, 3.29] }] } });
  await expect(page.locator(".plot-panel")).toHaveAttribute("data-traces", "1");
  await expect(lab).toBeVisible();
  const [lb, pb] = [(await lab.boundingBox())!, (await page.locator(".plot-panel").boundingBox())!];
  expect(pb.x).toBeGreaterThanOrEqual(lb.x + lb.width - 2);
  expect(Math.abs(pb.y - lb.y)).toBeLessThan(80);
  s.close();
  bot.close();
});

test("live scope view (D0465): frames from the simulated DPO2014B, read-only scope, Pause, Keep frame, beside the console", async ({ page }) => {
  const s = await connectSession(RPC, ben, WebSocket as never);
  const tek = await s.call("lab.simulate", { model: "DPO2014B", id: "e2e-live", name: "Live scope", signals: { 1: { shape: "sine", freq: 1000, amplitude: 1, noise: 0.05 } } });
  // A read-only scope still gives frames (they are queries).
  const card = (await s.call("lab.instruments", {})).instruments.find((i) => i.id === tek.id)!;
  await s.call("lab.instrument.save", { card: { ...card, access: "read-only" } });
  // A capture file in the knowledge base, for the Plot window's switch below.
  const ws = (await s.call("files.list", {})).workspace!;
  mkdirSync(join(ws, "captures"), { recursive: true });
  writeFileSync(join(ws, "captures", "e2e-switch.csv"), "t,v\n0,0\n1e-3,1\n2e-3,0\n");
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.getByRole("button", { name: "Lab", exact: true }).click();
  const lab = page.locator('.bench[aria-label="Lab bench"]');
  // The pill's menu: Details docks the scope's controls (its channels), Live there opens the live view.
  await lab.getByRole("toolbar", { name: "Devices" }).getByRole("button", { name: /^Live scope,/ }).click();
  await expect(lab.getByRole("toolbar", { name: "Devices" }).getByRole("button", { name: /^Live scope,/ })).toHaveAttribute("title", /reads only; may set up the data transfer/);
  await lab.getByRole("menu", { name: "Live scope" }).getByRole("menuitem", { name: "Details" }).click();
  await lab.getByRole("region", { name: "Live scope" }).getByRole("button", { name: "Live" }).click();
  const plot = page.locator(".plot-panel[data-frames]");
  await expect(plot).toHaveAttribute("data-traces", "1");
  // Frames keep coming, each replacing the last: at least 5 in 3 s.
  const f0 = Number(await plot.getAttribute("data-frames"));
  await page.waitForTimeout(3000);
  const f1 = Number(await plot.getAttribute("data-frames"));
  expect(f1 - f0, `${f1 - f0} frames in 3 s`).toBeGreaterThanOrEqual(5);
  await expect(plot.getByRole("group", { name: "Live" })).toContainText("frames/s");
  // The console stays open beside it; the frames don't flood the terminal.
  await expect(lab).toBeVisible();
  expect((await s.call("lab.terminal.read", { device: tek.id })).lines.length).toBeLessThan(5);
  // Pause holds the last frame.
  await plot.getByRole("button", { name: "Pause" }).click();
  const held = Number(await plot.getAttribute("data-frames"));
  await page.waitForTimeout(800);
  expect(Number(await plot.getAttribute("data-frames"))).toBeLessThanOrEqual(held + 1);
  // Keep frame: a capture.
  await plot.getByRole("button", { name: "Keep frame" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Captured 1 channel/ })).toBeVisible();
  // …and the capture shows in the terminal, by Ben.
  await expect(lab.getByRole("log", { name: "Terminal lines" }).getByText(/Captured 1 channel/).first()).toBeVisible();
  // The Lab's bottom toolbar (M3 mark 6): Capture on the scope whose details are open; its plot opens in another window.
  await lab.getByRole("toolbar", { name: "Lab" }).getByRole("button", { name: /^Capture/ }).click();
  await expect(page.locator(".plot-panel")).toHaveCount(2);
  const plotTabs = page.locator(".dv-tab", { hasText: /^Plot$/ });
  await expect(plotTabs).toHaveCount(2);

  // Held keys (batch 26 G review): C held down captures once; L held down brings the scope's one live window forward.
  await lab.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.down("c");
  await page.keyboard.up("c");
  await expect(plotTabs).toHaveCount(3);
  await lab.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.down("l");
  await page.keyboard.up("l");
  await page.waitForTimeout(1500);
  await expect(plotTabs).toHaveCount(3);

  // The "Shown:" pill that switched a Plot window to another capture went (D0501): a window imports sources instead.
  s.close();
});
