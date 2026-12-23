/**
 * The lean state (zhinu/v3, D0204): a v3 connection's `state.get` and `txn` leave out the sheets' KiCad text;
 * v1/v2 connections still get all of it; the engine keeps it, so placing a part the design already uses keeps
 * its KiCad text even when the page sends none.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, isLean, leanProject, type Project, PROTOCOL, unshareLibSymbols } from "@zhinu/core";
import { applyPatches, enablePatches, type Patch } from "immer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
enablePatches();

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const D = "fixture/reused_sheet";
let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

/** A raw connection that says hello with an older protocol and collects txn patches. */
async function rawClient(protocol: string) {
  const ws = new WebSocket(url);
  await new Promise((r) => ws.addEventListener("open", r));
  let n = 0;
  const waiting = new Map<number, (v: { result?: unknown; error?: { message: string } }) => void>();
  const patches: Patch[][] = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) waiting.get(m.id)!(m);
    if (m.event === "txn") patches.push(m.data.patches);
  });
  const call = async (method: string, params: unknown) => {
    const id = ++n;
    const r = await new Promise<{ result?: unknown; error?: { message: string } }>((res) => { waiting.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
    if (r.error) throw new Error(r.error.message);
    return r.result as never;
  };
  await call("hello", { protocol, actor: ben });
  return { call, patches, close: () => ws.close() };
}
const settle = () => new Promise((r) => setTimeout(r, 150));

describe("lean state (zhinu/v3, D0204)", () => {
  it("v3 gets the project without KiCad text, v2 with it; patches keep each copy right", async () => {
    expect(PROTOCOL).toBe("zhinu/v6"); // v4 is v3 with new method names (D0472), v5 v4 with the card's basics (Q0047), v6 with a selection per person (D0524), lean the same way
    const page = await connectSession(url, ben, WebSocket as never, 5000);
    await page.call("cell.open", { id: D });
    const old = await rawClient("zhinu/v2");
    await old.call("cell.open", { id: D });
    const lean = (await page.call("state.get", {}))!;
    const full = (await old.call("state.get", {})) as { project: Project; lean?: boolean };
    expect(lean.lean).toBe(true);
    expect(full.lean).toBeUndefined();
    expect(isLean(lean.project)).toBe(true);
    expect(Object.values(full.project.sheets).some((s) => s.kicad && Object.keys(s.kicad.items).length > 0)).toBe(true);
    expect(lean.project).toEqual(leanProject(full.project));
    expect(JSON.stringify(lean.project).length).toBeLessThan(JSON.stringify(full.project).length);

    // Edits that touch KiCad text (placing a part writes its library text into the sheet's KiCad block) and a move.
    const leanTxns: Patch[][] = [];
    page.on("txn", (t) => leanTxns.push(t.patches));
    const root = full.project.rootFile;
    const stage = Object.keys(full.project.sheets).find((f) => f !== root)!;
    expect(full.project.sheets[root]!.kicad?.libSymbols["Device:C"]).toBeUndefined();
    const cap = full.project.sheets[stage]!.libSymbols["Device:C"]!;
    const r1 = full.project.sheets[root]!.symbols[0]!;
    await page.call("dispatch", { commands: [
      { type: "symbol.move", args: { uuid: r1.uuid, at: { x: r1.at.x + 2.54, y: r1.at.y } } },
      { type: "symbol.place", args: { sheet: root, libSymbol: cap, at: { x: 50.8, y: 50.8 } } },
    ] });
    await settle();
    expect(leanTxns.length).toBeGreaterThan(0);
    const leanNow = leanTxns.reduce((p, ps) => applyPatches(p, ps), lean.project);
    const fullNow = old.patches.reduce((p, ps) => applyPatches(p, ps), full.project);
    expect(leanTxns.flat().some((p) => p.path.includes("kicad"))).toBe(false);
    expect(isLean(leanNow)).toBe(true);
    expect(leanNow).toEqual(leanProject(fullNow));
    expect(fullNow).toEqual(((await old.call("state.get", {})) as { project: Project }).project);
    // The placed capacitor kept its KiCad text (from the stage sheet) though the page sent none.
    expect(fullNow.sheets[root]!.kicad?.libSymbols["Device:C"]).toBe(full.project.sheets[stage]!.kicad!.libSymbols["Device:C"]);
    page.close(); old.close();
  });

  it("shareLibSymbols: library symbols once; put back, the same project, and patches still apply (batch-6 B)", async () => {
    const page = await connectSession(url, ben, WebSocket as never, 5000);
    await page.call("cell.open", { id: D });
    const plain = (await page.call("state.get", {}))!;
    const shared = (await page.call("state.get", { shareLibSymbols: true }))!;
    expect(shared.libSymbols).toBeDefined();
    // The reused sheet's symbols are the root's: fewer bytes, and the sheets keep none of their own.
    expect(JSON.stringify(shared).length).toBeLessThan(JSON.stringify(plain).length);
    expect(Object.values(shared.project.sheets).every((s) => Object.keys(s.libSymbols).length === 0)).toBe(true);
    const whole = unshareLibSymbols(shared.project, shared.libSymbols!);
    expect(whole).toEqual(plain.project);
    // A patch into a sheet's library symbols (placing a part) applies to the copy made whole.
    const txns: Patch[][] = [];
    page.on("txn", (t) => txns.push(t.patches));
    const root = plain.project.rootFile;
    const stage = Object.keys(plain.project.sheets).find((f) => f !== root)!;
    await page.call("dispatch", { commands: { type: "symbol.place", args: { sheet: root, libSymbol: { ...plain.project.sheets[stage]!.libSymbols["Device:C"]!, libId: "Test:C_shared" }, at: { x: 60.96, y: 50.8 } } } });
    await settle();
    expect(txns.flat().some((p) => p.path[2] === "libSymbols")).toBe(true);
    expect(txns.reduce((p, ps) => applyPatches(p, ps), whole)).toEqual((await page.call("state.get", {}))!.project);
    page.close();
  });

  it("zhinu/v1 still gets the full project", async () => {
    const v1 = await rawClient("zhinu/v1");
    await v1.call("cell.open", { id: D });
    const st = (await v1.call("state.get", {})) as { project: Project };
    expect(isLean(st.project)).toBe(false);
    v1.close();
  });
});
