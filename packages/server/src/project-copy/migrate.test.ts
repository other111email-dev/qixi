/** An older project file runs every step since the first Qixi that could make one (Q0063): a new knowledge base version has to be added there. */
import { PROJECT_COPY_KB_MIN } from "@zhinu/core";
import { KB_SCHEMA_VERSION } from "@zhinu/kb";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { writeFileSync } from "@zhinu/kb-host/confined-fs";
import { COPY_STEPS, migrateFolder } from "./migrate.ts";

it("every version after the first is a step, in order (read migrate.ts before adding one)", () => {
  expect(COPY_STEPS.map((s) => s.to)).toEqual(Array.from({ length: KB_SCHEMA_VERSION - PROJECT_COPY_KB_MIN }, (_, i) => PROJECT_COPY_KB_MIN + 1 + i));
});

it("only the steps it hasn't had run, and none leaves its folder", () => {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-copy-steps-")), ran: number[] = [];
  try {
    migrateFolder(kb, 22, [22, 23, 24].map((to) => ({ to, run: () => void ran.push(to) })));
    expect(ran).toEqual([23, 24]);
    expect(() => migrateFolder(kb, 21, [{ to: 22, run: (d) => writeFileSync(join(d, "../out"), "x") }])).toThrow(/outside the knowledge base/);
  } finally {
    rmSync(kb, { recursive: true, force: true });
  }
});
