/**
 * Lab through a server (Q0116) in real browsers, over https behind a proxy: a stranger signs in with GitHub (a stand-in),
 * is let in, connects the oscilloscope on their own desk (a stand-in for the browser's USB with a Hantek DSO2C10 behind it)
 * and uses Lab with it; the owner and a viewer watch; closing the tab ends it for everybody.
 * Ports: QIXI_E2E_PORT + 4 and + 5. Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { expect, type Page, test } from "@playwright/test";
import { usbStandIn } from "../../../apps/zhinu/web/src/bench/usb-stand-in.ts";
import { GITHUB_APP, type StandIn, standInServices } from "../../../packages/server/src/access/stand-in-services.ts";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 4, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.describe.configure({ mode: "serial" });

let q: ServerBehindProxy | undefined, there: StandIn | undefined;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  there = await standInServices();
  q = await serverBehindProxy(PORT, { B51_ENDPOINTS: JSON.stringify(there.endpoints) }, "tests/e2e/qixi/sign-in-with-server.ts");
  q.people(["sign-in-with", "github"], `${GITHUB_APP.id}\n${GITHUB_APP.secret}\n`);
  q.people(["asking", "on"]);
});
test.afterAll(async () => {
  await q?.stop();
  there?.close();
});

const someone = async (o: { stand?: Parameters<typeof usbStandIn>[0]; phone?: true } = {}) => {
  const c = await q!.browser.newContext({ viewport: o.phone ? { width: 390, height: 780 } : { width: 1360, height: 820 }, ignoreHTTPSErrors: true });
  if (o.stand) await c.addInitScript(usbStandIn, o.stand);
  return c.newPage();
};
const inside = (p: Page) => expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
const invited = async (p: Page, name: string, level: string) => {
  await p.goto(q!.invite(name, level));
  await p.getByRole("button", { name: `Sign in as ${name}` }).click();
  await inside(p);
};
const lab = async (p: Page) => {
  const b = p.locator(".bar").getByRole("button", { name: "Lab", exact: true });
  if ((await b.getAttribute("aria-pressed")) !== "true") await b.click();
  await expect(p.getByRole("region", { name: "Scopes on people's desks" })).toBeVisible({ timeout: 30_000 });
};
/** In a narrow window the settings are folded. */
const settings = async (p: Page) => {
  const f = p.getByLabel("Shared scope", { exact: true }).locator("details");
  if ((await f.count()) && !(await f.evaluate((d) => (d as HTMLDetailsElement).open))) await f.locator("summary").click();
};
const shot = async (p: Page, name: string) => void (SHOTS && (await p.screenshot({ path: `${SHOTS}/${name}.png` })));

let ben: Page, lin: Page, vi: Page;

test("a stranger comes in with GitHub, connects their own scope and sees its trace; owner and viewer see it live", async () => {
  test.setTimeout(300_000);
  ben = await someone();
  await invited(ben, "Ben", "owner");
  there!.is = { ...there!.is, id: 5001, login: "lin-hub" };
  lin = await someone({ stand: {} });
  const sign = async () => {
    await lin.goto(q!.base);
    await lin.getByRole("button", { name: "Sign in with GitHub" }).click();
  };
  await sign();
  await lin.getByRole("button", { name: "Ask to join" }).click();
  await expect(lin.getByRole("heading", { name: "Waiting for the owner" })).toBeVisible();
  const ask = /^\s*(\S+)\s.*lin-hub/m.exec(q!.people(["asking"]))![1]!;
  q!.people(["let-in", ask, "Lin", "--as", "editor"]);
  await sign();
  await inside(lin);

  await lab(lin);
  await expect(lin.getByTestId("none-shared")).toBeVisible();
  await shot(lin, "lab-before");
  await lin.getByRole("button", { name: "Connect a scope", exact: true }).click();
  const strip = lin.getByLabel("Shared scope", { exact: true });
  await expect(strip).toContainText("DSO2C10, yours", { timeout: 30_000 });
  await expect(lin.getByTestId("measured-1")).toContainText(/height 5\.?\d*V .*1k?0*\.?\d*k?Hz/, { timeout: 30_000 });
  await expect(strip).not.toContainText("You are watching");
  // The scope's own screen first: ten divisions of 2 ms round the trigger, joined by a line.
  const x = () => lin.evaluate(() => {
    const u = (document.querySelector(".plot-box") as unknown as { zhinuPlot: { scales: { x: { min: number; max: number } }; series: { width: number; points: { show: unknown } }[] } }).zhinuPlot;
    return [u.scales.x.min, u.scales.x.max, u.series[1]!.width > 0];
  });
  await expect.poll(x).toEqual([-0.01, 0.01, true]);
  await expect(lin.getByTestId("trace-age")).toContainText("trace from");
  await expect(lin.getByRole("status", { name: "Sharing your scope" })).toBeVisible();
  await shot(lin, "sharing");

  // Only them at first: the owner's Lab says nobody shares.
  await lab(ben);
  await expect(ben.getByTestId("none-shared")).toHaveText("Nobody shares a scope now.");
  await lab(lin);
  const who = lin.getByRole("group", { name: "Who sees your scope" });
  await expect(who.getByRole("button", { name: "Only me" })).toHaveAttribute("aria-pressed", "true");
  await who.getByRole("button", { name: "Everyone here" }).click();
  await expect(who.getByRole("group", { name: "Ben" })).toBeVisible();
  await shot(lin, "who-may");
  await ben.getByTestId("shared-scope").getByRole("button", { name: "Watch" }).click();
  await expect(ben.getByTestId("measured-1")).toContainText("height 5", { timeout: 30_000 });
  await expect(ben.getByLabel("Shared scope", { exact: true })).toContainText("hasn't let you change its settings");
  await expect(ben.getByRole("group", { name: "Settings of the scope" })).toHaveCount(0);
  await shot(ben, "owner-watching");
  vi = await someone();
  await invited(vi, "Vi", "viewer");
  await lab(vi);
  await expect(vi.getByTestId("share-viewer")).toContainText("can't connect a scope of your own");
  await expect(vi.getByRole("button", { name: /^Connect/ })).toHaveCount(0);
  await vi.getByTestId("shared-scope").getByRole("button", { name: "Watch" }).click();
  await expect(vi.getByTestId("measured-1")).toContainText("height 5", { timeout: 30_000 });
  await expect(vi.getByRole("group", { name: "Settings of the scope" })).toHaveCount(0);
  await vi.setViewportSize({ width: 390, height: 780 });
  await expect(vi.getByTestId("measured-1")).toBeVisible();
  await expect(vi.locator(".plot-main canvas").first()).toBeVisible();
  await shot(vi, "viewer-phone");
  await lin.locator(".plot-main").scrollIntoViewIfNeeded();
  await lin.getByRole("button", { name: "Maximise" }).last().click();
  await expect(lin.getByRole("group", { name: "Settings of the scope" })).toBeVisible();
  await shot(lin, "maximised");
  await lin.locator(".dock-max[title=\"Back to the tiled layout\"]").first().click();
});

test("its settings: the sharer's own, the owner's only when allowed; a signal cut off is said; nothing but the list passed", async () => {
  test.setTimeout(120_000);
  await settings(lin);
  await lin.getByLabel("CH1 volts per division").selectOption({ label: "200mV" });
  for (const p of [lin, vi]) await expect(p.getByTestId("measured-1")).toContainText("cut off at the top", { timeout: 20_000 });
  await lin.getByLabel("CH1 volts per division").selectOption({ label: "1V" });
  await expect(vi.getByTestId("measured-1")).toContainText("height", { timeout: 20_000 });
  await lab(lin);
  await lin.getByRole("group", { name: "Ben" }).getByRole("button", { name: "May change settings" }).click();
  await expect(ben.locator("details summary")).toContainText("2ms/div", { timeout: 20_000 });
  await settings(ben);
  await ben.getByLabel("Time per division").selectOption({ label: "1ms" }, { timeout: 20_000 });
  await expect.poll(() => lin.evaluate(() => (window as unknown as { benchStandIn: { set: { time: number } } }).benchStandIn.set.time)).toBe(0.001);
  await expect(vi.getByRole("group", { name: "Settings of the scope" })).toHaveCount(0);
  await expect(lin.getByRole("list", { name: "Settings others changed" })).toContainText("Ben: 1ms/div");
  await expect(lin.getByTestId("share-refused")).toHaveCount(0);
  // Only people picked: Vi isn't among them and loses it at once; then she is.
  const who = lin.getByRole("group", { name: "Who sees your scope" });
  await who.getByRole("button", { name: "People I pick" }).click();
  await expect(vi.getByTestId("share-over")).toHaveText("That scope isn't shared with you.", { timeout: 10_000 });
  await who.getByRole("group", { name: "Ben" }).getByRole("button", { name: "Sees it" }).click();
  await who.getByRole("group", { name: "Vi" }).getByRole("button", { name: "Sees it" }).click();
  await vi.setViewportSize({ width: 1360, height: 820 });
  for (const p of [ben, vi]) {
    await lab(p);
    await p.getByTestId("shared-scope").getByRole("button", { name: "Watch" }).click();
    await expect(p.getByTestId("measured-1")).toContainText("height", { timeout: 30_000 });
  }
  await shot(lin, "picked");
});

test("a capture is kept and opens for the stranger; closing the tab ends it for everybody", async () => {
  test.setTimeout(120_000);
  await lin.getByRole("button", { name: "Show the trace" }).click();
  await lin.getByRole("button", { name: "Keep frame" }).click();
  await expect(lin.getByText(/shared-dso2c10\.csv/).first()).toBeVisible({ timeout: 20_000 });
  await shot(lin, "capture");
  await lin.close({ runBeforeUnload: true });
  for (const p of [ben, vi]) await expect(p.getByTestId("share-over")).toHaveText(/^Lin stopped sharing the scope|^Lin's browser tab was closed/, { timeout: 30_000 });
  await lab(ben);
  await expect(ben.getByTestId("shared-scope")).toHaveCount(0);
});

test("what can go wrong says what to do: the list shut, Linux's driver, no USB in this browser; and one press when allowed before", async () => {
  test.setTimeout(180_000);
  let n = 0;
  const go = async (stand?: Parameters<typeof usbStandIn>[0]) => {
    const p = await someone(stand ? { stand } : {});
    if (!stand) await p.addInitScript(() => Object.defineProperty(navigator, "usb", { value: undefined, configurable: true }));
    await invited(p, `P${++n}`, "editor");
    await lab(p);
    return p;
  };
  const shut = await go({ picksNothing: true });
  await shut.getByRole("button", { name: "Connect a scope", exact: true }).click();
  await expect(shut.getByTestId("share-problem")).toContainText("No scope was chosen");
  await expect(shut.getByRole("button", { name: "Copy details" })).toBeVisible();
  await shut.context().close();
  const held = await go({ held: true });
  await held.getByRole("button", { name: "Connect a scope", exact: true }).click();
  await expect(held.getByLabel("Line for the terminal")).toHaveValue(/049f:505e/);
  await shot(held, "held");
  await held.context().close();
  const none = await go();
  await expect(none.getByTestId("share-cant")).toContainText("Chrome or Edge");
  await none.context().close();
  const before = await go({ allowed: true });
  await expect(before.getByRole("status", { name: "Sharing your scope" })).toHaveCount(0); // never by itself
  await before.getByRole("button", { name: "Connect DSO2C10" }).click();
  await expect(before.getByLabel("Shared scope", { exact: true })).toContainText("DSO2C10, yours", { timeout: 30_000 });
  await before.evaluate(() => (window as unknown as { benchStandIn: { unplug(): void } }).benchStandIn.unplug());
  await expect(before.getByTestId("share-over")).toBeVisible({ timeout: 20_000 });
  await before.context().close();
});
