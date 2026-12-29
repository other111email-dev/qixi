/** Niulang's Item dropdown (batch 16 item 12, Niulang D0106): This project, Recent, All by kind. */
import { describe, expect, it } from "vitest";
import { itemSections, thisProject } from "./item-sections.ts";

const items = [
  { id: "ecc83-enclosure", title: "ECC83 enclosure", cellKind: "mechanical" as const, dir: "products/ecc83-enclosure" },
  { id: "ecc83-in-enclosure", title: "ECC83 board in its enclosure", cellKind: "assembly" as const, dir: "products/ecc83-in-enclosure", children: ["ecc83-pp", "ecc83-enclosure"] },
  { id: "ecc83-pp", title: "ECC83 push-pull preamp board", cellKind: "board" as const, dir: "products/ecc83-pp" },
  { id: "floss-pick", title: "Floss pick", cellKind: "mechanical" as const, dir: "products/floss-pick" },
  { id: "tnp-demo", title: "TNP demo", cellKind: "mechanical" as const, dir: "products/tnp-demo" },
];

describe("Niulang's Item dropdown", () => {
  it("This project: the open item and what assemblies join to it; a lone part alone; nothing open: none", () => {
    expect(thisProject(items, "ecc83-pp").map((i) => i.id).sort()).toEqual(["ecc83-enclosure", "ecc83-in-enclosure", "ecc83-pp"]);
    expect(thisProject(items, "tnp-demo").map((i) => i.id)).toEqual(["tnp-demo"]);
    expect(thisProject(items, undefined)).toEqual([]);
    expect(thisProject(items, "not-there")).toEqual([]);
  });

  it("the TNP demo open: it under This project, the others opened last under Recent, every item under All by kind", () => {
    const now = Date.parse("2026-11-27T12:00:00Z");
    const s = itemSections(items, "tnp-demo", [{ id: "tnp-demo", at: "2026-11-27T11:59:00Z" }, { id: "floss-pick", at: "2026-11-27T11:00:00Z" }], now);
    expect(s.map((x) => x.id)).toEqual(["project", "recent", "all"]);
    expect(s[0]!.items).toEqual([{ id: "tnp-demo", label: "TNP demo", hint: "part" }]);
    expect(s[1]!.items.map((i) => `${i.id} ${i.hint}`)).toEqual(["floss-pick 1 h ago"]);
    expect(s[2]!.items.map((i) => `${i.group}: ${i.label}`)).toEqual([
      "Assemblies: ECC83 board in its enclosure",
      "Parts and enclosures: ECC83 enclosure", "Parts and enclosures: Floss pick", "Parts and enclosures: TNP demo",
      "Boards (Zhinü): ECC83 push-pull preamp board",
    ]);
    expect(s[2]!.note).toBe("5 cells");
  });

  it("with projects (Niulang D0116): This project is the open item's project folder, titled; All by project, its board first", () => {
    const ecc = { folder: "ecc83-pp", title: "ECC83 preamp" };
    const rows = [
      { id: "ecc83-enclosure", title: "ECC83 enclosure", cellKind: "mechanical" as const, dir: "projects/ecc83-pp/ecc83-enclosure", project: ecc },
      { id: "ecc83-pp", title: "ECC83 push-pull preamp board", cellKind: "board" as const, dir: "projects/ecc83-pp/ecc83-pp", project: ecc },
      { id: "lid-v2", title: "Lid v2", cellKind: "mechanical" as const, dir: "projects/ecc83-pp/lid-v2", project: ecc },
      { id: "floss-pick", title: "Floss pick", cellKind: "mechanical" as const, dir: "projects/floss-pick/floss-pick", project: { folder: "floss-pick", title: "Floss pick" } },
      { id: "old", title: "Old part", cellKind: "mechanical" as const, dir: "products/old" },
    ];
    // lid-v2 isn't in any assembly: it is in the project all the same.
    expect(thisProject(rows, "ecc83-enclosure").map((i) => i.id)).toEqual(["ecc83-enclosure", "ecc83-pp", "lid-v2"]);
    const s = itemSections(rows, "lid-v2", []);
    expect(s[0]!.note).toBe("ECC83 preamp");
    expect(s[1]!.items.map((i) => `${i.group}: ${i.label}`)).toEqual([
      "ECC83 preamp: ECC83 push-pull preamp board", "ECC83 preamp: ECC83 enclosure", "ECC83 preamp: Lid v2",
      "Floss pick: Floss pick",
      "No project: Old part",
    ]);
    expect(s[1]!.note).toBe("5 cells in 2 projects");
  });
});
