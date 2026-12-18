/**
 * The JLC fab package and the JLC parts list through the live session (D0179, D0180): `fab.jlc` writes the
 * design's exports/jlc folder from the KiCad project's own board; the JLC list is the person's to import,
 * and its basic / extended shows in the fab report. kicad-cli tests skip without KiCad.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "fab";

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const kicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

// A KiCad project: any schematic, and the JLC demo board as its .kicad_pcb.
const fixtures = mkdtempSync(join(tmpdir(), "zhinu-fx-"));
mkdirSync(join(fixtures, "jlcdemo"));
copyFileSync(join(REPO, "fixtures/kicad/rc_filter/rc_filter.kicad_sch"), join(fixtures, "jlcdemo/jlcdemo.kicad_sch"));
copyFileSync(join(REPO, "fixtures/board/jlc/jlc-demo.kicad_pcb"), join(fixtures, "jlcdemo/jlcdemo.kicad_pcb"));

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);

describe("JLC parts list through the session (D0179)", () => {
  it("only a person imports it; agents and people read its status", async () => {
    const bot = await connect(agent);
    await expect(bot.call("parts.jlcList.import", { name: "x.csv", text: "LCSC Part,Library Type\nC1,Basic\n" })).rejects.toThrow(/Only a person/);
    expect(await bot.call("parts.jlcList.status", {})).toEqual({ imported: false });
    const human = await connect(ben);
    const r = await human.call("parts.jlcList.import", { name: "/home/x/jlc.csv", text: readFileSync(join(REPO, "packages/server/src/parts/recorded/jlc-parts-sample.csv"), "utf8") });
    expect(r).toMatchObject({ parts: 4, status: { imported: true, source: "jlc.csv", basic: 2, preferred: 1, extended: 1 } });
    expect(await bot.call("parts.jlcList.status", {})).toMatchObject({ imported: true, parts: 4 });
    const s = await bot.call("parts.search", { query: "C25804", offline: true });
    expect(s.results[0]!.offers[0]!.jlc?.library).toBe("basic");
    bot.close();
    human.close();
  });
});

describe.skipIf(!kicadCli)("fab.jlc (D0180)", () => {
  it("writes the Gerber zip, BOM, CPL and README into the design's exports/jlc", async () => {
    const bot = await connect(agent);
    await bot.call("cell.open", { id: "fixture/jlcdemo" });
    const r = await bot.call("fab.jlc", {});
    expect(r.ok).toBe(true);
    expect(r.problems).toEqual([]);
    expect(r.files).toEqual(["jlcdemo-gerbers.zip", "jlcdemo-BOM-JLC.csv", "jlcdemo-CPL-JLC.csv", "jlcdemo-JLC-README.txt"]);
    for (const f of r.files) expect(existsSync(join(r.dir, f)), f).toBe(true);
    expect(r.dir).toContain(process.env.ZHINU_KB!);
    expect(r).toMatchObject({ placements: 6, bomLines: 5, noLcsc: ["J1"], corrected: ["Q1", "U1"] });
    // The JLC list imported above: U1 (C7950) is extended, Q1 (C20526) preferred and out of stock at JLC.
    expect(r.library).toMatchObject({ extended: ["U1"], preferred: ["Q1"], noStock: ["Q1"], unknown: ["J1"] });
    expect(r.text).toMatch(/Extended parts are loaded for your order .*: U1/);
    bot.close();
  }, 60_000);
});
