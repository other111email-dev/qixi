/** One Workspace list, and cells by one id, in a person's settings (Qixi Q0084). */
import { describe, expect, it } from "vitest";
import type { Prefs } from "./keymap.ts";
import { joinWorkspace, migratePrefs, prefsNow, workspaceOrder } from "./prefs-cells.ts";

const ids: Record<string, string> = { "my/knob-arm": "knob-arm", "lib:parts/ne555": "parts-ne555", "demo/ecc83": "ecc83" };
const idNow = (id: string) => ids[id] ?? id;
const old = (): Prefs => ({
  toolbar: true,
  workspace: { zhinu: ["my/amp", "my/knob-arm", "lib:parts/ne555"], niulang: ["box", "knob-arm"] },
  recent: { zhinu: [{ id: "my/knob-arm", at: "2026-12-20T10:00:00Z" }, { id: "knob-arm", at: "2026-12-19T10:00:00Z" }], niulang: [{ id: "box", at: "2026-12-21T10:00:00Z" }] },
  dockLayouts: { zhinu: { "my/knob-arm": { at: "2026-12-20T10:00:00Z", layout: { grid: {}, panels: { layout: { id: "layout", params: { cell: "my/knob-arm", viewerId: "v" } } } } } } },
});

describe("settings brought to one Workspace list", () => {
  it("joins the two lists: Zhinü's order, then what only Niulang had; one cell under two names is there once", () => {
    const now = migratePrefs(old(), idNow);
    expect(now.workspace).toEqual({ cells: ["my/amp", "knob-arm", "parts-ne555", "box"] }); // a cell not found keeps its name
    expect(now.schemaVersion).toBe(2);
    expect(now.toolbar).toBe(true);
    expect(now.recent!.zhinu).toEqual([{ id: "knob-arm", at: "2026-12-20T10:00:00Z" }]); // the newest opening
    expect(Object.keys(now.dockLayouts!.zhinu!)).toEqual(["knob-arm"]);
    expect(now.dockLayouts!.zhinu!["knob-arm"]!.layout).toMatchObject({ panels: { layout: { params: { cell: "knob-arm", viewerId: "v" } } } });
  });
  it("twice changes nothing, and leaves the given settings alone", () => {
    const given = old(), now = migratePrefs(given, idNow);
    expect(given).toEqual(old());
    expect(migratePrefs(now, idNow)).toBe(now);
  });
  it("what an older Qixi wrote since is joined in as well", () => {
    const now = migratePrefs(old(), idNow);
    const since: Prefs = { ...now, workspace: { ...now.workspace, zhinu: ["my/new", "my/amp"] } };
    expect(migratePrefs(since, idNow).workspace).toEqual({ cells: ["my/amp", "knob-arm", "parts-ne555", "box", "my/new"] });
  });
  it("a person with no Workspace gets none", () => {
    expect(migratePrefs({ toolbar: false }, idNow)).toEqual({ toolbar: false, schemaVersion: 2 });
  });
  it("the list's helpers", () => {
    expect(joinWorkspace({ niulang: ["b", "a"], zhinu: ["a", "c"] })).toEqual(["a", "c", "b"]);
    expect(prefsNow({ workspace: { cells: ["my/knob-arm", "knob-arm"] } }, idNow).workspace).toEqual({ cells: ["knob-arm"] });
    // Opened last in either app first; never opened, as added.
    expect(workspaceOrder(["a", "b", "c", "d"], { zhinu: [{ id: "c", at: "2026-12-20T10:00:00Z" }], niulang: [{ id: "d", at: "2026-12-21T10:00:00Z" }, { id: "c", at: "2026-12-01T10:00:00Z" }] })).toEqual(["d", "c", "a", "b"]);
  });
});
