/**
 * An "Imported STEP" feature's original (Niulang D0049) is found where it is: at its `step` path, or where the v6
 * migration put it (`views/3d/imported/`, Qixi Q0008) when the feature still names the old `mechanical/` place.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { importedStepAt } from "./body.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const root = () => {
  const d = mkdtempSync(join(tmpdir(), "niulang-imported-"));
  dirs.push(d);
  return d;
};
const put = (r: string, rel: string) => {
  mkdirSync(dirname(join(r, rel)), { recursive: true });
  writeFileSync(join(r, rel), "ISO-10303-21;\n");
};

it("finds the original at its path, at the v6 place for an old path, and says when it is nowhere", () => {
  const r = root();
  const cell = "projects/p/lid";
  expect(importedStepAt(r, `${cell}/mechanical/lid.imported.step`)).toBeUndefined();
  put(r, `${cell}/views/3d/imported/lid.imported.step`);
  expect(importedStepAt(r, `${cell}/views/3d/imported/lid.imported.step`)).toBe(`${cell}/views/3d/imported/lid.imported.step`);
  expect(importedStepAt(r, `${cell}/mechanical/lid.imported.step`)).toBe(`${cell}/views/3d/imported/lid.imported.step`);
  expect(importedStepAt(r, `${cell}/views/3d/derived/lid.imported.step`)).toBe(`${cell}/views/3d/imported/lid.imported.step`);
});
