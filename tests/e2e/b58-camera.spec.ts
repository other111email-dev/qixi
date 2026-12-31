/**
 * The one Camera of the + menu (Qixi Q0390), on a phone: it opens the camera at the back, also on a phone that gives the front one
 * to whoever only wishes for it (Ben's, 2026-12-30); flip, light, focus at a tap, zoom; photo, video and scan.
 * The phone's two cameras are stand-ins made in the page, so what is asked of them can be read.
 */
import { type Actor, connectSession, qrEncode } from "@zhinu/core";
import { expect, type Page, test } from "@playwright/test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { goTo } from "./phone-menus.ts";
import { ask, EMPTY, holds } from "./ask.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`, SHOTS = process.env["ZHINU_E2E_SHOTS"];
const ben: Actor = { kind: "human", id: "Ben" };
test.use({ viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true });

interface Told { asked: string[]; set: string[]; open: number }
const told = (page: Page) => page.evaluate(() => (window as unknown as { cam: Told }).cam);
/** `code`: what the camera at the back sees. */
async function phone(page: Page, code?: boolean[][]) {
  await page.addInitScript((qr) => {
    const cam: Told = { asked: [], set: [], open: 0 };
    Object.assign(window, { cam });
    const lens = (side: "environment" | "user") => {
      const c = Object.assign(document.createElement("canvas"), { width: 720, height: 1280 }), x = c.getContext("2d")!;
      const draw = () => {
        x.fillStyle = side === "user" ? "#a33" : `hsl(${(Date.now() / 20) % 360} 30% 75%)`;
        x.fillRect(0, 0, 720, 1280);
        x.fillStyle = "#000";
        x.font = "60px sans-serif";
        x.fillText(side === "user" ? "front" : "back", 40, 90);
        if (!qr || side === "user") return;
        const n = qr.length, s = Math.floor(400 / (n + 8)), left = (720 - n * s) / 2, top = (1280 - n * s) / 2;
        x.fillStyle = "#fff";
        x.fillRect(left - 4 * s, top - 4 * s, (n + 8) * s, (n + 8) * s);
        x.fillStyle = "#000";
        qr.forEach((r, i) => r.forEach((on, k) => on && x.fillRect(left + k * s, top + i * s, s, s)));
      };
      draw();
      const every = setInterval(draw, 60), s = c.captureStream(15), t = s.getVideoTracks()[0]!, stop = t.stop.bind(t);
      cam.open++;
      Object.assign(t, {
        stop: () => { if (t.readyState === "live") cam.open--; clearInterval(every); stop(); },
        getSettings: () => ({ facingMode: side, deviceId: side, width: 720, height: 1280 }),
        getCapabilities: () => ({ facingMode: [side], ...(side === "environment" ? { torch: true, focusMode: ["continuous", "single-shot"] } : {}) }),
        applyConstraints: async (k: { advanced: object[] }) => void cam.set.push(JSON.stringify(k.advanced[0])),
      });
      return s;
    };
    const m = navigator.mediaDevices, known = m.getSupportedConstraints.bind(m);
    m.getSupportedConstraints = () => ({ ...known(), pointsOfInterest: true }) as never;
    m.enumerateDevices = async () => ["user", "environment"].map((id) => ({ kind: "videoinput", deviceId: id, label: id, groupId: "" })) as never;
    m.getUserMedia = async (want) => {
      if (want!.audio) return Promise.reject(new DOMException("no", "NotAllowedError"));
      cam.asked.push(JSON.stringify((want!.video as MediaTrackConstraints).facingMode));
      const f = (want!.video as { facingMode?: { exact?: string } }).facingMode;
      // As Ben's phone: a wish is not enough.
      return lens(f?.exact === "environment" ? "environment" : "user");
    };
  }, code);
}
async function open(page: Page) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `camera-${Date.now().toString(36)}` });
  c.close();
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeAttached({ timeout: 60_000 });
  await goTo(page, "Chat");
  await page.getByRole("button", { name: "Add", exact: true }).tap();
  const menu = page.getByRole("menu", { name: "Add" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Add a file or picture…", "Camera"]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/1-menu.png` });
  await menu.getByRole("menuitem", { name: "Camera" }).tap();
  const cam = page.getByRole("dialog", { name: "Camera" });
  await expect(cam.getByLabel("Zoom")).toBeVisible();
  return cam;
}
const waits = (page: Page) => page.getByLabel("Attached to your next message");

test("photo: the camera at the back, flip, light, sharp where it is touched, near by slider and two fingers", async ({ page }) => {
  await phone(page);
  const cam = await open(page), view = cam.getByLabel("Camera view");
  // Each once; the development page starts everything twice.
  const asked = async () => [...new Set((await told(page)).asked)];
  expect(await asked()).toEqual(['{"exact":"environment"}']);
  // Everything is on the screen.
  for (const b of await cam.getByRole("button").all()) {
    const at = (await b.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(393);
    expect(at.y + at.height).toBeLessThanOrEqual(851);
  }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/2-photo.png` });
  await cam.getByRole("button", { name: "Light" }).tap();
  await expect(cam.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "true");
  await view.tap({ position: { x: 60, y: 60 } });
  await expect.poll(async () => (await told(page)).set).toEqual(['{"torch":true}', expect.stringMatching(/^\{"pointsOfInterest":\[\{"x":0\.\d+,"y":0\.\d+\}\],"focusMode":"single-shot"\}$/)]);
  // Half of it, twice as large: what is taken is what is shown.
  await cam.getByLabel("Zoom").fill("2");
  await cam.getByRole("button", { name: "Take photo" }).tap();
  const size = () => cam.getByRole("img", { name: "Photo 1" }).evaluate((i: HTMLImageElement) => i.decode().then(() => [i.naturalWidth, i.naturalHeight]));
  expect(await size()).toEqual([360, 640]);
  await view.evaluate((v) => {
    const at = (type: string, id: number, x: number) => v.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: id, clientX: x, clientY: 300 }));
    at("pointerdown", 1, 150); at("pointerdown", 2, 250); at("pointermove", 2, 300); at("pointerup", 2, 300); at("pointerup", 1, 150);
  });
  await expect(cam.getByLabel("Zoom")).toHaveValue("3");
  await cam.getByRole("button", { name: "Flip" }).tap();
  await expect(cam.getByRole("button", { name: "Light" })).toHaveCount(0); // the front one has none
  expect(await asked()).toEqual(['{"exact":"environment"}', '{"exact":"user"}']);
  expect((await told(page)).open).toBe(1);
  await cam.getByRole("button", { name: "Use 1 photo" }).tap();
  await expect(cam).toBeHidden();
  await expect(waits(page)).toContainText("Camera photo");
  expect((await told(page)).open).toBe(0);
});

test("video: filmed, looked at, and it waits with its pictures; refused the microphone, it says that it has no sound", async ({ page }) => {
  // An AI that answers, or the message stays in the box.
  const ai = createServer((q, res) => res.setHeader("content-type", "application/json").end(JSON.stringify(q.url === "/v1/models" ? { data: [{ id: "fake" }] } : { choices: [{ message: { content: "Its timer." } }] })));
  await new Promise<void>((ok) => ai.listen(0, "127.0.0.1", ok));
  const c = await connectSession(RPC, ben, WebSocket as never), set = (baseUrl: string, model: string) => c.call("chat.configure", { config: { provider: "openai-compatible", model, baseUrl } });
  await set(`http://127.0.0.1:${(ai.address() as AddressInfo).port}/v1`, "fake");
  await phone(page);
  const cam = await open(page);
  await cam.getByRole("radio", { name: "Video" }).tap();
  await cam.getByRole("button", { name: "Film", exact: true }).tap();
  await expect(cam.getByRole("timer")).toContainText("0:02", { timeout: 10_000 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/3-filming.png` });
  await cam.getByRole("button", { name: "Stop filming" }).tap();
  await expect(cam.getByLabel("The video")).toBeVisible();
  await expect(cam).toContainText("without sound");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/4-look-at-it.png` });
  // With a big PDF waiting it is too much: the video stays, and can go alone.
  await page.locator('.chat input[type="file"]').first().setInputFiles({ name: "big.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(11_300_000, "%PDF-1.4 ") });
  await expect(waits(page)).toContainText("PDF: big.pdf", { timeout: 20_000 });
  await cam.getByRole("button", { name: "Use video" }).tap();
  await expect(cam.getByRole("alert")).toContainText("too large for one message");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/8-too-much.png` });
  await cam.getByRole("button", { name: "Use only this video" }).tap();
  await expect(cam).toBeHidden();
  await expect(waits(page)).not.toContainText("big.pdf");
  await expect(waits(page)).toContainText("Camera video, 0:0");
  expect((await told(page)).open).toBe(0);
  if (SHOTS) await waits(page).locator("img").evaluate((i: HTMLImageElement) => i.src).then(async (src) => (await import("node:fs")).writeFileSync(`${SHOTS}/5-sheet.jpg`, Buffer.from(src.split(",")[1]!, "base64")));
  // Sent, it can be played there.
  await page.getByRole("textbox", { name: "Message" }).fill(ask("why does it blink?"));
  await page.getByRole("button", { name: "Send" }).tap();
  await expect(page.locator(".chat")).toContainText("Its timer.", { timeout: 20_000 });
  const film = page.locator(".msg-user").last();
  await film.getByRole("button", { name: "Play the video" }).tap();
  await expect.poll(() => film.locator("video").evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
  await set("http://localhost:11434/v1", "");
  c.close();
  ai.close();
});

test("scan: a unit's code between the corners sets the unit; a link goes into the message and opens nothing", async ({ page, context }) => {
  await phone(page, qrEncode("https://example.com/manual?p=7").modules);
  const cam = await open(page);
  if (SHOTS) {
    await page.evaluate(() => Object.assign(window, { BarcodeDetector: class { detect() { return new Promise(() => undefined); } } }));
    await cam.getByRole("radio", { name: "Scan" }).tap();
    await page.screenshot({ path: `${SHOTS}/6-scan.png` });
    await cam.getByRole("radio", { name: "Photo" }).tap();
  }
  await page.evaluate(() => void delete (window as { BarcodeDetector?: unknown }).BarcodeDetector);
  // A photo taken before it isn't lost.
  await cam.getByRole("button", { name: "Take photo" }).tap();
  await expect(cam.getByRole("button", { name: /^Use/ })).toBeEnabled();
  await cam.getByRole("radio", { name: "Scan" }).tap();
  await expect(cam).toBeHidden({ timeout: 20_000 });
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(holds("https://example.com/manual?p=7 "));
  await expect(waits(page).locator("img")).toHaveCount(1);
  expect(context.pages()).toHaveLength(1);

  const other = await context.newPage();
  await phone(other, qrEncode("SN=SN-00417;REV=C").modules);
  const again = await open(other);
  await other.evaluate(() => void delete (window as { BarcodeDetector?: unknown }).BarcodeDetector);
  await again.getByRole("radio", { name: "Scan" }).tap();
  if (SHOTS) await other.waitForTimeout(4000), await other.screenshot({ path: `${SHOTS}/7-second.png` });
  await expect(again).toBeHidden({ timeout: 20_000 });
  await expect(other.locator(".chat")).toContainText("Unit on the bench: SN-00417");
  await expect(other.getByRole("textbox", { name: "Message" })).toHaveValue(EMPTY);
});
