/** The shared dropdown's sections and lines (batch 16 item 12, Zhinü D0361, Niulang D0106). */
import { describe, expect, it } from "vitest";
import { type PickerItem, pickerRows } from "./DesignPicker.tsx";
import { groupRows, pickerSections, recentRows } from "./picker-sections.ts";

const items: PickerItem[] = ["a1", "a2", "a3", "a4", "a5", "a6"].map((id) => ({ id, label: `Part ${id}`, group: "Parts" })).concat([{ id: "b1", label: "Board one", group: "Boards" }]);
const lines = (rows: ReturnType<typeof pickerRows>) => rows.map((r) => (r.kind === "option" ? `${r.section}:${r.item.id}` : r.kind === "more" ? `+${r.n}` : r.kind === "section" ? `[${r.title}]` : r.kind === "group" ? `(${r.title})` : "—"));

describe("the dropdown's lines", () => {
  const sections = pickerSections({ project: [{ id: "a1", label: "Part a1" }], recent: [{ id: "a2", label: "Part a2", hint: "5 min ago" }], all: items, rowsPerGroup: 4 });

  it("shows This project, Recent, then All with a few rows per group and '+ N more'; actions below a line", () => {
    expect(lines(pickerRows(sections, [{ id: "new", label: "New part…" }], ""))).toEqual([
      "[This project]", "project:a1", "[Recent]", "recent:a2",
      "[All]", "(Parts)", "all:a1", "all:a2", "all:a3", "all:a4", "+2", "(Boards)", "all:b1",
      "—", "actions:new",
    ]);
  });

  it("filters every section with no row limit, and actions only when they match", () => {
    expect(lines(pickerRows(sections, [{ id: "new", label: "New part…" }], "a6"))).toEqual(["[All]", "(Parts)", "all:a6"]);
    expect(lines(pickerRows(sections, [{ id: "new", label: "New part…" }], "part a"))).toContain("all:a5");
    expect(lines(pickerRows(sections, [], "zzz"))).toEqual([]);
  });

  it("leaves out empty sections, and a single untitled section has no header (the old flat list)", () => {
    expect(pickerSections({ project: [], recent: [], all: items }).map((s) => s.id)).toEqual(["all"]);
    expect(lines(pickerRows([{ id: "items", title: "", items: [{ id: "x", label: "X" }] }], [], ""))).toEqual(["items:x"]);
  });
});

describe("Recent and All rows", () => {
  it("Recent: newest first, only what still exists, at most five, with how long ago", () => {
    const now = Date.parse("2026-11-27T12:00:00Z");
    const recent = ["gone", "a1", "a2", "a3", "a4", "a5", "a6"].map((id, i) => ({ id, at: new Date(now - (i + 1) * 60_000).toISOString() }));
    const rows = recentRows(recent, items, now);
    expect(rows.map((r) => r.id)).toEqual(["a1", "a2", "a3", "a4", "a5"]);
    expect(rows[0]).toEqual({ id: "a1", label: "Part a1", hint: "2 min ago" });
    expect(recentRows(recent, items, now, "a1").map((r) => r.id)).toEqual(["a2", "a3", "a4", "a5", "a6"]);
  });

  it("All: grouped in the order given, by title within a group, the rest last", () => {
    const rows = groupRows([{ k: "b", t: "Zed" }, { k: "a", t: "Beta" }, { k: "q", t: "Odd" }, { k: "a", t: "Alpha" }], (x) => x.k, (x) => ({ id: x.t, label: x.t }), [["a", "As"], ["b", "Bs"]], "No project");
    expect(rows.map((r) => `${r.group}/${r.label}`)).toEqual(["As/Alpha", "As/Beta", "Bs/Zed", "No project/Odd"]);
  });
});
