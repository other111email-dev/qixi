/**
 * Notifications on a phone's page (Q0260): turned on by a tap, sent to a made-up push service on this computer when an answer is
 * done and nobody looks, shown by the worker, and off with sign-out. No real push service or AI is asked.
 * Port: QIXI_E2E_PORT + 6. Run: QIXI_E2E_OWN=1 npx playwright test -c qixi/playwright.config.ts --workers=1 b58-notices
 */
import { createECDH, randomBytes } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { type PhoneQixi, phoneQixi, shot } from "./phone-qixi.ts";
import { ask } from "../ask.ts";

// The small headless Chromium says Notification.permission "denied" whatever it was given (looked at 2026-12-29); the whole one doesn't.
test.use({ channel: "chromium" });
const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 6;
let q: PhoneQixi, push: Server, model: Server, letGo = () => {};
const got: { headers: IncomingHttpHeaders; bytes: number }[] = [];
const listen = async (s: Server) => (await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)), `http://127.0.0.1:${(s.address() as AddressInfo).port}`);
let pushAt = "", modelAt = "";
test.beforeAll(async () => {
  test.setTimeout(120_000);
  push = createServer((req, res) => {
    let bytes = 0;
    req.on("data", (d: Buffer) => (bytes += d.length)).on("end", () => (got.push({ headers: req.headers, bytes }), res.writeHead(201).end()));
  });
  const free = new Promise<void>((ok) => (letGo = ok));
  model = createServer((req, res) => {
    if (req.url === "/v1/models") return void res.end(JSON.stringify({ data: [{ id: "fake" }] }));
    req.resume().on("end", () => void free.then(() => res.setHeader("content-type", "application/json").end(JSON.stringify({ choices: [{ message: { content: "It is done." } }] }))));
  });
  [pushAt, modelAt] = [await listen(push), await listen(model)];
  q = await phoneQixi(PORT, "notices", { QIXI_PUSH_ADDRESSES: pushAt });
});
test.afterAll(async () => {
  letGo();
  await q?.stop();
  push?.close();
  model?.close();
});

/** Chromium here has no push service: an address at the made-up one, with a real key pair's public half. */
async function madeUpPush(p: Page) {
  const e = createECDH("prime256v1");
  e.generateKeys();
  await p.context().grantPermissions(["notifications"], { origin: q.base });
  await p.context().addInitScript((made) => {
    const w = window as unknown as { asked: number };
    w.asked = 0;
    const sub = (key: BufferSource) => ({ options: { applicationServerKey: new Uint8Array(key as Uint8Array).buffer }, unsubscribe: async () => (localStorage.removeItem("made-up-push"), true), toJSON: () => made });
    const kept = () => localStorage.getItem("made-up-push");
    PushManager.prototype.subscribe = async function (o) {
      w.asked++;
      localStorage.setItem("made-up-push", JSON.stringify([...new Uint8Array(o!.applicationServerKey as ArrayBuffer)]));
      return sub(Uint8Array.from(JSON.parse(kept()!) as number[])) as never;
    };
    PushManager.prototype.getSubscription = async () => (kept() ? sub(Uint8Array.from(JSON.parse(kept()!) as number[])) as never : null);
  }, { endpoint: `${pushAt}/p/1`, keys: { p256dh: e.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") } });
}
const seen = (p: Page, on: boolean) => p.evaluate((v) => {
  Object.defineProperty(document, "visibilityState", { value: v, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}, on ? "visible" : "hidden");

test("on by a tap while an answer is made; told when nobody looks; off with sign-out", async ({ browser }) => {
  test.setTimeout(240_000);
  const p = await q.phone(browser);
  await madeUpPush(p);
  await q.signIn(p, q.link);
  const ben = await q.session(p);
  await ben.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: `${modelAt}/v1`, model: "fake" } });
  expect(await p.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(0);
  // What the button beside the answer depends on, each by itself: which one hid it is said here.
  expect(await p.evaluate(() => ({ permission: Notification.permission, worker: "serviceWorker" in navigator, push: "PushManager" in window, later: localStorage.getItem("qixi.notices-later") }))).toEqual({ permission: "granted", worker: true, push: true, later: null });
  expect(await p.evaluate(async () => { const r = await fetch("/api/notices"), b = (await r.json()) as { key?: string; here?: unknown }; return { status: r.status, key: !!b.key, here: b.here ?? null }; })).toEqual({ status: 200, key: true, here: null });

  const box = p.locator(".phone-foot .chat-input textarea").filter({ visible: true });
  await expect(box).toHaveValue(/^@/); // the open page has heard of the new AI
  await box.fill(ask("Draw an LED"));
  await p.locator(".phone-foot").getByRole("button", { name: "Send" }).click();
  await p.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "chat" })));
  const tell = p.getByRole("button", { name: "Tell me when it's ready" });
  await expect(tell).toBeVisible();
  await shot(p, "notices-tell-me");
  await tell.click();
  await expect(tell).toHaveCount(0);
  const mine = () => p.evaluate(async () => (await (await fetch("/api/notices")).json()) as { here?: { way: string; names: boolean } });
  await expect.poll(async () => (await mine()).here).toMatchObject({ way: "web", names: false });

  // Nobody looks, and the answer ends.
  await seen(p, false);
  await p.waitForTimeout(500);
  letGo();
  await expect.poll(() => got.length, { timeout: 30_000 }).toBe(1);
  expect(got[0]!.headers).toMatchObject({ "content-encoding": "aes128gcm", ttl: "86400" });
  expect(got[0]!.headers["authorization"]).toMatch(/^vapid t=/);
  // In sight again: an answer isn't told of.
  await seen(p, true);
  await p.waitForTimeout(500);
  // What a tap opens: the room, and the address says it once.
  const { id } = await ben.call("rooms.start", { title: "Knob arm" });
  await p.goto(`${q.base}/?room=${id}`);
  await expect(p.locator(".phone-windows")).toHaveAccessibleName(/Chat: Knob arm/, { timeout: 60_000 });
  expect(new URL(p.url()).search).toBe("");

  // The worker shows what a push service hands it.
  const cdp = await p.context().newCDPSession(p), reg = new Promise<string>((ok) => cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => {
    const r = e.registrations.find((x) => x.scopeURL.endsWith("/share/"));
    if (r) ok(r.registrationId);
  }));
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.deliverPushMessage", { origin: `${q.base}/`, registrationId: await reg, data: JSON.stringify({ title: "Your drawing is ready", body: "", open: "/?chat=x", tag: "t" }) });
  await expect.poll(() => p.evaluate(async () => (await (await navigator.serviceWorker.getRegistration("/share/"))!.getNotifications()).map((n) => n.title))).toEqual(["Your drawing is ready"]);

  // Settings.
  await p.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "settings" })));
  const tab = p.getByRole("tab", { name: "Notifications" });
  if (await tab.isVisible().catch(() => false)) await tab.click();
  else await p.getByText("Notifications", { exact: true }).first().click();
  await expect(p.getByText("On, on this device.")).toBeVisible();
  await shot(p, "notices-settings");
  await p.getByRole("button", { name: "Send one to try" }).click();
  await expect.poll(() => got.length).toBe(2);
  await p.getByLabel("Show the cell's name and who calls").check();
  await expect.poll(async () => (await mine()).here?.names).toBe(true);
  await p.getByRole("button", { name: "Turn off" }).click();
  await expect(p.getByRole("button", { name: "Turn on" })).toBeVisible();
  expect((await mine()).here).toBeUndefined();
  await p.getByRole("button", { name: "Turn on" }).click();
  await expect(p.getByText("On, on this device.")).toBeVisible();

  // Signed out on the server: nothing goes there any more.
  await ben.call("access.signOut", {});
  await expect.poll(() => p.evaluate(async () => (await fetch("/api/notices")).status)).toBe(403);
  await p.context().close();
});
