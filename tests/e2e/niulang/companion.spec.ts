/**
 * Niulang's companion (batch 10 item 3, Niulang D0021; shared code Zhinü D0235): the cowherd boy appears and
 * reacts to a click; the ox walks in during a chat agent turn (a scripted model that takes a few seconds: no
 * real AI), lies down beside the boy (batch 11 item 6, Niulang D0024) and walks out after; on dark it has a
 * light outline; with the `companion` add-on off neither is there. Written in the daytime of
 * batch 10, run at night (docs/batch-10.md run plan). From 23:00 to 06:00 he's asleep, says it's late and the ox
 * stays away (COMPANION_DEFAULTS' night), so each test sets the page's clock to late morning (Playwright's
 * clock, then left running in real time): the tests pass whatever time the batch runs them.
 */
import { createServer, type Server } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { ask } from "../ask.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

// Leave no model and none of these chats behind (they're saved with whatever item every window has open, D0053,
// D0058): workbench.spec.ts opens that item and wants "Chat · no model" and a fresh chat. As chat-history.spec.ts.
// Since Qixi Q0019 every chat is in one list: the ones this spec made are those not there before it.
let chatsBefore = new Set<string>();
test.beforeAll(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  chatsBefore = new Set((await c.call("chat.list", { chatIndex: 4 })).chats.map((x) => x.id));
  c.close();
});
test.afterAll(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  for (const ch of (await c.call("chat.list", { chatIndex: 4 })).chats) if (!chatsBefore.has(ch.id)) await c.call("chat.delete", { id: ch.id });
  await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } });
  c.close();
});

/** Late morning today on the page's clock, ticking on in real time (not night, whenever the suite runs). */
async function daytime(page: Page) {
  const morning = new Date();
  morning.setHours(11, 0, 0, 0);
  await page.clock.install({ time: morning });
  await page.clock.resume();
}
const light = async (page: Page) => {
  await daytime(page);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
};

/** A model that answers every question after `delay` ms, with no tool calls. */
function slowModel(delay: number): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    if (req.url?.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "slow" }] }));
    req.resume();
    req.on("end", () => setTimeout(() => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Thought about it: fine." }, finish_reason: "stop" }] }));
    }, delay));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, server })));
}

/**
 * Stop the model now: close() alone waits for open connections (a turn still running, keep-alive), so the next
 * spec's chat would still find "slow" answering and show "Chat · slow" (workbench.spec.ts wants "no model").
 */
function closeModel(server: Server) {
  server.closeAllConnections();
  server.close();
}

const her = (page: Page) => page.locator('.companion-her[data-character="niulang"]');

/**
 * Click him the way a person does, as Zhinü's companion.spec.ts `poke` (its comment says why): his hit box
 * takes clicks only once the pointer has rested on him, so Playwright's click() would wait forever.
 */
async function poke(page: Page) {
  let aimed: { x: number; y: number } | undefined;
  await expect
    .poll(async () => {
      const act = await her(page).getAttribute("data-act");
      if (act === "fly" || act === "hop") return false;
      if ((await her(page).getAttribute("class"))?.includes("clickable")) return true;
      const b = await her(page).locator(".companion-hit").boundingBox();
      if (!b) return false;
      const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      const under = aimed && Math.abs(aimed.x - c.x) < b.width / 3 && Math.abs(aimed.y - c.y) < b.height / 3;
      if (!under) {
        aimed = c;
        await page.mouse.move(c.x, c.y);
      }
      return false;
    }, { timeout: 20_000, intervals: [400] })
    .toBe(true);
  await page.mouse.down();
  await page.mouse.up();
  await expect(her(page).locator(".companion-bubble")).toBeVisible();
}

const features = async (id: string, on: boolean) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try { await c.call("features.set", { id, on }); } finally { c.close(); }
};

test("Niulang companion: the boy appears and answers a click; the name calls him", async ({ page }) => {
  await features("companion", true);
  await light(page);
  await page.goto("/");
  const boy = her(page);
  await expect(boy).toBeVisible();
  await expect(page.locator(".bar .brand-button")).toHaveText("牛郎 Niulang");
  // Clickable once the pointer rests on him (as Zhinü's, D0195).
  await poke(page);
  await expect(boy.locator(".companion-bubble")).toContainText(/Niulang|ox|Measure|hand|clearances|tickles/);
  await page.locator(".bar .brand-button").click();
  await expect(boy.locator(".companion-bubble")).toContainText("Here I am!");
  // No ox while nothing runs.
  await expect(page.locator(".companion-helper")).toBeHidden();
});

test("Niulang companion: the ox comes in during a chat agent turn and leaves after", async ({ page }) => {
  await features("companion", true);
  const model = await slowModel(12_000);
  try {
    await light(page);
    await page.goto("/");
    const chat = page.locator(".nl-chat");
    await chat.locator(".chat-model").click();
    const form = page.getByRole("form", { name: "Model settings" });
    await form.getByPlaceholder("e.g. qwen3:8b").fill("slow");
    await form.getByPlaceholder("http://localhost:11434/v1").fill(model.url);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(chat.locator(".chat-model")).toHaveText("slow"); // the model sits under the box (D0444)
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(ask("think about the enclosure for a bit"));
    await box.press("Enter");
    const ox = page.locator(".companion-helper");
    await expect(ox).toBeVisible({ timeout: 4000 });
    await expect(ox).toHaveAttribute("data-phase", /in|rest/);
    await expect(page.locator('.companion-her[data-character="niulang"]')).toHaveAttribute("data-mood", "thinking");
    // It lies beside the boy (batch 11 item 6, Niulang D0024): his window, his ledge, just beside him, and
    // not hidden under a window (above the dock like him).
    // Checked at a moment he's on the ground (while he flies or hops it stays on its ledge, under him).
    const beside = () => page.evaluate(() => {
      const b = document.querySelector<HTMLElement>('.companion-her[data-character="niulang"]'), o = document.querySelector<HTMLElement>(".companion-helper");
      if (!b || !o || o.dataset.phase !== "rest" || ["fly", "hop"].includes(b.dataset.act ?? "")) return "not yet";
      const dx = Math.abs(Number(o.dataset.x) - Number(b.dataset.x)), dy = Math.abs(Number(o.dataset.y) - Number(b.dataset.y));
      return o.dataset.win === b.dataset.win && dy <= 4 && dx < 110 ? "beside" : `apart dx=${dx} dy=${dy} win=${o.dataset.win}/${b.dataset.win}`;
    });
    await expect.poll(beside, { timeout: 12_000, intervals: [100] }).toBe("beside");
    // Above the windows: on the page's body (not inside a dock window), at the boy's z-index. (It takes no
    // clicks, so elementFromPoint can't see it.)
    expect(await ox.evaluate((o) => o.parentElement === o.ownerDocument.body && getComputedStyle(o).zIndex)).toBe("45");
    await expect(chat.locator(".msg-ai").last()).toContainText("Thought about it: fine.", { timeout: 30_000 });
    await expect(ox).toHaveAttribute("data-phase", "out", { timeout: 4000 });
    await expect(ox).toBeHidden({ timeout: 20_000 });
  } finally {
    const c = await connectSession(RPC, ben, WebSocket as never);
    await c.call("chat.reset", {}).catch(() => undefined);
    c.close();
    closeModel(model.server);
  }
});

test("Niulang companion: on the dark theme the ox has a light outline", async ({ page }) => {
  await features("companion", true);
  const model = await slowModel(5000);
  try {
    await daytime(page);
    await page.addInitScript(() => localStorage.setItem("niulang.theme", "dark"));
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const chat = page.locator(".nl-chat");
    await chat.locator(".chat-model").click();
    const form = page.getByRole("form", { name: "Model settings" });
    await form.getByPlaceholder("e.g. qwen3:8b").fill("slow");
    await form.getByPlaceholder("http://localhost:11434/v1").fill(model.url);
    await form.getByRole("button", { name: "Save" }).click();
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(ask("think about the lid for a bit"));
    await box.press("Enter");
    const ox = page.locator(".companion-helper");
    await expect(ox).toBeVisible({ timeout: 4000 });
    // Its outline is the light wheat of OX_OUTLINE_DARK (#e2cc9f), not the brown that vanished on dark (Niulang D0024).
    await expect.poll(() => page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>(".companion-helper canvas");
      const d = c?.getContext("2d")?.getImageData(0, 0, c.width, c.height).data;
      if (!d) return 0;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 200 && Math.abs(d[i]! - 0xe2) < 6 && Math.abs(d[i + 1]! - 0xcc) < 6 && Math.abs(d[i + 2]! - 0x9f) < 6) n++;
      return n;
    }), { timeout: 8000 }).toBeGreaterThan(30);
  } finally {
    const c = await connectSession(RPC, ben, WebSocket as never);
    await c.call("chat.reset", {}).catch(() => undefined);
    c.close();
    closeModel(model.server);
  }
});

test("Niulang companion: off in Features, neither the boy nor the ox is there", async ({ page }) => {
  await features("companion", false);
  try {
    await light(page);
    await page.goto("/");
    await expect(page.locator(".bar .brand")).toHaveText("牛郎 Niulang");
    await expect(page.locator(".bar .brand-button")).toHaveCount(0);
    await expect(page.locator(".companion-her")).toHaveCount(0);
    await expect(page.locator(".companion-helper")).toHaveCount(0);
  } finally {
    await features("companion", true);
  }
});
