/** The agent's one tool for BOM & configs (Qixi Q0115, batch 54): what the person's window is told, and what the agent reads back. */
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type Events, type Methods } from "@zhinu/core";
import { TOOLS } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { buildRover } from "./rover-fixture.ts";

const tmp = [mkdtempSync(join(tmpdir(), "zhinu-bomtool-")), mkdtempSync(join(tmpdir(), "zhinu-cfg-")), mkdtempSync(join(tmpdir(), "zhinu-cache-"))];
process.env.ZHINU_KB = tmp[0];
process.env.ZHINU_CONFIG_DIR = tmp[1];
process.env.ZHINU_CACHE_DIR = tmp[2];
process.env.ZHINU_FEATURES = "layout";
type S = Awaited<ReturnType<typeof connectSession>>;
let s: S, bot: S, close: () => void;
const heard: Events["bomView"][] = [];
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  close = () => http.close();
  const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  s = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
  s.on("bomView", (e) => heard.push(e));
  await buildRover(<M extends keyof Methods>(m: M, p: Methods[M]["params"]) => s.call(m, p), tmp[0]!);
  await s.call("cell.open", { id: "main-board" });
  bot = await connectSession(url, { kind: "agent", id: "bot", model: "test-model", provider: "none", onBehalfOf: "Ben" } as Actor, WebSocket as never);
}, 120_000);
afterAll(() => {
  s.close();
  bot.close();
  close();
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});
const run = (a: Record<string, unknown>) => TOOLS.find((t) => t.name === "set_up_bom_window")!.run(a as never, { call: (m: never, p: never) => bot.call(m, p) } as never);

it("a shopping list for 2 Standard and 1 Explorer: the window's numbers, nothing written", async () => {
  const text = await run({ cell: "rover", view: "list", build: { Standard: 2, Explorer: 1 }, columns: [], note: "For three rovers." });
  expect(text).toContain("66 × Screw M3 × 8");
  expect(text).toContain("8 × Motor");
  expect(text).toMatch(/12 × Motor board \(standard\), assembled \(not decided\)/);
  expect(text).toMatch(/To decide: do the boards .*come assembled/);
  await expect.poll(() => heard.at(-1)).toMatchObject({ cell: "rover", here: false, view: "list", columns: [], by: { model: "test-model" } });
  expect((await s.call("bom.plan", { cell: "rover" })).plan.build).toEqual({});
});

it("the differences, and where a part is", async () => {
  const diff = await run({ cell: "rover", view: "tree", onlyDifferences: true, note: "What differs." });
  expect(diff).toMatch(/Camera: Standard not in it; Explorer 1 × Camera/);
  expect(diff).toMatch(/MAG-3.*Standard not fitted MAG-3; Explorer 1 × MAG-3/);
  expect(diff).not.toMatch(/Screw M3/);
  const found = await run({ cell: "rover", view: "tree", variant: "all", find: "CP22-0805", note: "Where the capacitor is." });
  expect(found).toMatch(/Wheel unit.* › Motor board.* › Capacitor 22u \[C1, C2, C3, C4\]/);
  expect(await run({ cell: "main-board", view: "tree", note: "x" })).toContain("BOM & configs of main-board");
  expect(heard.at(-1)).toMatchObject({ cell: "main-board", here: true });
  await expect(run({ cell: "rover", view: "tree", variant: "Racer", note: "x" })).rejects.toThrow(/no variant "Racer": Standard, Explorer/);
});
