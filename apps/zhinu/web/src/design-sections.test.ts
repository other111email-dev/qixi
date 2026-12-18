/** Zhinü's Design dropdown (batch 16 item 12, D0361; batch 17 items 3–4, D0372): This project, Recent, All by project; only Zhinü designs. */
import { describe, expect, it } from "vitest";
import { allRows, designSections } from "./design-sections.ts";

const designs = [
  { id: "demo/ecc83", label: "KiCad demo: ecc83-pp" },
  { id: "my/rc", label: "rc filter" },
  { id: "fixture/power", label: "Test design: power" },
  { id: "elsewhere/x", label: "Somewhere else" },
];

describe("Zhinü's Design dropdown", () => {
  it("This project: the open design alone (no Niulang rows, D0372); Recent; All grouped, No project last", () => {
    const now = Date.parse("2026-11-27T12:00:00Z");
    const s = designSections(designs, "demo/ecc83", [{ id: "my/rc", at: "2026-11-27T11:55:00Z" }, { id: "gone", at: "2026-11-27T11:00:00Z" }], now);
    expect(s.map((x) => x.id)).toEqual(["project", "recent", "all"]);
    expect(s[0]!.items.map((i) => i.id)).toEqual(["demo/ecc83"]);
    expect(s[1]!.items).toEqual([{ id: "my/rc", label: "rc filter", hint: "5 min ago" }]);
    expect(s[2]!.items.map((i) => i.group)).toEqual(["My cells", "KiCad demos", "Test cells", "No project"]);
    expect(s[2]!.note).toBe("4 cells");
  });

  it("with projects (D0365): This project is the design's project and its other designs, titled; nothing from Niulang", () => {
    const ecc = { folder: "ecc83-pp", title: "ECC83 push-pull preamp" };
    const ds = [
      { id: "demo/ecc83", label: "KiCad demo: ecc83-pp", project: ecc },
      { id: "my/ecc83-psu", label: "ECC83 supply", project: ecc },
      { id: "my/rc", label: "rc filter", project: { folder: "rc", title: "rc" } },
    ];
    const s = designSections(ds, "demo/ecc83", []);
    expect(s[0]!.note).toBe("ECC83 push-pull preamp");
    expect(s[0]!.items.map((i) => `${i.id} | ${i.hint ?? ""}`)).toEqual(["demo/ecc83 | ", "my/ecc83-psu | cell"]);
    expect(s[0]!.items.some((i) => i.id.startsWith("niulang:") || (i.hint ?? "").includes("Niulang"))).toBe(false);
    expect(designSections(ds, "my/rc", [])[0]!.items.map((i) => i.id)).toEqual(["my/rc"]);
  });

  it("All by project like Niulang's (D0372): projects by title, their designs by name, then the rest by where they live", () => {
    const ecc = { folder: "ecc83-pp", title: "ECC83 push-pull preamp" };
    const ds = [
      { id: "fixture/power", label: "Test design: power" },
      { id: "my/zz", label: "zz amp", project: { folder: "amp", title: "Amp" } },
      { id: "my/ecc83-psu", label: "ECC83 supply", project: ecc },
      { id: "demo/ecc83", label: "KiCad demo: ecc83-pp", project: ecc },
      { id: "my/loose", label: "loose sketch" },
    ];
    const { rows, projects } = allRows(ds);
    expect(projects).toBe(2);
    expect(rows.map((r) => `${r.group}: ${r.id}`)).toEqual([
      "Amp: my/zz",
      "ECC83 push-pull preamp: my/ecc83-psu",
      "ECC83 push-pull preamp: demo/ecc83",
      "My cells: my/loose",
      "Test cells: fixture/power",
    ]);
    expect(designSections(ds, undefined, [])[0]!.note).toBe("5 cells in 2 projects");
  });
});
