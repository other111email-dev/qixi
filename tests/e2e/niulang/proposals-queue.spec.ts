/**
 * Keeping proposals one after another (batch 15 item 15; Niulang D0082, D0083): an agent proposes the cube
 * pyramid (Cube 40, 30, 20, 10, each sketched on a plane at the top of the one below, as Ben's was). Ben keeps
 * Cube 40 and, straight away, Cube 20: both rows say "keeping…" at once with their buttons off, Cube 20 never
 * shows as a plain proposal again, and Cube 30 is kept with it, said in words. Dropping Cube 30 on a second
 * pyramid asks about Cube 20 and Cube 10 first.
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 proposals-queue.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<{ call(m: string, p: unknown): Promise<unknown>; close(): void }>;
const square = (size: number, z: number) => {
  const h = size / 2;
  const c: [number, number][] = [[-h, -h], [h, -h], [h, h], [-h, h]];
  return { plane: { origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: c.map((p, i) => ({ id: `e${i}`, type: "line", from: p, to: c[(i + 1) % 4] })) };
};
const row = (page: Page, title: string) => page.locator(".nl-feat", { hasText: title });
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

async function pyramid(item: string) {
  const agent = await session({ kind: "agent", id: "e2e-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" });
  let z = 0;
  for (const size of [40, 30, 20, 10]) {
    await agent.call("niulang.feature.add", { item, itemTitle: `Pyramid ${item}`, feature: { feature: "pad", title: `Cube ${size}`, sketch: square(size, z), length: size }, reason: "pyramid" });
    z += size;
  }
  agent.close();
}

test("Niulang: keeping Cube 40 then Cube 20 at once keeps Cube 30 too; the tree never shows Cube 20 back as a proposal", async ({ page }) => {
  test.setTimeout(180_000);
  await pyramid("e2e-pyramid");
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-pyramid");
  await loaded(page);
  for (const t of ["Cube 40", "Cube 30", "Cube 20", "Cube 10"]) await expect(row(page, t)).toHaveClass(/prop/);

  // Watch Cube 20's row from now on: once its ✓ is clicked it must never be a plain proposal again
  // (dashed and not "keeping…"), which is what Ben saw when an older answer arrived after a newer one.
  await page.evaluate(() => {
    const w = window as unknown as { backAsProposal: number; clicked: boolean; saidKeeping: number; buttonOn: number };
    w.backAsProposal = w.saidKeeping = w.buttonOn = 0;
    w.clicked = false;
    const check = () => {
      const r = [...document.querySelectorAll(".nl-feat")].find((e) => e.textContent?.includes("Cube 20"));
      if (w.clicked && r && r.classList.contains("prop") && !r.classList.contains("deciding")) w.backAsProposal++;
      // While it says "keeping" its button is off; watched here, as a quick computer has kept it before a test can look.
      if (w.clicked && r?.getAttribute("data-deciding") === "keeping") {
        w.saidKeeping++;
        const b = r.querySelector<HTMLButtonElement>('[aria-label="Keep Cube 20"]');
        if (b && !b.disabled) w.buttonOn++;
      }
    };
    // From the click itself (capture runs before React's handler; the observer's callbacks after its render).
    document.addEventListener("click", (e) => { if ((e.target as Element).closest?.('[aria-label="Keep Cube 20"]')) w.clicked = true; }, true);
    new MutationObserver(check).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const tree = page.getByTestId("feature-tree");
  // Two clicks with nothing in between, as fast as a person can.
  await tree.getByRole("button", { name: "Keep Cube 40" }).click();
  await tree.getByRole("button", { name: "Keep Cube 20" }).click();
  // Said first, and the rows say so at once: Cube 30 goes with Cube 20.
  await expect(page.getByTestId("decide-said")).toHaveText("Keeping Cube 20 also keeps Cube 30, which it sits on.");
  await expect.poll(() => page.evaluate(() => (window as unknown as { saidKeeping: number }).saidKeeping)).toBeGreaterThan(0);

  for (const t of ["Cube 40", "Cube 30", "Cube 20"]) await expect(row(page, t)).not.toHaveClass(/prop/, { timeout: 90_000 });
  await expect(row(page, "Cube 10")).toHaveClass(/prop/);
  await expect(row(page, "Cube 20")).not.toHaveAttribute("data-deciding", /./);
  await expect(page.getByTestId("decide-said")).toHaveText("Keeping Cube 20 also keeps Cube 30, which it sits on.");
  // A little longer, for any late read of the item to land.
  await page.waitForTimeout(1500);
  await expect(row(page, "Cube 20")).not.toHaveClass(/prop/);
  expect(await page.evaluate(() => (window as unknown as { backAsProposal: number }).backAsProposal)).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { buttonOn: number }).buttonOn)).toBe(0);
});

test("Niulang: dropping Cube 30 asks about Cube 20 and Cube 10, then drops all three", async ({ page }) => {
  test.setTimeout(180_000);
  await pyramid("e2e-pyramid-2");
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-pyramid-2");
  await loaded(page);
  await expect(row(page, "Cube 30")).toHaveClass(/prop/);
  const asked: string[] = [];
  page.once("dialog", (d) => { asked.push(d.message()); void d.accept(); });
  await page.getByTestId("feature-tree").getByRole("button", { name: "Drop Cube 30" }).click();
  await expect(row(page, "Cube 30")).toHaveCount(0, { timeout: 90_000 });
  expect(asked).toEqual(["Dropping Cube 30 also drops Cube 20 and Cube 10, which sit on it. Drop them too?"]);
  await expect(row(page, "Cube 20")).toHaveCount(0);
  await expect(row(page, "Cube 10")).toHaveCount(0);
  await expect(row(page, "Cube 40")).toHaveClass(/prop/);
});
