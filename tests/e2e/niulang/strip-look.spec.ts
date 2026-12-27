/**
 * The 3D view's key strip is look-and-check only (batch 22 item A, Niulang D0189; Ben, 2026-12-01: "ai do most of the
 * cad drafting, humans mostly reviewing"): idle on a part = Drawing, Section, See through, Ink, Measure, Fit view and
 * Keys and commands Shift+?; an assembly adds Exploded and Play. Modelling, Parameters and Clashes are off the strip but
 * stay on their keys and in the hotkey index (Shift+?). The strip's "Draw" became "Ink" in batch 35 t9 (Qixi Q0030: the 3D
 * window's own ink on the faces; since Q0088 the same Draw as the top bar's).
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5400 npx playwright test -c niulang/playwright.config.ts --workers=1 strip-look.spec.ts
 */
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const rect = (title: string): unknown => ({ title, plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "b", type: "line", from: [0, 0], to: [20, 0] }, { id: "r", type: "line", from: [20, 0], to: [20, 20] },
  { id: "t", type: "line", from: [20, 20], to: [0, 20] }, { id: "l", type: "line", from: [0, 20], to: [0, 0] },
] });
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
/** The strip's entries, by their words (the key chip's text left off). */
const entries = (page: Page) => page.locator('[data-testid="key-strip"] button.key-strip-k').evaluateAll((bs) => bs.map((b) => (b.firstChild?.textContent ?? "").trim()).filter(Boolean));

// What this spec makes: its three cells (e2e-look-box, -lid, -pair) and any project folder made for them, taken out of
// the run's knowledge base copy again, so the specs after it don't see them (batch 35 fixN).
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
let projectsBefore = new Set<string>();
test.beforeEach(() => {
  projectsBefore = new Set(readdirSync(join(root(), "projects")));
});
test.afterEach(() => {
  const projects = join(root(), "projects");
  for (const p of readdirSync(projects, { withFileTypes: true })) {
    if (!p.isDirectory()) continue;
    if (!projectsBefore.has(p.name)) rmSync(join(projects, p.name), { recursive: true, force: true });
    else for (const id of ["e2e-look-box", "e2e-look-lid", "e2e-look-pair"]) rmSync(join(projects, p.name, id), { recursive: true, force: true });
  }
});

test("the idle strip of a part and the strip of an assembly show only look-and-check entries; hidden ones stay on keys and in Shift+?", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item: "e2e-look-box", itemTitle: "Look box", feature: { feature: "pad", title: "Box", sketch: rect("Box"), length: 10 } });
  await ben.call("niulang.feature.add", { item: "e2e-look-lid", itemTitle: "Look lid", feature: { feature: "pad", title: "Lid", sketch: rect("Lid"), length: 2 } });
  await ben.call("niulang.assembly.create", { title: "Look pair", id: "e2e-look-pair", parts: [{ item: "e2e-look-box" }, { item: "e2e-look-lid" }] });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));

  await page.goto("/?item=e2e-look-box");
  await loaded(page);
  await expect(page.getByTestId("key-strip")).toContainText("Fit view");
  expect((await entries(page)).sort()).toEqual(["Drawing", "Fit view", "Ink", "Keys and commands", "Measure", "Section", "See through"]);

  await page.goto("/?item=e2e-look-pair");
  await loaded(page);
  await expect(page.getByTestId("key-strip")).toContainText("Play");
  expect((await entries(page)).sort()).toEqual(["Exploded", "Fit view", "Ink", "Keys and commands", "Measure", "Play", "Section", "See through"]);

  // Hidden from the strip, still reachable: Shift+? finds them by their words, and = opens the parameters on a part.
  await page.getByTestId("viewer").click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("Shift+?");
  const index = page.getByRole("dialog", { name: "Hotkeys" });
  await expect(index).toBeVisible();
  for (const [words, hit] of [["clash", /Check clashes/], ["revolve", /Revolve/], ["parameters", /Parameters and equations/], ["mate", /Draw a mate/]] as const) {
    await index.getByLabel("Type what you want").fill(words);
    await expect(index.locator('[role="option"]').filter({ hasText: hit }).first()).toBeVisible();
  }
  await page.keyboard.press("Escape");

  await page.goto("/?item=e2e-look-box");
  await loaded(page);
  await page.getByTestId("viewer").click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("=");
  await expect(page.getByTestId("params-table")).toBeVisible();
  ben.close();
});
