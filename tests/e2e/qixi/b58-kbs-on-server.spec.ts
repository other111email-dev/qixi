/**
 * Several knowledge bases on a server, in a real browser (Q0140 to Q0142): the server admin's list with Pause and Resume, everybody
 * looking at Shared, and "Copy to my own". Behind a proxy over https. Ports: QIXI_E2E_PORT + 58 and + 59.
 * Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { expect, type Page, test } from "@playwright/test";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 58, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.describe.configure({ mode: "serial" });

let q: ServerBehindProxy | undefined, admin: Page, mei: Page, club = "";
const inside = (p: Page) => expect(p.locator(".conn-live")).toBeVisible({ timeout: 90_000 });
/** Asked as the page asks. */
const ask = (p: Page, a: object) => p.evaluate(async (body) => (await fetch("/api/kbs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>, a);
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
  await mei.getByRole("tab", { name: /knowledge bases/i }).click();
  await expect(mei.getByText(/The server admin sees its name, who owns it, its size/).first()).toBeVisible();
  await mei.getByRole("button", { name: "New, with other people…" }).click();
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

  const looks = admin.getByRole("button", { name: "Everybody may look at Shared" });
  await expect(looks).toHaveAttribute("aria-pressed", "false");
  await looks.click();
  await expect(looks).toHaveAttribute("aria-pressed", "true");
  await tom.goto(`${q!.base}/k/shared/`);
  await inside(tom);
  // The project's own menu in Files; the folder is shown under the knowledge base's files.
  const files = tom.getByRole("tab", { name: "Files", exact: true });
  if (await files.isVisible()) await files.click();
  const project = tom.getByText("ecc83-pp", { exact: true }).first();
  await project.click({ button: "right" });
  await tom.getByRole("button", { name: /^Copy to my own/ }).or(tom.getByRole("menuitem", { name: /^Copy to my own/ })).click();
  await expect(tom.getByRole("dialog")).toContainText(/is in/, { timeout: 120_000 });
  await shot(tom, "kb-copied");
  const kbs = (await ask(tom, { do: "own" }))["kbs"] as { id: string; kind: string }[];
  await tom.goto(`${q!.base}/k/${kbs.find((k) => k.kind === "own")!.id}/`);
  await inside(tom);
  await expect(tom.getByText("ecc83-pp").first()).toBeVisible();
});
