/**
 * Today's Knob arm and Box with two pins beside an older copy (batch 49 item 4): their cells find each other by id, so
 * the new ones get ids of their own in every file; the old project keeps every byte, and both work.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { cellIndex, duplicateCellIds } from "@zhinu/kb-host";
import { extractFile } from "@zhinu/kb";
import { strengthKb } from "./strength-harness.ts";

let k: Awaited<ReturnType<typeof strengthKb>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown = {}) => k.b.call(m as never, p as never) as Promise<any>;
beforeAll(async () => { k = await strengthKb("all"); }, 60_000);
afterAll(() => k?.close(), 60_000);

const files = (dir: string) => readdirSync(join(k.dir, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(k.dir.length + 1).replaceAll("\\", "/")).sort();
const bytes = (dir: string) => Object.fromEntries(files(dir).map((f) => [f, readFileSync(join(k.dir, f), "base64")]));
/** Ids of records two files share: the knowledge base takes only the first of each (packages/kb write.ts). */
function shared(a: string, b: string): string[] {
  const ids = (dir: string) => new Set(files(dir).filter((f) => /\.(jsonl?|md)$/.test(f) && !/\/history\//.test(f)).flatMap((path) => extractFile({ path, size: 1, stamp: "" }, readFileSync(join(k.dir, path), "utf8")).nodes.filter((n) => n.explicitId && !["entry", "data"].includes(n.kind)).map((n) => n.id)));
  const mine = ids(a);
  return [...ids(b)].filter((x) => mine.has(x));
}
const older = (cell: string) => {
  const f = join(k.dir, "projects", cell, `${cell}.cell`, "README.md");
  writeFileSync(f, readFileSync(f, "utf8").replace(/^exampleVersion: .*$/m, "exampleVersion: 0.5"));
};

it("Knob arm: schematic, program, parts and assembly beside the old ones, and its servo turns its own arm", { timeout: 120_000 }, async () => {
  await call("examples.add", { id: "knob-arm" });
  older("knob-arm");
  const before = bytes("projects/knob-arm");
  expect((await call("examples.newer", { cell: "knob-arm" })).newer.text).toBe("Qixi's example Knob arm was updated after this one was added.");
  const { designId, made } = await call("examples.add", { id: "knob-arm", another: true });
  expect([designId, made]).toEqual(["knob-arm-2", true]);
  expect(bytes("projects/knob-arm")).toEqual(before);
  expect(readdirSync(join(k.dir, "projects/knob-arm-2")).filter((x) => x !== "README.md" && !x.startsWith(".")).sort()).toEqual(["knob-arm-2-arm.cell", "knob-arm-2-servo.cell", "knob-arm-2-stand.cell", "knob-arm-2-weight.cell", "knob-arm-2.cell"]);
  expect([...duplicateCellIds(k.dir, cellIndex(k.dir))]).toEqual([]);
  expect(shared("projects/knob-arm", "projects/knob-arm-2")).toEqual([]);
  // What the new one names is its own.
  const a = await call("niulang.assembly.get", { item: "knob-arm-2" });
  for (const p of ["arm", "servo", "stand", "weight"]) expect(JSON.stringify(a.instances)).toContain(`"knob-arm-2-${p}"`);
  expect(JSON.stringify(a)).not.toMatch(/knob-arm(?!-2)/);
  await call("cell.open", { id: designId });
  const [servo] = (await call("arms.get")).servos;
  expect(servo).toMatchObject({ ref: "M1", missing: [], arm: { assembly: "knob-arm-2" } });
  expect((await call("arms.of", { assembly: "knob-arm" })).cells.filter((c: { arms: unknown[] }) => c.arms.length).map((c: { cell: string }) => c.cell)).toEqual(["knob-arm"]);
});

it("Box with two pins: its steps are of its own parts, and its bodies need no new build", { timeout: 60_000 }, async () => {
  await call("examples.add", { id: "box-with-pins" });
  older("box-with-pins");
  const before = bytes("projects/box-with-pins");
  const r = await call("examples.add", { id: "box-with-pins", another: true });
  expect(r).toEqual({ designId: "", item: "box-with-pins-2", made: true });
  expect(bytes("projects/box-with-pins")).toEqual(before);
  expect(shared("projects/box-with-pins", "projects/box-with-pins-2")).toEqual([]);
  expect((await call("niulang.assembly.get", { item: "box-with-pins-2" })).instances.length).toBe(4);
  const text = readFileSync(join(k.dir, "projects/box-with-pins-2/box-with-pins-2.cell/knowledge/answers.jsonl"), "utf8");
  expect(text).toContain('"assembly":"box-with-pins-2"');
  expect(text).not.toMatch(/box-with-pins(?!-2)/);
  expect(readFileSync(join(k.dir, "projects/box-with-pins-2/README.md"), "utf8")).toMatch(/^title: Box with two pins 2$/m);
  // Niulang's list offers the new one from now on.
  expect((await call("examples.list", { app: "niulang" })).examples.find((x: { id: string }) => x.id === "box-with-pins").cell).toBe("box-with-pins-2");
});
