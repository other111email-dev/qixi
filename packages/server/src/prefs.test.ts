/** Per-person preferences: the companion's settings (D0131) are merged, checked and kept in the config dir. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PrefsStore } from "./prefs.ts";

describe("companion settings", () => {
  it("merge a patch over what the person has, refuse bad values, and survive a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-prefs-"));
    const p = new PrefsStore(dir);
    expect(p.set("Ben", { companion: { breakEvery: 90 } }).companion).toMatchObject({ breakEvery: 90, breakLength: 5, nightFrom: 23, nightTo: 6 });
    expect(p.set("Ben", { companion: { nightFrom: 22 } }).companion).toMatchObject({ breakEvery: 90, nightFrom: 22 });
    expect(() => p.set("Ben", { companion: { breakEvery: 5 } })).toThrow(/30–120/);
    expect(p.get("Tia").companion).toBeUndefined(); // per person
    expect(new PrefsStore(dir).get("Ben").companion).toMatchObject({ breakEvery: 90, nightFrom: 22 });
    expect(JSON.parse(readFileSync(join(dir, "prefs.json"), "utf8")).Ben.companion.breakEvery).toBe(90);
  });
});

describe("other apps' keys (batch 11 item 9, D0256)", () => {
  it("keeps Niulang's keys apart from Zhinü's, checked, and survives a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-prefs-"));
    const p = new PrefsStore(dir);
    p.set("Ben", { keymap: { wire: ["ctrl+w"] } });
    expect(p.set("Ben", { keymaps: { niulang: { fit: ["F"] } } }).keymaps).toEqual({ niulang: { fit: ["f"] } });
    expect(p.get("Ben").keymap).toEqual({ wire: ["ctrl+w"] });
    expect(() => p.set("Ben", { keymaps: { niulang: { wire: ["w"] } } })).toThrow(/no action "wire"/);
    expect(() => p.set("Ben", { keymaps: { zhinu: { wire: ["w"] } } })).toThrow(/keymap, not keymaps/);
    expect(() => p.set("Ben", { keymaps: { freecad: {} } })).toThrow(/No app "freecad"/);
    expect(new PrefsStore(dir).get("Ben").keymaps?.niulang).toEqual({ fit: ["f"] });
  });
});

describe("part views under the BOM (batch 13 item 1, D0300)", () => {
  it("merges hidden and height per person, refuses odd heights, survives a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-prefs-"));
    const p = new PrefsStore(dir);
    expect(p.set("Ben", { partViews: { height: 300.4 } }).partViews).toEqual({ height: 300 });
    expect(p.set("Ben", { partViews: { hidden: true } }).partViews).toEqual({ height: 300, hidden: true });
    expect(() => p.set("Ben", { partViews: { height: 10 } })).toThrow(/80 to 2000/);
    expect(p.get("Tia").partViews).toBeUndefined();
    expect(new PrefsStore(dir).get("Ben").partViews).toEqual({ height: 300, hidden: true });
  });
});

describe("symbol style (D0331)", () => {
  it("is kept whole, checked, cleared by {}, and survives a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-prefs-"));
    const p = new PrefsStore(dir);
    expect(p.set("Ben", { symbolStyle: { symbols: "iec", parts: { resistor: "ansi" } } }).symbolStyle).toEqual({ symbols: "iec", parts: { resistor: "ansi" } });
    expect(new PrefsStore(dir).get("Ben").symbolStyle).toEqual({ symbols: "iec", parts: { resistor: "ansi" } });
    expect(p.set("Ben", { symbolStyle: { rails: "bar" } }).symbolStyle).toEqual({ rails: "bar" }); // replaced, not merged
    expect(() => p.set("Ben", { symbolStyle: { symbols: "jis" } as never })).toThrow(/symbolStyle is/);
    expect(p.set("Ben", { symbolStyle: {} }).symbolStyle).toEqual({});
  });
});

describe("library window layout (batch 18, Zhinü D0382)", () => {
  it("merges sizes and the inputs mode, null resets one, bad values are refused, survives a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-prefs-"));
    const p = new PrefsStore(dir);
    expect(p.set("Ben", { library: { split: 0.25 } }).library).toEqual({ split: 0.25 });
    expect(p.set("Ben", { library: { inputsWidth: 301.6, inputs: "matrix" } }).library).toEqual({ split: 0.25, inputsWidth: 302, inputs: "matrix" });
    expect(p.set("Ben", { library: { split: null } as never }).library).toEqual({ inputsWidth: 302, inputs: "matrix" });
    expect(() => p.set("Ben", { library: { split: 0.95 } })).toThrow(/0.1 to 0.9/);
    expect(() => p.set("Ben", { library: { inputs: "grid" } as never })).toThrow(/chips" or "matrix/);
    expect(() => p.set("Ben", { library: { width: 3 } as never })).toThrow(/no setting "width"/);
    expect(new PrefsStore(dir).get("Ben").library).toEqual({ inputsWidth: 302, inputs: "matrix" });
  });
});

describe("pin marks (batch 18 item 10, D0385)", () => {
  it("are 'selected' or 'always', checked, and survive a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-prefs-"));
    const p = new PrefsStore(dir);
    expect(p.get("Ben").pinMarks).toBeUndefined(); // the app's default: "off" (D0390)
    expect(p.set("Ben", { pinMarks: "selected" }).pinMarks).toBe("hover"); // D0385's word
    // Niulang's library preview dims (D0141): a boolean, kept per person.
    expect(p.set("Ben", { libraryDims: false }).libraryDims).toBe(false);
    expect(() => p.set("Ben", { libraryDims: "no" as never })).toThrow(/libraryDims is true or false/);
    expect(p.set("Ben", { pinMarks: "always" }).pinMarks).toBe("always");
    expect(() => p.set("Ben", { pinMarks: "never" as never })).toThrow(/pinMarks is/);
    expect(new PrefsStore(dir).get("Ben").pinMarks).toBe("always");
  });
});

describe("grid background (batch 26 d15, D0471)", () => {
  it("is off by default, per view, merged, checked, and survives a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-prefs-"));
    const p = new PrefsStore(dir);
    expect(p.get("Ben").gridBackground).toBeUndefined(); // both views: no grid
    expect(p.set("Ben", { gridBackground: { schematic: true } }).gridBackground).toEqual({ schematic: true });
    expect(p.set("Ben", { gridBackground: { layout: true } }).gridBackground).toEqual({ schematic: true, layout: true });
    expect(p.set("Ben", { gridBackground: { schematic: false } }).gridBackground).toEqual({ schematic: false, layout: true });
    expect(() => p.set("Ben", { gridBackground: { schematic: "yes" } as never })).toThrow(/gridBackground is/);
    expect(() => p.set("Ben", { gridBackground: { board: true } as never })).toThrow(/gridBackground is/);
    expect(new PrefsStore(dir).get("Ben").gridBackground).toEqual({ schematic: false, layout: true });
  });
});

describe("the dock layout per app and cell (batch 36 q2, D0520)", () => {
  const layout = (id: string) => ({ grid: { root: {}, width: 800, height: 600, orientation: "HORIZONTAL" }, panels: { [id]: { id, contentComponent: "schematic", params: { viewOnly: true } } } });
  it("merges per cell, drops one on null, refuses odd shapes, keeps the newest, survives a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-prefs-"));
    const p = new PrefsStore(dir);
    p.set("Ben", { dockLayouts: { zhinu: { a: { at: "2026-12-13T10:00:00Z", layout: layout("s1") } } } });
    const two = p.set("Ben", { dockLayouts: { zhinu: { b: { at: "2026-12-13T11:00:00Z", layout: layout("s2") } }, niulang: { a: { at: "2026-12-13T11:00:00Z", layout: layout("n1") } } } });
    expect(Object.keys(two.dockLayouts!.zhinu!).sort()).toEqual(["a", "b"]);
    expect(two.dockLayouts!.niulang!["a"]!.layout).toEqual(layout("n1"));
    expect(p.set("Ben", { dockLayouts: { zhinu: { a: null } } }).dockLayouts!.zhinu).toEqual({ b: { at: "2026-12-13T11:00:00.000Z", layout: layout("s2") } });
    expect(() => p.set("Ben", { dockLayouts: { zhinu: { a: { at: "now", layout: layout("x") } } } })).toThrow(/ISO time/);
    expect(() => p.set("Ben", { dockLayouts: { zhinu: { a: { at: "2026-12-13T11:00:00Z", layout: { panels: {} } } } } })).toThrow(/object with a grid/);
    expect(() => p.set("Ben", { dockLayouts: { zhinu: { a: { at: "2026-12-13T11:00:00Z", layout: { grid: {}, big: "x".repeat(70_000) } } } } })).toThrow(/over 64000/);
    expect(() => p.set("Ben", { dockLayouts: { "Zh inu": {} } as never })).toThrow(/not an app id/);
    // Review (chain C): only the known apps, so prefs.json can't grow app by app; no prototype keys; times kept as ISO.
    expect(() => p.set("Ben", { dockLayouts: { other: {} } })).toThrow(/not an app id/);
    expect(() => p.set("Ben", { dockLayouts: JSON.parse('{"zhinu":{"__proto__":{"at":"2026-12-13T11:00:00Z","layout":{"grid":{}}}}}') })).toThrow(/__proto__/);
    p.set("Ben", { dockLayouts: { niulang: { z: { at: "Dec 13 2026 12:00 UTC", layout: layout("n2") } } } });
    expect(p.get("Ben").dockLayouts!.niulang!["z"]!.at).toBe("2026-12-13T12:00:00.000Z");
    expect(p.get("Tia").dockLayouts).toBeUndefined(); // per person
    expect(new PrefsStore(dir).get("Ben").dockLayouts!.zhinu!["b"]!.layout).toEqual(layout("s2"));
    // The newest 40 per app are kept.
    for (let i = 0; i < 45; i++) p.set("Ben", { dockLayouts: { zhinu: { [`c${i}`]: { at: new Date(Date.UTC(2026, 11, 14, 0, i)).toISOString(), layout: layout("s") } } } });
    const kept = Object.keys(p.get("Ben").dockLayouts!.zhinu!);
    expect(kept).toHaveLength(40);
    expect(kept).toContain("c44");
    expect(kept).not.toContain("b");
  });
});

describe("one Workspace list (Qixi Q0084)", () => {
  const names = () => (id: string) => (id === "my/knob-arm" ? "knob-arm" : id);
  const before = { Ben: { toolbar: true, workspace: { zhinu: ["my/amp", "my/knob-arm"], niulang: ["box", "knob-arm"] } }, Tia: { toolbar: false } };
  const start = () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-prefs-"));
    writeFileSync(join(dir, "prefs.json"), JSON.stringify(before));
    return dir;
  };
  const file = (dir: string) => readFileSync(join(dir, "prefs.json"), "utf8");

  it("joins the two, after a copy of the file as it was; a second start changes nothing", () => {
    const dir = start(), was = file(dir);
    expect(new PrefsStore(dir, names).get("Ben").workspace).toEqual({ cells: ["my/amp", "knob-arm", "box"] });
    expect(readdirSync(join(dir, "backups"))).toEqual(["prefs-before-v2.json"]);
    expect(readFileSync(join(dir, "backups/prefs-before-v2.json"), "utf8")).toBe(was);
    const now = file(dir);
    expect(new PrefsStore(dir, names).get("Tia")).toMatchObject({ toolbar: false, schemaVersion: 2 });
    expect(file(dir)).toBe(now);
    expect(readdirSync(join(dir, "backups"))).toHaveLength(1);
  });
  it("stopped after the copy, or while writing: the next start finishes it, with the one copy", () => {
    const dir = start(), was = file(dir);
    mkdirSync(join(dir, "backups"));
    writeFileSync(join(dir, "backups/prefs-before-v2.json"), was);
    writeFileSync(join(dir, "prefs.json.123.tmp"), "{ half"); // never read
    expect(new PrefsStore(dir, names).get("Ben").workspace).toEqual({ cells: ["my/amp", "knob-arm", "box"] });
    expect(JSON.parse(file(dir)).Ben.schemaVersion).toBe(2);
    expect(readdirSync(join(dir, "backups"))).toHaveLength(1);
  });
  it("no copy can be made: nothing is written over the old file, and it is tried again before the next change", () => {
    const dir = start(), was = file(dir);
    writeFileSync(join(dir, "backups"), "in the way");
    const p = new PrefsStore(dir, names);
    expect(p.get("Ben").workspace).toEqual({ cells: ["my/amp", "knob-arm", "box"] });
    expect(() => p.set("Ben", { toolbar: false })).toThrow(/weren't saved.*backups/);
    expect(() => p.forget((x) => x === "Ben")).toThrow(/weren't saved/);
    expect(p.get("Ben")).toMatchObject({ toolbar: true, workspace: { cells: ["my/amp", "knob-arm", "box"] } }); // as before the refused change
    expect(file(dir)).toBe(was);
    rmSync(join(dir, "backups"));
    p.set("Ben", { toolbar: false });
    expect(readFileSync(join(dir, "backups/prefs-before-v2.json"), "utf8")).toBe(was);
    expect(JSON.parse(file(dir)).Ben).toMatchObject({ toolbar: false, schemaVersion: 2 });
  });
  it("one person's damaged settings don't stop the others'", () => {
    const dir = start();
    writeFileSync(join(dir, "prefs.json"), JSON.stringify({ ...before, Zoe: { workspace: { zhinu: 3 } } }));
    expect(new PrefsStore(dir, names).get("Ben").workspace).toEqual({ cells: ["my/amp", "knob-arm", "box"] });
  });
  it("a person's entry that is null doesn't keep the others in the old shape, or without their copy", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-prefs-")), file = join(dir, "prefs.json");
    const was = JSON.stringify({ Mei: null, Ben: { workspace: { zhinu: ["amp"], niulang: ["arm"] } } });
    writeFileSync(file, was);
    const s = new PrefsStore(dir);
    expect(s.get("Ben").workspace).toEqual({ cells: ["amp", "arm"] });
    expect(readFileSync(join(dir, "backups/prefs-before-v2.json"), "utf8")).toBe(was);
    expect(JSON.parse(readFileSync(file, "utf8")).Mei).toBeNull();
    expect(s.get("Mei").workspace).toBeUndefined();
    s.forget((x) => x === "Mei");
  });
  it("an older page's list for its own app adds, and takes nothing away", () => {
    const p = new PrefsStore(start(), names);
    expect(p.set("Ben", { workspace: { niulang: ["box", "new"] } }).workspace).toEqual({ cells: ["my/amp", "knob-arm", "box", "new"] });
    expect(p.set("Ben", { workspace: { cells: ["my/knob-arm"] } }).workspace).toEqual({ cells: ["knob-arm"] });
  });
});
