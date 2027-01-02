/**
 * Looking at a test design makes nothing in the knowledge base (Q0062; Ben, 2026-12-24, on seven projects with only a
 * README): the calls the page makes when a cell opens only read. And test designs are listed from a checkout only.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { defaultRoots } from "./designs.ts";
import { serve } from "./index.ts";

const tmp = ["ws", "cfg", "cache", "installed"].map((n) => mkdtempSync(join(tmpdir(), `zhinu-${n}-`)));
process.env.ZHINU_KB = tmp[0];
process.env.ZHINU_CONFIG_DIR = tmp[1];
process.env.ZHINU_CACHE_DIR = tmp[2];
process.env.ZHINU_FEATURES = "layout,sim-models";
const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  close();
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});
const projects = () => (existsSync(join(tmp[0]!, "projects")) ? readdirSync(join(tmp[0]!, "projects"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []);

it("opening a test design and reading its windows leaves no folder; the first change makes a whole one", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.open", { id: "fixture/sim_uno" });
    const p = (await s.call("state.get", {}))!.project;
    await s.call("sim.setup.get", {});
    await s.call("sim.runs.list", {});
    await s.call("layout.get", {} as never).catch(() => undefined);
    await s.call("cell.items", {});
    await s.call("datasheet.symbol.list", {}).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 200)); // circuit.cir is written right after an open
    expect(projects()).toEqual([]);

    const uuid = Object.values(p.sheets)[0]!.symbols[0]!.uuid;
    await s.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid, name: "Note", value: "x" } }] } as never);
    await s.call("cell.open", { id: "fixture/sim_rc" });
    s.close();
    await expect.poll(projects, { timeout: 5000 }).toEqual(["sim_uno.cell"]);
    await expect.poll(() => readdirSync(join(tmp[0]!, "projects/sim_uno.cell/views/schematic")).length, { timeout: 5000 }).toBeGreaterThan(1);
  } finally {
    s.close();
  }
});

it("test designs are listed from a source checkout only", () => {
  const installed = tmp[3]!;
  mkdirSync(join(installed, "fixtures/kicad"), { recursive: true });
  expect(defaultRoots(installed).fixtures).toBeUndefined();
  expect(defaultRoots(installed).demos).toBeTruthy();
  mkdirSync(join(installed, ".git"));
  expect(defaultRoots(installed).fixtures).toBe(join(installed, "fixtures/kicad"));
  process.env["QIXI_TEST_DESIGNS"] = "0";
  try {
    expect(defaultRoots(installed).fixtures).toBeUndefined();
  } finally {
    delete process.env["QIXI_TEST_DESIGNS"];
  }
});
