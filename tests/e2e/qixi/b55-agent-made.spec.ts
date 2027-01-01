/**
 * What somebody's own agent makes is seen by them (batch 55 item 7, Q0121): on a Qixi with sign-in, with nothing open in
 * the page, a program over /mcp makes cells. The page says so in one line and lists them; it opens nothing by itself.
 * Pictures with ZHINU_SHOTS=<folder>.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5407 npx playwright test -c qixi/playwright.config.ts --workers=1 b55-agent-made
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { byCell } from "../cell-id.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1, BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("agent-made-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1" }, stdio: ["ignore", "pipe", "inherit"] });
  link = await new Promise<string>((ok, no) => {
    let said = "";
    server!.stdout!.on("data", (d) => {
      said += d;
      const m = /\/sign-in#([\w-]{43})/.exec(said);
      if (m) ok(`${BASE}/sign-in#${m[1]}`);
    });
    server!.on("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
  });
});
test.afterAll(() => endServer(server));

/** A program's own MCP session over HTTP: the words of each tool's answer. */
async function program(key: string): Promise<(name: string, args?: object) => Promise<string>> {
  let session = "", id = 0;
  const post = async (method: string, params: object, note = false) => {
    const r = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}`, ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", method, params, ...(note ? {} : { id: ++id }) }) });
    session ||= r.headers.get("mcp-session-id") ?? "";
    const text = await r.text();
    return note ? undefined : (JSON.parse(text.startsWith("{") ? text : /^data: (.*)$/m.exec(text)![1]!) as { result: { content: { text?: string }[] } }).result;
  };
  await post("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "antigravity-client", version: "v1.0.0" } });
  await post("notifications/initialized", {}, true);
  return async (name, args = {}) => (await post("tools/call", { name, arguments: args }))!.content.map((c) => c.text ?? "").join("\n");
}
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(SHOTS, `${name}-${colorScheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
};

test("the page says what the person's agent made and lists it, and opens nothing by itself", async ({ page, context }) => {
  test.setTimeout(240_000);
  await page.goto(link);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } };
  const me = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000);
  const { key } = await me.call("ai.program.add", { name: "Antigravity" });
  me.close();
  const run = await program(key), app = page.locator(".app"), line = page.getByTestId("agent-made");
  const row = (name: string) => page.getByRole("tree", { name: "Workspace" }).getByText(name, { exact: true });

  // Nothing is open in the page, as on the first evening.
  await expect(app).toHaveAttribute("data-design", "");
  await run("say_model", { model: "Gemini Helium (High)" });
  expect(await run("create_cell", { name: "Night light", project: "First try" })).toContain("the person doesn't see it yet");
  await expect(line).toContainText("Your agent made Night light");
  await expect(row("Night light")).toBeVisible();
  await expect(app).toHaveAttribute("data-design", "");
  await shot(page, "1-made");
  await page.setViewportSize({ width: 390, height: 780 });
  await shot(page, "2-phone");
  await page.setViewportSize({ width: 1280, height: 720 });
  await run("create_cell", { name: "Door bell", project: "First try" });
  await expect(line).toContainText("Your agent made Door bell and 1 more");
  await line.getByRole("button", { name: "Show it" }).click();
  await expect(page.locator(`.app${byCell("data-design", "door-bell")}`)).toBeVisible({ timeout: 30_000 });
  await expect(line).toHaveCount(0);

  // While the person has that one open, a third doesn't take its place.
  await run("create_cell", { name: "Fan", project: "First try" });
  await expect(line).toContainText("Your agent made Fan");
  await expect(row("Fan")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", "door-bell")}`)).toBeVisible();
  await shot(page, "3-over-a-cell");
  // Put away in one page, it is gone in their other one.
  const other = await context.newPage();
  await other.goto(BASE);
  await expect(other.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await run("create_cell", { name: "Lamp", project: "First try" });
  await expect(line).toContainText("Lamp");
  await expect(other.getByTestId("agent-made")).toContainText("Lamp");
  await other.getByTestId("agent-made").getByRole("button", { name: "Put this away" }).click();
  await expect(other.getByTestId("agent-made")).toHaveCount(0);
  await expect(line).toHaveText(/^Your agent made Fan(?! and)/);
  await other.close();
  // Opened from the Workspace instead: the line has nothing left to say.
  await row("Fan").click();
  await expect(line).toHaveCount(0);

  // A part in 3D, which has no schematic (Ben, 2026-12-31: "see it now in 3d, but not in workspace even when search for it").
  const pad = (cell: string, cellTitle: string) => run("niulang_pad", { cell, cellTitle, title: "Cube", length: 40, rectangle: { width: 40, height: 40, holes: [{ center: [20, 20], diameter: 20 }] } });
  expect(await pad("cube-with-hole", "Cube with hole")).toContain("is in the person's Workspace list");
  await expect(line).toContainText("Your agent made Cube with hole");
  await expect(row("Cube with hole")).toBeVisible();
  await shot(page, "4-cube");
  await line.getByRole("button", { name: "Show it" }).click();
  await expect(line).toHaveCount(0);
  await expect(page.locator(".dv-tab, .phone-foot").filter({ hasText: /3D|Cube with hole/ }).first()).toBeVisible({ timeout: 30_000 });
  // One that isn't in the list is found by its name and joins it.
  const s = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000);
  const cells = (await s.call("prefs.get", {})).workspace!.cells!;
  await s.call("prefs.set", { prefs: { workspace: { cells: cells.filter((c) => c !== "cube-with-hole") } } });
  await expect(row("Cube with hole")).toHaveCount(0);
  await page.getByLabel("Find a cell", { exact: true }).fill("cube");
  await shot(page, "5-found");
  await page.getByRole("option", { name: /^Cube with hole/ }).click();
  await expect(row("Cube with hole")).toBeVisible();
  s.close();
});
