/**
 * The Export… form and the agent can't drift (batch 28 e5, D0489): every row of EXPORT_FORMATS names an agent tool
 * that exists (and in the same add-on), and every export tool the agent has is a row of the form.
 */
import { EXPORT_FORMATS, EXPORT_TOOLS } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { TOOLS } from "./tools.ts";

describe("export formats (D0489)", () => {
  const byName = new Map(TOOLS.map((t) => [t.name, t]));
  it("names only agent tools that exist, in the add-on the row says", () => {
    for (const f of EXPORT_FORMATS) {
      const t = byName.get(f.tool);
      expect(t, f.tool).toBeDefined();
      expect((t as { module?: string }).module, `${f.id} → ${f.tool}`).toBe(f.module);
    }
  });
  it("lists every export tool the agent has", () => {
    const exporters = TOOLS.map((t) => t.name).filter((n) => /^export_|^write_.*(fab|jlc)/.test(n));
    expect(exporters.sort()).toEqual([...EXPORT_TOOLS].sort());
  });
  it("puts each row in a section, with unique ids", () => {
    expect(new Set(EXPORT_FORMATS.map((f) => f.id)).size).toBe(EXPORT_FORMATS.length);
    expect(EXPORT_FORMATS.filter((f) => f.section === "make").map((f) => f.id)).toEqual(["jlc", "fab"]);
  });
});
