/** review_layout reads the board for an agent (D0596): found, fixed by the tool it names, undone; nothing marked on the person's board. */
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { topCell } from "@zhinu/board";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

const ws = mkdtempSync(join(tmpdir(), "zhinu-reading-"));
cpSync(join(import.meta.dirname, "../../../fixtures/led/workspace"), ws, { recursive: true });
writeFileSync(join(ws, "projects/usb-led/usb-led/hardware/layout/proposals.json"), "[]");
process.env.ZHINU_KB = ws;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "layout";

const ben: Actor = { kind: "human", id: "Ben" };
let close: () => void, s: SessionClient;
beforeAll(async () => {
  const http = await serve(0, {});
  close = () => http.close();
  s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  await s.call("cell.open", { id: (await s.call("cells.list", {})).find((c) => c.id.includes("usb-led"))!.id });
}, 60_000);
afterAll(() => close?.());

it("a name moved to another part is found, put right by the call the text gives, and undone", { timeout: 60_000 }, async () => {
  const { runTool } = await import("@zhinu/agent");
  const ctx = { call: s.call.bind(s) as never, actor: ben } as never;
  const say = async (tool: string, args: object) => (await runTool(tool, args as never, ctx)).text;
  const labels = async () => topCell((await s.call("layout.get", {})).layout!).instances.map((i) => i.pcb!.labels);
  expect(await say("review_layout", {})).toMatch(/Reading the board: 3 names, every one by its own part\./);

  const d1 = topCell((await s.call("layout.get", {})).layout!).instances.find((i) => i.name === "D1")!;
  await say("place_parts", { why: "test: R1's name by D1", actions: [{ action: "move_text", part: "R1", x: d1.at.x / 1e6, y: d1.at.y / 1e6 + 1.6 }] });
  const moved = await labels();
  const found = await say("review_layout", { show: true });
  expect(found).toMatch(/\[warn\] R1's name reads as D1's/);
  const call = /place_parts with (\{.*\})\.$/m.exec(found)!;
  // The person's board gets no marks for it.
  expect(Object.values((await s.call("state.get", {}))!.project.overlays).filter((o) => /R1's name/.test(o.text ?? ""))).toEqual([]);
  // The web page's own review stays as it was.
  expect(await s.call("layout.review", { show: false })).not.toHaveProperty("reading");

  expect(await say("place_parts", { why: "R1's name by R1", actions: [JSON.parse(call[1]!)] })).toMatch(/Names moved to where they read: R1 /);
  expect(await say("review_layout", { show: false })).toMatch(/every one by its own part/);
  await say("layout_undo", {});
  expect(await labels()).toEqual(moved);
});
