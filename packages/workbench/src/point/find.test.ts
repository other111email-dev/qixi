/** An agent points at a control by its name (Q0127): found, not found, and behind a menu. */
import { describe, expect, it } from "vitest";
import { type Behind, type Control, find, fits, type Place } from "./find.ts";

const c = (el: string, names: string | string[], where?: string): Control<string> => ({ el, names: [names].flat(), ...(where ? { where } : {}), ...(where === "the bar" ? { bar: true } : {}) });
const BAR = [c("files", ["Show files", "Files"], "the bar"), c("sim", "Simulate", "the bar"), c("lib", "Library", "the bar"), c("draw", "Draw", "the bar")];
const did: string[] = [];
const page = (shown: Control<string>[], o: { behind?: (now: Control<string>[]) => Behind<string>[]; windows?: { title: string; front: boolean; brings?: Control<string>[] }[] } = {}): Place<string> => {
  const now = [...shown];
  did.length = 0;
  return {
    shown: () => [...now], behind: () => o.behind?.(now) ?? [],
    windows: () => (o.windows ?? []).map((w) => ({ ...w, show: () => void (did.push(`show ${w.title}`), now.push(...(w.brings ?? []))) })),
  };
};

describe("a name an agent says", () => {
  it("fits as a person would mean it", () => {
    for (const a of ["Files", "files", "the Files button", "  FILES "]) expect(fits(a, ["Show files", "Files"]), a).toBe(3);
    expect(fits("Show files", ["Show files", "Files"])).toBe(4);
    expect(fits("Add a cell", ["Add a cell…"])).toBe(4);
    expect(fits("Windows", ["Windows: Schematic, Night light"])).toBe(2);
    expect(fits("×", ["×"])).toBe(4);
    expect(fits("Run", ["Run"])).toBe(4);
    for (const [a, n] of [["Run", "Prune"], ["Run", "Running"], ["", "Files"], ["Save", "Files"]] as const) expect(fits(a, [n]), a).toBe(0);
  });
});

describe("finding it", () => {
  it("in sight: by name, the bar's first, others of the name said", async () => {
    expect(await find(page(BAR), "Files")).toEqual({ el: "files", name: "Show files", where: "the bar" });
    const two = page([c("a", "Close", "Schematic"), c("b", "Close", "Library"), ...BAR, c("c", "Library", "Workspace")]);
    expect(await find(two, "Library")).toMatchObject({ el: "lib", others: ["Workspace"] });
    expect(await find(two, "Close", "Library")).toEqual({ el: "b", name: "Close", where: "Library" });
    expect(await find(two, "Close")).toMatchObject({ el: "a", others: ["Library"] });
    expect(await find(two, "Library", "bar")).toMatchObject({ el: "lib" });
    // The Files window is open, with a tab of that name: still the bar's button, unless the window is named.
    const open = page([...BAR, c("tab", "Files", "Files")]);
    expect(await find(open, "Files")).toEqual({ el: "files", name: "Show files", where: "the bar", others: ["Files"] });
    expect(await find(open, "Files", "Files")).toMatchObject({ el: "tab" });
    // A phone's bar with Settings open: its own entry in the menu, not the menu that says which window is open.
    const phone = page([c("menu", ["Windows: Settings", "Settings"], "the bar")], { behind: (now) => [{ what: "the Windows menu", open: () => void now.push(c("entry", "Settings")) }] });
    expect(await find(phone, "Settings")).toMatchObject({ el: "entry", opened: "the Windows menu" });
    // The name itself before one that only begins with it, wherever it stands.
    expect(await find(page([c("x", "Draw on the page", "the bar"), c("y", "Draw", "Layout")]), "Draw")).toMatchObject({ el: "y" });
  });

  it("not there: says what is, in the window asked for, and which windows are open", async () => {
    const p = page([...BAR, c("run", "Run", "Simulation")], { windows: [{ title: "Simulation", front: true }, { title: "Schematic", front: true }] });
    expect(await find(p, "Print")).toEqual({ there: ["Show files", "Simulate", "Library", "Draw", "Run"], windows: ["Simulation", "Schematic"] });
    expect(await find({ ...p, tabs: () => [["Simulation", "Schematic"]] }, "Print")).toMatchObject({ tabs: [["Simulation", "Schematic"]] });
    expect(await find(p, "Print", "Simulation")).toMatchObject({ there: ["Run"] });
    expect(await find(p, "Run", "Lab")).toMatchObject({ windows: ["Simulation", "Schematic"] });
    expect(did).toEqual([]);
  });

  it("somebody's own words (a row, a link) are found by exactly that name, and never told", async () => {
    const row: Control<string> = { el: "row", names: ["Salary list Kim"], where: "Workspace", content: true };
    const p = page([...BAR, row]);
    expect(await find(p, "Salary list Kim")).toMatchObject({ el: "row" });
    for (const asked of ["Salary", "Kim", "list", "nothing"]) {
      const r = await find(p, asked);
      expect(r, asked).toHaveProperty("there");
      expect(JSON.stringify(r)).not.toContain("Salary");
      expect(JSON.stringify(await find(p, asked, "Workspace"))).not.toContain("Salary");
    }
  });

  it("in a window behind another one: brings that forward and says so", async () => {
    const p = page(BAR, { windows: [{ title: "Schematic", front: true }, { title: "Simulation", front: false, brings: [c("run", "Run", "Simulation")] }] });
    expect(await find(p, "Run", "Simulation")).toEqual({ el: "run", name: "Run", where: "Simulation", opened: "the window Simulation" });
    expect(did).toEqual(["show Simulation"]);
  });

  it("behind a menu: opens the one it is in, no other, and puts back one that was opened for nothing", async () => {
    const tools = [c("find", "Find", "Schematic")], menu = [c("settings", "Settings", "the bar"), c("libm", "Library", "the bar")];
    const behind = (now: Control<string>[]): Behind<string>[] => [
      { what: "the Tools menu", holds: () => tools, open: () => void (did.push("tools"), now.push(...tools)) },
      { what: "the Windows menu", open: () => void (did.push("windows"), now.push(...menu)), shut: () => void (did.push("shut"), now.splice(now.length - menu.length)) },
    ];
    const foot = [c("w", "Windows: Schematic", "the bar"), c("draw", "Draw", "the bar")];
    expect(await find(page(foot, { behind }), "Find")).toEqual({ el: "find", name: "Find", where: "Schematic", opened: "the Tools menu" });
    expect(did).toEqual(["tools"]);
    expect(await find(page(foot, { behind }), "Settings")).toEqual({ el: "settings", name: "Settings", where: "the bar", opened: "the Windows menu" });
    expect(did).toEqual(["windows"]);
    // In sight: nothing is opened.
    expect(await find(page(foot, { behind }), "Draw")).toEqual({ el: "draw", name: "Draw", where: "the bar" });
    expect(did).toEqual([]);
    expect(await find(page(foot, { behind }), "Schematic")).toMatchObject({ el: "w" });
    expect(did).toEqual(["windows", "shut"]);
    expect(await find(page(foot, { behind }), "Print")).toHaveProperty("there");
    expect(did).toEqual(["windows", "shut"]);
  });
});
