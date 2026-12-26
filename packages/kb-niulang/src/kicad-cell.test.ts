/**
 * A cell opened from a KiCad file, in Niulang's list (batch 49 item 2). Its schematic is drawn from the KiCad file until it
 * is changed here, so the knowledge base has a cell with an empty `views/schematic/`: it has a schematic all the same, and
 * both apps' lists name the same folder, which is how one finds the other's cell.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession } from "@zhinu/core";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

// The two apps' own rule for "this cell, over there". By a path the type check doesn't follow: the apps are typed for a browser.
type Row = { id: string; dir?: string; folders?: string[] };
const app = (f: string) => import(new URL(`../../../apps/${f}/src/other-app.ts`, import.meta.url).href) as Promise<unknown>;
const { niulangIdOf } = (await app("zhinu/web")) as { niulangIdOf(where: { folders?: readonly string[]; dir?: string }, items: readonly Row[]): string | undefined };
const { zhinuIdOf } = (await app("niulang")) as { zhinuIdOf(folders: readonly string[], cells: readonly Row[]): string | undefined };

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
type C = { call(m: string, p: unknown): Promise<any>; close(): void }; // eslint-disable-line @typescript-eslint/no-explicit-any
const REPO = join(import.meta.dirname, "../../.."), dir = mkdtempSync(join(tmpdir(), "kicad-cell-")), cfg = mkdtempSync(join(tmpdir(), "kicad-cell-cfg-"));
let c: C, http: { close(): void };
beforeAll(async () => {
  Object.assign(process.env, { ZHINU_KB: dir, ZHINU_CONFIG_DIR: cfg, ZHINU_FEATURES: "all" });
  const { serve } = await import("../../server/src/index.ts"), { niulangAddon } = await import("./session-addon.ts");
  const s = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { workspace: dir, addons: [niulangAddon()] });
  http = s;
  c = (await connectSession(`ws://localhost:${(s.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never)) as unknown as C;
});
afterAll(() => { c.close(); http.close(); for (const d of [dir, cfg]) rmSync(d, { recursive: true, force: true }); });

const row = async (id: string) => ((await c.call("niulang.items.list", {})) as { id: string; cellKind: string; views?: string[]; noBody?: true; folders?: string[] }[]).find((r) => r.id === id);
/** Zhinü's cell and Niulang's, each found from the other's row, as Open in Zhinü / Open in Niulang do. */
const bothWays = async (zhinu: string, niulang: string) => {
  const cells = (await c.call("cells.list", {})) as { id: string; folders: string[] }[], items = await c.call("niulang.items.list", {});
  // Kept, it has one id in both apps, and its KiCad file's name still finds it (Qixi Q0084).
  expect(((await c.call("cell.find", { ref: zhinu })) as { cell?: { id: string } }).cell?.id).toBe(niulang);
  expect(niulangIdOf({ folders: cells.find((x) => x.id === niulang)!.folders }, items)).toBe(niulang);
  expect(zhinuIdOf((await row(niulang))!.folders!, cells)).toBe(niulang);
};
const write = async () => { const v = await c.call("wiring.get", { fresh: true }); await c.call("wiring.write", { wiring: v.wiring, ...(v.hash ? { baseHash: v.hash } : {}), why: "Add a view… › Assembly" }); };

it("only looked at, it is in nobody's knowledge base; with a breadboard Niulang lists it, and both apps find it", async () => {
  await c.call("cell.open", { id: "fixture/pico_button" });
  expect(await row("pico_button")).toBeUndefined();
  await write();
  // The cause: the schematic isn't in the knowledge base yet.
  expect(readdirSync(join(dir, "projects/pico_button/pico_button/views/schematic"))).toEqual([]);
  expect(existsSync(join(dir, "projects/pico_button/pico_button/README.md"))).toBe(true);
  expect(await row("pico_button")).toMatchObject({ cellKind: "board", noBody: true, views: ["breadboard", "schematic"] });
  await bothWays("fixture/pico_button", "pico_button");
  // Changed here, it has a schematic of its own: nothing else changes.
  await c.call("dispatch", { commands: [{ type: "sketch.create", args: { name: "note" } }], why: "test" });
  await vi.waitFor(() => expect(readdirSync(join(dir, "projects/pico_button/pico_button/views/schematic")).length).toBeGreaterThan(0), 20_000);
  expect((await row("pico_button"))!.views).toEqual(expect.arrayContaining(["breadboard", "schematic"]));
  await bothWays("fixture/pico_button", "pico_button");
});

it("after a git clone, which carries no empty folder: no views/schematic/, and with nothing of its own no views/ at all", async () => {
  // The cell of the test above has a schematic of its own by now: another.
  await c.call("cell.open", { id: "fixture/blink" });
  // A breadboard that isn't the schematic's is refused, and leaves no cell behind.
  const v = await c.call("wiring.get", { fresh: true });
  await expect(c.call("wiring.write", { wiring: { ...v.wiring, wires: v.wiring.wires.slice(1) } })).rejects.toThrow(/isn't the schematic's circuit/);
  expect(existsSync(join(dir, "projects/blink"))).toBe(false);
  await write();
  const cell = join(dir, "projects/blink/blink");
  expect(readdirSync(join(cell, "views/schematic"))).toEqual([]);
  rmSync(join(cell, "views/schematic"), { recursive: true });
  await vi.waitFor(async () => expect(await row("blink")).toMatchObject({ cellKind: "board", noBody: true, views: ["breadboard", "schematic"] }), 10_000);
  await bothWays("fixture/blink", "blink");
  rmSync(join(cell, "views"), { recursive: true });
  await vi.waitFor(async () => expect(await row("blink")).toMatchObject({ views: ["schematic"] }), 10_000);
  await bothWays("fixture/blink", "blink");
  await write(); // and it is worked on as before
  expect((await row("blink"))!.views).toEqual(["breadboard", "schematic"]);
});

it("a Pico's program gives it a breadboard by rule, as an Uno's does; a program for no board leaves a schematic, which Niulang doesn't open", async () => {
  await c.call("cell.open", { id: "fixture/uno_oled" });
  await c.call("code.write", { program: "blink", files: { "blink.ino": "void setup(){}\nvoid loop(){}\n" } });
  expect(await row("uno_oled")).toMatchObject({ cellKind: "board", views: ["breadboard", "code", "schematic"] });
  await bothWays("fixture/uno_oled", "uno_oled");
});

it("with parts put together by hand it is an assembly that has a schematic: Build its schematic on a breadboard, and the parts stay", async () => {
  await c.call("cell.open", { id: "fixture/knob_dimmer" });
  await c.call("code.write", { program: "x", files: { "x.ino": "void setup(){}\nvoid loop(){}\n" } });
  await c.call("niulang.assembly.create", { title: "Case", id: "case", parts: [] });
  await c.call("niulang.assembly.create", { title: "Knob dimmer", id: "knob_dimmer", parts: [{ item: "case" }] });
  const before = (await row("knob_dimmer"))!;
  expect(before).toMatchObject({ cellKind: "assembly", views: expect.arrayContaining(["assembly", "schematic"]) });
  await bothWays("fixture/knob_dimmer", "knob_dimmer");
  await write();
  expect((await row("knob_dimmer"))!.views).toEqual(["assembly", "breadboard", "code", "schematic"]);
  expect((await c.call("niulang.assembly.get", { item: "knob_dimmer" })).instances).toHaveLength(1);
});
