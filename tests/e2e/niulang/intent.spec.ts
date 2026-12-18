/**
 * Intent in the knowledge base, one click from the feature card (batch 16 item 9; Niulang D0098–D0100): a plate with a hole made
 * through the session with reasons, an intent noted on the hole as the agent does it unasked (Ben's words quoted);
 * clicking the hole's row, its card has its type name and only the basics, and its Knowledge link opens the hole's page in
 * the Knowledge wiki, which says why (Qixi Q0047, batch 38 b9: no History or Knowledge folds on the card any more).
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 intent.spec.ts
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { pickDesign } from "../design-picker.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<{ call(m: string, p: unknown): Promise<unknown>; close(): void }>;
const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const rect = (w: number, h: number) => ({ plane: plane(0), elements: [
  { id: "bottom", type: "line", from: [0, 0], to: [w, 0] }, { id: "right", type: "line", from: [w, 0], to: [w, h] },
  { id: "top", type: "line", from: [w, h], to: [0, h] }, { id: "left", type: "line", from: [0, h], to: [0, 0] },
] });

test("Niulang: the feature card's Knowledge link opens its wiki page, which says why the feature is there", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const agent = await session({ kind: "agent", id: "chat-e2e", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" });
  await ben.call("niulang.feature.add", { item: "e2e-pick", itemTitle: "E2E pick", feature: { feature: "pad", title: "Handle", sketch: rect(60, 12), length: 2 }, reason: "the handle" });
  await ben.call("niulang.feature.add", { item: "e2e-pick", feature: { feature: "pocket", title: "Floss hole", type: "through-all", sketch: { plane: plane(2), elements: [{ id: "c", type: "circle", center: [50, 6], radius: 1 }] } }, reason: "the floss goes through here" });
  await ben.call("niulang.feature.edit", { feature: "e2e-pick-pocket-1", set: { sketch: { plane: plane(2), elements: [{ id: "c", type: "circle", center: [52, 6], radius: 1 }] } }, reason: "closer to the end" });
  await agent.call("niulang.intent.add", { about: ["Floss hole"], kind: "intent", text: "the floss path, across the tip", words: "this way through, perpendicular to what you had done originally" });

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/");
  await pickDesign(page, "e2e-pick", "Cell");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.locator(".nl-feat", { hasText: "Floss hole" }).click();
  // The feature's card (niulang-cards replaced Details): title, type name, only the basics (Qixi Q0047).
  const card = page.getByTestId("feature-card");
  await expect(card.getByTestId("card-title")).toHaveText("Floss hole");
  await expect(card.locator(".nl-card-type")).toContainText("Pocket 1");
  await expect(card.getByRole("button", { name: "History" })).toHaveCount(0);
  await expect(card.getByTestId("feature-why")).toHaveCount(0);
  // Its Knowledge link: the hole's page in the wiki, with the why.
  await card.getByTestId("card-knowledge").click();
  const wiki = page.locator(".wiki");
  await expect(wiki.locator(".wiki-art h2")).toHaveText("Floss hole", { timeout: 30_000 });
  await expect(wiki.locator(".wiki-art")).toContainText("the floss path, across the tip");
  ben.close();
  agent.close();
});

const square = (side: number, z: number) => {
  const h = side / 2;
  return { plane: plane(z), elements: [
    { id: "bottom", type: "line", from: [-h, -h], to: [h, -h] }, { id: "right", type: "line", from: [h, -h], to: [h, h] },
    { id: "top", type: "line", from: [h, h], to: [-h, h] }, { id: "left", type: "line", from: [-h, h], to: [-h, -h] },
  ] };
};

test("Niulang: one statement about four cubes is one note; each cube's wiki page shows it (Qixi Q0013, Q0047)", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const agent = await session({ kind: "agent", id: "chat-e2e", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" });
  let z = 0;
  for (const side of [40, 30, 20, 10]) {
    await ben.call("niulang.feature.add", { item: "e2e-cube-pyramid", itemTitle: "E2E cube pyramid", feature: { feature: "pad", title: `Cube ${side} mm`, sketch: square(side, z), length: side } });
    z += side;
  }
  const said = "this cube pyramid is supposed to have top smallest cube red, then next cube green, then blue, and bottom largest is white";
  await agent.call("niulang.intent.add", { about: [], kind: "intent", text: "top to bottom: red, green, blue, white", words: said,
    parts: [{ about: "Cube 10 mm", value: "red" }, { about: "Cube 20 mm", value: "green" }, { about: "Cube 30 mm", value: "blue" }, { about: "Cube 40 mm", value: "white" }] });

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/");
  await pickDesign(page, "e2e-cube-pyramid", "Cell");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.locator(".nl-feat", { hasText: "Cube 20 mm" }).click();
  const card = page.getByTestId("feature-card");
  await expect(card.getByTestId("card-title")).toHaveText("Cube 20 mm");
  // What's known is the cube's page in the Knowledge wiki (Qixi Q0047): the note's part for this cube.
  await card.getByTestId("card-knowledge").click();
  const wiki = page.locator(".wiki");
  await expect(wiki.locator(".wiki-art h2")).toHaveText("Cube 20 mm", { timeout: 30_000 });
  await expect(wiki.locator(".wiki-art")).toContainText("top to bottom: red, green, blue, white");
  ben.close();
  agent.close();
});
