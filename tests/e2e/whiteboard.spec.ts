/**
 * Whiteboards and drawing anywhere (D0142) in a real browser:
 * - in the chat, "circle line 2 of sims/tran-5ms.cir" opens the file at line 2 and the agent circles
 *   it (a scripted OpenAI-compatible stand-in plays the model: no real AI);
 * - two whiteboards, named and renamed; on one, plain drawings are given their meaning by right-click
 *   (D0173: Make block…, Board outline, Board region for…, Link to…; Text note and Insert photo… on empty
 *   space); its selected blocks connect and expand into the schematic (also the block checks that were
 *   in blocks.spec.ts, D0174); its selected region places the board; The board's whiteboard is on the tab's menu.
 * Screenshots go to ZHINU_E2E_SHOTS when set (the overnight report's pictures).
 */
import { ask } from "./ask.ts";
import { byCell, cellIdRe } from "./cell-id.ts";
import { createServer, type Server } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { openWhiteboards } from "./open-window.ts";
import { addonsOn } from "./features.ts";
import { type Actor, agentStrokes, connectSession, inkAnchor, type InkSpace, type Project, type SessionClient } from "@zhinu/core";
import { removeNewChats } from "./chat-clean.ts";

// This spec sends to a model: its chats go after each test, so the next spec on the worker opens no leftover chat (s3).
removeNewChats();

const PORT = Number(process.env["ZHINU_E2E_PORT"] ?? 5190);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-agent", model: "e2e-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const state = async (c: SessionClient): Promise<Project> => (await c.call("state.get", {}))!.project;
const SHOTS = process.env["ZHINU_E2E_SHOTS"];
const shot = async (page: Page, name: string) => SHOTS && (await page.screenshot({ path: `${SHOTS}/${name}.png` }));

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const watcher = await connectSession(RPC, ben, WebSocket as never);
  await expect.poll(async () => (await watcher.call("state.get", {}))?.designId, { timeout: 15_000 }).toMatch(cellIdRe(design));
  watcher.close();
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
}

/** A fresh copy of a fixture, so what earlier specs did to the shared fixture (they run in one server) can't change this one (as in proposals.spec.ts). */
let n = 0;
async function copyOf(fixture: string): Promise<string> {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: fixture });
  // Without the proposals earlier specs left in the fixture (the copy would carry them along).
  const project = { ...(await state(c)), proposals: {} };
  const { designId } = await c.call("cell.importProject", { name: `whiteboard-${Date.now().toString(36)}-${n++}`, project, ref: "whiteboard e2e" });
  c.close();
  return designId;
}

/**
 * A stand-in for an OpenAI-compatible model server that answers by script: to "circle line N of F"
 * it calls `sketch` once (an ellipse round line N of F), then says what it did.
 */
function scriptedModel(): Promise<{ url: string; server: Server; asked: string[] }> {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    if (req.url?.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "scripted" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { messages } = JSON.parse(body) as { messages: { role: string; content: string | null }[] };
      const last = messages.at(-1)!;
      const user = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
      asked.push(user);
      const m = user.match(/circle line (\d+) of (\S+)/i);
      const message =
        last.role === "user" && m // sketch isn't among the tools a request carries: loaded first (Q0091)
          ? { role: "assistant", content: null, tool_calls: [{ id: "call-0", type: "function", function: { name: "find_tools", arguments: '{"names":["sketch"]}' } }] }
          : m && last.role === "tool" && /^(Already l|L)oaded: /.test(String(last.content))
          ? { role: "assistant", content: null, tool_calls: [{ id: "call-1", type: "function", function: { name: "sketch", arguments: JSON.stringify({ place: "file", file: m[2], shapes: [{ kind: "ellipse", lines: [Number(m[1]), Number(m[1])] }], title: `line ${m[1]}` }) } }] }
          : { role: "assistant", content: last.role === "tool" ? `Circled it: ${String(last.content).split("\n")[0]}` : "I only know how to circle lines." };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message, finish_reason: "stop" }] }));
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, server, asked })));
}

test('in the chat, "circle line 2 of sims/tran-5ms.cir" opens the file there and the agent circles the line', async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const c = await connectSession(RPC, ben, WebSocket as never);
  const model = await scriptedModel();
  try {
    await c.call("prefs.set", { prefs: { agentInk: { hidden: false, playback: "instant" } } });
    await c.call("dispatch", { commands: [{ type: "overlay.clear", args: { kind: "ink" } }] as never });
    const text = ["* tran 5 ms, supply and temperature", ".include ../circuit.cir", ".param vsup=12", ".tran 1u 5m", ".end"].join("\n");
    await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tran-5ms", text } } as never });
    // The design is saved a moment later; the agent reads the file from the design's folder.
    await expect.poll(() => c.call("files.read", { root: "design", path: "sims/tran-5ms.cir" }).then((r) => r.text, () => ""), { timeout: 15_000 }).toContain(".include");
    await c.call("chat.configure", { config: { provider: "openai-compatible", model: "scripted", baseUrl: model.url } });
    // The open page hears of the new AI a moment later; until then an @ calls nobody.
    await expect(page.locator(".chat-model").first()).not.toHaveText(/^(…|Choose an AI)$/);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(ask("circle line 2 of sims/tran-5ms.cir"));
    await box.press("Enter");
    // The file opens at that line, highlighted, with the agent's ellipse round it.
    const mark = page.locator(".cm-line.code-mark");
    await expect(mark).toHaveCount(1, { timeout: 20_000 });
    await expect(mark).toContainText(".include ../circuit.cir");
    await expect.poll(async () => Object.values((await state(c)).overlays).filter((o) => o.ink?.space.type === "file").map((o) => o.anchor), { timeout: 10_000 }).toEqual([expect.objectContaining({ type: "file", line: 2 })]);
    await expect(page.locator(".msg-ai").last()).toContainText("Circled it");
    // Scrolling the file keeps the ink on the line: the ink is drawn where line 2 is.
    await page.waitForTimeout(500);
    await shot(page, "agent-circles-line-2-of-cir");
  } finally {
    await c.call("chat.reset", {}).catch(() => undefined);
    model.server.close();
    c.close();
  }
});

test("two whiteboards, named and renamed; one holds blocks, a board, a sticky, a link and a picture; expand and place read the selection", async ({ page }) => {
  // Its own copy: app.spec's review test leaves an accepted proposal in the shared fixture, and this test counts proposals.
  const design = await copyOf("fixture/rc_filter");
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: design });
  for (const k of Object.values((await state(c)).sketches)) await c.call("dispatch", { commands: [{ type: "sketch.remove", args: { sketch: k.id } }] as never });
  await open(page, design);
  await openWhiteboards(page);
  const panel = page.locator(".whiteboard-panel");
  await expect(panel).toBeVisible();
  // The first whiteboard is made by Add a view… › Whiteboard (Q0031; was made on opening, D0161); renamed by clicking its name, then a second one.
  await expect(panel.getByRole("button", { name: "Whiteboard 1: rename" })).toBeVisible();
  await panel.getByRole("button", { name: "Whiteboard 1: rename" }).click();
  const name = panel.getByLabel("Whiteboard name");
  await name.fill("Power ideas");
  await name.press("Enter");
  await panel.getByRole("button", { name: "＋ Whiteboard" }).click();
  await panel.getByLabel("Whiteboard name").fill("Front panel");
  await panel.getByLabel("Whiteboard name").press("Enter");
  await expect.poll(async () => Object.values((await state(c)).sketches).map((k) => k.name).sort()).toEqual(["Front panel", "Power ideas"]);
  await panel.getByRole("button", { name: "Power ideas", exact: true }).click();
  await panel.getByRole("button", { name: "Power ideas: rename" }).click();
  await panel.getByLabel("Whiteboard name").fill("Supply ideas");
  await panel.getByLabel("Whiteboard name").press("Enter");
  await expect(panel.getByRole("button", { name: "Supply ideas", exact: true })).toHaveAttribute("aria-pressed", "true");

  // Room to draw: the whiteboard window maximised. Its Maximise hides in a window under 270 px (style.css): bounded,
  // so a hidden one can't wait out the test (batch 41 fx8, as in b31-p-plot).
  await page.locator(".dv-groupview", { has: panel }).getByRole("button", { name: "Maximise" }).click({ timeout: 5_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
  const area = panel.locator(".scratch-area");
  const r = (await area.boundingBox())!;
  /** A point at fractions of the whiteboard area (it is as wide as the dock leaves it). */
  const at = (fx: number, fy: number) => ({ x: r.x + fx * r.width, y: r.y + fy * r.height });
  const drag = async (a: { x: number; y: number }, b: { x: number; y: number }) => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    await page.mouse.move(b.x, b.y);
    await page.mouse.up();
  };
  // No tool buttons (D0173): only Select and Draw.
  await expect(panel.getByRole("group", { name: "Whiteboard tools" }).getByRole("button")).toHaveText(["Select", "✎ Draw"]);
  await expect(panel.getByRole("button", { name: "Picture…" })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Block", exact: true })).toHaveCount(0);
  // Plain drawings: five rectangles drawn with Draw (two blocks, an outline, a region in it, a link).
  await panel.getByRole("button", { name: "✎ Draw" }).click();
  const tools = page.getByRole("toolbar", { name: "Ink" });
  await tools.locator('[aria-haspopup="menu"]').click();
  await tools.getByRole("menuitemradio", { name: "Rectangle" }).click();
  const rects: [number, number, number, number][] = [[0.05, 0.08, 0.25, 0.22], [0.32, 0.08, 0.52, 0.22], [0.05, 0.36, 0.45, 0.8], [0.08, 0.42, 0.25, 0.62], [0.78, 0.06, 0.92, 0.14]];
  for (const [x0, y0, x1, y1] of rects) await drag(at(x0, y0), at(x1, y1));
  await expect.poll(async () => Object.values((await state(c)).overlays).filter((o) => o.ink?.space.type === "scratch").length).toBe(5);
  await tools.getByRole("button", { name: "Done" }).click();
  const menu = page.getByRole("menu", { name: "Whiteboard" });
  /** Right-click at fractions of the area, then pick a menu item. */
  const rightClick = async (fx: number, fy: number, choice: string) => {
    await page.mouse.click(at(fx, fy).x, at(fx, fy).y, { button: "right" });
    await menu.getByRole("menuitem", { name: choice, exact: true }).click();
  };
  // The drawn boxes become blocks, named in place.
  await rightClick(0.15, 0.15, "Make block…");
  await page.getByPlaceholder("What the block is").fill("RC low-pass");
  await page.keyboard.press("Enter");
  await rightClick(0.42, 0.15, "Make block…");
  await page.getByPlaceholder("What the block is").fill("buffer");
  await page.keyboard.press("Enter");
  // The big box is the board outline; the small one inside it a region for R1 (right-clicked inside it, D0094).
  await rightClick(0.05, 0.7, "Board outline");
  await rightClick(0.16, 0.55, "Board region for…");
  await page.getByPlaceholder("U3 or a block's id").fill("R1");
  await page.keyboard.press("Enter");
  // A link to R1, from the last box.
  await rightClick(0.85, 0.1, "Link to…");
  await page.getByPlaceholder("U3, VBUS or sims/x.cir:2").fill("R1");
  await page.keyboard.press("Enter");
  // The drawings became the shapes: no Draw ink left on the whiteboard.
  await expect.poll(async () => Object.values((await state(c)).overlays).filter((o) => o.ink?.space.type === "scratch").length).toBe(0);
  // Empty space: a text note.
  await rightClick(0.62, 0.08, "Text note");
  await page.getByLabel("Sticky note").fill("Could the buffer be an LDO instead? Ask Ben.");
  await page.keyboard.press("Control+Enter");
  // A picture (chosen as a file; pasting and dropping go the same way).
  // A small "scope capture" drawn in the page, as a screenshot someone would paste.
  const png = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 320;
      c.height = 200;
      const g = c.getContext("2d")!;
      g.fillStyle = "#101820";
      g.fillRect(0, 0, 320, 200);
      g.strokeStyle = "#2a3a48";
      for (let x = 0; x <= 320; x += 32) (g.beginPath(), g.moveTo(x, 0), g.lineTo(x, 200), g.stroke());
      for (let y = 0; y <= 200; y += 25) (g.beginPath(), g.moveTo(0, y), g.lineTo(320, y), g.stroke());
      g.strokeStyle = "#f5d742";
      g.lineWidth = 2;
      g.beginPath();
      for (let x = 0; x <= 320; x++) g.lineTo(x, 100 - 70 * (1 - Math.exp(-x / 50)) * Math.sign(Math.sin(x / 40)));
      g.stroke();
      g.fillStyle = "#ddd";
      g.font = "12px sans-serif";
      g.fillText("CH1 OUT  1 V/div  500 µs/div", 8, 192);
      return c.toDataURL("image/png").split(",")[1]!;
    }),
    "base64",
  );
  // Right-click → Insert photo… → Choose a file….
  await page.mouse.click(at(0.7, 0.4).x, at(0.7, 0.4).y, { button: "right" });
  await menu.getByRole("menuitem", { name: "Insert photo…" }).click();
  await expect(menu.getByRole("menuitem", { name: "Paste" })).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await menu.getByRole("menuitem", { name: "Choose a file…" }).click();
  await (await chooser).setFiles({ name: "scope.png", mimeType: "image/png", buffer: png });
  const kinds = async () => {
    const k = Object.values((await state(c)).sketches).find((x) => x.name === "Supply ideas")!;
    return k.shapes.map((s) => s.kind).sort();
  };
  await expect.poll(kinds, { timeout: 10_000 }).toEqual(["block", "block", "image", "outline", "ref", "region", "sticky"]);
  // An agent answers the sticky by drawing on the same whiteboard (its own colour, D0128).
  const bot = await connectSession(RPC, agent, WebSocket as never);
  await c.call("prefs.set", { prefs: { agentInk: { hidden: false, playback: "instant" } } });
  const wb = Object.values((await state(c)).sketches).find((x) => x.name === "Supply ideas")!;
  const blocks = wb.shapes.filter((x) => x.kind === "block");
  const buf = blocks.find((x) => x.label === "buffer")!;
  const space: InkSpace = { type: "scratch", page: wb.id, name: wb.name };
  const strokes = agentStrokes([
    { kind: "ellipse", at: { x: buf.box.x - 4, y: buf.box.y - 4 }, w: buf.box.w + 8, h: buf.box.h + 8 },
    { kind: "text", at: { x: buf.box.x, y: buf.box.y + buf.box.h + 6 }, text: "LDO: 0.4 V dropout, fine at 12 V in", size: 3 },
  ], { width: 0.35, textSize: 3, idPrefix: "wb" });
  await bot.call("dispatch", { commands: [{ type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(space, { points: strokes.flatMap((x) => x.points) }), lifetime: "persisted", group: "agent-sketch:e2e-wb", ink: { strokes, space } } }] as never });
  await expect.poll(async () => Object.values((await state(c)).overlays).filter((o) => o.ink?.space.type === "scratch").length).toBe(1);
  bot.close();
  await page.waitForTimeout(800);
  await shot(page, "mixed-whiteboard");

  // Select both blocks (Shift-drag a box round them): Connect, then Expand into schematic.
  await page.keyboard.down("Shift");
  await drag(at(0.02, 0.04), at(0.56, 0.3));
  await page.keyboard.up("Shift");
  await expect(panel.getByText("2 selected")).toBeVisible();
  await rightClick(0.15, 0.15, "Connect");
  await expect.poll(kinds).toContain("link");
  await expect(panel.getByText("2 selected")).toBeVisible();
  // Builds the selected blocks as a proposal by plain code (or, where KiCad's symbol libraries aren't installed, says so).
  await rightClick(0.42, 0.15, "Expand into schematic");
  await expect.poll(async () => Object.keys((await state(c)).proposals).length > 0 || /libraries/.test((await page.locator(".toast").textContent().catch(() => "")) ?? ""), { timeout: 20_000 }).toBe(true);
  // What blocks.spec.ts checked (D0174): the blocks are built as one proposal, by plain code on Ben's behalf.
  const props = Object.values((await state(c)).proposals);
  if (props.length) {
    expect(props).toHaveLength(1);
    expect(props[0]!.agent).toBe("zhinu-blocks:Ben");
  }

  // Select the region: Place from these.
  await page.mouse.click(at(0.9, 0.95).x, at(0.9, 0.95).y);
  await page.mouse.click(at(0.16, 0.55).x, at(0.16, 0.55).y);
  await rightClick(0.16, 0.55, "Place from these");
  // Placing is the Layout editor add-on's (layout.placement.plan, D0127): with it off (the core-only pass) nothing is placed.
  if (addonsOn("layout")) await expect.poll(async () => Object.keys((await state(c)).layout?.placements ?? {}).length, { timeout: 10_000 }).toBe(1);
  // The board's whiteboard: on the whiteboard tab's right-click menu.
  await panel.getByRole("button", { name: "Supply ideas", exact: true }).click({ button: "right" });
  await page.getByRole("menuitemcheckbox", { name: "The board's whiteboard" }).click();
  await expect.poll(async () => Object.values((await state(c)).sketches).find((x) => x.name === "Supply ideas")?.board).toBe(true);
  await expect(panel.getByRole("button", { name: "Supply ideas ▭", exact: true })).toBeVisible();
  // Stored by name in the cell's whiteboard view, <cell>/views/whiteboard/<name>.json (Qixi Q0031, batch 35 t8; was the
  // knowledge base's chat/whiteboards/, D0468), as the qixi-whiteboard v2 file; nothing in chat/whiteboards/.
  type Kept = { name?: string; format?: string; schemaVersion?: number };
  const kept = (name: string) => c.call("files.read", { root: "design", path: `../views/whiteboard/${name}.json` }).then((r) => JSON.parse(r.text) as Kept, (): Kept => ({}));
  await expect.poll(async () => [(await kept("Front panel")).name, (await kept("Supply ideas")).name], { timeout: 15_000 }).toEqual(["Front panel", "Supply ideas"]);
  expect(await kept("Supply ideas")).toMatchObject({ format: "qixi-whiteboard", schemaVersion: 2 });
  await expect(c.call("files.read", { root: "kb", path: "chat/whiteboards/Supply ideas.json" })).rejects.toThrow();
  expect((await c.call("files.list", {})).design?.files.some((f) => f.path.startsWith("whiteboards/"))).toBe(false);
  c.close();
});

/** A small picture as base64 PNG, drawn in the page (a "photo" someone would copy). */
const picture = (page: Page) =>
  page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 240;
    c.height = 160;
    const g = c.getContext("2d")!;
    g.fillStyle = "#2b4a2b";
    g.fillRect(0, 0, 240, 160);
    g.fillStyle = "#e8c547";
    g.fillRect(150, 20, 60, 40);
    g.fillStyle = "#fff";
    g.font = "14px sans-serif";
    g.fillText("F24", 165, 45);
    return c.toDataURL("image/png").split(",")[1]!;
  });
/** Put a PNG (base64) or some text on the system clipboard (needs clipboard-write). */
const copyImage = (page: Page, b64: string) =>
  page.evaluate(async (b) => {
    const bytes = Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
  }, b64);
const copyText = (page: Page, text: string) => page.evaluate((t) => navigator.clipboard.writeText(t), text);

// Rewritten in batch 35 t8 (Qixi Q0031): a whiteboard is a view of the cell, made only on purpose (was D0161's
// "opening Whiteboards with none makes Whiteboard 1"). On a fresh copy of rc_filter, so the shared fixture is untouched.
test("opening a cell makes no whiteboard; Add a view… › Whiteboard makes Whiteboard 1, a Whiteboard row; Ctrl+V puts a picture or a sticky on the whiteboard in front, Draw on or not", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const design = await copyOf("fixture/rc_filter");
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: design });
  for (const k of Object.values((await state(c)).sketches)) await c.call("dispatch", { commands: [{ type: "sketch.remove", args: { sketch: k.id } }] as never });
  await expect.poll(async () => Object.keys((await state(c)).sketches).length).toBe(0);
  await open(page, design);
  await page.locator('[data-files-tab="workspace"]').click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  await expect(tree.getByRole("treeitem", { name: /^Schematic/ }).first()).toBeVisible({ timeout: 20_000 });
  // Nothing made by opening the cell; no Whiteboard row, no whiteboard view.
  await page.waitForTimeout(800);
  expect(Object.keys((await state(c)).sketches)).toEqual([]);
  await expect(tree.getByRole("treeitem", { name: /^Whiteboard(,|$)/ })).toHaveCount(0);
  expect((await c.call("cell.items", {})).views ?? []).not.toContain("whiteboard");
  // Add a view… › Whiteboard: "Whiteboard 1", one edit by the person, its name clickable; the row appears.
  await openWhiteboards(page);
  const panel = page.locator(".whiteboard-panel");
  await expect(panel.getByRole("button", { name: "Whiteboard 1: rename" })).toBeVisible();
  await expect.poll(async () => Object.values((await state(c)).sketches).map((k) => k.name)).toEqual(["Whiteboard 1"]);
  await expect(tree.getByRole("treeitem", { name: /^Whiteboard(,|$)/ })).toHaveCount(1, { timeout: 15_000 });
  await expect.poll(async () => (await c.call("cell.items", {})).views ?? [], { timeout: 15_000 }).toContain("whiteboard");
  await shot(page, "whiteboard-row");
  await panel.getByRole("button", { name: "Whiteboard 1: rename" }).click();
  await panel.getByLabel("Whiteboard name").fill("F24 reading");
  await panel.getByLabel("Whiteboard name").press("Enter");
  await expect.poll(async () => Object.values((await state(c)).sketches).map((k) => k.name)).toEqual(["F24 reading"]);
  const pics = async () => (Object.values((await state(c)).sketches)[0]?.shapes ?? []).filter((s) => s.kind === "image").length;

  // Another window clicked last, then the whiteboard's title; Draw on; Ctrl+V: the picture is on the board and saved.
  await copyImage(page, await picture(page));
  await page.locator(".schematic canvas.viewer").first().click({ position: { x: 30, y: 30 } });
  await page.locator(".dv-groupview", { has: panel }).getByText("Whiteboard: F24 reading").first().click();
  await page.getByRole("button", { name: "Draw", exact: true }).click();
  await page.keyboard.press("Control+V");
  await expect.poll(pics, { timeout: 10_000 }).toBe(1);
  await shot(page, "pasted-picture-on-whiteboard");
  await page.getByRole("button", { name: "Done" }).click();

  // Another window in front: Ctrl+V doesn't go to the whiteboard.
  await page.locator(".schematic canvas.viewer").first().click({ position: { x: 30, y: 30 } });
  await page.keyboard.press("Control+V");
  await page.waitForTimeout(600);
  expect(await pics()).toBe(1);
  // Brought forward by its Workspace row (c1), no click in its canvas: Ctrl+V goes to it again.
  await openWhiteboards(page);
  await page.keyboard.press("Control+V");
  await expect.poll(pics, { timeout: 10_000 }).toBe(2);

  // Pasted text becomes a sticky note.
  await copyText(page, "F24 is 15 A, check the reader's build");
  await page.locator(".dv-groupview", { has: panel }).getByText("Whiteboard: F24 reading").first().click();
  await page.keyboard.press("Control+V");
  await expect.poll(async () => (Object.values((await state(c)).sketches)[0]?.shapes ?? []).flatMap((s) => (s.kind === "sticky" ? [s.text] : [])), { timeout: 10_000 }).toEqual(["F24 is 15 A, check the reader's build"]);
  // In a text field, a paste is typed there, not put on the whiteboard.
  await panel.getByRole("button", { name: "F24 reading: rename" }).click();
  await panel.getByLabel("Whiteboard name").fill("");
  await page.keyboard.press("Control+V");
  await expect(panel.getByLabel("Whiteboard name")).toHaveValue("F24 is 15 A, check the reader's build");
  await page.keyboard.press("Escape");
  expect((Object.values((await state(c)).sketches)[0]?.shapes ?? []).filter((s) => s.kind === "sticky").length).toBe(1);
  c.close();
});

// Rewritten in batch 35 t8 (Qixi Q0031): a viewer opening a cell with no whiteboard gets nothing made (was D0161's empty state).
test("someone who can't edit the cell opens it: no whiteboard made, no Whiteboard row", async ({ page }) => {
  const design = await copyOf("fixture/rc_filter");
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: design });
  for (const k of Object.values((await state(c)).sketches)) await c.call("dispatch", { commands: [{ type: "sketch.remove", args: { sketch: k.id } }] as never });
  await page.goto(`/?design=${encodeURIComponent(design)}&role=technician`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.locator('[data-files-tab="workspace"]').click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  await expect(tree.getByRole("treeitem", { name: /^Schematic/ }).first()).toBeVisible({ timeout: 20_000 });
  await expect(tree.getByRole("treeitem", { name: /^Whiteboard(,|$)/ })).toHaveCount(0);
  await page.waitForTimeout(800);
  expect(Object.keys((await state(c)).sketches)).toEqual([]);
  c.close();
});
