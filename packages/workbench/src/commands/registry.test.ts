import { describe, expect, it } from "vitest";
import { type CommandDef, commands, registerCommands, runCommand, searchCommands, setLookOnlyStrips, stripFor } from "./registry.ts";

const c = (id: string, title: string, extra: Partial<CommandDef> = {}): CommandDef => ({ id, title, where: "Layout", run: () => undefined, ...extra });

describe("commands by their words (D0262)", () => {
  it("find a command matches titles and synonyms, title starts first, and says why one is off", () => {
    const list = [c("a", "Rotate 90°", { words: ["turn"], key: "r" }), c("b", "Draw a copper pour", { words: ["zone", "plane"] }), c("c", "Flip to the other side", { words: ["bottom"], disabled: () => "PCB only" }), c("d", "Refill all pours", { key: "b" })];
    expect(searchCommands("turn", list).map((x) => x.id)).toEqual(["a"]);
    expect(searchCommands("zone", list).map((x) => x.id)).toEqual(["b"]);
    expect(searchCommands("pour", list).map((x) => x.id).sort()).toEqual(["b", "d"]);
    expect(searchCommands("re", list)[0]!.id).toBe("d"); // "Refill" starts with it
    expect(searchCommands("flip", list)[0]!.disabled?.()).toBe("PCB only");
    expect(searchCommands("nothing like it", list)).toEqual([]);
    // The window you're in counts as much as a title start: "turn" in the layout editor is Rotate, not Settings' "Turn add-ons on or off".
    const both = [...list, c("s", "Turn add-ons on or off", { where: "Settings" })];
    expect(searchCommands("turn", both, "Layout")[0]!.id).toBe("a");
    expect(searchCommands("turn", both, "Settings")[0]!.id).toBe("s");
  });

  it("the strip shows a situation's commands; unregistering removes them; disabled ones don't run", () => {
    let ran = 0;
    const off = registerCommands([c("x.move", "Move", { strip: ["layout.selected"], run: () => void ran++ }), c("x.flip", "Flip", { strip: ["layout.selected"], disabled: () => "PCB only" })]);
    expect(stripFor("layout.selected").map((x) => x.id)).toEqual(["x.move", "x.flip"]);
    expect(runCommand("x.move")).toBe(true);
    expect(runCommand("x.flip")).toBe(false);
    expect(ran).toBe(1);
    off();
    expect(commands().filter((x) => x.id.startsWith("x."))).toEqual([]);
  });

  it("a look-only strip shows view commands only; unflagged and build ones stay off it but run by id", () => {
    setLookOnlyStrips(["look.idle"]);
    const off = registerCommands([
      c("y.see", "See", { kind: "view", strip: ["look.idle", "look.tool"] }),
      c("y.make", "Make", { kind: "build", strip: ["look.idle", "look.tool"] }),
      c("y.new", "New one", { strip: ["look.idle"] }),
    ]);
    expect(stripFor("look.idle").map((x) => x.id)).toEqual(["y.see"]);
    expect(stripFor("look.tool").map((x) => x.id)).toEqual(["y.see", "y.make"]); // in-tool strips keep theirs
    expect(runCommand("y.make")).toBe(true);
    expect(searchCommands("make").map((x) => x.id)).toContain("y.make");
    off();
  });

  it("a hidden command is off the strip while it says so, still found and run by id (Niulang D0194)", () => {
    let has = false;
    const off = registerCommands([c("z.review", "What did the agent just do", { kind: "view", strip: ["look.idle"], hidden: () => !has })]);
    expect(stripFor("look.idle").map((x) => x.id)).not.toContain("z.review");
    expect(searchCommands("agent").map((x) => x.id)).toContain("z.review");
    has = true;
    expect(stripFor("look.idle").map((x) => x.id)).toContain("z.review");
    off();
  });
});
