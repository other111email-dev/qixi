/**
 * Ink on a part a joint has turned (batch 52, Niulang 0269), in Niulang's page: changes keep it on the part; the chat gets
 * the strokes as the file has them; with two windows at one camera the one drawn in reads the stroke.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6050 npx playwright test -c niulang/playwright.config.ts --workers=1 b52-ink-moved-part.spec.ts
 */
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { type Call, editsWhileTurned, inkTools, off, OWN, turned, wheelOnPlate } from "../ink-moved-part.ts";
import { ask } from "../ask.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
// New ones for each worker: after a failure the rest runs in another, on the same server.
const RUN = Date.now().toString(36).slice(-4), title = `Ink turntable ${RUN}`;
const ids = { plate: `e2e-c52-plate-${RUN}`, wheel: `e2e-c52-wheel-${RUN}`, both: `e2e-c52-turntable-${RUN}` };
let c: Awaited<ReturnType<typeof connectSession>>, wheel = "";
const call: Call = (m, p) => c.call(m as never, p as never) as never;

test.beforeAll(async () => {
  c = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
  wheel = await wheelOnPlate(call, ids, title);
});
test.beforeEach(async ({ page }) => {
  await page.goto(`/?item=${ids.both}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
});
test.afterEach(({ page }) => inkTools(page, call, ids.both, wheel).clear());
test.afterAll(() => c.close());

test("Niulang: another colour, a drag, an erase and Undo keep the ink on the turned part", async ({ page }) => {
  test.setTimeout(240_000);
  await editsWhileTurned(page, inkTools(page, call, ids.both, wheel));
});

test("Niulang: the chat gets the strokes as they were drawn, not in px of the view now", async ({ page }) => {
  test.setTimeout(180_000);
  const asked: string[] = [];
  const server = createServer((req, res) => {
    if (req.url?.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "scripted" }] }));
    let body = "";
    req.on("data", (x) => (body += x));
    req.on("end", () => {
      const last = (JSON.parse(body) as { messages: { role: string; content: unknown }[] }).messages.reverse().find((m) => m.role === "user")?.content;
      asked.push(typeof last === "string" ? last : ((last ?? []) as { text?: string }[]).map((x) => x.text ?? "").join("\n"));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Seen." }, finish_reason: "stop" }] }));
    });
  });
  const url = await new Promise<string>((ok) => server.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(server.address() as { port: number }).port}/v1`)));
  const t = inkTools(page, call, ids.both, wheel);
  try {
    const chat = page.locator(".nl-chat");
    await chat.locator(".chat-model").click();
    const form = page.getByRole("form", { name: "Model settings" });
    await form.getByPlaceholder("e.g. qwen3:8b").fill("scripted");
    await form.getByPlaceholder("http://localhost:11434/v1").fill(url);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(chat.locator(".chat-model")).toHaveText("scripted");
    await t.view();
    const angle = await t.turnTo(60);
    await t.draw(true);
    await t.drag(turned(OWN[0], angle), turned(OWN[1], angle));
    await expect.poll(async () => (await t.marks()).length, { timeout: 15_000 }).toBe(1);
    await t.draw(false);
    // The window is lower now, at the same camera.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height: size.height - 180 });
    await t.view();
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(ask("what is under this line?"));
    await box.press("Enter");
    await expect.poll(() => asked.some((x) => x.includes("Raw strokes")), { timeout: 30_000 }).toBe(true);
    const raw = /Raw strokes for niulang_draw_read \([^)]*\): (\{.*?\]\]\})/.exec(asked.find((x) => x.includes("Raw strokes"))!)![1]!;
    const sent = JSON.parse(raw) as { size: number[]; strokes: { x: number; y: number }[][] };
    const file = (await t.marks())[0]!;
    expect(sent.size).toEqual(file.space.size);
    const pts = file.strokes[0]!.points;
    for (const [a, b] of [[sent.strokes[0]![0]!, pts[0]!], [sent.strokes[0]!.at(-1)!, pts.at(-1)!]] as const) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.2);
  } finally {
    // Leave no model for the other specs: cards.spec.ts wants "Choose an AI" (as in ink-to-chat.spec.ts).
    await c.call("chat.reset", {}).catch(() => undefined);
    await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } }).catch(() => undefined);
    server.close();
  }
});

test("Niulang: two windows at one camera, one with the part turned: the one drawn in reads the stroke", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1800, height: 900 });
  const win = (slot: number) => page.locator(`[data-testid="view-window"][data-slot="${slot}"]`);
  await page.getByTestId("new-3d").click();
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(win(1)).toHaveAttribute("data-cell", ids.both);
  await expect(win(1).getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const front = async (slot: number) => { await win(slot).getByTestId("cell-row").click(); await expect(win(slot)).toHaveAttribute("data-front", "true"); };
  await front(0);
  await inkTools(page, call, ids.both, wheel, win(0)).view();
  await front(1);
  const t = inkTools(page, call, ids.both, wheel, win(1));
  await t.view();
  const angle = await t.turnTo(60);
  await t.draw(true);
  await t.drag(turned(OWN[0], angle), turned(OWN[1], angle));
  await expect.poll(async () => (await t.marks()).length, { timeout: 15_000 }).toBe(1);
  await t.draw(false);
  const w = (await t.marks())[0]!.world![0]!;
  for (const [i, p] of [w.points[0]!, w.points.at(-1)!].entries()) expect(off(p, OWN[i]!)).toBeLessThan(0.4);
  // Each window shows it where it has the wheel.
  await expect.poll(() => t.inked(turned([-11, 0, 6], angle))).toBe(true);
  await front(0);
  const first = inkTools(page, call, ids.both, wheel, win(0));
  await expect.poll(() => first.inked([-11, 0, 6])).toBe(true);
  expect(await first.inked(turned([-11, 0, 6], angle))).toBe(false);
});
