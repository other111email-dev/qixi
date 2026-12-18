/**
 * Niulang in library cells (batch 33 n4, Niulang 0229): a made-up bought part "ZT-01" in a library of the test's own
 * (`libraries/e2e-n4/`), its frame and plunger modelled in the library cell through the session, and its assembly view
 * placing those two bodies next to a made-up plug housing "PHR-T2" supplied with it. Opening the cell in Niulang lists
 * the two bodies as "own body" and the housing with **Supplied** on (named "Supplied with ZT-01"); clicking it buys the housing on its own
 * (assembly.get's parts list gains its line), clicking again puts it back. The test's library is removed after, so the
 * other specs see the fixture as it was. Chain N's port: NIULANG_E2E_PORT=5830.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const root = () => readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
const LIB = "libraries/e2e-n4";
const ZT = "e2e-n4-zt-01";
const PHR = "e2e-n4-phr-t2";
// rectangleSketch({ width: w, height: h }) from @niulang/core, written out (the e2e package doesn't depend on it).
const rect = (w: number, h: number) => ({ kind: "sketch", schemaVersion: 3, title: `Rectangle ${w} × ${h}`, plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [0, 0], to: [w, 0] }, { id: "right", type: "line", from: [w, 0], to: [w, h] },
  { id: "top", type: "line", from: [w, h], to: [0, h] }, { id: "left", type: "line", from: [0, h], to: [0, 0] },
], constraints: [], external: [] });

const cellReadme = (id: string, name: string, text: string) => `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${name}\nlibrary: e2e-n4\nname: ${name}\npartKind: other\nrevision: 1\n---\n\n# ${name}\n\n${text}\n`;

async function session<T>(f: (c: { call(m: string, p: unknown): Promise<unknown> }) => Promise<T>): Promise<T> {
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  try {
    return await f(c as never);
  } finally {
    c.close();
  }
}
type Asm = { bom?: { lines: { cell: string }[]; supplied: { cell: string }[] } };

test.beforeEach(async () => {
  const dir = join(root(), LIB);
  mkdirSync(join(dir, "ZT-01"), { recursive: true });
  mkdirSync(join(dir, "PHR-T2"), { recursive: true });
  writeFileSync(join(dir, "README.md"), "---\nformat: zhinu-library\nschemaVersion: 9\nkind: library\nname: e2e-n4\ntitle: E2E n4 parts\n---\n\nMade-up parts for the n4 e2e spec.\n");
  writeFileSync(join(dir, "ZT-01", "README.md"), cellReadme(ZT, "ZT-01", "Made-up push solenoid (test part)."));
  writeFileSync(join(dir, "PHR-T2", "README.md"), cellReadme(PHR, "PHR-T2", "Made-up plug housing (test part)."));
  await session(async (c) => {
    await c.call("niulang.feature.add", { item: ZT, feature: { feature: "pad", title: "Frame", sketch: rect(20, 12), length: 16 } });
    await c.call("niulang.feature.add", { item: ZT, newBody: true, feature: { feature: "pad", title: "Plunger", sketch: rect(4, 4), length: 30 } });
    await c.call("niulang.feature.add", { item: PHR, feature: { feature: "pad", title: "Housing", sketch: rect(6, 4.5), length: 6 } });
    await c.call("niulang.assembly.create", { title: "ZT-01", id: ZT, parts: [{ body: "Frame" }, { body: "Plunger" }, { item: PHR, supplied: true }] });
  });
});

test.afterEach(() => {
  rmSync(join(root(), LIB), { recursive: true, force: true });
});

test("Niulang: a library cell's assembly places its own bodies and the housing supplied with it; Supplied with toggles its parts-list line", async ({ page }) => {
  const bom = () => session(async (c) => ((await c.call("niulang.assembly.get", { item: ZT })) as Asm).bom);
  expect(await bom()).toMatchObject({ lines: [], supplied: [{ cell: PHR }] });

  await page.goto(`/?item=${ZT}`);
  const tree = page.getByTestId("assembly-tree");
  await expect(tree).toBeVisible({ timeout: 60_000 });
  await expect(tree.locator("[data-instance]")).toHaveCount(3);
  await expect(tree.getByText("own body")).toHaveCount(2);
  const chip = tree.getByRole("button", { name: "Supplied with ZT-01" });
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/library-cell-assembly.png` });

  await chip.click();
  await expect.poll(async () => (await bom())?.lines.map((l) => l.cell), { timeout: 30_000 }).toEqual([PHR]);
  await expect(chip).toHaveAttribute("aria-pressed", "false", { timeout: 30_000 });
  await chip.click();
  await expect.poll(async () => (await bom())?.supplied.map((l) => l.cell), { timeout: 30_000 }).toEqual([PHR]);
});
