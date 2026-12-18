/**
 * Drive the Zhinü desktop app (Electron) with Playwright and draw on a web page
 * in the browser tile (D0146): the stroke is saved as `web` ink, follows the
 * page's scroll (while drawing and after), hides on another tab and comes back,
 * a target=_blank link opens a tab, and Show the chat attaches a capture.
 * Opens a real window on the current display. A throwaway workspace; a local
 * test page on 127.0.0.1:5341 (nothing leaves the computer).
 *
 *   node tests/e2e/desktop/draw-on-page.mjs [screenshot-dir]
 *
 * Needs the web app built (pnpm desktop or pnpm desktop:check builds it).
 */
import { _electron as electron } from "@playwright/test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "..");
const OUT = process.argv[2] ?? join(REPO, "tests/e2e/shots/browser-tile");
const PORT = 5341;
const PAGE = `http://127.0.0.1:${PORT}/`;
const log = (...a) => console.log("[draw]", ...a);

const server = createServer((req, res) => {
  const name = req.url === "/second.html" ? "second.html" : "index.html";
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(readFileSync(join(HERE, "page", name)));
}).listen(PORT, "127.0.0.1");

const WORKSPACE = mkdtempSync(join(tmpdir(), "zhinu-draw-ws-"));
const CONFIG = mkdtempSync(join(tmpdir(), "zhinu-draw-cfg-"));
const app = await electron.launch({
  executablePath: join(REPO, "apps/zhinu/desktop/node_modules/electron/dist/electron"),
  args: [join(REPO, "apps/zhinu/desktop")],
  env: { ...process.env, ZHINU_KB: WORKSPACE, ZHINU_CONFIG_DIR: CONFIG },
  timeout: 120_000,
});
const failures = [];
const check = (ok, what) => (ok ? log("ok  ", what) : (failures.push(what), log("FAIL", what)));
const win = await app.firstWindow();
try {
  await win.locator(".conn-live").waitFor({ timeout: 90_000 });
  await win.locator("canvas.viewer").first().waitFor({ timeout: 60_000 });
  await win.getByRole("button", { name: "Browser", exact: true }).click();
  const b = win.locator(".browser-panel");
  await b.getByLabel("Address").fill(PAGE);
  await b.getByLabel("Address").press("Enter");
  await win.waitForFunction(() => { const v = document.querySelector(".browser-page:not(.hidden) webview"); try { return v && !v.isLoading() && v.getTitle() === "LM317 test page"; } catch { return false; } }, null, { timeout: 60_000 });
  await win.locator(".dv-groupview", { has: b }).getByRole("button", { name: "Maximise" }).click().catch(() => log("(no maximise button)"));
  await win.waitForTimeout(800);
  const r = await win.locator(".browser-page:not(.hidden) webview").boundingBox();
  await win.screenshot({ path: `${OUT}/1-page.png` });

  // Draw a loop round "Absolute Maximum Ratings" (page px x 40–230, y 300–320).
  await win.getByRole("button", { name: "Draw", exact: true }).click();
  await win.getByRole("button", { name: "Pen", exact: true }).click();
  const cx = r.x + 140, cy = r.y + 310, rx = 125, ry = 24;
  await win.mouse.move(cx + rx, cy);
  await win.mouse.down();
  for (let i = 1; i <= 40; i++) await win.mouse.move(cx + rx * Math.cos((i / 40) * 2 * Math.PI), cy + ry * Math.sin((i / 40) * 2 * Math.PI));
  await win.mouse.up();
  await win.waitForTimeout(1200);
  await win.screenshot({ path: `${OUT}/2-drawn.png` });
  const hist = await rpc(win, "query.history", {});
  log("history:", hist.slice(-300));

  // Scroll with the wheel while drawing: the page scrolls and the ink goes up with it.
  const before = await inkTop(win, false);
  await win.mouse.move(r.x + 500, r.y + 400);
  await win.mouse.wheel(0, 200);
  await win.waitForTimeout(1500);
  const after = await inkTop(win, false);
  log("ink top before / after the wheel:", before, after);
  check(before !== undefined && after !== undefined && before - after > 150, "while drawing, the wheel scrolls the page and the ink moves with it");
  // (No screenshot here: a capture taken mid-scroll can show the page half repainted.)

  // Done, scroll back by the page itself: the ink (draw mode off) is back where it was drawn.
  await win.getByRole("button", { name: "Done", exact: true }).click();
  await win.mouse.move(r.x + 500, r.y + 400);
  await win.mouse.wheel(0, -200);
  await win.waitForTimeout(1500);
  const back = await inkTop(win, true);
  log("ink top after scrolling back, not drawing:", back);
  check(back !== undefined && Math.abs(back - before) < 20, "with Draw off, the ink follows the page's own scroll back");
  await win.screenshot({ path: `${OUT}/4-done-scrolled-back.png` });

  // Scrolled by the page with Draw off: the ink goes with the words (a clean picture of it).
  await win.mouse.wheel(0, 150);
  await win.waitForTimeout(1500);
  const down = await inkTop(win, true);
  check(down !== undefined && Math.abs(before - down - 150) < 20, "with Draw off, scrolling down moves the ink up by the same amount");
  await win.screenshot({ path: `${OUT}/4b-scrolled-draw-off.png` });
  await win.mouse.wheel(0, -150);
  await win.waitForTimeout(1500);

  // A target=_blank link: a second tab; the ink isn't on that page; back on the first tab it is.
  await win.mouse.click(r.x + 120, r.y + 128);
  const two = await win.waitForFunction(() => document.querySelector(".browser-panel")?.getAttribute("data-tabs") === "2", null, { timeout: 20_000 }).then(() => true, () => false);
  check(two, "a link that opens a window opens a second tab");
  await win.waitForTimeout(1500);
  check((await inkTop(win, true)) === undefined, "the ink is hidden on the other tab's page");
  await win.screenshot({ path: `${OUT}/5-second-tab.png` });
  await win.locator(".browser-tab-name").first().click();
  await win.waitForTimeout(1500);
  const again = await inkTop(win, true);
  check(again !== undefined && Math.abs(again - before) < 20, "back on the first tab, the ink is back on its page");

  // Show the chat: a capture of the page with the ink, the words under it and the address.
  await win.getByRole("button", { name: "Draw", exact: true }).click();
  await win.getByRole("button", { name: "Show the chat" }).click();
  await win.waitForTimeout(3000);
  const chat = await win.evaluate(() => ({
    imgs: [...document.querySelectorAll("img")].filter((i) => i.src.startsWith("data:image/png") || i.src.startsWith("blob:")).map((i) => ({ w: i.naturalWidth, h: i.naturalHeight })),
    text: [...document.querySelectorAll(".chat-attach figure")].map((f) => f.getAttribute("title")).join(" | "),
  }));
  log("chat attachments:", JSON.stringify(chat.imgs), chat.text || "(no description text found)");
  check(chat.imgs.some((i) => i.w > 200), "the chat got a picture of the page");
  check(chat.text.includes(`On the web page "LM317 test page" (${PAGE}): circled "Absolute Maximum Ratings"`), "its words: the page by title and address, and the words circled");
  await win.getByRole("button", { name: "Done", exact: true }).click().catch(() => {});
  await win.screenshot({ path: `${OUT}/6-chat.png` });
} catch (e) {
  failures.push(String(e));
  log("ERROR", e);
  await win.screenshot({ path: `${OUT}/error.png` }).catch(() => {});
}
await app.close();
server.close();
// Saved with the design (D0146): the workspace's overlays have ink on the page, by address.
const saved = files(WORKSPACE).filter((f) => f.endsWith("overlays.json")).map((f) => readFileSync(f, "utf8")).join("\n");
check(/"type": ?"web"/.test(saved) && /"webPage"/.test(saved) && saved.includes(PAGE), "the ink is saved with the design as web ink (address, webPage anchor)");
log(failures.length ? `FAILED: ${failures.join("; ")}` : "ALL OK");
// Temp folders go (docs/later.md N), unless ZHINU_KEEP_TMP=1 and something failed.
if (failures.length && process.env.ZHINU_KEEP_TMP === "1") log("kept", WORKSPACE, CONFIG);
else for (const d of [WORKSPACE, CONFIG]) rmSync(d, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

/** One call to the app's own session server, as a throwaway connection. */
async function rpc(win, method, params) {
  return await win.evaluate(async ([method, params]) => {
    const ws = new WebSocket(`ws://${location.host}/rpc`);
    return await new Promise((res) => {
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "hello", params: { protocol: "zhinu/v1", actor: { kind: "human", id: "probe" } } }));
      ws.onmessage = (m) => {
        const d = JSON.parse(m.data);
        if (d.id === 1) ws.send(JSON.stringify({ id: 2, method, params }));
        if (d.id === 2) (res(JSON.stringify(d.result ?? d.error)), ws.close());
      };
      setTimeout(() => res("timeout"), 10_000);
    });
  }, [method, params]);
}

/** The top of the ink on screen, in CSS px: on the drawing surface, or (Draw off) the see-through canvas. */
async function inkTop(win, passive) {
  return await win.evaluate((passive) => {
    const c = document.querySelector(passive ? ".uink-passive" : ".uink canvas:not(.uink-passive)");
    if (!c || !c.width) return undefined;
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    const k = c.width / c.getBoundingClientRect().width;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x += 2) if (d[(y * c.width + x) * 4 + 3] > 100) return y / k;
    return undefined;
  }, passive);
}
