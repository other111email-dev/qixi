/** Niulang on its own reads the knowledge base's one _kb/features.json (Niulang D0048). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { niulangFeaturesFor } from "./features.ts";

const kb = mkdtempSync(join(tmpdir(), "niulang-features-"));
const write = (v: unknown) => { mkdirSync(join(kb, "_kb"), { recursive: true }); writeFileSync(join(kb, "_kb", "features.json"), JSON.stringify(v)); };
afterAll(() => rmSync(kb, { recursive: true, force: true }));

describe("niulangFeaturesFor", () => {
  it("NIULANG_FEATURES first, then the workspace's file (all, niulang-<id>, niulang without an off), else all", () => {
    expect(niulangFeaturesFor(kb, undefined)).toMatchObject({ source: "default" });
    expect(niulangFeaturesFor(kb, undefined).on.has("zhinu-link")).toBe(true);
    expect(niulangFeaturesFor(kb, "core").on.size).toBe(0);
    write({ schemaVersion: 3, on: ["lab"] });
    expect(niulangFeaturesFor(kb, undefined)).toMatchObject({ source: "kb" });
    expect(niulangFeaturesFor(kb, undefined).on.has("zhinu-link")).toBe(false);
    write({ schemaVersion: 2, on: ["niulang"] });
    expect(niulangFeaturesFor(kb, undefined).on.has("zhinu-link")).toBe(true);
    write({ schemaVersion: 3, on: ["niulang"], off: ["niulang-zhinu-link"] });
    expect(niulangFeaturesFor(kb, undefined).on.has("zhinu-link")).toBe(false);
    write({ schemaVersion: 3, on: ["niulang-zhinu-link"] });
    expect(niulangFeaturesFor(kb, undefined).on.has("zhinu-link")).toBe(true);
    write({ schemaVersion: 2, on: [], all: true });
    expect([...niulangFeaturesFor(kb, undefined).on]).toEqual(expect.arrayContaining(["zhinu-link", "mesh"]));
  });
});
