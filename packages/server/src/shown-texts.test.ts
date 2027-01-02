/** Which of a part's texts the schematic shows (D0600): by hand and by an agent, undo, the saved cell and KiCad's file. */
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, isShown } from "@zhinu/core";
import { exportKicadSchematic } from "@zhinu/kicad-io";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("shown texts test"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
const ben: Actor = { kind: "human", id: "Ben" };
let url = "", close: () => void = () => {};
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("hides and shows texts of many parts in one step, undoes it, and KiCad's file says the same", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, { kind: "agent", id: "a1", model: "test-model", provider: "test", onBehalfOf: "Ben" }, WebSocket as never);
  try {
    await s.call("cell.create", { name: "texts" });
    const placed: { uuid: string; ref: string }[] = [];
    for (const [cell, x] of [["R", 50.8], ["R", 76.2], ["C", 101.6]] as const) {
      const r = await s.call("libraries.place", { library: "generic", cell, at: { x, y: 50.8 } });
      placed.push({ uuid: r.uuid!, ref: r.reference! });
    }
    const project = async () => (await s.call("state.get", {}))!.project;
    const shown = async (name: string) => { const all = Object.values((await project()).sheets).flatMap((d) => d.symbols); return placed.map((p) => isShown(all.find((x) => x.uuid === p.uuid)!, name)); };
    await s.call("dispatch", { commands: placed.map((p) => ({ type: "symbol.setField", args: { uuid: p.uuid, name: "House number", value: `10-${p.ref}` } })) as never });
    expect(await shown("Value")).toEqual([true, true, true]);
    expect(await shown("House number")).toEqual([false, false, false]);

    await bot.call("cell.open", { id: (await s.call("state.get", {}))!.designId });
    const ctx: ToolContext = { call: (m, p) => bot.call(m, p), project: async () => (await bot.call("state.get", {}))?.project };
    const say = async (a: Record<string, unknown>) => { const r = await runTool("show_texts", a, ctx); return { text: r.text, bad: r.isError }; };
    expect((await say({ parts: ["R*"], hide: ["value"], show: ["House number"] })).text).toMatch(/^Changed 2 of 2 parts\..*Value: hidden.*House number: shown/);
    expect(await shown("Value")).toEqual([false, false, true]);
    expect(await shown("House number")).toEqual([true, true, false]);
    const kicad = Object.values(exportKicadSchematic(await project())).map(String).join("\n");
    const block = (ref: string, field: string) => { const at = kicad.indexOf(`"Reference" "${ref}"`), from = kicad.indexOf(`(property "${field}"`, at); return kicad.slice(from, kicad.indexOf("(property", from + 5)); };
    expect(block(placed[0]!.ref, "Value")).toMatch(/hide yes/);
    expect(block(placed[0]!.ref, "House number")).not.toMatch(/hide yes/);
    expect(block(placed[2]!.ref, "Value")).not.toMatch(/hide yes/);
    await bot.call("undo", {});
    expect(await shown("Value")).toEqual([true, true, true]);
    expect(await shown("House number")).toEqual([false, false, false]);

    // Every part of the same kind; what it shows without changing anything; words for what isn't there.
    expect((await say({ like: placed[0]!.ref, hide: ["Value"] })).text).toMatch(/^Changed 2 of 2 parts/);
    expect(await shown("Value")).toEqual([false, false, true]);
    expect((await say({ like: placed[0]!.ref, hide: ["Value"] })).text).toMatch(/^Nothing to change/);
    expect((await say({})).text).toMatch(/^3 parts\. .*Value: shown on 1 of 3/);
    expect(await say({ parts: ["R*"], show: ["Colour"] })).toMatchObject({ bad: true, text: expect.stringMatching(/None of these parts has a field "Colour"/) });
    expect(await say({ parts: ["Q*"], hide: ["Value"] })).toMatchObject({ bad: true, text: expect.stringMatching(/No part Q\*/) });

    // By hand, one part.
    await s.call("dispatch", { commands: { type: "symbol.showTexts", args: { uuids: [placed[0]!.uuid], show: { Value: true } } } });
    expect(await shown("Value")).toEqual([true, false, true]);
  } finally {
    s.close();
    bot.close();
  }
});
