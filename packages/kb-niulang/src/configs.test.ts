/** Niulang's configurations in the config view (Qixi Q0021): removing or renaming one never leaves a config dangling (review of g10). */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cellTableText, parseCellTable } from "@zhinu/core";
import { readCellTableText, writeCellTableText } from "@zhinu/kb-host";
import { afterAll, expect, it } from "vitest";
import { configurationsOf, writeConfigurations } from "./configs.ts";

const root = mkdtempSync(join(tmpdir(), "niulang-configs-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

it("a configuration another config is based on, or the default, keeps its config (without params) when removed", () => {
  const cell = "mech/bracket";
  writeConfigurations(root, cell, [{ name: "short", values: { L: "20" } }, { name: "long", values: { L: "40" } }, { name: "wide", values: { W: "30" } }]);
  // A Zhinü config based on "short"; the default is "long".
  const t = parseCellTable(readCellTableText(root, cell)!);
  t.rows.push({ row: "short-brass", basedOn: "short", changes: { H1: { fields: { Value: "brass" } } } });
  t.default = "long";
  writeCellTableText(root, cell, cellTableText(t));
  // All three configurations removed (the parameter table emptied, or renamed to others).
  writeConfigurations(root, cell, [{ name: "tall", values: { H: "9" } }]);
  const after = parseCellTable(readCellTableText(root, cell)!);
  expect(after.rows.map((r) => r.row)).toEqual(["short", "long", "short-brass", "tall"]);
  expect(after.rows.find((r) => r.row === "short")!.params).toBeUndefined();
  expect(after.default).toBe("long");
  // "wide", which nothing named, is gone; only "tall" is still a configuration.
  expect(configurationsOf(root, cell)!.map((c) => c.name)).toEqual(["tall"]);
});
