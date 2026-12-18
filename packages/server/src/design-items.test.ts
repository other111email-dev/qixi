/**
 * Items (D0298) through the session: a KiCad PCB (the ecc83 demo, when KiCad's demos are installed),
 * an IC design on GF180MCU and a chiplet package carrying it, in a throwaway workspace; the agent
 * tool gives the same rows in words.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, type DesignItems, ITEM_ORDER, type SessionClient } from "@zhinu/core";
import { TOOLS } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { ITEMS_DESIGNS, makeItemsDesigns } from "./items-fixture.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout"; // the Board / DRC / LVS rows of a started board (D0127)

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";

let url = "";
let close: () => void;
let c: SessionClient;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad"), demos: DEMOS });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  c = await connectSession(url, ben, WebSocket as never);
  close = () => (c.close(), http.close());
});
afterAll(() => close());

const keys = (i: DesignItems) => i.entries.map((e) => e.key);
const entry = (i: DesignItems, k: string) => i.entries.find((e) => e.key === k)!;

describe("cell.items", () => {
  it.skipIf(!existsSync(join(DEMOS, "ecc83")))("ecc83-pp: a PCB, its Board, parts by kind, ERC", async () => {
    await c.call("cell.open", { id: "demo/ecc83" });
    const i = await c.call("cell.items", {});
    expect(i.design).toMatchObject({ kind: "pcb", technology: "2-layer" });
    expect(keys(i).slice(0, 3)).toEqual(["schematic", "layout", "parts"]);
    expect(entry(i, "layout").label).toBe("Layout");
    expect(entry(i, "parts").children!.some((r) => r.label === "ECC83" && r.note === "×1")).toBe(true);
    expect(entry(i, "parts").children!.find((r) => r.label === "R 1.5K")).toMatchObject({ note: "×2", open: { kind: "parts", refs: expect.any(Array) } });
    expect(entry(i, "checks").children![0]!.label).toBe("ERC");
    // Always in the order of the mockup.
    expect(keys(i)).toEqual(ITEM_ORDER.filter((k) => keys(i).includes(k)));
  });

  it("an IC design says Layout (GF180MCU); a package says Package layout and its dies are designs", async () => {
    await makeItemsDesigns(c);
    await c.call("cell.open", { id: ITEMS_DESIGNS.ic });
    const ic = await c.call("cell.items", {});
    expect(ic.design).toMatchObject({ id: ITEMS_DESIGNS.ic, kind: "ic", technology: "GF180MCU" });
    expect(entry(ic, "layout")).toMatchObject({ label: "Layout", open: { kind: "board" }, files: "board/amp_core.gds" });
    expect(entry(ic, "parts").badge).toBe("3 kinds");
    expect(entry(ic, "parts").children!.map((r) => `${r.label} ${r.note}`)).toEqual(["nmos_3p3 ×4", "pmos_3p3 ×2", "mim_cap ×1"]);
    // The GDS opens as a board (its cells drawn as graphics, D0250).
    const board = await c.call("layout.file", {});
    expect((board as unknown as { board: { graphics: unknown[] } }).board.graphics.length).toBeGreaterThan(0);

    await c.call("cell.open", { id: ITEMS_DESIGNS.pkg });
    const pkg = await c.call("cell.items", {});
    expect(pkg.design).toMatchObject({ kind: "package", technology: "4-layer substrate" });
    expect(entry(pkg, "layout").label).toBe("Package layout");
    const dies = entry(pkg, "parts").children!.filter((r) => r.badge === "cell ▸");
    expect(dies.map((d) => d.open)).toEqual(expect.arrayContaining([{ kind: "design", id: ITEMS_DESIGNS.die }, { kind: "design", id: ITEMS_DESIGNS.ic }]));
    expect(dies[0]!.note).toBe("GF180MCU");
    expect(pkg.others.find((o) => o.id === ITEMS_DESIGNS.die)).toMatchObject({ kind: "ic" });
    // From another design the package is listed as a package.
    await c.call("cell.open", { id: ITEMS_DESIGNS.die });
    expect((await c.call("cell.items", {})).others.find((o) => o.id === ITEMS_DESIGNS.pkg)?.kind).toBe("package");
  });

  it("outputs appear once written, and go out of date after an edit", async () => {
    await c.call("cell.open", { id: ITEMS_DESIGNS.ic });
    await c.call("cell.export", {});
    const i = await c.call("cell.items", {});
    expect(entry(i, "outputs").children!.map((r) => r.label)).toContain("KiCad project");
    expect(entry(i, "outputs").badge).not.toBe("out of date");
    await new Promise((r) => setTimeout(r, 1200));
    const st = (await c.call("state.get", {}))!;
    const s = Object.values(st.project.sheets)[0]!.symbols[0]!;
    await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: s.uuid, name: "Value", value: "nmos_6p0" } } });
    for (let k = 0; k < 60 && entry(await c.call("cell.items", {}), "outputs").badge !== "out of date"; k++) await new Promise((r) => setTimeout(r, 200));
    expect(entry(await c.call("cell.items", {}), "outputs")).toMatchObject({ badge: "out of date", tone: "warn" });
  });

  it("the agent tool says the same rows in words", async () => {
    await c.call("cell.open", { id: ITEMS_DESIGNS.pkg });
    const tool = TOOLS.find((t) => t.name === "cell_items")!;
    const text = (await tool.run({} as never, { call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project })) as string;
    expect(text).toMatch(/hub_package \(my\/hub_package\): package · 4-layer substrate/);
    expect(text).toMatch(/- Package layout \(4-layer substrate\)/);
    expect(text).toMatch(/usb_phy \[cell ▸\] \(GF180MCU\) = cell my\/usb_phy/);
    expect(text.indexOf("- Schematic")).toBeLessThan(text.indexOf("- Package layout"));
    expect(text).toMatch(/Other cells:\n.*amp_core \(my\/amp_core\): IC · GF180MCU/);
  });
});

// Batch 14 items 15 and 26 (D0337, D0338): a board made in Zhinü (layout/layout.json) is the design's Board; a fab folder reads back for its view.
describe("the design's own board and its fab files", () => {
  it("layout/layout.json gives the Board row its technology, and DRC / LVS show as not run", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const { designItemsHost } = await import("./design-items.ts");
    const { designItems } = await import("@zhinu/core");
    const folder = mkdtempSync(join(tmpdir(), "zhinu-own-board-"));
    mkdirSync(join(folder, "layout"));
    writeFileSync(join(folder, "layout", "layout.json"), JSON.stringify({ layoutSchemaVersion: 1, technology: { id: "jlc-2", name: "JLC 2-layer", kind: "pcb" } }));
    const host = designItemsHost({ id: "my/clock-amp", label: "test clock amp", folder });
    expect(host.layout).toMatchObject({ kind: "pcb", technology: "JLC 2-layer", file: "layout/layout.json" });
    expect(host.checks).toEqual({ drc: null, lvs: null });
    const st = (await c.call("state.get", {}))!;
    const i = designItems(st.project, host);
    expect(i.entries.find((e) => e.key === "layout")).toMatchObject({ label: "Layout", note: "JLC 2-layer", open: { kind: "board" } });
  });

  it("a fab folder (a zip of Gerbers + drill, as JLC's package keeps them) reads back as a board with its drill table", async () => {
    const { mkdirSync, readFileSync, writeFileSync } = await import("node:fs");
    const { writeFabFiles } = await import("@zhinu/board");
    const { importKicadLayout } = await import("@zhinu/kicad-io");
    const { writeZip } = await import("./zip.ts");
    const { fabView } = await import("./fab-view.ts");
    const pcb = join(REPO, "fixtures/board/tiny/tiny.kicad_pcb");
    const out = writeFabFiles(importKicadLayout(readFileSync(pcb, "utf8"), "tiny.kicad_pcb"), { name: "tiny", date: "2026-11-27T00:00:00Z" });
    const dir = join(mkdtempSync(join(tmpdir(), "zhinu-fab-view-")), "jlc");
    mkdirSync(dir);
    writeFileSync(join(dir, "tiny-gerbers.zip"), writeZip(out.files.map((f) => ({ name: f.name, data: f.bytes ?? new TextEncoder().encode(f.text ?? "") }))));
    writeFileSync(join(dir, "tiny-JLC-README.txt"), "Upload tiny-gerbers.zip\n");
    const v = fabView(dir, "exports/jlc");
    expect(v.board?.layers.length).toBeGreaterThan(1);
    expect(v.files.find((f) => f.name === "tiny-gerbers.zip")?.kind).toBe("Archive");
    expect(v.files.filter((f) => f.inZip).length).toBe(out.files.length);
    expect(v.readme).toMatch(/Upload/);
    if (out.files.some((f) => f.kind === "drill")) expect(v.drills.length).toBeGreaterThan(0);
  });
});

const haveKicad = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

// Test clock amp's case (batch 14 item 15): a board started in Zhinü had no Board row.
describe.skipIf(!haveKicad)("a board started in Zhinü is in Items", () => {
  it("rc_filter: Start a board… → Board (its technology), DRC / LVS not run → their counts once run", { timeout: 120_000 }, async () => {
    await c.call("cell.open", { id: "fixture/rc_filter" });
    const before = await c.call("cell.items", {});
    if (before.entries.find((e) => e.key === "layout")?.open?.kind === "startBoard") {
      await c.call("layout.start", { from: "schematic" });
    }
    const i = await c.call("cell.items", {});
    const board = i.entries.find((e) => e.key === "layout")!;
    expect(board).toMatchObject({ label: "Layout", open: { kind: "board" } });
    expect(board.note).toBeTruthy();
    const checks = () => i.entries.find((e) => e.key === "checks")!.children!.map((r) => r.label);
    expect(checks()).toEqual(["ERC", "DRC", "LVS"]);
    await c.call("layout.drc.run", {});
    const after = (await c.call("cell.items", {})).entries.find((e) => e.key === "checks")!.children!;
    expect(after.find((r) => r.label === "DRC")!.badge).not.toBe("not run");
    expect(after.find((r) => r.label === "LVS")!.badge).not.toBe("not run");
  });
});
