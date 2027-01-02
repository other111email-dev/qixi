/**
 * "Ask about this" and speech while drawing (D0165) in a real browser, with a
 * scripted stand-in for the chat model and for the speech-to-text server (an
 * OpenAI-compatible endpoint giving word times, as faster-whisper does; no
 * real model, no network). Right-click an ERC marker, an agent's note or a
 * part: a reference chip waits in the chat input, the person types and sends,
 * and the agent gets what the chip stands for. `/why` answers with no model.
 * Holding the talk key with Draw on: two circles drawn while "speaking" go
 * into the transcript as chips where the words were said, and on release the
 * message goes at once with the picture (D0356); with auto-send off, into the
 * input to read first.
 */
import { byCell } from "./cell-id.ts";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, findSymbols, type Project, type SessionClient, symbolBox } from "@zhinu/core";
import { removeNewChats } from "./chat-clean.ts";
import { EMPTY } from "./ask.ts";
import { fingerAlong, release, ring, startTalk } from "./talk-points.ts";

// This spec sends to a model: its chats go after each test, so the next spec on the worker opens no leftover chat (s3).
removeNewChats();

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-ask", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

type Part = { type: string; text?: string; image_url?: unknown };
type Msg = { role: string; content: string | Part[] | null };
const seen: { messages: Msg[] }[] = [];
const textOf = (m: Msg | undefined) => (typeof m?.content === "string" ? m.content : (m?.content ?? []).map((p) => p.text ?? "").join(""));
let server: Server, base = "";
/** The scripted model's answer to the last message. */
let answer: (last: string) => string = () => "ok";
/** The scripted speech server's words (seconds from the start of the clip). */
let spoken: { text: string; words: { word: string; start: number; end: number }[] } = { text: "", words: [] };
let heardForm = "";

// Chromium's fake microphone (a beep) with no permission prompt.
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fake-text" }] }));
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/v1/audio/transcriptions") {
        heardForm = Buffer.concat(chunks).toString("latin1");
        return res.end(JSON.stringify({ text: spoken.text, language: "en", duration: 5, words: spoken.words }));
      }
      const b = JSON.parse(Buffer.concat(chunks).toString()) as { messages: Msg[] };
      seen.push(b);
      res.end(JSON.stringify({ choices: [{ message: { content: answer(textOf(b.messages.at(-1))) } }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
test.afterAll(() => server.close());
// Other specs expect no chat model and voice as it was.
test.afterAll(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } });
  await c.call("voice.configure", { settings: { engine: "local" } });
  c.close();
});

type View = { scale: number; ox: number; oy: number };
async function toPage(page: Page, p: { x: number; y: number }) {
  const box = (await page.locator("canvas.viewer").first().boundingBox())!;
  const v = JSON.parse((await page.locator("canvas.viewer").first().getAttribute("data-view"))!) as View;
  return { x: box.x + p.x * v.scale + v.ox, y: box.y + p.y * v.scale + v.oy };
}
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project;
async function partMid(page: Page, project: Project, ref: string) {
  const hit = findSymbols(project, ref)[0]!;
  const doc = project.sheets[hit.file]!;
  const b = symbolBox(doc, doc.symbols.find((s) => s.uuid === hit.id)!);
  return { mid: await toPage(page, { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 }), corner: await toPage(page, b.max), id: hit.id };
}

let n = 0;
/** A copy of the RC filter of our own (the chat is saved with the design; the fixtures stay clean), open in the page. */
async function setup(page: Page, before?: (c: SessionClient) => Promise<void>) {
  // What the talk key and the microphone did (read only when the talk key doesn't start listening; no waits added).
  await page.addInitScript(() => {
    const w = window as unknown as { talkTrace: string[] };
    w.talkTrace = [];
    const t0 = performance.now();
    const log = (x: string) => w.talkTrace.push(`${Math.round(performance.now() - t0)} ms ${x}`);
    const gum = navigator.mediaDevices?.getUserMedia.bind(navigator.mediaDevices);
    if (gum)
      navigator.mediaDevices.getUserMedia = (c) => {
        log("getUserMedia");
        return gum(c).then((s) => (log("getUserMedia ok"), s), (err: Error) => (log(`getUserMedia ${err.name}: ${err.message}`), Promise.reject(err)));
      };
    addEventListener("keydown", (e) => e.code === "Space" && log(`Space down on ${(e.target as HTMLElement).tagName}${e.repeat ? " (repeat)" : ""}`), true);
    // After every listener (this one was added first, so it can only look once the event is done).
    addEventListener("keydown", (e) => void (e.code === "Space" && setTimeout(() => log(`Space ${e.defaultPrevented ? "taken" : "not taken"} by the page`))));
  });
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: base, model: "fake-text" } });
  await before?.(c);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  const project = await state(c);
  const { designId } = await c.call("cell.importProject", { name: `ask-about-${Date.now().toString(36)}-${n++}`, project, ref: "ask-about e2e" });
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeAttached({ timeout: 30_000 }); // a phone keeps the dot in a menu
  await expect.poll(async () => (await c.call("state.get", {}))?.designId, { timeout: 15_000 }).toBe(designId);
  await expect(page.locator(`.app${byCell("data-design", designId)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  return { c, designId };
}

test("right-click an ERC marker, an agent's note or a part: Ask about this puts a chip in the input; the agent gets what it stands for; /why answers with no model", async ({ page }) => {
  const { c } = await setup(page);
  const input = page.getByRole("textbox", { name: "Message" });

  // An ERC problem: R1 pin 1 left open (its wire deleted), shown by the Check button.
  const project = await state(c);
  const r1 = findSymbols(project, "R1")[0]!;
  const doc = project.sheets[r1.file]!;
  const wires = doc.wires.length;
  const box = (await page.locator("canvas.viewer").first().boundingBox())!;
  await page.mouse.click(box.x + 8, box.y + box.height - 8);
  await page.keyboard.press("Control+Alt+c");
  let marker = page.locator('.note-min[title^="ERC"]').last();
  if (!(await marker.count())) {
    // The filter is clean: take a wire away so a pin is left unconnected.
    await c.call("dispatch", { commands: doc.wires.slice(0, 1).map((w) => ({ type: "object.delete", args: { uuid: w.uuid } })) as never });
    await expect.poll(async () => (await state(c)).sheets[r1.file]!.wires.length).toBe(wires - 1);
    marker = page.locator('.note-min[title^="ERC"]').last();
  }
  await expect(marker).toBeVisible();
  const markerText = (await marker.getAttribute("title"))!.replace(/^ERC \w+: /, "");
  const pin = /\(([^()]*)\)$/.exec(markerText)?.[1] ?? "";
  expect(pin).not.toBe("");

  // No model needed: the chip, then /why.
  await marker.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toContainText("ERC");
  await menu.getByRole("menuitem", { name: "Ask about this" }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(/^(@[^⟨]+ )?⟨ERC: .+⟩ $/);
  await expect(page.getByLabel("References in your next message")).toContainText("⟨ERC:");
  await page.keyboard.type("/why");
  // "/why" must start the message: put it first.
  await input.fill(`/why ${(await input.inputValue()).replace(/^@[^⟨]+ /, "").replace(/\/why$/, "").trim()}`);
  await input.press("Enter");
  await expect(page.locator(".chat-list")).toContainText("made by Zhinü's electrical check (plain code)");
  await expect(page.locator(".chat-list")).toContainText(markerText.slice(0, 20));
  await expect(page.getByLabel("References in your next message")).toHaveCount(0);

  // With the (scripted) model: right-click again, type "why?", send; the reply names the marker's pin.
  answer = (last) => {
    const p = /The person points at this ERC[^\n]*\n([^\n]*)/.exec(last)?.[1];
    return p ? `That marker is about pin ${/\(([^()]*)\)$/.exec(p)?.[1]}.` : `no reference in: ${last.slice(0, 200)}`;
  };
  await marker.click({ button: "right" });
  // Typed at once, on a page slow to draw its next frame (as GitHub's machine): the box has the focus by then, so no key
  // is lost or taken as one of the drawing's (batch 46 item 1).
  await page.evaluate(() => {
    const w = window as unknown as { frame?: typeof requestAnimationFrame }, frame = (w.frame = window.requestAnimationFrame.bind(window));
    window.requestAnimationFrame = (f) => window.setTimeout(() => frame(f), 400);
  });
  await page.getByRole("menuitem", { name: "Ask about this" }).click();
  await page.keyboard.type("why?");
  await page.evaluate(() => void (window.requestAnimationFrame = (window as unknown as { frame: typeof requestAnimationFrame }).frame));
  await expect(input).toHaveValue(/^(@[^⟨]+ )?⟨ERC: .+⟩ why\?$/);
  await input.press("Enter");
  await expect(page.locator(".msg-ai").last()).toHaveText(`That marker is about pin ${pin}.`);
  const sent = textOf(seen.at(-1)!.messages.at(-1));
  // The person's words come first, after Qixi's note (Q0091) and the focus line a new conversation is given (D0447).
  expect(sent).toMatch(/^(\[From Qixi, not written by the person: [\s\S]*?\n\[End of Qixi's note\]\n\n)?(\[Where the person is now: Zhinü; [^\n]*\]\n\n)?⟨ERC: .+⟩ why\?/);
  expect(sent).toContain("Reference ⟨ERC:");
  expect(sent).toContain("(id erc:");

  // An agent's note (a highlight bubble): the chip carries its id and who made it.
  const ai = await connectSession(RPC, agent, WebSocket as never);
  const made = await ai.call("dispatch", { commands: [{ type: "overlay.add", args: { kind: "callout", text: "Sender is a 2-terminal rheostat", color: "attention", anchor: { type: "symbol", id: r1.id } } }] as never });
  const uuid = made.created[0]!;
  const note = page.locator(".note", { hasText: "Sender is a 2-terminal rheostat" });
  await expect(note).toBeVisible();
  answer = (last) => (last.includes(`(id ${uuid})`) && last.includes("AI · test-model") ? "Found the agent's note." : `missing in: ${last.slice(0, 300)}`);
  await note.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Ask about this" }).click();
  await expect(input).toHaveValue(/^(@[^⟨]+ )?⟨agent note: Sender is a 2-terminal rheostat⟩ $/);
  await page.keyboard.type("is it?");
  await input.press("Enter");
  await expect(page.locator(".msg-ai").last()).toHaveText("Found the agent's note.");
  ai.close();

  // A part on the canvas: "Ask about R1".
  await page.keyboard.press("Escape");
  const { mid } = await partMid(page, await state(c), "R1");
  await page.mouse.click(mid.x, mid.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Ask about R1" }).click();
  await expect(input).toHaveValue(/^(@[^⟨]+ )?⟨R1⟩ $/);
  await input.fill("");
  c.close();
});

/** Hold the talk key with Draw on, circle R1 then C1 while "this is wrong … and that too" is said, let go. */
async function talkAndDraw(page: Page, c: SessionClient) {
  await expect(page.getByRole("button", { name: "Dictate" })).toBeVisible();
  const project = await state(c);
  const r1 = await partMid(page, project, "R1"), c1 = await partMid(page, project, "C1");
  const loop = (p: typeof r1) => {
    const r = Math.max(Math.abs(p.corner.x - p.mid.x), Math.abs(p.corner.y - p.mid.y)) * 1.6 + 8;
    return Array.from({ length: 31 }, (_, i) => ({ x: p.mid.x + r * Math.cos((i / 30) * 2.1 * Math.PI), y: p.mid.y + r * 0.8 * Math.sin((i / 30) * 2.1 * Math.PI) }));
  };
  const draw = async (pts: { x: number; y: number }[]) => {
    await page.mouse.move(pts[0]!.x, pts[0]!.y);
    await page.mouse.down();
    for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y);
    await page.mouse.up();
  };
  // "this is wrong … and that too": R1 circled at the start, C1 about 3 s later.
  spoken = {
    text: "this is wrong and that too",
    words: [
      { word: "this", start: 0, end: 0.5 }, { word: "is", start: 0.6, end: 0.7 }, { word: "wrong", start: 0.7, end: 1.1 },
      { word: "and", start: 1.9, end: 2.1 }, { word: "that", start: 3.2, end: 3.6 }, { word: "too", start: 4.4, end: 4.6 },
    ],
  };
  await page.getByRole("button", { name: "Draw", exact: true }).first().click();
  await expect(page.getByRole("toolbar", { name: "Ink" })).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.down("Space");
  await expect(page.getByRole("button", { name: "Dictate" })).toHaveAttribute("aria-pressed", "true").catch(async (e: Error) => {
    // Lost talk keys (batch 31 to 38, fixed in batch 38 fixE2E: useTalkKey re-bound on every render): if it ever comes back, say what happened.
    const trace = await page.evaluate(() => (window as unknown as { talkTrace?: string[] }).talkTrace ?? []);
    const chat = (await page.locator(".msg-info, .msg-error").allTextContents()).slice(-3);
    const focus = await page.evaluate(() => `${document.activeElement?.tagName ?? "-"}.${document.activeElement?.className ?? ""}`);
    throw new Error(`${e.message}\nTalk trace: ${JSON.stringify(trace)}\nChat's last notes: ${JSON.stringify(chat)}\nFocus: ${focus}`);
  });
  await draw(loop(r1));
  await page.waitForTimeout(2800);
  await draw(loop(c1));
  await page.waitForTimeout(1200);
  await page.keyboard.up("Space");
}

/** R1's chip comes with "this", before "and"; C1's after "and" (where exactly depends on how fast the test's mouse drew). */
function chipsPlaced(t: string) {
  expect(t).toMatch(/this ⟨circled R1[^⟩]*⟩ is wrong and /);
  expect(t.indexOf("⟨circled C1")).toBeGreaterThan(t.indexOf(" and "));
  expect(t.match(/⟨/g)).toHaveLength(2);
}

const voiceOn = async (c: SessionClient) => {
  const v = await c.call("voice.configure", { settings: { engine: "cloud", cloud: { provider: "openai-compatible", baseUrl: base, model: "whisper-1" } } });
  if (v.route.host) await c.call("cloud.consent", { what: "voice", host: v.route.host });
};

test("talking while drawing: releasing the talk key sends the words with chips where they were said, and the picture, at once (D0356)", async ({ page }) => {
  const { c } = await setup(page, async (c) => {
    await voiceOn(c);
    await c.call("prefs.set", { prefs: { talkSend: "auto" } });
  });
  answer = (last) => (last.includes("circled R1") && last.includes("circled C1") ? "Both seen." : "missing");
  const sentBefore = seen.length;
  await talkAndDraw(page, c);

  // No click: one message with the words, the chips and the picture; the agent answers.
  const mine = page.locator(".msg-user").last();
  await expect(mine).toContainText("🎤 this ⟨circled R1", { timeout: 15_000 });
  // The picture, folded to one row (D0375): ▸ shows it (the chips go as references too, words only).
  await expect(mine.locator("details.chat-ink-fold")).toHaveCount(1);
  await expect(mine.locator("img")).toHaveCount(0);
  await mine.locator("details.chat-ink-fold summary").evaluate((el) => (el as HTMLElement).click()); // Draw is still on (its surface covers the chat)
  await expect(mine.locator("details.chat-ink-fold img")).toHaveCount(1);
  await expect(page.locator(".msg-ai").last()).toHaveText("Both seen.", { timeout: 15_000 });
  expect(heardForm).toContain("verbose_json");
  expect(heardForm).toContain("timestamp_granularities[]");
  expect(seen.length).toBeGreaterThan(sentBefore);
  const msg = seen.at(-1)!.messages.findLast((m) => m.role === "user")!;
  // The message as sent (its first line; the model also gets each chip's reference and the picture's words after it).
  chipsPlaced((await mine.locator(".said-words").evaluate((el) => [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)?.textContent ?? "")).replace(/^🎤 /, ""));
  expect(textOf(msg)).toContain("circled R1");
  // The picture of the ink went with it, and what the chips stand for (D0165).
  expect(typeof msg.content !== "string" && (msg.content ?? []).some((p) => p.type === "image_url" || p.type === "image")).toBe(true);
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(EMPTY);
  await expect(page.locator(".chat-attach figure")).toHaveCount(0);
  c.close();
});

test("talking while drawing with auto-send off: the words with chips go into the input and the picture waits, to read first", async ({ page }) => {
  const { c } = await setup(page, async (c) => {
    await voiceOn(c);
    await c.call("prefs.set", { prefs: { talkSend: "review" } });
  });
  try {
    await talkAndDraw(page, c);
    const input = page.getByRole("textbox", { name: "Message" });
    await expect(input).toHaveValue(/⟨circled C1[^⟩]*⟩/, { timeout: 15_000 });
    chipsPlaced(await input.inputValue());
    await expect(page.getByLabel("References in your next message").locator(".chip")).toHaveCount(2);
    await expect(page.locator(".chat-attach figure")).toHaveCount(1);

    // Sent with Enter: the chips' words and the picture.
    answer = (last) => (last.includes("circled R1") && last.includes("circled C1") ? "Both seen." : "missing");
    await expect(input).toBeFocused();
    await input.press("Enter");
    await expect(page.locator(".msg-ai").last()).toHaveText("Both seen.");
    const msg = seen.at(-1)!.messages.findLast((m) => m.role === "user")!;
    expect(typeof msg.content !== "string" && (msg.content ?? []).some((p) => p.type === "image_url" || p.type === "image")).toBe(true);
  } finally {
    await c.call("prefs.set", { prefs: { talkSend: "auto" } });
    c.close();
  }
});

// Q0530 (Ben, 2026-12-31: "allow mic on PC and phone to see taps, drags, etc in addition to drawing").
const message = (page: Page) => page.getByRole("textbox", { name: "Message", includeHidden: true });
const reviewed = async (c: SessionClient) => void (await c.call("prefs.set", { prefs: { talkSend: "review" } }));

test("talking without Draw: what is clicked and circled with the mouse alone stands among the words, and the design stays as it was; a drag says what went where", async ({ page }) => {
  const { c } = await setup(page, reviewed);
  try {
    const before = JSON.stringify((await state(c)).sheets);
    const r1 = (await partMid(page, await state(c), "R1")).mid, c1 = await partMid(page, await state(c), "C1");
    const now = await startTalk(page);
    const a = await now();
    await page.mouse.click(r1.x, r1.y);
    const b = await now();
    await page.waitForTimeout(1200);
    const d = await now();
    for (const p of ring(c1.mid, Math.max(Math.abs(c1.corner.x - c1.mid.x), Math.abs(c1.corner.y - c1.mid.y)) * 1.3 + 12)) await page.mouse.move(p.x, p.y);
    await expect(page.locator(".talk-loop")).toHaveCount(1);
    if (process.env.ZHINU_SHOTS) await page.screenshot({ path: `${process.env.ZHINU_SHOTS}/point-circle.png` });
    const e = await now();
    // The chat and its box say nothing of themselves.
    await message(page).click();
    await release(page, [{ word: "is", start: 0, end: 0.001 }, { word: "this", start: a, end: b }, { word: "right", start: b + 0.1, end: b + 0.15 }, { word: "for", start: d - 0.02, end: d - 0.01 }, { word: "that", start: d, end: e }, { word: "one", start: e + 2, end: e + 2.1 }]);
    await expect(message(page)).toHaveValue(/is this ⟨clicked R1[^⟩]*⟩ right for that ⟨circled [^⟩]*C1[^⟩]*⟩ one/);
    expect((await message(page).inputValue()).match(/⟨/g)).toHaveLength(2);
    expect(JSON.stringify((await state(c)).sheets)).toBe(before);

    // Words alone, and a command after a stray click, go as ever.
    await message(page).fill("");
    await startTalk(page);
    await page.mouse.click(r1.x, r1.y);
    await release(page, [{ word: "zoom", start: 0, end: 0.2 }, { word: "to", start: 0.2, end: 0.3 }, { word: "fit", start: 0.3, end: 0.4 }]);
    await expect(page.locator(".msg-info").last()).toContainText("“zoom to fit” →");

    // A circle over the chat's edge takes nothing that is written there.
    const chat = (await page.locator(".chat").filter({ visible: true }).boundingBox())!;
    await startTalk(page);
    for (const p of ring({ x: chat.x - 12, y: chat.y + chat.height / 2 }, Math.min(260, chat.height / 2 - 20))) await page.mouse.move(p.x, p.y);
    const sent = await page.locator(".msg-user").count();
    await release(page, [{ word: "here", start: 0, end: 5 }]);
    await expect.poll(async () => (await message(page).inputValue()) || ((await page.locator(".msg-user").count()) > sent && (await page.locator(".msg-user").last().innerText()))).toMatch(/here/);
    expect(`${await message(page).inputValue()} ${await page.locator(".msg-user").last().innerText()}`).not.toMatch(/Welcome|Forgot a key|zoom to fit/);
    await message(page).fill("");

    // A box round both: what it chose.
    await page.waitForTimeout(500);
    await page.keyboard.press("Escape");
    const [ra, ca] = [await partMid(page, await state(c), "R1"), await partMid(page, await state(c), "C1")];
    const lo = { x: Math.min(ra.mid.x, ca.mid.x) - 70, y: Math.min(ra.mid.y, ca.mid.y) - 70 }, hi = { x: Math.max(ra.mid.x, ca.mid.x) + 70, y: Math.max(ra.mid.y, ca.mid.y) + 70 };
    await startTalk(page);
    await page.mouse.move(lo.x, lo.y);
    await page.mouse.down();
    await page.mouse.move(hi.x, hi.y, { steps: 6 });
    await page.mouse.up();
    await release(page, [{ word: "these", start: 0, end: 5 }]);
    await expect(message(page)).toHaveValue(/these ⟨selected (?=[^⟩]*R1)(?=[^⟩]*C1)[^⟩]*⟩/);
    await message(page).fill("");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Escape");

    // A part dragged moves as ever, and is said.
    const from = (await partMid(page, await state(c), "R1")).mid;
    await startTalk(page);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y - 90, { steps: 8 });
    await page.mouse.up();
    await release(page, [{ word: "there", start: 0, end: 5 }]);
    await expect(message(page)).toHaveValue(/there ⟨dragged R1[^⟩]*⟩/);
  } finally {
    await c.call("prefs.set", { prefs: { talkSend: "auto" } });
    c.close();
  }
});

test("talking on a phone: a tap and a circle with a finger stand among the words", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })).newPage();
  const { c } = await setup(page, reviewed);
  try {
    await page.waitForTimeout(800);
    const r1 = await partMid(page, await state(c), "R1"), c1 = (await partMid(page, await state(c), "C1")).mid;
    const now = await startTalk(page);
    await page.touchscreen.tap(c1.x, c1.y);
    const a = await now();
    await page.waitForTimeout(1200);
    const b = await now();
    await fingerAlong(page, ring(r1.mid, Math.max(Math.abs(r1.corner.x - r1.mid.x), Math.abs(r1.corner.y - r1.mid.y)) * 1.3 + 12));
    await expect(page.locator(".talk-loop")).toHaveCount(1);
    if (process.env.ZHINU_SHOTS) await page.screenshot({ path: `${process.env.ZHINU_SHOTS}/point-phone.png` });
    const e = await now();
    await release(page, [{ word: "this", start: 0, end: a }, { word: "and", start: a + 0.2, end: a + 0.3 }, { word: "that", start: b, end: e }]);
    await expect(message(page).first()).toHaveValue(/this ⟨tapped [^⟩]*C1[^⟩]*⟩ and that ⟨circled [^⟩]*R1[^⟩]*⟩/);
  } finally {
    await c.call("prefs.set", { prefs: { talkSend: "auto" } });
    c.close();
    await page.context().close();
  }
});
