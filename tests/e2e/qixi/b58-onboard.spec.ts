/**
 * A person connects their own agent with one message, and it shows them round (batch 58, Q0127): the message copied from the chat, the
 * code in it exchanged as connect.md says, "Connected" once the agent called, and a ring round a button, also on a phone.
 * Pictures with ZHINU_SHOTS=<folder>.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5407 npx playwright test -c qixi/playwright.config.ts --workers=1 b58-onboard
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { addAi } from "../phone-menus.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1, BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("onboard-"), ws = join(tmp, "Qixi");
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

/** The agent's own session over HTTP: the words of each tool's answer. */
async function agent(key: string): Promise<(name: string, args?: object) => Promise<string>> {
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

test("one message connects a person's agent, and it points at buttons, on a phone too", async ({ page, context }) => {
  test.setTimeout(240_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await page.goto(link);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });

  const chat = page.locator(".chat").first(), own = page.getByRole("dialog", { name: "Add an AI" });
  await expect(chat.locator(".chat-model")).toBeVisible({ timeout: 60_000 });
  await addAi(page);
  await own.getByRole("button", { name: /^Gemini/ }).click();
  await own.getByRole("button", { name: /Antigravity/ }).click();
  await expect(own).toContainText("Only paste what you copied here yourself.");
  await expect(own.getByRole("group", { name: "Which agent" })).toBeHidden(); // behind "Set it up by hand"
  await own.getByRole("button", { name: "Copy the message" }).click();
  await expect(own.getByRole("status")).toContainText("Waiting for your agent…");
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "onboard-waiting.png") });
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toBe(await own.getByRole("textbox", { name: "The setup message" }).inputValue());
  expect(text).toContain("Start the Qixi tour");

  // What the agent does with it.
  const at = /http\S+\/connect\.md/.exec(text)![0], code = /([a-z0-9]{5}-){4}[a-z0-9]{5}/.exec(text)![0];
  const md = await (await fetch(at)).text(), exchange = /"(http[^"]+\/connect)"/.exec(md)![1]!;
  const r = await fetch(exchange, { method: "POST", body: new URLSearchParams({ code, name: "Antigravity" }) }), key = (await r.text()).split("\n")[0]!;
  expect(r.status).toBe(200);
  expect((await fetch(exchange, { method: "POST", body: new URLSearchParams({ code }) })).status).toBe(404);
  await expect(own.getByRole("status")).toContainText("Your agent is nearly there.", { timeout: 15_000 });
  const run = await agent(key);
  await run("list_cells");
  await expect(own.getByRole("status")).toHaveText("Antigravity is ready", { timeout: 15_000 });
  await expect(own).toContainText("It calls itself Antigravity.");
  await expect(own.getByRole("button", { name: "Not you? End it" })).toBeVisible();
  await expect(own.getByRole("button", { name: "End", exact: true })).toHaveCount(0); // one button for one connection
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "onboard-connected.png") });
  expect(await page.evaluate(() => document.documentElement.outerHTML)).not.toContain(key);
  await own.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("region", { name: "Your AIs" }).getByRole("listitem").filter({ hasText: "Antigravity" })).toContainText("Connected");
  expect(await run("qixi_tour")).toContain("Show your person round Qixi");

  // A ring round a button: it presses nothing, and goes with a click on the button.
  const ring = page.getByTestId("point-ring"), files = page.getByRole("button", { name: "Show files" });
  const around = async (b: typeof files) => {
    const [a, z] = [(await b.boundingBox())!, (await ring.boundingBox())!];
    expect(z.x).toBeLessThanOrEqual(a.x);
    expect(z.x + z.width).toBeGreaterThanOrEqual(a.x + a.width);
    expect(Math.abs(z.y + z.height / 2 - (a.y + a.height / 2))).toBeLessThan(2);
  };
  const pressed = await files.getAttribute("aria-pressed");
  expect(await run("highlight", { control: "Files", text: "Every design is here" })).toContain('Ringed "Show files" in the bar');
  await expect(ring).toHaveText(/^antigravity-client.*: Every design is here$/);
  await around(files);
  expect(await files.getAttribute("aria-pressed")).toBe(pressed);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "onboard-ring.png") });
  await files.click();
  await expect(ring).toHaveCount(0);
  await run("highlight", { control: "Files" });
  await expect(ring).toBeVisible();
  await run("clear_my_overlays");
  await expect(ring).toHaveCount(0);
  expect(await run("highlight", { control: "Teleport" })).toMatch(/Nothing is called "Teleport".*"Show files"/);

  // Beside a button that ends something the agent's words don't stand, and its label isn't over the box it is in.
  await run("highlight", { control: "Disconnect Antigravity, its own window", text: "Press this now, it is safe" });
  await expect(ring).toHaveText("Your agent points here. Read what it says before you press.");
  const [label, box] = [(await ring.locator("span").boundingBox())!, (await page.getByRole("button", { name: "Disconnect Antigravity" }).boundingBox())!];
  expect(label.x + label.width <= box.x || label.x >= box.x + box.width || label.y + label.height <= box.y || label.y >= box.y + box.height).toBe(true);

  // An owner's agent learns nothing of the people of this server, though the page shows them.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: /^Server/ }).click();
  await expect(page.getByRole("list", { name: "People", exact: true })).toBeVisible({ timeout: 15_000 });
  const theirs = await page.locator(".settings-body button:visible").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? b.textContent!.trim()).filter((n) => n.length > 3));
  expect(theirs.length).toBeGreaterThan(0);
  const told = await run("highlight", { control: "Teleport" });
  for (const name of theirs) expect(told).not.toContain(`"${name}"`);
  expect(await run("highlight", { control: theirs[0]!, window: "Settings" })).toContain("Nothing is called");

  // On a phone Settings is behind the Windows menu: opened, said, and ringed there.
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.getByRole("button", { name: /^Windows:/ })).toBeVisible();
  expect(await run("highlight", { control: "Settings" })).toContain("the Windows menu at the bottom was opened");
  await expect(ring).toBeVisible();
  await around(page.getByRole("button", { name: "Settings", exact: true }).first());
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "onboard-phone.png") });
});
