/**
 * Slicing by hand with the person's own Cura (batch 50 item 11, batch 51 item 10, Qixi Q0094, Q0103): over the 3D view the
 * answer, the layers with their two sliders, Save G-code, Stop, and the part back after Done. Skipped where no Cura with a printer is on the computer.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5411 npx playwright test -c niulang/playwright.config.ts --workers=1 b50-11-slicer.spec.ts
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { ask } from "../ask.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
test("slice the enclosure, look through its layers", async ({ page }) => {
  test.setTimeout(180_000);
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never);
  const there = (await c.call("niulang.slicer.get" as never, {} as never).catch(() => ({ printers: [] }))) as { printers: { active: boolean }[] };
  c.close();
  test.skip(!there.printers.some((p) => p.active), "no Cura with a printer here");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?item=ecc83-enclosure");
  const viewer = page.getByTestId("viewer");
  await expect.poll(async () => Number(await viewer.getAttribute("data-loaded")), { timeout: 30_000 }).toBeGreaterThan(0);
  await page.keyboard.press("Shift+?");
  await page.keyboard.type("slice");
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  const row = page.getByTestId("slicer-row"), slice = row.getByRole("button", { name: "Slice", exact: true });
  await expect(slice).toBeEnabled({ timeout: 60_000 });
  await slice.click();
  await row.getByRole("button", { name: "Stop" }).click();
  await expect(row.getByTestId("slicer-note")).toHaveText("Stopped.");
  await expect(slice).toBeEnabled();
  await expect(row.getByTestId("slicer-answer")).toHaveCount(0);
  const answer = row.getByTestId("slicer-answer"), note = row.getByTestId("slicer-note"), done = /\d+ min/;
  const as = (id: string) => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id } as never, WebSocket as never);
  const item = "ecc83-enclosure", ada = await as("Ada"), ben = await as("Ben");
  // The part is made another way up while it is sliced: the slice is stopped, and the row says so.
  await slice.click();
  await expect(row.getByRole("button", { name: "Stop" })).toBeVisible();
  await ada.call("niulang.params.set" as never, { item, making: { process: "fdm", up: [1, 0, 0] } } as never);
  await expect(note).toHaveText("The part changed, so its slice was stopped.");
  await expect(slice).toBeEnabled();
  await ada.call("niulang.params.set" as never, { item, making: null } as never);
  // Somebody else's slice first: this one says that it waits. Then another material, which isn't the slicer's: it goes on.
  const hers = (ada.call("niulang.slicer.slice" as never, { item } as never) as Promise<unknown>).catch(() => undefined);
  // Hers has the engine before this one is asked for: which of two asked at once is first, nobody promises.
  await expect.poll(async () => (await ada.call("jobs.list", {})).jobs.some((j) => j.label.startsWith("slicing") && j.state === "running"), { timeout: 60_000 }).toBe(true);
  await slice.click();
  await expect(row.getByRole("button", { name: "Waiting for another slice" })).toBeVisible();
  await ada.call("niulang.slicer.stop" as never, {} as never);
  await hers;
  await ada.call("niulang.params.set" as never, { item, material: "pc" } as never);
  await expect(answer).toContainText(done, { timeout: 90_000 });
  await ada.call("niulang.params.set" as never, { item, material: "abs" } as never);
  await page.waitForTimeout(1500);
  await expect(answer).toContainText(done);
  const all = Number(await viewer.getAttribute("data-slice"));
  expect(all).toBeGreaterThan(20);
  await expect(viewer).toHaveAttribute("data-slice-top", String(all));
  const layer = row.getByTestId("slicer-layer"), time = row.getByTestId("slicer-time"), clock = row.getByTestId("slicer-clock");
  const whole = await clock.textContent();
  await layer.fill("12");
  await expect(viewer).toHaveAttribute("data-slice-top", "12");
  expect(await clock.textContent()).not.toBe(whole);
  // The keys: up and down through the layers, left and right through the layer's time, space plays.
  await layer.focus();
  await page.keyboard.press("ArrowUp");
  await expect(viewer).toHaveAttribute("data-slice-top", "13");
  await time.focus();
  await page.keyboard.press("Home");
  await expect(time).toHaveValue("0");
  await page.keyboard.press("Space");
  await expect.poll(async () => Number(await time.inputValue())).toBeGreaterThan(20);
  await page.keyboard.press("Space");
  await expect(row.getByRole("button", { name: "Play" })).toBeVisible();
  // It takes nothing from the picture: the view is as high as its window with and without it.
  const high = () => viewer.evaluate((e) => e.clientHeight), open = await high();
  if (process.env.B50_SHOTS) { await page.setViewportSize({ width: 1366, height: 768 }); await layer.fill("120"); await time.fill("400"); await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.B50_SHOTS}/laptop.png` }); await page.setViewportSize({ width: 1360, height: 820 }); await page.waitForTimeout(500); }
  // The file, by the browser's own download, with its head filled in.
  const got = page.waitForEvent("download");
  await row.getByRole("button", { name: "Save G-code" }).click();
  const file = await got;
  expect(file.suggestedFilename()).toMatch(/^ECC83-enclosure_.+mm\.gcode$/);
  const gcode = readFileSync(await file.path(), "utf8");
  expect(gcode).toMatch(/^;TIME:(?!6666)\d+$/m);
  expect(gcode).toMatch(/^;MESH:ECC83 enclosure/m);
  await row.getByTestId("slicer-more").click();
  await expect(row.getByTestId("slicer-details")).toContainText("Estimated by Cura");
  await row.getByRole("button", { name: /^Done/ }).click();
  await expect(viewer).toHaveAttribute("data-slice", "");
  expect(await high()).toBe(open);
  // Another 3D window in front takes the row away, and its slice with it.
  await page.keyboard.press("Shift+?");
  await page.keyboard.type("slice");
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await slice.click();
  await expect(row.getByRole("button", { name: "Stop" })).toBeVisible();
  await page.getByRole("button", { name: "3D", exact: true }).first().click();
  await expect(page.getByTestId("view-window")).toHaveCount(2);
  await expect(row).toHaveCount(0);
  await page.waitForTimeout(500);
  expect((await ben.call("niulang.slicer.stop" as never, {} as never)) as unknown).toEqual({ stopped: 0 });
  ada.close(); ben.close();
  expect(errors).toEqual([]);
});

const hasCura = async () => {
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never);
  const there = (await c.call("niulang.slicer.get" as never, {} as never).catch(() => ({ printers: [] }))) as { printers: { active: boolean }[] };
  c.close();
  return there.printers.some((p) => p.active);
};

test("the small button is \"!\" when the slicer warned, and the warning is behind it", async ({ page }) => {
  test.setTimeout(180_000);
  test.skip(!(await hasCura()), "no Cura with a printer here");
  // The enclosure gives none any more, so one is put into the answer on its way to the page.
  await page.routeWebSocket(/\/rpc/, (ws) => { const s = ws.connectToServer(); s.onMessage((m) => ws.send(typeof m === "string" ? m.replace('"warnings":[]', '"warnings":["a thin wall was left out"]') : m)); });
  await page.goto("/?item=ecc83-enclosure");
  await expect.poll(async () => Number(await page.getByTestId("viewer").getAttribute("data-loaded")), { timeout: 30_000 }).toBeGreaterThan(0);
  await page.keyboard.press("Shift+?");
  await page.keyboard.type("slice");
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  const row = page.getByTestId("slicer-row"), slice = row.getByRole("button", { name: "Slice", exact: true });
  await expect(slice).toBeEnabled({ timeout: 60_000 });
  await slice.click();
  await expect(row.getByTestId("slicer-more")).toHaveText("!", { timeout: 90_000 });
  await row.getByTestId("slicer-more").click();
  await expect(row.getByTestId("slicer-details")).toContainText("Cura warns: a thin wall was left out.");
  if (process.env.B50_SHOTS) await page.screenshot({ path: `${process.env.B50_SHOTS}/warned.png` });
});

test("the chat gives the G-code as a file when asked: it downloads by itself once, and with its button", async ({ page }) => {
  test.setTimeout(180_000);
  test.skip(!(await hasCura()), "no Cura with a printer here");
  const say = (name: string, args: object) => ({ role: "assistant", content: null, tool_calls: [{ id: `call-${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
  const model = createServer((req, res) => {
    if (req.url?.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "scripted" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const last = (JSON.parse(body) as { messages: { role: string; content: string | null }[] }).messages.at(-1)!;
      const message = last.role !== "tool" ? say("find_tools", { names: ["niulang_slice"] }) : /^(Already l|L)oaded: /.test(String(last.content)) ? say("niulang_slice", { item: "ecc83-enclosure", save: true }) : { role: "assistant", content: "There it is." };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message, finish_reason: "stop" }] }));
    });
  });
  const url = await new Promise<string>((ok) => model.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(model.address() as { port: number }).port}/v1`)));
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never);
  try {
    await c.call("chat.configure", { config: { provider: "openai-compatible", model: "scripted", baseUrl: url } });
    await page.goto("/?item=ecc83-enclosure");
    const chat = page.locator(".nl-chat"), box = page.getByRole("textbox", { name: "Message" });
    await expect(chat.locator(".chat-model")).toHaveText("scripted");
    const names: string[] = [];
    page.on("download", (d) => names.push(d.suggestedFilename()));
    await box.fill(ask("slice it and give me the G-code"));
    await box.press("Enter");
    const file = chat.getByTestId("chat-file");
    await expect(file).toBeVisible({ timeout: 120_000 });
    await expect(file).toContainText(/ECC83-enclosure_.+mm\.gcode/);
    await expect.poll(() => names.length).toBe(1);
    await page.waitForTimeout(500);
    expect(names).toHaveLength(1);
    await file.getByRole("button", { name: "Download" }).click();
    await expect.poll(() => names.length).toBe(2);
    if (process.env.B50_SHOTS) await page.screenshot({ path: `${process.env.B50_SHOTS}/chat-file.png` });
  } finally {
    await c.call("chat.reset", {}).catch(() => undefined);
    await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } }).catch(() => undefined);
    c.close();
    model.close();
  }
});
