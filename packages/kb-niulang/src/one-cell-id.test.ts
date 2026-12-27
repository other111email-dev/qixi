/**
 * One id and one Workspace list for a cell in both apps (Qixi Q0084), through the session's calls: two cells of the same
 * name in two projects, a cell with both sides or one, and an old name of each kind.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connectSession } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { strengthKb } from "./strength-harness.ts";

let k: Awaited<ReturnType<typeof strengthKb>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown = {}) => k.b.call(m as never, p as never) as Promise<any>;
beforeAll(async () => { k = await strengthKb("all"); }, 60_000);
afterAll(() => k?.close(), 60_000);

const zhinuIds = async () => (await call("cells.list")).map((c: { id: string }) => c.id) as string[];
const niulangIds = async () => (await call("niulang.items.list")).map((c: { id: string }) => c.id) as string[];

it("two cells of the same name in two projects: two ids, the same two in both apps", { timeout: 60_000 }, async () => {
  const { designId: a } = await call("cell.create", { name: "Arm", project: "robot" });
  await expect(call("cell.create", { name: "Arm", project: "crane" })).rejects.toThrow(/already a cell "Arm" here/);
  const { designId: b } = await call("cell.create", { name: "Arm 2", project: "crane" });
  // Two of one name that are there already (made before Q0101, or pulled) stay two.
  const readme = join(k.dir, "projects/crane", b, "README.md");
  writeFileSync(readme, readFileSync(readme, "utf8").replace(/^title: .*$/m, "title: Arm"));
  expect(new Set([a, b]).size).toBe(2);
  for (const id of [a, b]) {
    await call("cell.open", { id }); // Niulang lists a schematic once it has a breadboard
    const v = await call("wiring.get", { fresh: true });
    await call("wiring.write", { wiring: v.wiring, ...(v.hash ? { baseHash: v.hash } : {}), why: "test" });
    expect(await zhinuIds()).toContain(id);
    expect(await niulangIds()).toContain(id);
    expect((await call("cell.open", { id })).designId).toBe(id);
    expect((await call("state.get")).designId).toBe(id);
  }
  const dirs = (await call("kb.cells")).cells.filter((c: { id: string }) => [a, b].includes(c.id)).map((c: { dir: string }) => c.dir.split("/")[1]).sort();
  expect(dirs).toEqual(["crane", "robot"]);
});

it("both sides, and one side: the same id wherever it is listed", { timeout: 120_000 }, async () => {
  expect((await call("examples.add", { id: "knob-arm" })).designId).toBe("knob-arm"); // a schematic and an assembly
  await call("examples.add", { id: "box-with-pins" }); // an assembly alone
  expect(await zhinuIds()).toContain("knob-arm");
  expect(await niulangIds()).toEqual(expect.arrayContaining(["knob-arm", "box-with-pins"]));
  expect(await zhinuIds()).not.toContain("box-with-pins");
  // The one list that has them all, for the Workspace.
  expect((await call("kb.cells")).cells.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(["knob-arm", "box-with-pins"]));
});

it("an old name of each kind opens the cell it meant, in both apps", { timeout: 60_000 }, async () => {
  for (const ref of ["my/knob-arm", "projects/knob-arm/knob-arm", "knob-arm"]) {
    expect((await call("cell.find", { ref })).cell.id).toBe("knob-arm");
    expect((await call("cell.open", { id: ref })).designId).toBe("knob-arm");
    expect((await call("niulang.assembly.get", { item: ref })).item.id).toBe("knob-arm");
    expect((await call("niulang.open", { item: ref })).kind).toBe("assembly");
  }
  expect(await call("cell.find", { ref: "my/nothing" })).toEqual({});
  await expect(call("cell.open", { id: "my/nothing" })).rejects.toThrow(/No (cell|design)/);
  // A window that joins by an old link.
  const w = await connectSession(k.url, { kind: "human", id: "Mei" }, WebSocket as never, 30_000, undefined, { cell: "my/knob-arm" });
  expect(w.hello.designId).toBe("knob-arm");
  w.close();
});

it("one Workspace list: what either app keeps, by any name, is there once", { timeout: 60_000 }, async () => {
  await call("prefs.set", { prefs: { workspace: { cells: ["my/knob-arm", "box-with-pins", "knob-arm"] }, recent: { niulang: [{ id: "knob-arm", at: "2026-12-20T10:00:00Z" }] } } });
  const p = await call("prefs.get");
  expect(p.workspace).toEqual({ cells: ["knob-arm", "box-with-pins"] });
  // A page of an older Qixi, still open, names its own app's list: it adds.
  await call("prefs.set", { prefs: { workspace: { zhinu: ["my/arm"] } } });
  const cells = (await call("prefs.get")).workspace.cells as string[];
  expect(cells.slice(0, 2)).toEqual(["knob-arm", "box-with-pins"]);
  expect(await zhinuIds()).toContain(cells[2]);
});
