/** What stood in the way of a first drawing by a chat's AI (Q0210): parts are found with no cell open, and an LED called "LED" is placed. */
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { SymbolLibraries } from "./library.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "core";
const KICAD_SYMBOLS = new SymbolLibraries().available; // skipped without them (Q0041)
const agent: Actor = { kind: "agent", id: "first", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const COLOURS = "value: red | green | blue | yellow | orange | white (default red)";

let close = () => {}, bot: SessionClient, ctx: ToolContext;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  close = () => void http.close();
  bot = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, agent, WebSocket as never);
  ctx = { call: ((m: never, p: never) => bot.call(m, p)) as ToolContext["call"], project: async () => (await bot.call("state.get", {}))?.project };
});
afterAll(() => {
  bot.close();
  close();
});
const run = (name: string, args: unknown) => runTool(name, args, ctx);

it("looks for a part and at the selection with no cell open", async () => {
  expect(await ctx.project()).toBeUndefined();
  const found = await run("search_parts", { query: "LED" });
  expect(found.isError, found.text).toBe(false);
  if (KICAD_SYMBOLS) expect(found.text.split("\n").find((l) => l.startsWith("Device:LED "))).toContain(COLOURS);
  expect(await run("get_selection", {})).toMatchObject({ isError: false, text: "Nothing is selected: no cell is open." });
  // What changes a cell still needs one.
  expect(await run("place_part", { part: "Device:LED" })).toMatchObject({ isError: true });
});

it("takes the part's name for a value as none given, says so, and makes up nothing else", async () => {
  expect((await run("create_cell", { name: "Gemini test" })).isError).toBe(false);
  const led = await run("place_part", { part: "Device:LED", value: "LED", at: { x: 101.6, y: 76.2 } });
  expect(led.isError, led.text).toBe(false);
  expect(led.text).toContain(`"LED" is the part's name, not a value of it, so it was taken as not given: red, the default (one of red, green, blue, yellow, orange, white).`);
  const row = await run("place_array", { part: "Device:LED", value: "led", count: 2, at: { x: 101.6, y: 101.6 } });
  expect(row.text).toContain("taken as not given: red");
  const values = Object.values((await ctx.project())!.sheets).flatMap((d) => d.symbols.map((s) => s.fields["Value"]));
  expect(values).toEqual(["red", "red", "red"]);
  // One it can't be is refused, with those it can.
  const odd = await run("place_part", { part: "Device:LED", value: "purple", at: { x: 127, y: 76.2 } });
  expect(odd).toMatchObject({ isError: true });
  expect(odd.text).toMatch(/one of red, green, blue/);
  // A value given is kept as given: nothing electrical is taken for unsaid.
  expect((await run("place_part", { part: "Device:R", value: "330", at: { x: 152.4, y: 76.2 } })).text).toMatch(/generic:R 330\)/);
  if (KICAD_SYMBOLS) expect((await run("search_parts", { query: "LED" })).text).toContain(COLOURS);
});
