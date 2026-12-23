/**
 * `pnpm niulang meshes <kb>` (batch 41 m1) walks the STEPs a view may show: not the exports, not this machine's
 * `_kb/local`, and not the old `_kb/trash` / `_kb/backups` (batch 41 rn: a mesh written there would change a backup).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { stepsToMesh } from "./cli.ts";

const dir = mkdtempSync(join(tmpdir(), "meshes-cli-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("stepsToMesh", () => {
  it("lists the views' STEPs only", () => {
    for (const f of ["p/c/views/3d/imported/a.step", "p/c/views/3d/b.STP", "p/c/derived/exports/x.step", "_kb/local/backups/1/y.step", "_kb/trash/z.step", "_kb/backups/w.step", ".git/v.step", "p/c/notes.md"]) {
      mkdirSync(join(dir, f, ".."), { recursive: true });
      writeFileSync(join(dir, f), "x");
    }
    expect(stepsToMesh(dir)).toEqual(["p/c/views/3d/b.STP", "p/c/views/3d/imported/a.step"]);
  });
});
