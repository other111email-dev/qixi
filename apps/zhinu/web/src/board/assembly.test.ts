/** Batch 49 item 1: the assembly Zhinü's layout window shows is read with Niulang's own two questions, and nothing is written. */
import { expect, test } from "vitest";
import { mayMove, readAssembly } from "./assembly.ts";

const inst = { id: "i1", alias: "Stand", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] }, view: { dir: "a/stand", item: { cellKind: "mechanical" }, bodies: [{ body: { id: "b1" } }] } };
function session(assembly: unknown, meshes: unknown[] = []) {
  const asked: string[] = [];
  return { asked, call: (async (m: string) => {
    asked.push(m);
    if (m === "niulang.items.list") return [{ id: "knob-arm", path: "my/knob-arm", dir: "my/knob-arm", folders: ["my/knob-arm/views/schematic"] }];
    if (m === "niulang.open") return { meshes, assembly };
    throw new Error(`asked ${m}`);
  }) as never };
}

test("its parts, by Niulang's id for the cell in that folder", async () => {
  const s = session({ instances: [inst] });
  const a = await readAssembly(s, ["my/knob-arm"]);
  expect(a?.id).toBe("knob-arm");
  expect(a?.bodies.map((b) => b.key)).toEqual(["i1/b1"]);
  expect(a?.routes).toEqual([]);
  expect(s.asked).toEqual(["niulang.items.list", "niulang.open"]);
});

test("none where the cell has no assembly, or isn't one of Niulang's", async () => {
  expect(await readAssembly(session(undefined), ["my/knob-arm"])).toBeNull();
  expect(await readAssembly(session({ instances: [inst] }), ["my/other"])).toBeNull();
});

test("a STEP replaced under the same name is another shape", async () => {
  const of = async (hash: string) => JSON.stringify(await readAssembly(session({ instances: [inst] }, [{ step: "a/stand/s.step", mesh: true, hash }]), ["my/knob-arm"]));
  expect(await of("1")).toBe(await of("1"));
  expect(await of("1")).not.toBe(await of("2"));
});

test("read again for its own files and its parts', and when cells come back named by nothing else", () => {
  const c = (paths: string[], created: string[] = []) => ({ paths, items: { created } }), dirs = ["p/arm/stand"];
  for (const p of ["p/arm/arm/views/assembly/assembly.jsonl", "p/arm/arm/views/assembly", "p/arm/arm/views", "p/arm/stand/views/3d/s.step", "p/arm/stand", "p/arm"]) expect(mayMove(c([p]), dirs), p).toBe(true);
  expect(mayMove(c(["p/arm/arm/README.md"], ["p/arm/arm"]), [])).toBe(true);
  for (const p of ["p/arm/arm/views/3d/3d.jsonl", "p/arm/stand-old/README.md"]) expect(mayMove(c([p]), dirs), p).toBe(false);
});
