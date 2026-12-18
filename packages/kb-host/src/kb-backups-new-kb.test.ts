/**
 * Batch 34's review leftovers on the kb migrations, fixed in batch 35 r1 (k2 #7, d2 #4): a re-run never overwrites an
 * earlier run's backup (its own folder, by time), and a knowledge base made today records the steps it already has
 * (`kbV13Steps`…`kbV17Steps`), so the migrations have nothing to run, log or record on it.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { NEW_KB_STEPS, newKbFiles } from "@zhinu/kb";
import { afterEach, describe, expect, it } from "vitest";
import { initKb } from "./index.ts";
import { backupPathFor, migrateKbV14, V14_BACKUP, V14_STEPS } from "./kb-v14.ts";
import { migrateKbV13, V13_STEPS } from "./kb-v13.ts";
import { migrateKbV15, V15_STEPS } from "./kb-v15.ts";
import { migrateKbV16, V16_STEPS } from "./kb-v16.ts";
import { migrateKbV17, V17_STEPS } from "./kb-v17.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "kb-r1-"));
  dirs.push(d);
  return d;
};
const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");

const OWNERSHIP = (note: string) => `---
id: kb-ownership
kind: ownership
mode: warn
rules:
  - kinds: [mechanical-body, named-ref, assembly, mate]
    home: ["projects/**/views/3d/**"]
    owner: mechanical engineering
---
# Ownership

${note}
`;

describe("a re-run never overwrites an earlier backup", () => {
  it("backupPathFor: the usual place when free or holding the same text, else this run's own folder", () => {
    const kb = tmp();
    const ctx = { kb, now: "2026-12-13T05:00:00.000Z" };
    expect(backupPathFor(ctx, V14_BACKUP, "_kb/ownership.md", "a")).toBe(`${V14_BACKUP}/_kb/ownership.md`);
    put(kb, `${V14_BACKUP}/_kb/ownership.md`, "a");
    expect(backupPathFor(ctx, V14_BACKUP, "_kb/ownership.md", "a")).toBe(`${V14_BACKUP}/_kb/ownership.md`);
    expect(backupPathFor(ctx, V14_BACKUP, "_kb/ownership.md", "b")).toBe(`${V14_BACKUP}-2026-12-13T05-00-00-000Z/_kb/ownership.md`);
  });

  it("kb v14 run again on a changed ownership file keeps the first backup and writes its own", () => {
    const kb = tmp();
    put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 13, name: "T", kbV13Steps: ["sheet-notes"] }));
    const first = OWNERSHIP("first text");
    put(kb, "_kb/ownership.md", first);
    const r1 = migrateKbV14(kb, { now: "2026-12-13T01:00:00.000Z" });
    expect(r1.already).toBe(false);
    expect(read(kb, `${V14_BACKUP}/_kb/ownership.md`)).toBe(first);
    // Someone put an older-style file back and the step is run again (kbV14Steps lost): the first backup stays.
    const second = OWNERSHIP("second text");
    put(kb, "_kb/ownership.md", second);
    put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 13, name: "T", kbV13Steps: ["sheet-notes"] }));
    const r2 = migrateKbV14(kb, { now: "2026-12-13T02:00:00.000Z" });
    expect(r2.already).toBe(false);
    expect(read(kb, `${V14_BACKUP}/_kb/ownership.md`)).toBe(first);
    expect(read(kb, `${V14_BACKUP}-2026-12-13T02-00-00-000Z/_kb/ownership.md`)).toBe(second);
    expect(r2.notes.join("\n")).toMatch(/an earlier backup is in/);
  });
});

describe("a knowledge base made today records the steps it has (kbV13Steps…kbV17Steps)", () => {
  it("NEW_KB_STEPS names exactly the step lists' ids", () => {
    expect(NEW_KB_STEPS).toEqual({
      kbV13Steps: V13_STEPS.map((s) => s.id),
      kbV14Steps: V14_STEPS.map((s) => s.id),
      kbV15Steps: V15_STEPS.map((s) => s.id),
      kbV16Steps: V16_STEPS.map((s) => s.id),
      kbV17Steps: V17_STEPS.map((s) => s.id),
    });
  });

  it("the migrations have nothing to run, log or record on a new base", () => {
    const kb = tmp();
    initKb(kb, newKbFiles("new"));
    const cfg = JSON.parse(read(kb, "_kb/kb.json"));
    for (const [k, v] of Object.entries(NEW_KB_STEPS)) expect(cfg[k]).toEqual(v);
    const before = read(kb, "_kb/kb.json");
    for (const m of [migrateKbV13, migrateKbV14, migrateKbV15, migrateKbV16, migrateKbV17]) expect(m(kb).already).toBe(true);
    expect(read(kb, "_kb/kb.json")).toBe(before);
    const logs = existsSync(join(kb, "_kb/local/migrations")) ? readdirSync(join(kb, "_kb/local/migrations")).filter((f) => /kb-v1[3-7]-/.test(f)) : [];
    expect(logs).toEqual([]);
  });
});
