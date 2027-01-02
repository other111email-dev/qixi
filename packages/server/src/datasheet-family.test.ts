/**
 * A datasheet becomes a part family (batch 18 item 9, D0386, D0387), through the live session and the agent's
 * tools: the test plays the agent's calls on the made-up passive datasheet fixtures/datasheets/ZRC_L.pdf (no
 * maker's PDF in the repo): read it from a path outside the workspace (the workspace keeps a copy), read its page
 * text, propose the family, then the person keeps it and it can be placed.
 */
import { existsSync, mkdtempSync, readFileSync, copyFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("datasheet-family test"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_AGENT_EDITS = "direct";

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
// "Downloads": a folder outside the workspace, as the person's would be.
const DOWNLOADS = mkdtempSync(join(tmpdir(), "zhinu-downloads-"));
copyFileSync(join(import.meta.dirname, "../../../fixtures/datasheets/ZRC_L.pdf"), join(DOWNLOADS, "ZRC_L.pdf"));
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "ds-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const connect = (actor: Actor) => connectSession(url, actor, WebSocket as never);
const toolCtx = (c: Awaited<ReturnType<typeof connect>>): ToolContext => ({ call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project });

/** What the agent reads off ZRC_L.pdf (page 1: ordering code, Table 1; page 2: Table 2), written as the family. */
function zrcFamily() {
  const sizes = ["0402", "0603", "0805"];
  // Table 1, mm: L, W, I2 (bottom terminal) as nominal ± tolerance.
  const t1: Record<string, [number, number, number, number, number, number]> = { "0402": [1.0, 0.05, 0.5, 0.05, 0.25, 0.1], "0603": [1.6, 0.1, 0.8, 0.1, 0.25, 0.15], "0805": [2.0, 0.1, 1.25, 0.1, 0.35, 0.2] };
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const dims = (k: string) => { const [L, Lt, W, Wt, T, Tt] = t1[k]!; return [{ symbol: "L", min: r3(L - Lt), nom: L, max: r3(L + Lt) }, { symbol: "W", min: r3(W - Wt), nom: W, max: r3(W + Wt) }, { symbol: "T", min: r3(T - Tt), max: r3(T + Tt) }]; };
  const max5: Record<string, string> = { "0402": "22M", "0603": "22M", "0805": "100M" };
  return {
    name: "ZRC_L",
    kind: "resistor",
    implements: [{ library: "generic", cell: "R" }],
    description: "Zhinu Test Passives ZRC_L thick film chip resistors, 0402–0805, 5 % / 1 %.",
    keywords: ["resistor", "chip resistor", "thick film"],
    parameters: {
      package: { type: "choice", choices: sizes, default: "0603", description: "Size (EIA inch code)" },
      tolerance: { type: "choice", choices: ["5", "1"], unit: "%", default: "1", field: "Tolerance", labels: { "5": "5 % (J)", "1": "1 % (F)" } },
      reel: { type: "choice", choices: ["7", "13"], unit: "in", default: "7" },
      value: { type: "range", min: "1", max: "100M", unit: "Ω", default: "10k", field: "Value" },
    },
    constraints: [
      ...sizes.map((k) => ({ expr: `package != "${k}" or (tolerance == "5" and value <= ${max5[k]}) or (tolerance == "1" and value <= 10M)`, message: `${k}: 5 % 1 Ω – ${max5[k]}Ω, 1 % 1 Ω – 10 MΩ`, ref: { page: 2, rows: [] } })),
      { expr: `tolerance != "5" or value in E24`, message: "5 % comes in E24 values only", ref: { page: 2 } },
      { expr: `value in E24 or value in E96`, message: "Values are E24 or E96", ref: { page: 2 } },
    ],
    mpn: {
      template: "RC{package}{tol}{packing}-{reel}{value}L",
      fields: {
        tol: { from: ["tolerance"], codes: { "5": "J", "1": "F" } },
        packing: { from: ["package"], codes: { "*": "R" } },
        reel: { from: ["reel"], codes: { "7": "07", "13": "13" } },
        value: { from: ["value"], format: "rkm" },
      },
      examples: [{ inputs: { package: "0402", tolerance: "5", value: "100k", reel: "7" }, mpn: "RC0402JR-07100KL" }],
      ref: { page: 1 },
    },
    data: {
      columns: [{ name: "power", label: "Rated power", unit: "W" }, { name: "voltage", label: "Max working voltage", unit: "V" }, { name: "tcr", label: "TCR" }],
      rows: [
        { when: {}, values: { tcr: "±100 ppm/°C" }, ref: { page: 2 } },
        { when: { package: "0402" }, values: { power: "1/16 W", voltage: "50 V" }, ref: { page: 2 } },
        { when: { package: "0603" }, values: { power: "1/10 W", voltage: "75 V" }, ref: { page: 2 } },
        { when: { package: "0805" }, values: { power: "1/8 W", voltage: "150 V" }, ref: { page: 2 } },
      ],
    },
    views: {
      footprint: {
        byPackage: { "0402": { footprint: "Resistor_SMD:R_0402_1005Metric" }, "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" }, "0805": { footprint: "Resistor_SMD:R_0805_2012Metric" } },
        generator: { id: "zhinu.ipc7351b", version: 1, settings: { packages: Object.fromEntries(sizes.map((k) => [k, { dims: dims(k), package: `R${k}`, layout: { family: "chip" } }])), source: "ZRC_L.pdf Table 1 p. 1" } },
      },
    },
    sourcing: { manufacturer: "Zhinu Test Passives" },
  };
}

describe("a datasheet becomes a part family (D0386, D0387)", () => {
  it("reads a PDF from outside the workspace and keeps a copy with its hash and the maker's address", async () => {
    const a = await connect(agent);
    const ctx = toolCtx(a);
    const r = await runTool("datasheet_read", { path: join(DOWNLOADS, "ZRC_L.pdf"), mpn: "ZRC_L", manufacturer: "Zhinu Test Passives", maker_url: "https://example.com/ZRC_L.pdf" }, ctx);
    expect(r.isError).toBeFalsy();
    const { datasheet } = await a.call("datasheet.get", { mpn: "ZRC_L" });
    expect(datasheet?.source.kept).toBe("common/datasheets/ZRC_L/source/ZRC_L.pdf");
    expect(datasheet?.source.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(datasheet?.source.url).toBe("https://example.com/ZRC_L.pdf");
    // The reading never holds the person's path; the copy is byte for byte the PDF, and git-ignored.
    expect(JSON.stringify(datasheet)).not.toContain(DOWNLOADS);
    expect(readFileSync(join(WS, datasheet!.source.kept!)).equals(readFileSync(join(DOWNLOADS, "ZRC_L.pdf")))).toBe(true);
    // Kept in git now (Q0023, superseding D0387's .gitignore).
    expect(existsSync(join(WS, "common/datasheets/ZRC_L/.gitignore"))).toBe(false);
    // A relative path is refused (only the person's full path).
    const bad = await runTool("datasheet_read", { path: "ZRC_L.pdf" }, ctx);
    expect(bad.isError).toBe(true);
    a.close();
  });

  it("gives the agent the page text to read the tables itself", async () => {
    const a = await connect(agent);
    const r = await runTool("datasheet_text", { mpn: "ZRC_L", pages: [1] }, toolCtx(a));
    expect(r.text).toContain("RC0402JR-07100KL");
    expect(r.text).toMatch(/RC0402 \| 1\.00 \+\/- 0\.05/);
    expect(r.text).not.toContain("--- page 2");
    a.close();
  });

  it("proposes the family; refuses one whose examples are wrong; a proposal isn't offered or placed", async () => {
    const a = await connect(agent);
    const ctx = toolCtx(a);
    await runTool("create_library", { name: "real-parts" }, ctx);
    // A wrong example (F for 5 %): nothing is saved.
    const wrong = zrcFamily();
    wrong.mpn.fields.tol.codes = { "5": "F", "1": "J" };
    const w = await runTool("datasheet_propose_family", { mpn: "ZRC_L", library: "real-parts", family: wrong }, ctx);
    expect(w.isError).toBe(true);
    expect(w.text).toMatch(/RC0402FR-07100KL, not RC0402JR-07100KL/);
    expect((await a.call("libraries.cells", { library: "real-parts" })).cells).toHaveLength(0);

    const r = await runTool("datasheet_propose_family", {
      mpn: "ZRC_L", library: "real-parts", family: zrcFamily(),
      points: [
        { inputs: { package: "0402", tolerance: "1", value: "10k" }, ok: true },
        { inputs: { package: "0402", tolerance: "1", value: "47M" }, ok: false },
        { inputs: { package: "0402", tolerance: "5", value: "4.75k" }, ok: false },
      ],
      why: "Ben: make a family from this datasheet",
    }, ctx);
    expect(r.isError).toBeFalsy();
    expect(r.text).toMatch(/Proposed real-parts › ZRC_L/);
    expect(r.text).toMatch(/ok: MPN RC0402JR-07100KL/);
    const { cell } = await a.call("libraries.cell", { library: "real-parts", cell: "ZRC_L" });
    expect(cell.proposal?.status).toBe("proposed");
    expect(cell.provenance.verification.level).toBe("unverified");
    expect(cell.datasheet).toBe("common/datasheets/ZRC_L/source/ZRC_L.pdf");
    expect(cell.datasheetFile).toMatchObject({ path: "common/datasheets/ZRC_L/source/ZRC_L.pdf", url: "https://example.com/ZRC_L.pdf", reading: "ZRC_L" });
    expect(cell.symbol.pins).toHaveLength(2); // generic R's
    // Lookup doesn't offer it; placing is refused until a person keeps it.
    expect((await a.call("libraries.find", { kind: "resistor", text: "ZRC", stack: [{ library: "real-parts", policy: "prefer" }] })).matches.some((m) => m.cell === "ZRC_L")).toBe(false);
    await expect(a.call("libraries.decide", { library: "real-parts", cell: "ZRC_L", keep: true })).rejects.toThrow(/Only a person/);
    a.close();
  });

  it("the family's outputs: points in and out with reasons, the MPN, the data for the point, a generated footprint", async () => {
    const b = await connect(ben);
    const out = (inputs: Record<string, string>) => b.call("libraries.output", { library: "real-parts", cell: "ZRC_L", inputs });
    const ok = await out({ package: "0402", tolerance: "1", value: "10k" });
    expect(ok.check.ok).toBe(true);
    expect(ok.mpn?.mpn).toBe("RC0402FR-0710KL");
    expect(ok.data?.map((d) => `${d.label} ${d.value}`)).toEqual(["Rated power 1/16 W", "Max working voltage 50 V", "TCR ±100 ppm/°C"]);
    expect(ok.footprint.source).toBe("generated");
    const big = await out({ package: "0402", tolerance: "1", value: "47M" });
    expect(big.check.ok).toBe(false);
    expect(big.check.problems).toContain("0402: 5 % 1 Ω – 22MΩ, 1 % 1 Ω – 10 MΩ");
    const e96at5 = await out({ package: "0402", tolerance: "5", value: "4.75k" });
    expect(e96at5.check.ok).toBe(false);
    expect(e96at5.check.problems).toContain("5 % comes in E24 values only");
    expect((await out({ package: "0402", tolerance: "5", value: "100k", reel: "7" })).mpn?.mpn).toBe("RC0402JR-07100KL");
    expect((await out({ package: "0805", tolerance: "1", value: "4.7k", reel: "13" })).mpn?.mpn).toBe("RC0805FR-134K7L");
    b.close();
  });

  it("the person keeps it: then it is found and placed", async () => {
    const b = await connect(ben);
    const r = await b.call("libraries.decide", { library: "real-parts", cell: "ZRC_L", keep: true, note: "looks right" });
    expect(r.cell?.proposal).toBeUndefined();
    // Kept: the reading and its PDF move into the cell's datasheet view (Q0023), the cell's paths follow.
    const view = "libraries/real-parts/ZRC_L.cell/views/datasheet";
    expect(r.cell?.datasheetFile?.path).toBe(`${view}/source/ZRC_L.pdf`);
    expect(existsSync(join(WS, `${view}/datasheet.jsonl`))).toBe(true);
    expect(existsSync(join(WS, "common/datasheets/ZRC_L"))).toBe(false);
    expect((await b.call("datasheet.get", { mpn: "ZRC_L" })).datasheet?.source.kept).toBe(`${view}/source/ZRC_L.pdf`);
    expect(r.cell?.revisions.at(-1)?.note).toMatch(/kept the proposal by .*: looks right/);
    expect((await b.call("libraries.cells", { library: "real-parts" })).cells[0]?.proposed).toBeUndefined();
    await expect(b.call("libraries.decide", { library: "real-parts", cell: "ZRC_L", keep: false })).rejects.toThrow(/isn't a proposal/);
    expect((await b.call("libraries.find", { kind: "resistor", text: "ZRC", stack: [{ library: "real-parts", policy: "prefer" }] })).matches.some((m) => m.cell === "ZRC_L")).toBe(true);
    await b.call("cell.create", { name: "family test" });
    const placed = await b.call("libraries.place", { library: "real-parts", cell: "ZRC_L", package: "0402", parameters: { tolerance: "5", value: "100k", reel: "7" }, at: { x: 50.8, y: 50.8 } });
    const sym = Object.values((await b.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((x) => x.uuid === placed.uuid)!;
    expect(sym.fields["MPN"]).toBe("RC0402JR-07100KL");
    expect(sym.fields["Datasheet"]).toBe("libraries/real-parts/ZRC_L.cell/views/datasheet/source/ZRC_L.pdf");
    await expect(b.call("libraries.place", { library: "real-parts", cell: "ZRC_L", package: "0402", parameters: { tolerance: "5", value: "4.75k" }, at: { x: 76.2, y: 50.8 } })).rejects.toThrow(/5 % comes in E24/);
    b.close();
  });

  it("drops a proposal: the cell is gone", async () => {
    const a = await connect(agent);
    const fam = { ...zrcFamily(), name: "ZRC_L_try" };
    await runTool("datasheet_propose_family", { mpn: "ZRC_L", library: "real-parts", family: fam }, toolCtx(a));
    a.close();
    const b = await connect(ben);
    expect((await b.call("libraries.cells", { library: "real-parts" })).cells.find((c) => c.name === "ZRC_L_try")?.proposed).toBe(true);
    expect((await b.call("libraries.decide", { library: "real-parts", cell: "ZRC_L_try", keep: false })).dropped).toBe(true);
    expect(existsSync(join(WS, "libraries/real-parts/ZRC_L_try.cell"))).toBe(false);
    expect(existsSync(join(WS, "libraries/real-parts/cells/ZRC_L_try.json"))).toBe(false);
    b.close();
  });
});
