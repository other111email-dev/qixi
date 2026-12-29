/**
 * Both companions on one page (batch 50 item 4, Qixi Q0090): the bar's 3D button brings Niulang's window and with it the
 * boy; what Zhinü points at is hers alone; a handoff makes one walk over; one break is both's, and no meeting then.
 * Needs the 3D window in Zhinü's page (Q0089). Which event is a handoff: packages/workbench's handoffs.test.ts.
 */
import { type Actor, connectSession } from "@zhinu/core";
import { expect, type Page, test } from "@playwright/test";

// Wide enough that the 3D window stands beside the schematic, as high as the page: in a low one he stays away, so the
// parts have the room (Qixi Q0099).
test.use({ timezoneId: "America/Los_Angeles", viewport: { width: 1600, height: 820 } });

const RPC = `ws://localhost:${process.env.QIXI_E2E_PORT ?? "5208"}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = "fixture/rc_filter";
const one = (page: Page, who: "zhinu" | "niulang") => page.locator(`.companion-her[data-character="${who}"]`);
const handoff = (page: Page, walks: string) => page.evaluate((w) => window.dispatchEvent(new CustomEvent("qixi-handoff", { detail: { walks: w } })), walks);

test("the boy comes with the 3D window; pointing is hers, a handoff brings them together, a break is both's", async ({ page }) => {
  test.setTimeout(180_000);
  const me = await connectSession(RPC, ben, WebSocket as never);
  await me.call("prefs.set", { prefs: { companion: { breakEvery: 60, breakLength: 5, nightFrom: 23, nightTo: 6, weather: true, animate: true, sky: true, roam: true, hemisphere: "auto" } } });
  await page.clock.install({ time: new Date("2026-09-02T09:00-07:00") });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(`.app[data-design="${DESIGN}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  const button = page.locator(".bar-left").getByRole("button", { name: "3D", exact: true });
  const her = one(page, "zhinu"), him = one(page, "niulang");
  await expect(her).toBeAttached();
  await expect(him).toHaveCount(0);
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  let mark: string | undefined;
  try {
    await expect(him).toBeAttached({ timeout: 30_000 });
    await page.clock.runFor(2000);

    // A highlight on the schematic: she goes, he doesn't.
    const r1 = Object.values((await me.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((x) => x.fields.Reference === "R1")!;
    mark = (await me.call("dispatch", { commands: { type: "overlay.add", args: { kind: "highlight", anchor: { type: "symbol", id: r1.uuid } } } })).created[0]!;
    for (let i = 0; i < 80 && (await her.getAttribute("data-act")) !== "point"; i++) {
      await page.clock.runFor(250);
      expect(await him.getAttribute("data-goal")).toBe("");
    }
    await expect(her).toHaveAttribute("data-goal", mark);
    await expect(him).toHaveAttribute("data-goal", "");
    await me.call("dispatch", { commands: { type: "overlay.remove", args: { uuid: mark } } });
    mark = undefined;

    // A handoff: he walks over and stands beside her, not on her; then he goes back.
    await handoff(page, "niulang");
    for (let i = 0; i < 44 && (await him.getAttribute("data-act")) !== "point"; i++) await page.clock.runFor(250);
    await expect(him).toHaveAttribute("data-goal", /^meet:/);
    await expect(him).toHaveAttribute("data-act", "point");
    const at = async (w: typeof her) => ({ x: Number(await w.getAttribute("data-x")), y: Number(await w.getAttribute("data-y")) });
    const a = await at(her), b = await at(him);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(40);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(260);
    await expect(him.locator(".companion-bubble")).toHaveCount(0);
    await page.clock.runFor(13_000);
    await expect(him).not.toHaveAttribute("data-goal", /^meet:/);

    // An hour's work: both stretch, she alone says so; her break is his, and a handoff then moves nobody.
    const bubble = her.locator(".companion-bubble").filter({ hasText: "Stretch with me?" });
    for (let i = 0; i < 70 && !(await bubble.count()); i++) {
      await page.mouse.move(600 + (i % 5) * 10, 200);
      await page.clock.fastForward("01:00");
      await page.clock.fastForward("00:03");
    }
    await expect(bubble).toBeVisible(); // hers, whoever's clock went first
    await expect(him).toHaveAttribute("data-mood", "stretching");
    await expect(him.locator(".companion-bubble")).toHaveCount(0);
    await bubble.getByRole("button", { name: "Taking one now" }).click();
    await page.clock.runFor(1500);
    await expect(her).toHaveAttribute("data-mood", "resting");
    await expect(him).toHaveAttribute("data-mood", "resting");
    await expect(him.locator(".companion-bubble")).toHaveCount(0);
    await handoff(page, "niulang");
    await page.clock.runFor(3000);
    await expect(him).not.toHaveAttribute("data-goal", /^meet:/);
  } finally {
    if (mark) await me.call("dispatch", { commands: { type: "overlay.remove", args: { uuid: mark } } }).catch(() => undefined);
    me.close();
    // The cell's windows are remembered: leave them as they were for the next spec.
    if ((await button.getAttribute("aria-pressed")) === "true") await button.click();
    await page.clock.runFor(3000);
  }
  await expect(him).toHaveCount(0);
});
