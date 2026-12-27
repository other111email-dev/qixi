/** Any cell is one for everybody (Qixi Q0101), Niulang's ways: a new part, sheet metal, an assembly, a library part's new assembly. Two people. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import type { CellThere, Methods, SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { box, outline, strengthKb } from "./strength-harness.ts";

let k: Awaited<ReturnType<typeof strengthKb>>, mei: SessionClient<Methods & NiulangSessionMethods>;
beforeAll(async () => {
  k = await strengthKb("all");
  mei = await k.as({ kind: "human", id: "Mei" });
}, 60_000);
afterAll(async () => { mei?.close(); await k?.close(); }, 60_000);

const refused = async (p: Promise<unknown>): Promise<{ message: string; there: CellThere }> => p.then(() => { throw new Error("it was made"); }, (e) => e as never);
/** Every file of the bracket, with what is in it. */
const tree = () => readdirSync(join(k.dir, "projects/one/bracket"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort().map((f) => [f, readFileSync(f, "base64")]);
const cells = async () => (await k.b.call("kb.cells", {})).cells.map((c) => c.dir).sort();
const pad = (item: string, title: string, more: object = {}) => ({ item, itemTitle: title, sketch: outline("base", box(20, 10)), length: 4, ...more }) as never;

it("a new part under a taken name is refused, and the part that is there isn't padded onto", { timeout: 60_000 }, async () => {
  await k.b.call("niulang.pad", pad("bracket", "Bracket", { newPart: true, project: "one" }));
  const before = await cells(), was = tree();
  const no = await refused(mei.call("niulang.pad", pad("bracket-2", "Bracket", { newPart: true, project: "one" })));
  expect(no.there).toMatchObject({ cell: "bracket", title: "Bracket", dir: "projects/one/bracket", why: "name", schematic: false });
  expect(no.message).toMatch(/already a cell "Bracket" here: bracket\. Everybody works on the same one/);
  await refused(mei.call("niulang.feature.add", { item: "bracket", itemTitle: "Bracket", newPart: true, feature: { feature: "pad", sketch: outline("b", box(5, 5)), length: 3 } } as never));
  expect(tree()).toEqual(was);
  expect(await cells()).toEqual(before);
  // Without `newPart` a pad goes on in the part everybody has, as before.
  await mei.call("niulang.pad", pad("bracket", "Bracket", { newBody: true }));
  expect((await k.b.call("niulang.item.get", { item: "bracket" })).item.id).toBe("bracket");
});

it("two people make one at the same moment: one is made", { timeout: 60_000 }, async () => {
  const r = await Promise.allSettled([k.b, mei].map((c, i) => c.call("niulang.pad", pad("hinge", "Hinge", { newPart: true, project: "h" }))));
  expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect((await cells()).filter((d) => d.includes("hinge"))).toHaveLength(1);
});

it("a new assembly under a taken name, by its title or for a library's part: refused, and nothing is built", { timeout: 60_000 }, async () => {
  await k.b.call("cell.create", { name: "Robot", project: "robots" });
  const before = await cells();
  expect((await refused(mei.call("niulang.assembly.create", { title: "Robot", project: "robots", parts: [] } as never))).there).toMatchObject({ cell: "robot", schematic: true });
  await refused(mei.call("niulang.library.place", { cell: "ISO4762", inputs: { size: "M3", length: "10" }, assemblyTitle: "Robot", project: "robots" } as never));
  expect(await cells()).toEqual(before);
  // Its 3D side is made when that cell is named.
  await mei.call("niulang.assembly.create", { title: "Robot", id: "robot", parts: [] } as never);
  expect(await cells()).toEqual(before);
});

it("two names that only give the same id are two cells", { timeout: 60_000 }, async () => {
  const one = await k.b.call("niulang.assembly.create", { title: "电机 V2", parts: [] } as never), two = await mei.call("niulang.assembly.create", { title: "音箱 V2", parts: [] } as never);
  expect([one.item.id, two.item.id]).toEqual(["v2", "v2-2"]);
  expect((await refused(mei.call("niulang.assembly.create", { title: "电机 v2", parts: [] } as never))).there).toMatchObject({ cell: "v2", title: "电机 V2" });
});

it("the same name in another project: made, with an id of its own, and it says which project has one too", { timeout: 60_000 }, async () => {
  await k.b.call("niulang.pad", pad("lid", "Lid", { newPart: true, project: "box" }));
  expect(await mei.call("niulang.pad", pad("lid-2", "Lid", { newPart: true, project: "case" }))).toMatchObject({ also: { cell: "lid", home: "box" } });
  expect(await mei.call("niulang.assembly.create", { title: "Lid", project: "third", parts: [] } as never)).toMatchObject({ item: { id: "lid-3" }, also: { title: "Lid" } });
  expect((await cells()).filter((d) => /lid/.test(d))).toEqual(["projects/box/lid", "projects/case/lid-2", "projects/third/lid-3"]);
});
