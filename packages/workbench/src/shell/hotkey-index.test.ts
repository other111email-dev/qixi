/** The hotkey index with find a command folded in (batch 17 item 11, Zhinü D0373, Niulang D0120): its rows, pure. */
import { describe, expect, it } from "vitest";
import type { ActionTable } from "@zhinu/core";
import type { CommandDef } from "../commands/registry.ts";
import { actionOfCommand, hereOf, indexRows } from "./HotkeyIndex.tsx";

const table: ActionTable = {
  help: { label: "Show hotkeys", keys: ["?"] },
  wire: { label: "Draw a wire", keys: ["w"] },
  rotate: { label: "Rotate", keys: ["r"] },
  talk: { label: "Hold to talk (voice)", keys: ["space"] },
  bom: { label: "Download the BOM", keys: [] },
};
const ran: string[] = [];
const c = (id: string, title: string, extra: Partial<CommandDef> = {}): CommandDef => ({ id, title, where: "Schematic", run: () => void ran.push(id), ...extra });
const list = [
  c("schematic.wire", "Draw a wire", { words: ["connect"], key: "w" }),
  c("layout.rotate", "Rotate 90°", { where: "Layout", key: "r" }),
  c("sketch.constrain.Horizontal", "Constrain: Horizontal", { where: "Sketch", disabled: () => "Select a line first" }),
  c("settings.open", "Open settings", { where: "Settings" }),
];

describe("the hotkey index: every key and command, by its words (D0373)", () => {
  it("links a command to the table's action by its id, only in the table's own windows", () => {
    expect(actionOfCommand(list[0]!, table, ["schematic"])).toBe("wire");
    expect(actionOfCommand(list[1]!, table, ["schematic"])).toBeUndefined(); // the layout's Rotate isn't the schematic's
    expect(actionOfCommand(list[1]!, table)).toBe("rotate");
    expect(actionOfCommand({ id: "view.mateKeep", action: "wire" }, table)).toBe("wire");
  });

  it("nothing typed: this window's commands first, then the table in order, then the rest; keys only for help and talk", () => {
    const runAction = (a: string) => void ran.push(`key:${a}`);
    const rows = indexRows("", table, list, "Sketch", { appName: "Zhinü", runAction, commandWindows: ["schematic"] });
    expect(rows.map((r) => r.id)).toEqual(["sketch.constrain.Horizontal", "keys.help", "schematic.wire", "keys.rotate", "keys.talk", "keys.bom", "settings.open", "layout.rotate"]);
    expect(rows.find((r) => r.id === "schematic.wire")).toMatchObject({ action: "wire", where: "Schematic" });
    expect(rows[0]).toMatchObject({ disabled: "Select a line first" });
    expect(rows.find((r) => r.id === "keys.help")!.run).toBeUndefined();
    expect(rows.find((r) => r.id === "keys.talk")!.run).toBeUndefined();
    rows.find((r) => r.id === "keys.bom")!.run!();
    rows.find((r) => r.id === "schematic.wire")!.run!();
    expect(ran.splice(0)).toEqual(["key:bom", "schematic.wire"]);
    expect(rows.find((r) => r.id === "layout.rotate")).toMatchObject({ key: "r" });
    expect(rows.find((r) => r.id === "layout.rotate")!.action).toBeUndefined();
  });

  it("typed words: the registry's ranking over commands and the table's own actions; Enter's first match", () => {
    const rows = indexRows("wire", table, list, "Schematic", { commandWindows: ["schematic"] });
    expect(rows[0]!.id).toBe("schematic.wire");
    expect(indexRows("connect", table, list, undefined)[0]!.id).toBe("schematic.wire");
    expect(indexRows("bom", table, list, undefined, { appName: "Zhinü" })[0]).toMatchObject({ id: "keys.bom", where: "Zhinü", action: "bom" });
    // Without the app's own runner an action no command does is listed for its key only.
    expect(indexRows("bom", table, list, undefined)[0]!.run).toBeUndefined();
    expect(indexRows("nothing like it", table, list, undefined)).toEqual([]);
  });

  it("the window's name from the situation", () => {
    expect(hereOf("layout.selected")).toBe("Layout");
    expect(hereOf("sketch")).toBe("Sketch");
    expect(hereOf("")).toBeUndefined();
  });
});
