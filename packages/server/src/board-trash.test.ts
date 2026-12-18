/**
 * Whole-board steps keep the other board in the trash (D0327) on the v6 cell layout (Qixi Q0008): the attached
 * board files sit inside the layout view (`views/layout/board/`), so trashing "the layout and the board" must not
 * move the board twice. Attach a .kicad_pcb, start a layout from it, undo (back to no board: its files go to the
 * trash, one listed entry), redo (they come back).
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boardDirOf, boardTrashPaths, layoutDirOf } from "./cell-views.ts";
import { serve } from "./index.ts";
import { TRASH_DIR } from "./trash.ts";
import { relKey } from "@zhinu/kb-host";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout";

const REPO = join(import.meta.dirname, "../../..");
const PCB = join(REPO, "fixtures/board/tiny/tiny.kicad_pcb");
const ben: Actor = { kind: "human", id: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close?.());

async function folderOf(c: SessionClient): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const f = await c.call("files.list", {});
    if (f.design?.exists) return f.design.dir;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("The design was never saved");
}

describe("the board's trash on the v6 cell layout (D0327, Q0008)", () => {
  it("names the layout view once with its board, its own files without", () => {
    const tmp = mkdtempSync(join(tmpdir(), "zhinu-bt-"));
    const sch = join(tmp, "c/views/schematic");
    for (const d of [sch, join(tmp, "c/views/layout/board"), join(tmp, "c/views/layout/derived")]) mkdirSync(d, { recursive: true });
    copyFileSync(PCB, join(tmp, "c/views/layout/layout.json"));
    copyFileSync(PCB, join(tmp, "c/views/layout/README.md"));
    const rel = (ps: string[]) => ps.map((p) => relKey(tmp, p)).sort();
    expect(rel(boardTrashPaths(sch, true))).toEqual(["c/views/layout"]);
    expect(rel(boardTrashPaths(sch, false))).toEqual(["c/views/layout/layout.json"]);
    // Before v6: the two folders, as they were.
    expect(rel(boardTrashPaths(join(tmp, "old/hardware"), true))).toEqual(["old/hardware/board", "old/hardware/layout"]);
  });

  it("attach a .kicad_pcb, start a layout, remove, undo, redo, undo", { timeout: 120_000 }, async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.create", { name: "trash_board" });
    const st = (await c.call("state.get", {}))!;
    const r = Object.values(st.project.sheets).flatMap((s) => Object.values(s.libSymbols))[0];
    if (r) await c.call("dispatch", { commands: [{ type: "symbol.place", args: { sheet: st.project.rootFile, libSymbol: r, at: { x: 25.4, y: 50.8 }, fields: {} } }] as never, why: "a part" });
    const dir = await folderOf(c);
    const ws = (await c.call("files.list", {})).workspace!;
    expect(relKey(ws, dir).split("/").slice(-2)).toEqual(["views", "schematic"]);
    mkdirSync(boardDirOf(dir), { recursive: true });
    copyFileSync(PCB, join(boardDirOf(dir), "trash_board.kicad_pcb"));
    await c.call("cell.open", { id: "my/trash_board" }); // the board is looked for when the cell opens

    await c.call("layout.start", { from: "board" });
    expect((await c.call("layout.get", {})).layout).toBeDefined();
    const lay = relative(ws, layoutDirOf(dir));
    const pcbIn = (root: string) => join(root, relative(ws, boardDirOf(dir)), "trash_board.kicad_pcb");

    // Remove the board (to the trash), undo (back, files too), redo: a whole-board trash with the board inside the
    // layout view. It used to move the view, then fail on its board/: unlisted, unrestorable trash.
    expect((await c.call("layout.remove", { confirm: true, why: "test" })).status).toBe("trashed");
    await c.call("layout.undo", {});
    expect(existsSync(pcbIn(ws))).toBe(true);
    const before = (await c.call("files.trash", {})).entries.length;
    await c.call("layout.redo", {});
    expect((await c.call("layout.get", {})).layout).toBeNull();
    const after = (await c.call("files.trash", {})).entries;
    expect(after.length).toBe(before + 1);
    const e = after.find((x) => !x.restored && x.paths.includes(lay))!;
    expect(e, JSON.stringify(after)).toBeDefined();
    expect(e.paths).toEqual([lay]);
    expect(existsSync(pcbIn(ws))).toBe(false);
    expect(existsSync(pcbIn(join(ws, TRASH_DIR, e.id, "files")))).toBe(true);

    // Undo again: the board comes back from the trash.
    await c.call("layout.undo", {});
    expect((await c.call("layout.get", {})).layout).not.toBeNull();
    expect(existsSync(pcbIn(ws))).toBe(true);
    expect(readdirSync(dirname(boardDirOf(dir)))).toContain("board");
    c.close();
  });
});
