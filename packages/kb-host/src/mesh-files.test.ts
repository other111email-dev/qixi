/** Meshes left without their STEP (batch 41 m1, Niulang 0238): listed by `zhinu kb check`, removed by `--fix`. */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { orphanMeshes, orphanMeshFindings, removeOrphanMeshes } from "./mesh-files.ts";

let dir: string | undefined;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

it("lists a .mesh whose STEP is gone, leaves the others and _kb/local alone, and --fix removes only those", () => {
  dir = mkdtempSync(join(tmpdir(), "mesh-files-"));
  const put = (rel: string) => { mkdirSync(join(dir!, rel, ".."), { recursive: true }); writeFileSync(join(dir!, rel), "x"); };
  put("p/a/views/3d/imported/base.step");
  put("p/a/views/3d/imported/base.step.mesh"); // has its STEP
  put("p/a/views/3d/imported/old.step.mesh"); // its STEP is gone
  put("p/b/views/layout/derived/board.step.mesh"); // gone too
  put("_kb/local/backups/x.step.mesh"); // this machine's backups: not looked at
  expect(orphanMeshes(dir)).toEqual(["p/a/views/3d/imported/old.step.mesh", "p/b/views/layout/derived/board.step.mesh"]);
  expect(orphanMeshFindings(dir).map((f) => f.code)).toEqual(["orphan-mesh", "orphan-mesh"]);
  expect(removeOrphanMeshes(dir)).toHaveLength(2);
  expect(orphanMeshes(dir)).toEqual([]);
  expect(existsSync(join(dir, "p/a/views/3d/imported/base.step.mesh"))).toBe(true);
  expect(existsSync(join(dir, "_kb/local/backups/x.step.mesh"))).toBe(true);
});
