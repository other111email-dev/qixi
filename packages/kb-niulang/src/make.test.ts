/** "Can it be made?" (batch 44 n1, Niulang 0250) through the session's commands: STEP and mesh bodies, how a part is made, whose limits. */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { box, plateWithHole, stlBinary } from "@qixi/step/testing/meshes";
import { describe, expect, it } from "vitest";
import { niulangAccess } from "./session-addon.ts";
import { circle, JLC, makeBench, pad, plate, rect, through } from "./make-testing.ts";

describe("can it be made: bodies, making and limits", () => {
  const { part, check, only, tool, dir, b } = makeBench();

  it("STEP and mesh bodies: the same answer, or a plain word why not", async () => {
    const src = await part([plate, pad("Pin", 5, circle(20, 15, 1), 6)]);
    const x = await b().call("niulang.export.mesh", { item: src.item, format: "step" });
    const step = await b().call("niulang.step.import", { file: "given.step", data: readFileSync(join(dir(), x.file)).toString("base64") });
    const itemOf = (r: unknown) => (r as { item: string | { id: string } }).item, idOf = (r: unknown) => { const i = itemOf(r); return typeof i === "string" ? i : i.id; };
    expect(only(await check(idOf(step), JLC))).toMatchObject([{ check: "pin", value: 2 }]);
    const send = (file: string, t: Parameters<typeof stlBinary>[0]) => b().call("niulang.step.import", { file, another: true, unit: "mm", data: Buffer.from(stlBinary(t)).toString("base64") });
    // 40 × 40 × 6, hole Ø8; then 1 mm thick with a Ø2 hole.
    const good = await check(idOf(await send("good.stl", plateWithHole(40, 6, 4, 48))), JLC);
    expect(only(good), good.text).toEqual([]);
    expect(good.text).toMatch(/A mesh: judged by its own flat triangles/);
    const thin = only(await check(idOf(await send("thin.stl", plateWithHole(40, 1, 1, 48))), JLC));
    expect(thin.map((f) => [f.check, f.value])).toEqual([["wall", 1], ["hole-diameter", 2]]);
    const holed = await check(idOf(await send("open.stl", box([0, 0, 0], [10, 10, 10]).slice(2))), JLC);
    expect(holed.bodies[0]!.error).toMatch(/isn't closed.*mend it first/);
    expect(holed.text).toMatch(/not checked/);
    // Nine boxes that touch, as one STEP: said, not judged by the faces inside.
    const many = await b().call("niulang.step.import", { file: "base.step", data: readFileSync(join(import.meta.dirname, "../../../apps/niulang/test/fixture-kb/products/enclosure-good/views/3d/imported/base.step")).toString("base64") });
    expect((await check(idOf(many), JLC)).bodies[0]!.error).toMatch(/several solids that touch each other/);
  }, 180_000);

  it("how it is made is kept on the part: by hand, taken off, by the agent; refusals", async () => {
    const { item, id } = await part([pad("Sheet", 0, rect(0, 0, 20, 20), 0.8)]);
    await expect(b().call("niulang.make.check", { item })).rejects.toThrow(/say first how .* is made/);
    expect((await b().call("niulang.make.get", { item })).technologies.map((t) => t.id)).toEqual(expect.arrayContaining(["jlc3dp-fdm", "prusa-fdm-0.4", "prusa-nextruder-0.4", "jlccnc-cnc-milling"]));
    await expect(b().call("niulang.params.set", { item, making: { process: "milling", technology: "jlc3dp-fdm" } })).rejects.toThrow(/is for 3D printing \(filament\), not CNC milling/);
    await expect(b().call("niulang.params.set", { item, making: { process: "fdm", technology: "nobody" } })).rejects.toThrow(/no technology "nobody"/);
    await expect(b().call("niulang.params.set", { item, making: { process: "fdm", up: [0, 0, 0] } })).rejects.toThrow(/can't be 0, 0, 0/);
    await b().call("niulang.params.set", { item, making: JLC });
    const told = await b().call("niulang.make.check", { item });
    expect(told.text).toMatch(/0\.8 mm thick/);
    // Its stamp stays the part's until something it was judged by changes: the material, the shape.
    const stamp = async () => (await b().call("niulang.make.get", { item })).stamp;
    expect(await stamp()).toBe(told.stamp);
    await b().call("niulang.params.set", { item, material: "pla" });
    const later = await stamp();
    expect(later).not.toBe(told.stamp);
    await b().call("niulang.feature.edit", { feature: id.Sheet!, set: { length: 0.9 } });
    expect(await stamp()).not.toBe(later);
    await b().call("niulang.feature.edit", { feature: id.Sheet!, set: { length: 0.8 } });
    await b().call("niulang.params.set", { item, making: null });
    expect((await b().call("niulang.make.get", { item })).making).toBeUndefined();
    const said = await tool({ item, process: "fdm", technology: "jlc3dp-fdm", up: "+X" });
    expect(said).toMatch(/\+X up, by the limits of JLC3DP/);
    expect(said).toMatch(/niulang_feature_edit \S+, \{"length": 1\.2\}/);
    expect(said).toMatch(/https:\/\/jlc3dp\.com\/help/);
    expect((await b().call("niulang.params.get", { item })).table).toMatchObject({ schemaVersion: 3, making: { process: "fdm", up: [1, 0, 0] } });
    await expect(tool({ item, up: "+X" })).rejects.toThrow(/give `process` too/);
    expect([niulangAccess("niulang.make.get", {}), niulangAccess("niulang.make.check", {})]).toEqual(["viewer", "editor"]);
  }, 120_000);

  it("a workspace's own copy of the limits is the one used; one that can't be read isn't replaced by ours", async () => {
    const { item } = await part([pad("Sheet", 0, rect(0, 0, 20, 20), 2)]);
    const at = join(dir(), "technologies/jlc3dp-fdm");
    if (!existsSync(at)) cpSync(join(import.meta.dirname, "../../board/src/layout/technologies/jlc3dp-fdm"), at, { recursive: true });
    const file = join(at, "technology.json"), was = readFileSync(file, "utf8");
    try {
      const t = JSON.parse(was); t.making.limits.find((l: { check: string }) => l.check === "wall").value = 2.5;
      writeFileSync(file, JSON.stringify(t));
      expect(only(await check(item, JLC))).toMatchObject([{ check: "wall", value: 2, limit: 2.5 }]);
      delete t.making.limits.find((l: { check: string }) => l.check === "wall").cite;
      writeFileSync(file, JSON.stringify(t));
      await expect(check(item, JLC)).rejects.toThrow(/no technology "jlc3dp-fdm".*a limit needs its cite/);
    } finally { writeFileSync(file, was); }
  }, 120_000);

  it("a drilled hole too deep and too small, once a workspace's own file gives those limits", async () => {
    const src = join(import.meta.dirname, "../../board/src/layout/technologies/jlccnc-cnc-milling/technology.json"), at = join(dir(), "technologies/my-shop");
    const t = JSON.parse(readFileSync(src, "utf8"));
    t.id = "my-shop"; t.name = "My shop";
    for (const [c, value] of [["hole-depth", 4], ["hole-diameter", 3]] as const) Object.assign(t.making.limits.find((l: { check: string }) => l.check === c), { value, cite: { source: "A", quote: "made up for this test" } });
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "technology.json"), JSON.stringify(t));
    // 20 mm through: Ø5 is exactly 4 times, Ø4 is 5 times; Ø2.5 in a 5 mm plate is only too small.
    const making = { process: "milling", technology: "my-shop" } as const, block = pad("Block", 0, rect(0, 0, 40, 30), 20);
    expect(only(await check((await part([block, through("Bore", 20, circle(20, 15, 2.5))])).item, making))).toEqual([]);
    expect(only(await check((await part([block, through("Bore", 20, circle(20, 15, 2))])).item, making))).toMatchObject([{ check: "hole-depth", value: 5, limit: 4, depth: 20, width: 4 }]);
    expect(only(await check((await part([plate, through("Bore", 5, circle(20, 15, 1.25))])).item, making))).toMatchObject([{ check: "hole-diameter", value: 2.5, limit: 3 }]);
  }, 120_000);
});
