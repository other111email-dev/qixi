/**
 * A Qixi that is restarted under open pages (batch 46 item 15, D0534, Q0059), as an update and every nightly backup do:
 * the pages come back by themselves, and what was typed and not saved is still there. Its own Qixi with sign-in on
 * (port QIXI_E2E_PORT + 1) over a throwaway knowledge base; the settings folder stays over the restarts.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, RULES_VERSION } from "@zhinu/core";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1;
const BASE = `http://localhost:${PORT}`;
const REPO = join(import.meta.dirname, "../../..");
const CELL = "knob-dimmer", FILE = "projects/knob-dimmer/knob-dimmer/views/code/knob-dimmer/knob-dimmer.ino";
let server: ChildProcess | undefined, tmp = "", kb = "";

/**
 * Starts it, and waits until it answers. `first`: nobody can sign in yet, so it prints the owner's link, a moment after
 * the line with its address (run 51791561448 took that line for the link's); its code is the answer.
 */
async function start(first = false): Promise<string> {
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: REPO, env: { ...process.env, ZHINU_KB: kb, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1" }, stdio: ["ignore", "pipe", "inherit"] });
  let said = "", ended = false;
  server.stdout!.on("data", (d) => (said += d));
  server.on("exit", () => (ended = true));
  await expect.poll(async () => ended || (await fetch(`${BASE}/api/whoami`).then(() => true, () => false)), { timeout: 90_000 }).toBe(true);
  if (ended) throw new Error(`the server ended: ${said}`);
  if (!first) return "";
  const link = /\/sign-in#([\w-]{43})\s/;
  await expect.poll(() => said, { timeout: 60_000 }).toMatch(link);
  return link.exec(said)![1]!;
}
test.beforeAll(() => {
  tmp = e2eTmp("reconnect-");
  kb = join(tmp, "Qixi Designs");
  mkdirSync(kb);
});
test.afterAll(() => endServer(server));

/** Vite's dev pages would load themselves again when their server is back, which built pages (QIXI_PAGES=built) don't. */
const noVite = () => {
  const Real = window.WebSocket;
  window.WebSocket = class extends Real {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(String(protocols).startsWith("vite-") ? "ws://127.0.0.1:9/" : url, protocols);
    }
  };
};

test("a name that was typed and saved holds no page back; a half-written one does, and the open room says so with its button", async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(20_000);
  const code = await start(true);
  await page.context().addInitScript(noVite);
  await page.goto(`${BASE}/sign-in#${code}`);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const rpc = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" } as Actor, class extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { cookie, origin: BASE } } as never);
    }
  } as never, 20_000);
  await rpc.call("safety.rules", { version: RULES_VERSION });
  await rpc.call("rooms.write", { room: "general", text: "Written before the restart" });
  const { id } = await rpc.call("rooms.start", { title: "A thread" });
  await rpc.call("rooms.write", { room: id, text: "Its first message" });
  rpc.close();
  await page.reload();

  const chats = page.getByRole("complementary", { name: "Chats" }), title = chats.getByLabel("Thread title"), room = page.getByTestId("room"), says = page.getByTestId("connection-note");
  const list = async () => {
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
    if (!(await chats.isVisible())) await page.locator(".chat-chats-button").first().click();
    await chats.getByRole("button", { name: /^Shared/ }).click();
  };
  const rename = async (from: string) => {
    await list();
    await chats.locator(".chat-chats-row", { hasText: from }).hover();
    await chats.getByRole("button", { name: `More for ${from}` }).click();
    await chats.getByRole("menuitem", { name: "Rename" }).click();
  };
  const mark = () => page.evaluate(() => void ((window as { before?: boolean }).before = true));
  const before = () => page.evaluate(() => (window as { before?: boolean }).before ?? false).catch(() => true);

  // Typed and saved: its field is gone. Ben's page stayed for it, 2026-12-31.
  await rename("A thread");
  await title.fill("Saved name");
  await chats.getByRole("button", { name: "Save", exact: true }).click();
  await expect(chats.getByText("Saved name", { exact: true })).toBeVisible();
  await mark();
  await endServer(server);
  await start();
  await expect.poll(before, { timeout: 60_000 }).toBe(false);

  // Half written: the page stays with it, and the room says what to do.
  await list();
  await chats.getByRole("button", { name: /^General/ }).first().click();
  await expect(room.getByText("Written before the restart")).toBeVisible();
  await rename("Saved name");
  await title.fill("Half a na");
  await mark();
  await endServer(server);
  await start();
  const line = page.getByTestId("room-lost");
  await expect(line).toContainText("Qixi is back. Something was typed on this page", { timeout: 60_000 });
  await expect(line).toContainText("Thread title");
  await expect(line.getByRole("button", { name: "Reload" })).toBeInViewport({ ratio: 1 });
  await expect(says).toContainText("Qixi is back.");
  await page.waitForTimeout(3_000);
  await expect(title).toHaveValue("Half a na");
  expect(await before()).toBe(true);
  // Given up: nothing holds the page any more, and it goes by itself.
  await title.press("Escape");
  await expect.poll(before, { timeout: 30_000 }).toBe(false);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await endServer(server);
  rmSync(join(tmp, "config"), { recursive: true, force: true }); // the next test signs in as the first owner of its own
});

test("pages come back after a restart, with what was typed; signed out, to the sign-in page", async ({ page }) => {
  test.setTimeout(300_000);
  const code = await start(true);
  await page.goto(`${BASE}/sign-in#${code}`);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { cookie, origin: BASE } } as never);
    }
  };
  const connect = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" } as Actor, Socket as never, 20_000);
  let rpc = await connect();
  await rpc.call("examples.add", { id: "knob-dimmer" });
  rpc.close();

  // Without its socket Vite never notices, and what is seen here is Qixi's own doing.
  await page.context().addInitScript(noVite);
  const asked: string[] = [];
  page.on("dialog", (d) => (asked.push(d.type()), void d.accept()));
  const niu = await page.context().newPage();
  await niu.goto(`${BASE}/niulang/`);
  await expect(niu.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await page.goto(`${BASE}/?design=${CELL}`);
  await expect(page.locator(`.app[data-design="${CELL}"]`)).toBeVisible({ timeout: 30_000 });
  const mark = (p: Page) => p.evaluate(() => void ((window as { before?: boolean }).before = true));
  const back = async (p: Page) => {
    await expect.poll(() => p.evaluate(() => (window as { before?: boolean }).before ?? false).catch(() => true), { timeout: 60_000 }).toBe(false);
    await expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  };

  // Nothing unsaved: both apps say what is going on, and are themselves again without a click.
  // The chat's box was typed in and is empty again, as after a message was sent: that holds no page back (on a phone it held
  // every one, Ben 2026-12-28).
  const chatBox = page.locator(".chat-input textarea").first();
  await chatBox.fill("a message");
  await chatBox.fill("");
  for (const p of [page, niu]) await mark(p);
  await endServer(server);
  for (const p of [page, niu]) await expect(p.getByText("Connection lost. Trying again…").first()).toBeVisible({ timeout: 15_000 });
  await start();
  for (const p of [page, niu]) await back(p);
  await expect(page.locator(`.app[data-design="${CELL}"]`)).toBeVisible({ timeout: 30_000 });
  await niu.close();

  // Something typed: still there, still unsaved, and it saves.
  const disk = () => readFileSync(join(kb, FILE), "utf8"), first = disk();
  const w = page.getByTestId("code-window"), text = w.locator(".cm-content"), state = w.getByTestId("save-state");
  const openCode = async () => {
    if (!(await w.isVisible())) await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-code", { detail: { line: 1, v: Date.now() } })));
    await expect(state).toBeVisible({ timeout: 30_000 });
  };
  const type = async (s: string) => {
    await text.locator(".cm-line").first().click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type(s);
    await expect(state).toHaveText("Not saved");
  };
  await openCode();
  await type("// typed before ");
  await mark(page);
  await endServer(server);
  await start();
  await back(page);
  await expect(page.getByText(/^Kept over the reload, not saved yet: knob-dimmer\.ino/)).toBeVisible();
  expect(disk()).toBe(first);
  await openCode();
  await expect(state).toHaveText("Not saved");
  await expect(text.locator(".cm-line").first()).toContainText("// typed before");
  await w.getByRole("button", { name: "Save", exact: true }).click();
  await expect(state).toHaveText("Saved");
  expect(disk()).toBe(`// typed before ${first}`);
  await expect(page.getByText(/^Kept over the reload/)).toHaveCount(0);

  // Something else loads the page again, before the page's own reload (F5).
  let away = true;
  await page.route("**/api/whoami", (r) => (away ? r.abort() : r.continue()));
  await type("// kept by any reload ");
  await mark(page);
  await endServer(server);
  await expect(page.getByText("Connection lost. Trying again…").first()).toBeVisible({ timeout: 15_000 });
  await start();
  away = false;
  await page.reload();
  await back(page);
  await expect(page.getByText(/^Kept over the reload, not saved yet: knob-dimmer\.ino/)).toBeVisible();
  await openCode();
  await expect(text.locator(".cm-line").first()).toContainText("// kept by any reload");
  await w.getByRole("button", { name: "Save", exact: true }).click();
  await expect(state).toHaveText("Saved");
  asked.length = 0; // that reload was a person's, so it asked

  // Half a message in the chat and half a sheet note, with program text beside them: the page stays with all three,
  // says that Qixi is back, and closing the tab still asks for the program.
  rpc = await connect();
  await rpc.call("cell.open", { id: CELL });
  const file = (await rpc.call("state.get", {}))!.project.rootFile, at = { x: 98, y: 85 }; // an empty place of this sheet
  await rpc.call("dispatch", { commands: { type: "note.add", args: { text: "A note to change", place: { page: file, at, style: { size: 2.54 } } } } as never });
  rpc.close();
  await type("// beside a message ");
  const message = page.locator(".chat-input textarea"), note = page.getByLabel("Edit sheet note"), says = page.getByTestId("connection-note");
  await message.fill("half a message");
  await page.getByRole("tab", { name: "Schematic", exact: true }).first().click();
  const canvas = page.locator("canvas.viewer").first();
  await expect(async () => {
    const box = (await canvas.boundingBox())!, v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
    await page.mouse.dblclick(box.x + (at.x + 3) * v.scale + v.ox, box.y + (at.y - 0.8) * v.scale + v.oy);
    await expect(note).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await note.fill("half a note");
  await mark(page);
  await endServer(server);
  await expect(says).toContainText("Connection lost. Trying again…", { timeout: 15_000 });
  await start();
  await expect(says).toContainText("Qixi is back. Something was typed on this page", { timeout: 60_000 });
  await expect(says.getByRole("button", { name: "Reload" })).toBeVisible();
  await message.click(); // a click elsewhere, as someone does who copies
  await page.waitForTimeout(3_000); // it doesn't go by itself a little later either
  await expect(message).toHaveValue("half a message");
  await expect(note).toHaveValue("half a note");
  expect(await page.evaluate(() => (window as { before?: boolean }).before)).toBe(true);
  expect(await page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })))).toBe(false);
  await says.getByRole("button", { name: "Reload" }).click();
  await back(page);
  await expect(message).toHaveValue("half a message"); // kept since batch 58 (chat-kept.ts); the note is what held the page
  await message.fill("");
  await openCode();
  await expect(text.locator(".cm-line").first()).toContainText("// beside a message");
  await w.getByRole("button", { name: "Save", exact: true }).click();
  await expect(state).toHaveText("Saved");

  // The file is another one when Qixi is back: neither is lost, the person chooses.
  await type("// mine ");
  await mark(page);
  await endServer(server);
  const theirs = `// theirs\n${first}`;
  writeFileSync(join(kb, FILE), theirs);
  await start();
  await back(page);
  await openCode();
  await expect(w.getByText("was changed while you were typing")).toBeVisible();
  await expect(text.locator(".cm-line").first()).toContainText("// mine");
  expect(disk()).toBe(theirs);
  await w.getByRole("button", { name: "Take theirs" }).click();
  await expect(state).toHaveText("Saved");

  // This device doesn't count as signed in any more.
  await endServer(server);
  await page.context().clearCookies();
  await start();
  await expect(page.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible({ timeout: 60_000 });
  // Every reload was the page's own: nobody was asked whether to leave.
  expect(asked).toEqual([]);
});
