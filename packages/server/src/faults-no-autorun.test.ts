/**
 * Faults never run by themselves (batch 23 item 4, D0440). Ben, 2026-12-02: "i just didn't want fault to be
 * automatically run, because like simulation, for big designs it can take lots of time and resources, so either
 * want agent or human decide, not for code to run at each schematic or board update". The library is generated only
 * by faults.generate (the Faults window's Update / Regenerate all, an agent's faults_generate, `zhinu faults`): an
 * edit, a save, reopening the design and asking for the Items list (which shows the Faults node) leave the kept
 * library untouched and start no job; the node shows the stale count instead.
 */
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, type Project } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "faults";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_NGSPICE = "/nonexistent/ngspice";

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

it("an edit, a save, reopening and the Items list leave the fault library untouched and the job list empty", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { name: "quiet", text: part("J1", "Conn") + part("R1", "10k") + part("R2", "10k") + net("+12V", "J1-1", "R1-1") + net("MID", "R1-2", "R2-1") + net("GND", "J1-2", "R2-2") });
  const faultsNode = async () => (await s.call("cell.items", {})).entries.find((e) => e.key === "faults");

  // Add-on on, nothing generated: the node says so, and asking for it generated nothing.
  expect(await faultsNode()).toMatchObject({ label: "Faults", badge: "not generated", open: { kind: "faults" } });
  await wait(300);
  expect((await s.call("faults.stale", {})).generated).toBe(false);
  expect((await s.call("jobs.list", {})).jobs).toEqual([]);

  // A person presses Update: now it is kept.
  const g = await s.call("faults.generate", {});
  const file = g.saved!;
  const before = { text: readFileSync(file, "utf8"), mtime: statSync(file).mtimeMs };
  expect(await faultsNode()).toMatchObject({ badge: String(g.rows) });

  // Edit the schematic (R2's value), let it save, reopen the design, ask for Items again.
  const state = (await s.call("state.get", {}))!.project as Project;
  const r2 = Object.values(state.sheets).flatMap((d) => d.symbols).find((x) => x.annotations[0]?.reference === "R2")!;
  await s.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: r2.uuid, name: "Value", value: "4k7" } }] });
  await wait(1500);
  const id = (await s.call("cells.list", {})).find((d) => d.label.includes("quiet"))!.id;
  await s.call("cell.open", { id });
  const node = await faultsNode();
  await wait(1000);

  // The library is as it was; no job ran or runs; the node shows the stale rows for a person or an agent to decide.
  expect(readFileSync(file, "utf8")).toBe(before.text);
  expect(statSync(file).mtimeMs).toBe(before.mtime);
  expect((await s.call("jobs.list", {})).jobs).toEqual([]);
  expect(node).toMatchObject({ tone: "warn" });
  expect(node!.badge).toMatch(/^\d+ stale$/);
  s.close();
});
