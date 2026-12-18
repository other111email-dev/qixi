/**
 * The feature tree inside Items (batch 12 item 9, option A; Niulang D0031–D0034) and the top bar's item
 * dropdown (Zhinü D0294): the bracket of the item's "Done", built through the session as Ben would through
 * the chat, then reviewed and fixed in the GUI: Details edits the first pad and the fillet's references hold,
 * the rollback bar is dragged, a reorder that breaks a dependency is refused in words, a failed fillet keeps
 * the last good shape, and an agent's proposal is a dashed row Ben drops.
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 feature-tree.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { pickDesign } from "../design-picker.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<{ call(m: string, p: unknown): Promise<unknown>; close(): void }>;
const rect = (w: number, h: number, at: [number, number], z: number) => ({ plane: { origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: at, to: [at[0] + w, at[1]] }, { id: "right", type: "line", from: [at[0] + w, at[1]], to: [at[0] + w, at[1] + h] },
  { id: "top", type: "line", from: [at[0] + w, at[1] + h], to: [at[0], at[1] + h] }, { id: "left", type: "line", from: [at[0], at[1] + h], to: at },
] });
const corners = [["left", "bottom"], ["bottom", "right"], ["right", "top"], ["top", "left"]];
const row = (page: Page, title: string) => page.locator(".nl-feat", { hasText: title });
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

test("Niulang: a part's feature tree in Items, edited in Details, rolled back, reordered, failing, with an agent's proposal", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const add = (feature: unknown) => ben.call("niulang.feature.add", { item: "e2e-bracket", itemTitle: "E2E bracket", feature });
  await add({ feature: "pad", title: "Plate", sketch: rect(60, 40, [0, 0], 0), length: 6 });
  await add({ feature: "pad", title: "Boss", sketch: rect(20, 20, [20, 10], 6), length: 10 });
  await add({ feature: "pocket", title: "Mounting hole", type: "through-all", sketch: { plane: { origin: [0, 0, 16], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [30, 20], radius: 4 }] } });
  await add({ feature: "fillet", title: "Corners", radius: 3, edges: corners.map(([a, b]) => ({ between: [`ref-e2e-bracket-pad-1-side-${a}`, `ref-e2e-bracket-pad-1-side-${b}`] })) });
  await add({ feature: "chamfer", title: "Hole chamfer", size: 1, edges: [{ between: ["ref-e2e-bracket-pocket-1-side-c", "ref-e2e-bracket-pad-2-end"] }] });

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/");
  // The 3D window's cell pill (batch 26 d14): picking one opens it here (and tells the session, D0027).
  await pickDesign(page, "e2e-bracket", "Cell");
  await expect(page.getByTestId("cell-pill")).toContainText("E2E bracket");
  await loaded(page);
  const tree = page.getByTestId("feature-tree");
  for (const t of ["Plate", "Boss", "Mounting hole", "Corners", "Hole chamfer"]) await expect(row(page, t)).toHaveAttribute("data-status", "ok");
  await row(page, "Boss").click();
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/feature-tree.png` });

  // Click the first pad: its card shows its parameters (Niulang D0109); change the length, and the fillet's refs still hold.
  await row(page, "Plate").click();
  const details = page.getByTestId("feature-card");
  await expect(details).toContainText("Plate");
  await expect(details).toContainText("Used by: Boss (1 ref) Corners"); // Boss is sketched on its top face (Niulang D0082)
  await details.getByLabel("length").fill("8");
  await details.getByLabel("length").press("Enter");
  await expect(details.getByLabel("length")).toHaveValue("8", { timeout: 60_000 });
  await expect(row(page, "Corners")).toHaveAttribute("data-status", "ok");
  await expect(row(page, "Hole chamfer")).toHaveAttribute("data-status", "ok");

  // Roll back to the pocket (right-click; the "end" mark shows only when rolled back, Niulang D0110): the two after it
  // are rolled back, the mark is there to drag; then roll forward from the menu.
  await expect(page.getByRole("slider", { name: /Rollback mark/ })).toHaveCount(0);
  await row(page, "Mounting hole").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Roll back to here" }).click();
  await expect(row(page, "Corners")).toHaveAttribute("data-status", "rolled-back", { timeout: 60_000 });
  await expect(row(page, "Hole chamfer")).toHaveAttribute("data-status", "rolled-back");
  await expect(page.getByRole("slider", { name: /Rollback mark/ })).toBeVisible();
  await row(page, "Hole chamfer").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Roll forward to the end" }).click();
  await expect(row(page, "Hole chamfer")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });

  // Reorder with Alt+↑: once is fine (the chamfer only needs the hole and the boss before it), twice breaks a dependency and is refused, in words.
  await row(page, "Hole chamfer").focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(tree.locator(".nl-feat").nth(3)).toContainText("Hole chamfer", { timeout: 60_000 });
  await row(page, "Hole chamfer").focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(page.locator(".nl-error")).toContainText("Can't move Hole chamfer there: Hole chamfer (chamfer) uses a face made by Mounting hole");

  // A fillet too big fails: red row and words in Details (it is last now; body.test.ts checks that later ones wait).
  await row(page, "Corners").click();
  await details.getByLabel("radius").fill("30");
  await details.getByLabel("radius").press("Enter");
  await expect(row(page, "Corners")).toHaveAttribute("data-status", "failed", { timeout: 60_000 });
  await expect(details.getByRole("alert")).toContainText("The part shows the last good shape");
  await details.getByLabel("radius").fill("3");
  await details.getByLabel("radius").press("Enter");
  await expect(row(page, "Corners")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });

  // An agent proposes a fillet: after switching away and back, it is a dashed row with ✓ / ✕; Ben drops it.
  const agent = await session({ kind: "agent", id: "e2e-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" });
  await agent.call("niulang.feature.add", { item: "e2e-bracket", feature: { feature: "fillet", title: "Boss base", radius: 1, edges: [{ between: ["ref-e2e-bracket-pad-2-side-left", "ref-e2e-bracket-pad-1-end"] }] }, reason: "soften the boss's base", inferred: ["radius"] });
  // (The enclosure is another project: not in the bracket's dropdown, Niulang D0077; the URL switches.)
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  await page.goto("/?item=e2e-bracket");
  await loaded(page);
  await expect(row(page, "Boss base")).toHaveClass(/prop/);
  await row(page, "Boss base").click();
  await expect(details.getByTestId("feature-proposal")).toContainText("proposed add by qwen3-coder-30b: soften the boss's base");
  await expect(details.getByLabel("radius")).toHaveClass(/inferred/);
  await tree.getByRole("button", { name: "Drop Boss base" }).click();
  await expect(row(page, "Boss base")).toHaveCount(0, { timeout: 60_000 });
  ben.close();
  agent.close();
});
