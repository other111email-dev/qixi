/** A project's file with a 3D cell that is here too (Qixi Q0063): whatever is chosen, the cell here can still be edited. */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Actor, CopyChoice } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { afterAll, expect, it } from "vitest";
import { packProject } from "../../server/src/project-copy/pack.ts";
import { planProject } from "../../server/src/project-copy/plan.ts";
import { takeProject } from "../../server/src/project-copy/take.ts";
import { unpackProject } from "../../server/src/project-copy/unpack.ts";
import { readNodeMap, writeViewNodes } from "./view-store.ts";

const dir = mkdtempSync(join(tmpdir(), "zhinu-both-")), kb = join(dir, "kb"), CELL = "projects/swing/swing-arm", VIEW = `${CELL}/views/3d/3d.jsonl`;
const ben: Actor = { kind: "human", id: "Ben" }, at = "2026-12-25T12:00:00.000Z";
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const edit = async (note: string) => {
  const node = Object.values(readNodeMap(kb, VIEW)).find((n) => n["kind"] === "parameters")!;
  return (await writeViewNodes(kb, [{ path: VIEW, node: { ...node, note } }], ben))[0]!;
};

it("a 3D cell isn't kept twice, so the one that was here is still edited", async () => {
  for (const [p, t] of Object.entries(newKbFiles("t"))) {
    mkdirSync(dirname(join(kb, p)), { recursive: true });
    writeFileSync(join(kb, p), t);
  }
  cpSync(join(import.meta.dirname, "../../../fixtures/examples/swing-arm/project"), join(kb, "projects/swing"), { recursive: true });
  await packProject({ kb, project: "swing", chats: false, by: "Ben", at, out: join(dir, "f.qixi") });
  expect(await edit("changed after sending")).toMatchObject({ written: true });
  const take = async (n: number, choice: CopyChoice) => {
    const un = await unpackProject(join(dir, "f.qixi"), join(dir, `un${n}`)), p = await planProject(kb, un, { id: "x" }), item = p.plan.items.find((i) => i.kind === "cell")!;
    expect(item).toMatchObject({ state: "different", choices: ["mine", "theirs"], note: expect.stringMatching(/Keeping both isn't possible yet.*views\/3d\/3d\.jsonl/) as string });
    return takeProject({ kb, actor: ben, by: "Ben", at, flush: () => undefined, putAway: () => () => undefined }, un, p, { [item.key]: choice });
  };
  await expect(take(1, "both")).rejects.toThrow(/choose one of mine, theirs/);
  expect(await edit("after both was refused")).toMatchObject({ written: true });
  await take(2, "theirs");
  expect(await edit("after taking theirs")).toMatchObject({ written: true });
}, 60_000);
