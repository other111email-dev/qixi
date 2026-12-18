/**
 * Direct edits in the app (batch 12 item 15; Niulang D0049–D0051) on the ECC83 enclosure, whose STEPs have no
 * history: Ben picks the lid's top, presses E, types 2 and Enter; the lid gets a tree ("Imported STEP", then
 * "Push/pull: Lid top face  +2 mm"); Details changes it to 3 mm; it is rolled back and forward. Standoff 1 is
 * deleted and healed through the session, a hole Ben pocketed is moved by an agent (a dashed row Ben keeps).
 * On "ecc83-enclosure-direct", the enclosure copied by real-server.ts, so the specs after it get the enclosure as it was.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5275 npx playwright test -c niulang/playwright.config.ts --workers=1 direct-edit.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<{ call(m: string, p: unknown): Promise<unknown>; close(): void }>;
const row = (page: Page, title: string | RegExp) => page.locator(".nl-feat", { hasText: title });
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

test("Niulang: push/pull the lid's top with E, edit it in its card, roll it back; delete a standoff; keep an agent's moved hole", async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=ecc83-enclosure-direct");
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid
  await page.getByRole("button", { name: "ECC83 enclosure: base", exact: true }).click(); // hide the base…
  await page.getByRole("button", { name: "Fit view" }).click(); // …the lid's top is in the middle
  const box = (await page.getByTestId("viewer").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId("face-card")).toContainText("Face · ECC83 enclosure: lid");
  // The edits are tools in the key strip under the view (Niulang D0104), not buttons in Details.
  const strip = page.getByTestId("key-strip");
  await expect(strip).toContainText("Push/pull");
  await expect(strip).toContainText("Delete face");

  // E: the tool's row under the view opens, its distance box takes the focus; 2, Enter.
  await page.keyboard.press("e");
  const dist = page.getByTestId("tool-row").getByLabel("Distance (mm)");
  await expect(dist).toBeFocused();
  await dist.fill("2");
  await dist.press("Enter");
  await expect(row(page, "Push/pull: Lid top face")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Push/pull: Lid top face")).toContainText("+2 mm");
  await expect(row(page, "Imported STEP").first()).toHaveAttribute("data-status", "ok");

  // Its card: 3 mm.
  await row(page, "Push/pull: Lid top face").click();
  const details = page.getByTestId("feature-details");
  await expect(details).toContainText("Lid top face");
  await details.getByLabel("distance").fill("3");
  await details.getByLabel("distance").press("Enter");
  await expect(row(page, "Push/pull: Lid top face")).toContainText("+3 mm", { timeout: 60_000 });
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/direct-edit.png` });

  // Roll back to the import, then forward.
  const lidTree = page.locator('.nl-body[data-body="body-ecc83-enclosure-direct-lid"]');
  await lidTree.locator(".nl-feat", { hasText: "Imported STEP" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Roll back to here" }).click();
  await expect(row(page, "Push/pull: Lid top face")).toHaveAttribute("data-status", "rolled-back", { timeout: 60_000 });
  await row(page, "Push/pull: Lid top face").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Roll forward to the end" }).click();
  await expect(row(page, "Push/pull: Lid top face")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });

  // Through the session (as the chat would): delete Standoff 1; a hole in the floor; an agent moves it.
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item: "", body: "body-ecc83-enclosure-direct-base", feature: { feature: "direct", op: "delete-faces", faces: ["Standoff 1"] } });
  await ben.call("niulang.feature.add", { item: "ecc83-enclosure-direct", body: "body-ecc83-enclosure-direct-base", feature: { feature: "pocket", title: "Cable hole", type: "through-all", sketch: { plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [30, 30], radius: 2 }] } } });
  const agent = await session({ kind: "agent", id: "chat-e2e", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" });
  await agent.call("niulang.direct", { op: "move", faces: ["ref-ecc83-enclosure-direct-pocket-1-side-c"], move: [0, 5, 0], reason: "clear the board's edge" });
  await page.reload();
  await loaded(page);
  await expect(row(page, "Delete face: Standoff 1")).toHaveAttribute("data-status", "ok");
  await expect(row(page, "Delete face: Standoff 1")).toContainText("healed");
  const moved = row(page, "Move faces: Cable hole side c");
  await expect(moved).toHaveClass(/prop/);
  await moved.getByRole("button", { name: "Keep Move faces: Cable hole side c" }).click();
  await expect(moved).not.toHaveClass(/prop/, { timeout: 60_000 });
  await expect(moved).toHaveAttribute("data-status", "ok");
  ben.close();
  agent.close();
});
