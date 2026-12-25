/**
 * A cell of many bodies whose derived files are missing (a parts library's board, as it comes from git) is built again
 * on open without reading the whole knowledge base again for each body: that made the server's memory grow by hundreds
 * of MB (batch 46 item 5). A body made from one just built still gets it.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serverEngine } from "@niulang/engine";
import { newKbFiles } from "@zhinu/kb";
import { afterAll, beforeAll, expect, it } from "vitest";
import { makeHandlers } from "./handlers.ts";

const REPO = join(import.meta.dirname, "../../.."), CELL = "projects/floss-pick/floss-pick", by = "Ben";
let dir: string;
beforeAll(() => {
  process.env.ZHINU_CONFIG_DIR ??= mkdtempSync(join(tmpdir(), "niulang-rebuild-cfg-"));
  dir = mkdtempSync(join(tmpdir(), "niulang-rebuild-"));
  for (const [p, t] of Object.entries(newKbFiles("Rebuild test"))) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), t);
  }
  cpSync(join(REPO, "fixtures/niulang/floss-pick"), join(dir, CELL), { recursive: true });
});
afterAll(() => {
  serverEngine().close();
  rmSync(dir, { recursive: true, force: true });
});

it("the knowledge base is read a few times for a cell, not once for each of its bodies", { timeout: 120_000 }, async () => {
  const circle = (x: number) => ({ plane: { origin: [x, 100, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, id: `pin-${x}`, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 2 }] });
  const h = makeHandlers(dir, { writerKind: "human" });
  const ids: string[] = [];
  for (const [i, x] of [0, 10, 20, 30, 2].entries()) ids.push((await h["feature.add"]({ item: "floss-pick", newBody: true, feature: { feature: "pad", title: `Pin ${i}`, sketch: circle(x), length: 3 }, by } as never)).body.id);
  // The last pin takes the first one in, which it overlaps: it can only be built after it.
  const joined = await h["feature.add"]({ item: "floss-pick", body: ids[4]!, feature: { feature: "boolean", operation: "join", bodies: [ids[0]!] }, by } as never);
  const volume = joined.tree.result!.volume!;
  expect(joined.tree.result!.status).toBe("ok");
  expect(volume).toBeGreaterThan(Math.PI * 4 * 3 + 1);

  rmSync(join(dir, CELL, "views/3d/derived"), { recursive: true, force: true });
  const fresh = makeHandlers(dir, { writerKind: "human" });
  const view = await fresh["item.get"]({ item: "floss-pick" });
  expect(view.bodies).toHaveLength(6);
  for (const b of view.bodies) expect(existsSync(join(dir, b.step)), b.body.id).toBe(true);
  const built = JSON.parse(readFileSync(join(dir, CELL, "views/3d/derived/builds.json"), "utf8")) as Record<string, { status: string; volume: number }>;
  expect(built[ids[4]!]!.status).toBe("ok");
  expect(built[ids[4]!]!.volume).toBeCloseTo(volume, 6);
  // At first, for the body made from another one, and at the end for the answer (8 before, one a body).
  expect((fresh as unknown as { keptStats(): { reads: number } }).keptStats().reads).toBeLessThanOrEqual(4);
});
