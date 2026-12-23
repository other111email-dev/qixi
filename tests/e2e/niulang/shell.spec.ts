/**
 * Niulang on the shared shell (batch 10 item 4, Niulang D0020, Zhinü D0234): the top bar has Files, Chat,
 * Whiteboards and Session map like Zhinü's; Files opens the knowledge base's files; the chat's mic sends what a
 * fake recognizer heard (an OpenAI-compatible speech stand-in, Chromium's fake microphone: no real AI); the
 * camera opens on Chromium's fake stream and its photo goes with the next message; the session map shows
 * Niulang's session. Written in the daytime of batch 10, run at night (docs/batch-10.md run plan).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { pageSettled } from "./settled.ts";
import { openFilesWindow } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const light = (page: Page) => page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));

// Chromium's fake microphone and camera, with no permission prompt: the flags give the fake devices and accept the
// prompt, `permissions` grants them to the page up front (headless runs have no one to click Allow; Ben: "probably
// because laptop asks for permission every time so failing tests").
test.use({ permissions: ["camera", "microphone"], launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

let server: Server, base = "";
test.beforeAll(async () => {
  // The speech stand-in: every recording "says" the same words.
  server = createServer((req, res) => {
    if (req.url === "/v1/models") return void res.end(JSON.stringify({ data: [{ id: "fake" }] }));
    req.resume();
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ text: "does the board fit", language: "en", duration: 2 }));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
test.afterAll(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("voice.configure", { settings: { engine: "local" } }).catch(() => undefined);
  await c.call("chat.reset", {}).catch(() => undefined);
  c.close();
  server.close();
});

test("Niulang's bar: Files and Chat at the top as in Zhinü (Whiteboards in Items, D0215); Files opens the knowledge base", async ({ page }) => {
  await light(page);
  await page.goto("/");
  const bar = page.locator("header.bar");
  // Files first, then the name, as in Zhinü (the work's side of the bar, `.bar-left`, D0437).
  await expect(bar.locator("> .bar-left-wrap > .bar-left > *").first()).toHaveText("Files");
  // Files' accessible name is "Show files" (its aria-label, as in Zhinü).
  for (const name of ["Show files", "Draw", "Settings", "Chat"]) await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(bar.getByRole("combobox", { name: "Theme" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Explorer" })).toHaveCount(0);
  await openFilesWindow(page); // open at first, as in Zhinü (batch 34 d1)
  await page.getByRole("tab", { name: "Files" }).click();
  await expect(page.locator(".nl-explorer")).toContainText("Knowledge base");
  // The bar's Files closes it when it's in front, and opens it again.
  await bar.getByRole("button", { name: "Show files", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Files" })).toHaveCount(0);
  await bar.getByRole("button", { name: "Show files", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Files" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Show files", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("Niulang chat: the mic sends what was heard; the camera's photo goes with the next message", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const v = await c.call("voice.configure", { settings: { engine: "cloud", cloud: { provider: "openai-compatible", baseUrl: base, model: "whisper-1" } } });
  if (v.route.host) await c.call("cloud.consent", { what: "voice", host: v.route.host });
  c.close();
  await light(page);
  await page.goto("/");
  // The mic shows once voice.status answers: at load ~8 that took over 5 s (batch 41 fx6).
  await pageSettled(page);
  const chat = page.locator(".nl-chat");
  const mic = chat.getByRole("button", { name: "Dictate" });
  await expect(mic).toBeVisible();
  // Hold Space outside text fields to talk (push-to-talk, as in Zhinü).
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.down("Space");
  await expect(mic).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(1500);
  await page.keyboard.up("Space");
  // No model: the words go to the chat as the person's message, and the chat says to choose a model.
  await expect(chat.locator(".msg-user").last()).toContainText("does the board fit", { timeout: 15_000 });

  // The camera (Chromium's fake stream): take a photo, use it; it waits for the next message.
  await chat.getByRole("button", { name: "Add", exact: true }).click();
  await chat.getByRole("menuitem", { name: "Take a picture" }).click();
  const cam = page.getByRole("dialog", { name: "Camera" });
  await expect(cam.getByLabel("Camera view")).toBeVisible();
  // The fake stream's first frame (the shutter waits for it too).
  await expect.poll(() => cam.getByLabel("Camera view").evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
  await cam.getByRole("button", { name: "Take photo" }).click();
  await expect(cam.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await cam.getByRole("button", { name: "Use 1 photo" }).click();
  await expect(cam).toHaveCount(0);
  await expect(chat.getByLabel("Attached to your next message").locator("img").first()).toBeVisible();
});

test("Niulang session map: opens from the bar and shows Niulang's session and its add-ons", async ({ page }) => {
  await light(page);
  await page.goto("/");
  await page.locator("header.bar").getByRole("button", { name: "What leaves this computer: open the session map in Settings" }).click();
  const map = page.locator(".session-map");
  await expect(map).toBeVisible();
  await expect(map).toContainText("What leaves this computer");
  await expect(map).toContainText("niulang"); // this page, as a client of the session (app: niulang)
  await expect(map.getByLabel("Add-ons on")).toContainText("niulang");
});
