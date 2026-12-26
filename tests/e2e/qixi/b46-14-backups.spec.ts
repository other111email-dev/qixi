/**
 * Backups that leave the server (batch 46 item 14, Q0065), end to end but for root and systemd: scripts/server-setup.sh
 * rehearsed in a throwaway folder, a Qixi over that folder's data, and here in the place of systemd something that
 * stops Qixi and runs the script when the file it watches changes. An owner makes a backup in Settings and downloads
 * it; then the downloaded file is restored on a second, empty "machine", whose Qixi shows the same designs.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 3;
const REPO = join(import.meta.dirname, "../../..");
const SHOTS = process.env.QIXI_SHOTS ?? "shots/batch-46-14";
const tmp = e2eTmp("backups-"), source = join(tmp, "source"), bin = join(tmp, "bin");

/** One machine: a rehearsed install under its own folder, and a Qixi over its data. */
class Machine {
  private server: ChildProcess | undefined;
  private watch: NodeJS.Timeout | undefined;
  readonly root: string;
  readonly base: string;
  readonly port: number;
  constructor(name: string, port: number) {
    this.port = port;
    this.root = join(tmp, name);
    this.base = `http://localhost:${port}`;
    mkdirSync(this.root);
  }
  at = (...p: string[]) => join(this.root, ...p);
  script(...args: string[]) {
    const r = spawnSync("bash", [join(REPO, "scripts/server-setup.sh"), "--rehearse", this.root, ...args], { encoding: "utf8", env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` } });
    return { code: r.status, out: r.stdout + r.stderr };
  }
  /** Its output until `says`; the first owner's link when nobody is signed in there. */
  async start(says = /Qixi server on/): Promise<string> {
    const env = { ...process.env, HOME: this.at("var/lib/qixi/home"), ZHINU_KB: this.at("var/lib/qixi/kb"), ZHINU_CONFIG_DIR: this.at("var/lib/qixi/config"), QIXI_BACKUPS: this.at("var/backups/qixi"), ZHINU_FEATURES: "all", QIXI_PORT: String(this.port), QIXI_SIGN_IN: "1" };
    const p = (this.server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: REPO, env, stdio: ["ignore", "pipe", "inherit"] }));
    return new Promise((ok, no) => {
      let said = "";
      p.stdout!.on("data", (d) => says.test((said += d)) && ok(said));
      p.on("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
    });
  }
  async stop() {
    clearInterval(this.watch);
    const p = this.server;
    this.server = undefined;
    if (p && p.exitCode === null) await new Promise((r) => (p.once("exit", r), p.kill()));
  }
  /** What systemd does (qixi-backup-asked.path), and the script's own stop and start, which a rehearsal only writes down. */
  systemd() {
    const asked = () => statSync(this.at("var/lib/qixi/home/ask-backup"), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    const was = asked();
    this.watch = setInterval(() => {
      if (asked() === was) return;
      clearInterval(this.watch);
      void this.stop().then(() => (expect(this.script("backup", "--asked").code).toBe(0), this.start()));
    }, 200);
  }
}
const old = new Machine("old", PORT), fresh = new Machine("fresh", PORT + 1);

test.describe.configure({ mode: "serial" });
test.skip(process.platform !== "linux", "The server script is for Linux");
test.beforeAll(() => {
  for (const f of ["apps/qixi/src/main.ts", "scripts/server-setup.sh", "packages/kb/src/types.ts"]) cpSync(join(REPO, f), join(source, f));
  // Building Qixi isn't what is tried here.
  writeFileSync(join(source, "apps/qixi/src/build-node.ts"), "");
  mkdirSync(bin);
  writeFileSync(join(bin, "pnpm"), "#!/bin/sh\n");
  chmodSync(join(bin, "pnpm"), 0o755);
  for (const m of [old, fresh]) {
    const r = m.script("install", "--url", "https://qixi.example.com", "--from", source);
    expect(r.code, r.out).toBe(0);
  }
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), old.at("var/lib/qixi/kb"), { recursive: true });
  writeFileSync(old.at("var/lib/qixi/config/part-keys.json"), '{"schemaVersion":1,"keys":{}}');
});
test.afterAll(() => Promise.all([old.stop(), fresh.stop()]));

async function both(page: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
const code = (said: string) => /\/sign-in#[\w-]{43}/.exec(said)![0];
async function signedIn(browser: Browser, url: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 820 }, acceptDownloads: true })).newPage();
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  return page;
}
const list = (file: string) => spawnSync("tar", ["-tzf", file], { encoding: "utf8" }).stdout;

test("an owner makes a backup in Settings and downloads it, whole or designs only", async ({ browser }) => {
  test.setTimeout(240_000);
  const owner = await signedIn(browser, old.base + code(await old.start(/\/sign-in#[\w-]{43}/)));
  await owner.getByRole("button", { name: "Settings", exact: true }).click();
  await owner.getByRole("tab", { name: "Backups" }).click();
  await expect(owner.getByText(/no backup yet that was checked/)).toBeVisible();
  old.systemd();
  await owner.getByRole("button", { name: "Make one now" }).click();
  await expect(owner.getByRole("group", { name: "Make a backup now" })).toContainText("Everyone here is interrupted");
  await owner.getByRole("button", { name: "Stop Qixi and make it" }).click();
  // Qixi goes, the copy is made, Qixi comes back, and the page loads again.
  await expect(owner.getByText(/^Qixi has stopped, as it does for a backup/)).toBeVisible({ timeout: 30_000 });
  await expect(owner.locator(".conn-live")).toBeVisible({ timeout: 90_000 });
  if (!(await owner.getByRole("tab", { name: "Backups" }).isVisible())) await owner.getByRole("button", { name: "Settings", exact: true }).click();
  await owner.getByRole("tab", { name: "Backups" }).click();
  await expect(owner.getByText(/^The last one worked: .*asked for here/)).toBeVisible({ timeout: 90_000 });
  await expect(owner.getByText(/no backup yet that was checked/)).toHaveCount(0);
  await expect(owner.getByRole("list", { name: "Backups" }).getByRole("listitem")).toHaveCount(1);
  await both(owner, "1-backups");

  const save = async (button: RegExp, as: string) => {
    const [d] = await Promise.all([owner.waitForEvent("download"), owner.getByRole("button", { name: button }).click()]);
    await d.saveAs(join(tmp, as));
    return d.suggestedFilename();
  };
  expect(await save(/^Download everything, with keys/, "all.tar.gz")).toMatch(/^qixi-full-backup-with-keys-/);
  expect(list(join(tmp, "all.tar.gz"))).toContain("config/part-keys.json");
  await expect(owner.getByRole("button", { name: /^Download designs only/ })).toBeEnabled();
  expect(await save(/^Download designs only/, "designs.tar.gz")).toMatch(/^qixi-designs-only-/);
  expect(list(join(tmp, "designs.tar.gz"))).toContain("kb/_kb/kb.json");
  expect(list(join(tmp, "designs.tar.gz"))).not.toMatch(/^config/m);

  // An editor's Settings has no Backups.
  await owner.getByRole("tab", { name: "Server", exact: true }).click();
  await owner.getByRole("button", { name: "Invite someone…" }).click();
  await owner.getByLabel("Their name").fill("Mei");
  await owner.getByRole("button", { name: "Make a link" }).click();
  const mei = await signedIn(browser, await owner.getByLabel("Their link").inputValue());
  await mei.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(mei.getByRole("tab", { name: "People and devices" })).toBeVisible();
  await expect(mei.getByRole("tab", { name: "Backups" })).toHaveCount(0);
});

test("the downloaded file sets up a new machine", async ({ browser }) => {
  test.setTimeout(180_000);
  await old.stop();
  const file = join(tmp, "all.tar.gz"), kb = (m: Machine) => m.at("var/lib/qixi/kb/projects");
  expect(existsSync(kb(fresh))).toBe(false);
  const r = fresh.script("restore", file);
  expect(r.out).toContain("is back");
  expect(r.code).toBe(0);
  expect(readdirSync(kb(fresh))).toEqual(readdirSync(kb(old)));
  // The people came along; browsers sign in again at the new address, with a link made on the server.
  await fresh.start();
  // As `qixi-server invite` calls it: with who asks, since a server's git needn't have a name for them.
  const invited = spawnSync(process.execPath, ["packages/cli/src/main.ts", "people", "invite", "Owner", "--as", "owner", "--url", fresh.base, "--actor", "root"], { cwd: REPO, encoding: "utf8", env: { ...process.env, HOME: fresh.at("var/lib/qixi/home"), ZHINU_CONFIG_DIR: fresh.at("var/lib/qixi/config") } });
  const link = /http\S+\/sign-in#[\w-]{43}/.exec(invited.stdout)?.[0];
  expect(link, `the invitation said: ${invited.stdout}${invited.stderr}`).toBeTruthy();
  const page = await signedIn(browser, link!);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Server", exact: true }).click();
  // The device of the old machine is on the list too: whoever has it could sign in at this address.
  // Counted over everyone: a person's row shows their devices, one row open at a time.
  const rows = page.getByRole("list", { name: "People" }).getByRole("button", { name: /^What .* can use$/ });
  await expect(rows.first()).toBeVisible();
  let devices = 0;
  for (const row of await rows.all()) {
    await row.click();
    const list = page.getByRole("list", { name: /^Where .* is signed in$/ });
    await expect(list).toHaveCount(1);
    // Each can be signed out: its own button, except on the device this is.
    await expect(list.getByRole("listitem").filter({ hasNotText: "(this one)" }).filter({ hasNot: page.getByRole("button", { name: /^Sign out/ }) }).filter({ hasText: "last seen" })).toHaveCount(0);
    devices += await list.getByRole("listitem").filter({ hasText: "last seen" }).count();
    await row.click();
  }
  expect(devices).toBe(2);
  await both(page, "2-new-machine");
  rmSync(file);
});
