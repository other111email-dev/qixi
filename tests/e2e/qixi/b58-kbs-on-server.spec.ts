/**
 * Several knowledge bases on a server, in a real browser (Q0140 to Q0142): the server admin's list with Pause and Resume, everybody
 * looking at Shared, and "Copy to my own". Behind a proxy over https. Ports: QIXI_E2E_PORT + 58 and + 59.
 * Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { PROTOCOL } from "../../../packages/core/src/protocol.ts";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 58, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.describe.configure({ mode: "serial" });

let q: ServerBehindProxy | undefined, admin: Page, mei: Page, club = "";
const inside = (p: Page) => expect(p.locator(".conn-live")).toBeVisible({ timeout: 90_000 });
/** Asked as the page asks. */
const ask = (p: Page, a: object) => p.evaluate(async (body) => (await fetch("/api/kbs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>, a);
/** One call over the page's own sign-in to a knowledge base's live session: what it answered, or why not. */
const call = (p: Page, kb: string, method: string, params: object) => p.evaluate(([kb, method, params, protocol]) => new Promise<string>((ok) => {
  const ws = new WebSocket(`wss://${location.host}/k/${kb}/rpc`);
  const done = (s: string) => (ok(s), ws.close());
  // Who it is the server knows from the sign-in, whatever is said here.
  ws.onopen = () => {
    ws.send(JSON.stringify({ id: 0, method: "hello", params: { protocol, actor: { kind: "human", id: "Ada" } } }));
    ws.send(JSON.stringify({ id: 1, method, params }));
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as { id?: number; error?: { message: string }; result?: unknown };
    if (m.id === 1) done(m.error ? `no: ${m.error.message}` : `yes: ${JSON.stringify(m.result)}`);
  };
  ws.onerror = () => done("no way in");
  setTimeout(() => done("no answer"), 20_000);
}), [kb, method, params, PROTOCOL] as const);
/** Every file of a folder and what is in it, without what a computer keeps for itself. */
const files = (dir: string) => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).filter((f) => !f.startsWith(join(dir, "_kb/local/"))).sort().map((f) => [f.slice(dir.length + 1), createHash("sha256").update(readFileSync(f)).digest("hex")]));
/** A project's row in Files, under "projects", which is closed at first. */
async function projectRow(p: Page, name: string) {
  const tab = p.getByRole("tab", { name: "Files", exact: true }), tree = p.getByRole("navigation", { name: "Files" }), folder = tree.getByRole("button", { name: /^[▸▾] projects$/ });
  await tab.click();
  await expect(folder).toBeVisible({ timeout: 30_000 });
  if ((await folder.getAttribute("aria-expanded")) === "false") await folder.click();
  return tree.getByRole("button", { name: new RegExp(`^[▸▾] ${name}$`) });
}
async function shot(p: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(150);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await p.emulateMedia({ colorScheme: "light" });
}
async function come(name: string, level: string) {
  const p = await (await q!.browser.newContext({ viewport: { width: 1360, height: 820 }, ignoreHTTPSErrors: true })).newPage();
  await p.goto(q!.invite(name, level));
  await p.getByRole("button", { name: `Sign in as ${name}` }).click();
  await inside(p);
  return p;
}
async function serverPage() {
  if (!(await admin.getByRole("tab", { name: /^Server/ }).isVisible())) await admin.getByRole("button", { name: /^Settings/ }).click();
  await admin.getByRole("tab", { name: /^Server/ }).click();
  return admin.getByRole("list", { name: "Knowledge bases on this server" });
}

test.beforeAll(async () => {
  test.setTimeout(240_000);
  q = await serverBehindProxy(PORT, { QIXI_SEVERAL_KBS: "1" });
  admin = await come("Ada", "owner");
  mei = await come("Mei", "editor");
  club = (await ask(mei, { do: "make", name: "Rocket club" }))["made"] as string;
  await ask(mei, { do: "own" });
});
test.afterAll(async () => q?.stop());

test("the admin sees whose each is and nothing in it; a paused one is read-only and says so; Resume brings it back", async () => {
  test.setTimeout(240_000);
  const list = await serverPage();
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(list.getByRole("listitem").filter({ hasText: "Rocket club" })).toContainText("Mei");
  await expect(list.getByRole("listitem").filter({ hasText: "A private one" })).toContainText("Mei");
  await expect(list.getByRole("link")).toHaveCount(0);
  await shot(admin, "kbs-on-server");

  await mei.goto(`${q!.base}/k/${club}/`);
  await inside(mei);
  await list.getByRole("button", { name: "Pause Rocket club" }).click();
  await shot(admin, "kbs-pause");
  await admin.getByRole("button", { name: "Pause it" }).click();
  await expect(list.getByRole("button", { name: "Resume Rocket club" })).toBeVisible();
  await mei.goto(`${q!.base}/k/${club}/`);
  await inside(mei);
  await expect(mei.getByText("The server admin paused this knowledge base.").first()).toBeVisible();
  await shot(mei, "kb-paused");

  await list.getByRole("button", { name: "Resume Rocket club" }).click();
  await expect(list.getByRole("button", { name: "Pause Rocket club" })).toBeVisible();
  await mei.goto(`${q!.base}/k/${club}/`);
  await inside(mei);
  await expect(mei.getByText("The server admin paused this knowledge base.")).toHaveCount(0);
});

test("what the admin sees is said where one is made", async () => {
  await mei.getByRole("button", { name: /^Settings/ }).click();
  await mei.getByRole("tab", { name: "Your account" }).click();
  await mei.getByRole("button", { name: "Open your account" }).click();
  await expect(mei.getByText(/The server admin sees its name, who owns it, its size/).first()).toBeVisible();
  await mei.getByRole("button", { name: "New knowledge base…" }).click();
  await expect(mei.getByRole("dialog").getByText(/Whoever runs the server can technically get at its files/)).toBeVisible();
  await shot(mei, "kb-make");
  await mei.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
});

test("everybody may look at Shared, and takes a project home in one step", async () => {
  test.setTimeout(300_000);
  // Tom is only in the club.
  await (await serverPage()).waitFor();
  await admin.getByRole("button", { name: "People may bring others" }).click();
  let link: { url: string } | undefined;
  await expect.poll(async () => (link = (await ask(mei, { do: "invite", id: club, person: "Tom", level: "editor" }))["link"] as typeof link)?.url, { timeout: 20_000 }).toBeTruthy();
  const tom = await (await q!.browser.newContext({ viewport: { width: 1360, height: 820 }, ignoreHTTPSErrors: true })).newPage();
  await tom.goto(link!.url);
  await tom.getByRole("button", { name: "Sign in as Tom" }).click();
  await inside(tom);
  await tom.goto(`${q!.base}/k/shared/`);
  await expect(tom.locator(".conn-live")).toHaveCount(0);

  const looks = admin.getByRole("button", { name: "Everybody may look at Global" });
  await expect(looks).toHaveAttribute("aria-pressed", "false");
  await looks.click();
  await expect(looks).toHaveAttribute("aria-pressed", "true");
  await tom.goto(`${q!.base}/k/shared/`);
  await inside(tom);
  // Mei's work in Shared, on the disk before anything is copied; and what lies in her others.
  const shared = join(q!.config, "../kb"), mine = (await ask(mei, { do: "own" }))["made"] as string;
  expect(await call(mei, "shared", "cell.create", { name: "Mei in Shared" })).toMatch(/^yes/);
  expect(await call(mei, mine, "cell.create", { name: "Mei alone" })).toMatch(/^yes/);
  expect(await call(tom, "shared", "cells.list", {})).toContain("Mei in Shared");
  await expect.poll(() => Object.keys(files(shared)).some((f) => /mei-in-shared/i.test(f))).toBe(true);
  const before = files(shared);
  expect(Object.keys(before).filter((f) => f.startsWith("projects/ecc83-pp/")).length).toBeGreaterThan(5);

  await (await projectRow(tom, "ecc83-pp")).click({ button: "right" });
  await tom.getByRole("menuitem", { name: /^Copy to my own/ }).click();
  await expect(tom.getByRole("dialog")).toContainText(/ECC83 preamp is in Tom's own/, { timeout: 120_000 });
  await expect(tom.getByRole("dialog")).toContainText("It is in Global too");
  await shot(tom, "kb-copied");
  const own = ((await ask(tom, { do: "own" }))["kbs"] as { id: string; kind: string }[]).find((k) => k.kind === "own")!.id;
  await tom.getByRole("dialog").getByRole("link", { name: "Open Tom's own" }).click();
  await tom.waitForURL(`**/k/${own}/**`);
  await inside(tom);
  await expect(await projectRow(tom, "ecc83-pp")).toBeVisible();

  // It is his to change, and nothing in Shared changed: not by the copy, nor by what he does with it.
  expect(await call(tom, own, "cell.create", { name: "Tom's lamp", project: "ecc83-pp" })).toMatch(/^yes/);
  expect(await call(tom, own, "cells.list", {})).toContain("Tom's lamp");
  expect(await call(tom, own, "cells.list", {})).not.toMatch(/Mei in Shared|Mei alone/);
  expect(await call(tom, "shared", "cells.list", {})).not.toContain("Tom's lamp");
  expect(await call(tom, "shared", "cell.create", { name: "Tom in Shared" })).toMatch(/^no: .*Viewer/);
  // Nobody gets into another's, not the server admin either; and there is no other way to carry than out of Shared, to one's own.
  for (const [who, kb] of [[tom, mine], [mei, own], [admin, own], [admin, mine]] as const) {
    expect(await call(who, kb, "cells.list", {})).toBe("no way in");
    expect(await who.evaluate(async (k) => Promise.all(["", "api/whoami", "kb-file/README.md"].map(async (x) => (await fetch(`/k/${k}/${x}`)).status)), kb)).toEqual([404, 404, 404]);
  }
  for (const a of [{ id: mine, to: own, move: false }, { id: own, to: "shared", move: false }, { id: own, to: mine, move: false }, { id: "shared", to: mine, move: false }, { id: "shared", to: own, move: true }]) expect((await ask(tom, { do: "carry", project: "ecc83-pp", ...a }))["error"], JSON.stringify(a)).toBeTruthy();
  expect(files(shared)).toEqual(before);
  expect(existsSync(join(shared, "projects/ecc83-pp"))).toBe(true);
});
