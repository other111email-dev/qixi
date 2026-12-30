/**
 * The person's own images in the chat (D0144) in a real browser, against a
 * scripted stand-in for a local model (OpenAI-compatible, no real model):
 * paste a screenshot and drop a QR code image (read by ZXing in the page:
 * headless Chromium on Linux has no BarcodeDetector), the agent marks the
 * photo; and on a phone with Chromium's fake camera, the big Camera button
 * takes a photo that goes with the unit on the bench, the agent circles a
 * part on it, and it is filed in the unit's record.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, qrSvg } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { removeNewChats } from "./chat-clean.ts";

// This spec sends to a model: its chats go after each test, so the next spec on the worker opens no leftover chat (s3).
removeNewChats();

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["ZHINU_E2E_SHOTS"];

type Msg = { role: string; content: string | { type: string; text?: string }[] | null };
const seen: { messages: Msg[] }[] = [];
let model: Server, modelUrl = "";
/** Each request: the scripted answer, given what the model was sent. */
let answer: (last: string, system: string) => object = () => ({ content: "ok" });
// Chromium's fake camera (a moving test pattern) and no permission prompt.
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

test.beforeAll(async () => {
  model = createServer((req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fake-text" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const b = JSON.parse(body) as { messages: Msg[] };
      seen.push(b);
      const last = b.messages.at(-1)!;
      const text = typeof last.content === "string" ? last.content : (last.content ?? []).map((p) => p.text ?? "").join("");
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: answer(text, String(b.messages[0]?.content ?? "")) }] }));
    });
  });
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
});
test.afterAll(() => model.close());

// Other specs expect no chat model and no saved chat on the fixtures: this spec uses its own designs and puts the model back.
test.afterAll(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } });
  c.close();
});

let n = 0;
async function setup(page: Page) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-text" } });
  const { designId } = await c.call("cell.create", { name: `chat-images-${Date.now().toString(36)}-${n++}` });
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  return c;
}

/** mark_photo loaded (Q0091), then a call to it on the first image id in the message, then a final answer. */
const markThen = (final: string, marks: object[]) => {
  let asked = "";
  return (last: string) => {
    if (/^(Already l|L)oaded: /.test(last)) return mark(final, marks, asked);
    if (!/Image img-/.test(last)) return mark(final, marks, last);
    asked = last;
    return { content: null, tool_calls: [{ id: "m0", type: "function", function: { name: "find_tools", arguments: '{"names":["mark_photo"]}' } }] };
  };
};
const mark = (final: string, marks: object[], last: string) => {
  if (last.startsWith("{") || /Marked \d/.test(last)) return { content: final };
  const id = /Image (img-[\w-]+)/.exec(last)?.[1];
  if (!id) return { content: `no image id in: ${last.slice(0, 200)}` };
  return { content: null, tool_calls: [{ id: "m1", type: "function", function: { name: "mark_photo", arguments: JSON.stringify({ image: id, marks }) } }] };
};

test("paste a screenshot and drop a QR code: code-read text reaches a text-only model; the agent marks the picture", async ({ page }) => {
  const c = await setup(page);
  // A screenshot on the clipboard (a 300×200 PNG drawn in the page) pasted into the message box.
  await page.getByRole("textbox", { name: "Message" }).click();
  await page.evaluate(async () => {
    const cv = document.createElement("canvas");
    cv.width = 300;
    cv.height = 200;
    const g = cv.getContext("2d")!;
    g.fillStyle = "#1b5e20";
    g.fillRect(0, 0, 300, 200);
    g.fillStyle = "#ccc";
    g.fillRect(120, 80, 60, 30);
    const blob = await new Promise<Blob>((r) => cv.toBlob((b) => r(b!), "image/png"));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], "screenshot.png", { type: "image/png" }));
    document.querySelector(".chat-input textarea")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  // A QR code image (Zhinü's own encoder, drawn at 6 px a module) dropped on the chat.
  await page.evaluate(async (svg) => {
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    const cv = document.createElement("canvas");
    cv.width = img.naturalWidth;
    cv.height = img.naturalHeight;
    const g = cv.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(img, 0, 0);
    const blob = await new Promise<Blob>((r) => cv.toBlob((b) => r(b!), "image/png"));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], "label.png", { type: "image/png" }));
    document.querySelector(".chat")!.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, qrSvg("PSU-100 SN:MB-7", 6));
  const attached = page.getByLabel("Attached to your next message");
  await expect(attached.locator("figure")).toHaveCount(2);
  await expect(attached).toContainText("screenshot.png");
  await expect(attached).toContainText("label.png · 1 code");
  // The label's code sets the unit on the bench, with no "Scan unit" button (batch 23, D0444): the Unit chip appears.
  await expect(page.locator(".chat-head").getByRole("button", { name: "Unit", exact: true })).toBeVisible();

  answer = markThen("The green board; the label says PSU-100 SN:MB-7.", [{ shape: "circle", x: 0.5, y: 0.47, r: 0.12, label: "U1?" }]);
  await page.getByRole("textbox", { name: "Message" }).fill("What are these?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".msg-ai").last()).toContainText("PSU-100 SN:MB-7", { timeout: 20_000 });
  // The model got the words: ZXing's reading of the QR code and both images by id.
  const sent = seen.flatMap((s) => s.messages).filter((m) => m.role === "user").map((m) => (typeof m.content === "string" ? m.content : (m.content ?? []).map((p) => p.text ?? "").join(""))).join("\n");
  expect(sent).toContain('Read by plain code: qr "PSU-100 SN:MB-7"');
  expect(sent).toMatch(/Image img-[\w-]+ from the person \(pasted\): screenshot\.png/);
  expect(sent).toMatch(/Image img-[\w-]+ from the person \(dropped in\): label\.png/);
  // The agent's marks on the first picture, labelled as the AI's.
  const marked = page.getByLabel(/^Marks on img-/);
  await expect(marked).toBeVisible();
  await expect(marked.locator("svg.photo-marks circle")).toHaveCount(1);
  await expect(marked).toContainText("U1? (marked by the AI)");
  if (SHOTS) await page.locator(".chat").screenshot({ path: `${SHOTS}/chat-images-desktop.png` });
  c.close();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true, permissions: ["camera"] });

  test("the big Camera button: photo with the unit's context, the agent circles a part, filed in the unit's record", async ({ page }) => {
    test.skip(!addonsOn("units"), offReason("units"));
    const c = await setup(page);
    await c.call("cell.importNetlist", { name: "camboard", text: "[\nJ1\nFP\nConn\n\n\n\n]\n[\nU1\nFP\nMCU\n\n\n\n]\n(\nVBAT\nJ1-1\nU1-1\n)\n" }).catch(() => undefined);
    await c.call("units.create", { type: "board", serial: "CAM-1", item: "projects/camboard/camboard/hardware" }).catch(() => undefined);
    await c.call("unit.scan", { raw: "CAM-1", via: "typed" });
    // The phone layout: the whole chat opens at the side (Qixi Q0126; it was a tab).
    await page.getByRole("button", { name: /^Windows:/ }).tap();
    await page.getByRole("button", { name: "Whole chat" }).tap();
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("menuitem", { name: "Take a picture" }).click();
    const cam = page.getByRole("dialog", { name: "Camera" });
    await expect(cam.getByLabel("Camera view")).toBeVisible();
    await expect.poll(() => cam.getByLabel("Camera view").evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/camera-phone.png` });
    await cam.getByRole("button", { name: "Take photo", exact: true }).click();
    await cam.getByRole("button", { name: "Take photo", exact: true }).click();
    await expect(cam.getByLabel("Photos taken").locator("img")).toHaveCount(2);
    await cam.getByRole("button", { name: "Retake photo 2" }).click();
    await cam.getByRole("button", { name: "Use 1 photo" }).click();
    await expect(cam).toBeHidden();
    await expect(page.getByLabel("Attached to your next message")).toContainText("Camera photo");

    // Made once: it remembers the photo's id while mark_photo is loaded.
    const marks = markThen("That's the MCU, U1 (circled). Probe pin 1 for VBAT.", [{ shape: "circle", x: 0.4, y: 0.5, r: 0.1, label: "U1" }, { shape: "arrow", x: 0.45, y: 0.55, fromX: 0.8, fromY: 0.85, label: "probe here" }]);
    answer = marks;
    await page.getByRole("textbox", { name: "Message" }).fill("what's this?");
    await page.getByRole("button", { name: "Send" }).click();
    const marked = page.getByLabel(/^Marks on img-/);
    await expect(marked).toBeVisible({ timeout: 20_000 });
    await expect(marked.locator("svg.photo-marks circle")).toHaveCount(1);
    await expect(marked.locator("svg.photo-marks line")).toHaveCount(1);
    // The photo went with the unit on the bench (the agent's context) and said it came from the camera.
    const content = seen.at(-2)!.messages.filter((m) => m.role === "user").at(-1)!.content as { type: string; text?: string }[];
    expect(content.map((p) => p.type)).toEqual(["text", "image_url"]); // the chat model is the image model here
    expect(content[0]!.text).toContain("a photo just taken with the camera");
    expect(content[0]!.text).toMatch(/^\[From Qixi, not written by the person: [\s\S]*CAM-1[\s\S]*\n\[End of Qixi's note\]/); // goes with the message (Q0091)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/camera-marked-phone.png`, fullPage: false });
    // One tap files the marked photo in the unit's record.
    page.once("dialog", (d) => void d.accept("CAM-1"));
    await marked.getByRole("button", { name: /File in/ }).click();
    await expect(marked).toContainText("Filed in CAM-1");
    const u = await c.call("units.get", { serial: "CAM-1" });
    expect(JSON.stringify(u)).toMatch(/production\/units\/CAM-1\/photos\/.+\.jpg/);
    c.close();
  });
});
