/**
 * A Qixi that is restarted under open pages (batch 46 item 15, D0534, Q0059), as an update and every nightly backup do:
 * the pages come back by themselves, and what was typed and not saved is still there. Its own Qixi with sign-in on
 * (port QIXI_E2E_PORT + 1) over a throwaway knowledge base; the settings folder stays over the restarts.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1;
const BASE = `http://localhost:${PORT}`;
const REPO = join(import.meta.dirname, "../../..");
const CELL = "my/knob-dimmer", FILE = "projects/knob-dimmer/knob-dimmer/views/code/knob-dimmer/knob-dimmer.ino";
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
  const rpc = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" } as Actor, Socket as never, 20_000);
  await rpc.call("examples.add", { id: "knob-dimmer" });
  rpc.close();

  const built = (await page.request.get(`${BASE}/`)).headers()["x-qixi-pages"] === "built";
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

  // Something else loads the page again, before the page's own reload could keep anything (Vite's dev pages do, and F5).
  let away = true;
  await page.route("**/api/whoami", (r) => (away ? r.abort() : r.continue()));
  await type("// kept by any reload ");
  await mark(page);
  await endServer(server);
  await expect(page.getByText("Connection lost. Trying again…").first()).toBeVisible({ timeout: 15_000 });
  await start();
  away = false;
  await page.reload().catch(() => undefined); // Vite may do it at the same moment
  await back(page);
  await expect(page.getByText(/^Kept over the reload, not saved yet: knob-dimmer\.ino/)).toBeVisible();
  await openCode();
  await expect(text.locator(".cm-line").first()).toContainText("// kept by any reload");
  await w.getByRole("button", { name: "Save", exact: true }).click();
  await expect(state).toHaveText("Saved");
  asked.length = 0; // that reload was a person's, so it asked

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
  // Vite's dev pages (this spec's default) load themselves again too, and ask: only built pages can be held to it.
  if (built) expect(asked).toEqual([]);
});
