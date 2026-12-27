/** Recently opened, per app (batch 16 item 12, D0361). */
import { describe, expect, it } from "vitest";
import { agoWords, checkRecent, checkWorkspaceCells, pushRecent, RECENT_KEEP, WORKSPACE_KEEP } from "./recent.ts";

describe("recent", () => {
  it("moves a reopened id to the front and keeps at most RECENT_KEEP", () => {
    let l = pushRecent(undefined, "a", "2026-11-27T10:00:00Z");
    l = pushRecent(l, "b", "2026-11-27T10:01:00Z");
    l = pushRecent(l, "a", "2026-11-27T10:02:00Z");
    expect(l).toEqual([{ id: "a", at: "2026-11-27T10:02:00Z" }, { id: "b", at: "2026-11-27T10:01:00Z" }]);
    for (let i = 0; i < RECENT_KEEP + 10; i++) l = pushRecent(l, `x${i}`, "2026-11-27T11:00:00Z");
    expect(l).toHaveLength(RECENT_KEEP);
    expect(l[0]!.id).toBe(`x${RECENT_KEEP + 9}`);
  });

  it("says how long ago in words", () => {
    const now = Date.parse("2026-11-27T12:00:00Z");
    expect(agoWords("2026-11-27T11:59:30Z", now)).toBe("just now");
    expect(agoWords("2026-11-27T11:55:00Z", now)).toBe("5 min ago");
    expect(agoWords("2026-11-27T09:00:00Z", now)).toBe("3 h ago");
    expect(agoWords("2026-11-26T09:00:00Z", now)).toBe("yesterday");
    expect(agoWords("2026-11-23T12:00:00Z", now)).toBe("4 days ago");
    expect(agoWords("2026-01-02T12:00:00Z", now)).toBe("2026-01-02");
    expect(agoWords("nonsense", now)).toBe("");
  });

  it("checks a patch: each app's list is merged (newest time per id), others are kept, duplicates dropped", () => {
    const cur = { zhinu: [{ id: "demo/ecc83", at: "2026-11-27T10:00:00Z" }] };
    const out = checkRecent({ niulang: [{ id: "tnp-demo", at: "2026-11-27T10:00:00Z" }, { id: "tnp-demo", at: "2026-11-27T09:00:00Z" }] }, cur);
    expect(out).toEqual({ zhinu: cur.zhinu, niulang: [{ id: "tnp-demo", at: "2026-11-27T10:00:00Z" }] });
    expect(() => checkRecent({ niulang: "x" })).toThrow(/list/);
    expect(() => checkRecent({ "Bad App": [] })).toThrow(/app name/);
    expect(() => checkRecent({ niulang: [{ id: "a", at: "soon" }] })).toThrow(/time/);
    expect(() => checkRecent([])).toThrow(/recent is/);
  });

  it("two windows writing from their own copies: neither push is lost (core review 7)", () => {
    const cur = { zhinu: [{ id: "a", at: "2026-12-05T10:00:00Z" }] };
    // Window 1 pushes b; window 2, not having seen that yet, pushes c from the old list.
    const after1 = checkRecent({ zhinu: pushRecent(cur.zhinu, "b", "2026-12-05T10:01:00Z") }, cur);
    const after2 = checkRecent({ zhinu: pushRecent(cur.zhinu, "c", "2026-12-05T10:02:00Z") }, after1);
    expect(after2.zhinu!.map((e) => e.id)).toEqual(["c", "b", "a"]);
  });

  it("keeps a time for every Workspace cell (more than 10; core review 6)", () => {
    expect(RECENT_KEEP).toBeGreaterThanOrEqual(WORKSPACE_KEEP);
    let l: ReturnType<typeof pushRecent> = [];
    for (let i = 0; i < WORKSPACE_KEEP; i++) l = pushRecent(l, `cell${i}`, new Date(Date.UTC(2026, 11, 5, 10, i)).toISOString());
    expect(checkRecent({ zhinu: l }).zhinu).toHaveLength(WORKSPACE_KEEP);
  });
});

describe("the person's workspace cells (batch 25 L7, D0456; one list, Qixi Q0084)", () => {
  it("keeps the list in order, once each, capped", () => {
    expect(checkWorkspaceCells({ cells: ["a", "b", "a"] }, { cells: ["x"] })).toEqual({ cells: ["a", "b"] });
    const over = checkWorkspaceCells({ cells: Array.from({ length: WORKSPACE_KEEP + 5 }, (_, i) => `c${i}`) }).cells!;
    expect(over).toHaveLength(WORKSPACE_KEEP);
    // The one just added (last) stays; the earliest go (batch 30 W).
    expect(over.at(-1)).toBe(`c${WORKSPACE_KEEP + 4}`);
    expect(over).not.toContain("c0");
    expect(checkWorkspaceCells({ cells: [] }, { cells: ["a"] })).toEqual({ cells: [] });
  });
  it("a page from before, naming its own app's list, only adds: it never saw the other app's cells", () => {
    expect(checkWorkspaceCells({ niulang: ["a", "new"] }, { cells: ["x", "a"] })).toEqual({ cells: ["x", "a", "new"] });
  });
  it("refuses what isn't a list of ids", () => {
    expect(() => checkWorkspaceCells({ cells: [3] })).toThrow(/cell id/);
    expect(() => checkWorkspaceCells({ "Bad App": [] })).toThrow(/app name/);
    expect(() => checkWorkspaceCells(["a"])).toThrow(/workspace is/);
  });
});
