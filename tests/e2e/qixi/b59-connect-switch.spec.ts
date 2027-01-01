/**
 * Antigravity on a person's own computer, turned on and off in Your account, and Qixi Connect brought up to date from there and from a room
 * (Qixi Q0571). The program is a stand-in over the same HTTP as the real one. Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { connectSession, type SessionClient } from "@zhinu/core";
import type { NextReply, PairReply } from "../../../packages/core/src/connect-protocol.ts";
import { saysOk } from "../../../packages/server/src/safety/says-ok.fixture.ts";
import { endServer } from "../end-server.ts";
import { addAi, goTo, pick, yourAis } from "../phone-menus.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 33, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, link = "", live = true;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("connect-switch-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", QIXI_CONNECT_FOR: "*" }, stdio: ["ignore", "pipe", "inherit"] });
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
test.afterAll(async () => {
  live = false;
  await endServer(server);
});

const shot = async (p: Page, name: string) => {
  const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide, `${name}: nothing is wider than the page`).toBeLessThanOrEqual(0);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` });
};
const post = async (path: string, body: object, secret?: string) => {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
};
/** The computer: what it says of itself can be changed while it runs, and what it heard. */
class Computer {
  version: string;
  yes = false;
  off: string[] = [];
  private ended = false;
  private run = `run-${Math.random()}`;
  private link: string;
  constructor(link: string, version: string) { this.link = link; this.version = version; void this.goOn(); }
  end() { this.ended = true; }
  private async goOn() {
    while (live && !this.ended) {
      const newer = this.version >= "0.6.0", ais = [{ ai: "codex", state: "ready" }, ...(newer && this.yes && !this.off.length ? [{ ai: "antigravity", state: "ready" }] : [])];
      const r = (await post("/computer/next", { v: 1, run: this.run, program: this.version, ais, ...(newer && !this.yes ? { asks: ["antigravity"] } : {}), jobs: [] }, this.link).catch(() => undefined)) as NextReply | undefined;
      if (!r) return;
      this.off = r.off ?? [];
    }
  }
}
const pair = async (code: string, name = "Laptop") => ((await post("/computer/pair", { v: 1, code, name })) as PairReply).link;

const signIn = async (browser: Browser, state?: Awaited<ReturnType<ReturnType<Page["context"]>["storageState"]>>): Promise<Page> => {
  const context = await browser.newContext(state ? { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true, storageState: state } : { viewport: { width: 1360, height: 900 } });
  if (!state) await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(state ? BASE : link);
  if (!state) await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".chat-frame")).toBeAttached({ timeout: 60_000 });
  return page;
};
const sessionOf = async (page: Page): Promise<SessionClient> => {
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } };
  return saysOk(await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000));
};

test("an old Qixi Connect is brought up to date from Your account or a room, and Antigravity is turned on and off there", async ({ browser }) => {
  test.setTimeout(240_000);
  const p = await signIn(browser), api = await sessionOf(p);
  await api.call("access.invite", { person: "Mei", level: "editor" });
  const pc = new Computer(await pair((await api.call("ai.program.code", { computer: true })).code), "0.3.0");
  const phone = await signIn(browser, await p.context().storageState());

  // Available, or not with what to do.
  const row = (await yourAis(p)).getByRole("listitem").filter({ hasText: "on Laptop" });
  await expect(row).toContainText("Not available: update Connect", { timeout: 20_000 });
  await expect(row.getByRole("radiogroup")).toHaveCount(0); // It doesn't know of the switch.
  await expect(row.getByRole("button", { name: /^Update Connect/ })).toHaveCount(1);
  await shot(p, "1-account-old");
  await addAi(p);
  const add = p.getByRole("dialog", { name: "Add an AI" });
  await add.getByRole("button", { name: /^Gemini/ }).click();
  await expect(add).not.toContainText("Not yet");
  await add.getByRole("button", { name: /Google account, in Qixi's chat/ }).click();
  await expect(add).toContainText("A newer Qixi Connect is needed");
  await shot(p, "2-add-antigravity");
  await add.getByRole("button", { name: "Close" }).click();

  // In a room, before anything is sent, on the phone.
  await goTo(phone, "Chat");
  await pick(phone, "Which chat", /General/);
  const room = phone.getByTestId("room"), box = phone.getByRole("textbox", { name: "Message" }).filter({ visible: true }), cant = phone.getByRole("note", { name: "Who can't answer" });
  await box.fill("@my");
  await expect(phone.getByRole("option", { name: /update Connect/ }).first()).toBeVisible();
  await box.fill("@my Codex, is the pump stuck?");
  await expect(cant).toContainText("Codex can't answer in rooms yet: update Connect.");
  await shot(phone, "3-phone-room-before");
  await phone.getByRole("button", { name: "Send", exact: true }).tap();
  const note = room.getByRole("note", { name: "Why there is no answer" });
  await expect(note).toContainText("Codex couldn't answer here.", { timeout: 20_000 });
  await expect(note.getByRole("button", { name: "Update Connect" })).toBeVisible();
  await box.fill("@my Codex again");
  await expect(cant).toBeVisible();
  await shot(phone, "4-phone-room-refused");

  // The one button gives the line; the newer program takes the old one's place, and all of it changes by itself.
  await row.getByRole("button", { name: /^Update Connect/ }).click();
  const line = row.getByRole("textbox", { name: "The line that updates Qixi Connect" });
  await expect(line).toHaveValue(/curl .*\/computer\/setup/);
  await expect(row).toContainText("keeps what was on");
  await shot(p, "5-account-line");
  const code = /\/computer#([\w-]+)/.exec(await line.inputValue())![1]!;
  const old = (await api.call("ai.programs", {})).programs.find((x) => x.computer)!.id, now = new Computer(await pair(code), "0.6.0");
  pc.end();
  await api.call("ai.program.end", { id: old }); // as the real one does for the connection that it replaces
  await expect(row).toContainText("Ready", { timeout: 20_000 });
  await expect(line).toHaveCount(0);
  await expect(cant).toHaveCount(0, { timeout: 20_000 });
  await expect(note).toContainText("can answer here now", { timeout: 20_000 });
  await expect(note.getByRole("button")).toHaveCount(0);
  await shot(phone, "6-phone-room-updated");

  // On: one yes on the computer itself, and the page says what to type.
  const sw = row.getByRole("radiogroup", { name: "Antigravity on Laptop" }), on = sw.getByRole("radio", { name: "On" }), off = sw.getByRole("radio", { name: "Off" }), command = row.getByRole("textbox", { name: "The command that allows Antigravity" });
  await expect(off).toBeChecked();
  await on.click();
  await expect(command).toHaveValue("~/.local/bin/qixi-connect allow antigravity");
  await row.getByRole("button", { name: "Copy: The command that allows Antigravity" }).click();
  await expect(row.getByText("Copied", { exact: true })).toBeVisible();
  expect(await p.evaluate(() => navigator.clipboard.readText())).toBe("~/.local/bin/qixi-connect allow antigravity");
  await expect(off).toBeChecked(); // Still: pressing it here starts nothing.
  await shot(p, "7-account-asks");
  now.yes = true;
  await expect(on).toBeChecked({ timeout: 40_000 });
  await expect(command).toHaveCount(0);
  await expect(row).toContainText("Codex and Antigravity on Laptop");

  // Off and on again, from the phone.
  const mine = (await yourAis(phone)).getByRole("listitem").filter({ hasText: "on Laptop" }), his = mine.getByRole("radiogroup", { name: "Antigravity on Laptop" });
  await expect(his.getByRole("radio", { name: "On" })).toBeChecked();
  await his.scrollIntoViewIfNeeded();
  await shot(phone, "8-phone-account");
  await his.getByRole("radio", { name: "Off" }).tap();
  await expect(off).toBeChecked();
  await expect.poll(() => now.off).toEqual(["antigravity"]);
  await expect(row).not.toContainText("Codex and Antigravity");
  await on.click();
  await expect.poll(() => now.off).toEqual([]);
  await expect(row).toContainText("Codex and Antigravity on Laptop", { timeout: 40_000 });
  await shot(p, "9-account-on");
  api.close();
});
