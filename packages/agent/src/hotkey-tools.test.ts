/** get_hotkeys / set_hotkey / reset_hotkeys for the app the person is in (batch 11 item 9, D0256). */
import type { Prefs } from "@zhinu/core";
import { expect, it } from "vitest";
import { runTool as run, type ToolContext } from "./tools.ts";

const runTool = async (name: string, args: unknown, ctx: ToolContext) => {
  const r = await run(name, args, ctx);
  if (r.isError) throw new Error(r.text);
  return r.text;
};

function session() {
  let prefs: Prefs = { keymap: { wire: ["ctrl+w"] } };
  const sets: Prefs[] = [];
  const ctx: ToolContext = {
    call: (async (method: string, params: { prefs: Prefs }) => {
      if (method === "prefs.get") return prefs;
      if (method === "prefs.set") {
        sets.push(params.prefs);
        prefs = { ...prefs, ...params.prefs, ...(params.prefs.keymaps ? { keymaps: { ...prefs.keymaps, ...params.prefs.keymaps } } : {}) };
        return prefs;
      }
      throw new Error(`not in this test: ${method}`);
    }) as ToolContext["call"],
    project: async () => undefined,
  };
  return { ctx, sets, prefs: () => prefs };
}

it("says Niulang's keys when asked for Niulang, Zhinü's otherwise", async () => {
  const { ctx } = session();
  const nl = await runTool("get_hotkeys", { app: "niulang" }, ctx);
  expect(nl).toMatch(/^Niulang's keys:/);
  expect(nl).toMatch(/fit: 3D view: fit everything in view — F or Home/);
  expect(nl).toMatch(/help: Show hotkeys — \?/);
  expect(nl).not.toMatch(/wire/);
  const zh = await runTool("get_hotkeys", {}, ctx);
  expect(zh).toMatch(/wire: Draw a wire — Ctrl\+W \(changed by them\)/);
});

it("changes and resets Niulang's keys in its own prefs, leaving Zhinü's alone", async () => {
  const { ctx, sets, prefs } = session();
  const said = await runTool("set_hotkey", { app: "niulang", action: "fit", keys: ["t"] }, ctx);
  expect(said).toMatch(/Niulang: 3D view: fit everything in view: T\. Taken from: 3D view: see through on\/off/);
  expect(sets.at(-1)).toEqual({ keymaps: { niulang: { fit: ["t"], seeThrough: [] } } });
  expect(prefs().keymap).toEqual({ wire: ["ctrl+w"] });
  await expect(runTool("set_hotkey", { app: "niulang", action: "wire", keys: ["w"] }, ctx)).rejects.toThrow(/no action "wire"/);
  expect(await runTool("reset_hotkeys", { app: "niulang" }, ctx)).toMatch(/Niulang's hotkeys reset/);
  expect(prefs().keymaps?.niulang).toEqual({}); // Reset clears the changes (batch 27 e21, D0486): the defaults apply
  expect(await runTool("set_hotkey", { action: "wire", keys: ["ctrl+alt+w"] }, ctx)).toMatch(/^Zhinü: Draw a wire: Ctrl\+Alt\+W/);
});
