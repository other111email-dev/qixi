/** An assembly shows one row of its cell's table (Qixi Q0007, batch 27 e10): an option's instance holds the row's cell, or is left out. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";
import { makeHandlers } from "./handlers.ts";

let kb = "";
beforeAll(async () => {
  // No meshes: they are made in the background after an answer, and one could still be writing when the folder is removed
  // at the end (batch 46 item 1, seen on GitHub). Nothing here looks at them.
  process.env.NIULANG_MESHES = "0";
  kb = mkdtempSync(join(tmpdir(), "niulang-rows-"));
  await buildFixture(kb, { kicadCli: false });
}, 60_000);
afterAll(() => rmSync(kb, { recursive: true, force: true }));

it("ecc83-in-enclosure with rows good / bad / bare: the enclosure option per row", async () => {
  const h = makeHandlers(kb);
  const plain = await h["assembly.get"]({ item: "ecc83-in-enclosure" });
  expect(plain.row).toBeUndefined();
  const enclosure = plain.instances.find((i) => i.id === "enclosure")!;
  writeFileSync(
    join(kb, "projects/ecc83-pp/ecc83-in-enclosure/table.jsonl"),
    [
      JSON.stringify({ schemaVersion: 1, options: [{ id: "case", part: enclosure.alias, choices: ["ecc83-enclosure", "ecc83-enclosure-bad", null] }] }),
      JSON.stringify({ row: "good", choices: { case: "ecc83-enclosure" } }),
      JSON.stringify({ row: "bad", choices: { case: "ecc83-enclosure-bad" } }),
      JSON.stringify({ row: "bare", choices: { case: null } }),
    ].join("\n") + "\n",
  );
  const first = await h["assembly.get"]({ item: "ecc83-in-enclosure" });
  expect(first.row).toMatchObject({ row: "good", rows: ["good", "bad", "bare"], applied: [] });
  expect(first.instances.map((i) => i.view.item.id).sort()).toEqual(["ecc83-enclosure", "ecc83-pp"]);
  const bad = await h["assembly.get"]({ item: "ecc83-in-enclosure", row: "bad" });
  expect(bad.instances.map((i) => i.view.item.id).sort()).toEqual(["ecc83-enclosure-bad", "ecc83-pp"]);
  expect(bad.row?.applied).toEqual([`${enclosure.alias} (case) ← ecc83-enclosure-bad`]);
  const bare = await h["assembly.get"]({ item: "ecc83-in-enclosure", row: "bare" });
  expect(bare.instances.map((i) => i.view.item.id)).toEqual(["ecc83-pp"]);
  // An unknown row or a broken table: as drawn, with the reason (the assembly still opens).
  const nope = await h["assembly.get"]({ item: "ecc83-in-enclosure", row: "nope" });
  expect(nope.row).toBeUndefined();
  expect(nope.rowError).toMatch(/configs: good, bad, bare/);
  expect(nope.instances).toHaveLength(2);
  writeFileSync(join(kb, "projects/ecc83-pp/ecc83-in-enclosure/table.jsonl"), "{broken\n");
  const broken = await h["assembly.get"]({ item: "ecc83-in-enclosure" });
  expect(broken.rowError).toMatch(/line 1: not JSON/);
  expect(broken.instances).toHaveLength(2);
});

it("BOM & configs (Q0022): the assembly follows its config's parts: not fitted, none, the part's own config", async () => {
  const h = makeHandlers(kb);
  const plain = await h["assembly.get"]({ item: "ecc83-in-enclosure" });
  const [a, b] = plain.instances;
  const dir = join(kb, "projects/ecc83-pp/ecc83-in-enclosure");
  rmSync(join(dir, "table.jsonl"), { force: true });
  mkdirSync(join(dir, "views/config"), { recursive: true });
  writeFileSync(
    join(dir, "views/config/config.jsonl"),
    [
      JSON.stringify({ kind: "config", schemaVersion: 2, default: "full" }),
      JSON.stringify({ config: "full" }),
      JSON.stringify({ config: "short", basedOn: "full", parts: { [a!.alias]: { config: "short" } } }),
      JSON.stringify({ config: "other", basedOn: "short", parts: { [a!.alias]: { replace: "ecc83-enclosure-bad" } } }),
      JSON.stringify({ config: "bare", basedOn: "full", parts: { [b!.alias]: { fitted: false } } }),
      JSON.stringify({ config: "none", parts: { [b!.alias]: { replace: null } } }),
    ].join("\n") + "\n",
  );
  try {
    const short = await h["assembly.get"]({ item: "ecc83-in-enclosure", row: "short" });
    expect(short.instances.find((i) => i.alias === a!.alias)?.config).toBe("short");
    expect(short.row?.applied).toEqual([`${a!.alias} config short`]);
    // Another cell in its place: the base's config of the cell that was there isn't one of this one.
    const other = await h["assembly.get"]({ item: "ecc83-in-enclosure", row: "other" });
    expect(other.row?.applied).toEqual([`${a!.alias} ← ecc83-enclosure-bad`]);
    expect(other.instances.find((i) => i.alias === a!.alias)?.config).toBeUndefined();
    const bare = await h["assembly.get"]({ item: "ecc83-in-enclosure", row: "bare" });
    expect(bare.instances.map((i) => i.alias)).toEqual([a!.alias]);
    expect(bare.row?.applied).toEqual([`${b!.alias} not fitted`]);
    const none = await h["assembly.get"]({ item: "ecc83-in-enclosure", row: "none" });
    expect(none.instances.map((i) => i.alias)).toEqual([a!.alias]);
  } finally {
    rmSync(join(dir, "views/config"), { recursive: true, force: true });
  }
});
