/**
 * Verilog-A models compiled with the person's own OpenVAF (D0122, D0132),
 * through the live session and the agent tools, on fixtures/kicad/sim_veriloga.
 *
 * - Without OpenVAF (mocked: ZHINU_OPENVAF=none, or a stand-in program that
 *   prints OpenVAF's error format): writing a model says OpenVAF is missing,
 *   a design that uses a Verilog-A model still simulates with that part left
 *   out and a warning, a compile error reaches the person in plain lines.
 *   These always run (the design parts skip without ngspice).
 * - With a real OpenVAF (skips without one, like tests/kicad-oracle without
 *   kicad-cli): an agent writes a diode, Ben's crystal case and a regulator
 *   with sim_model_write; OpenVAF compiles each on demand, the .osdi is cached
 *   per part; the datasheet checks pass; the design's operating point and AC
 *   sweep run in run folders with the models loaded.
 */
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, docHash, type SessionClient, SimModelDoc, SIM_MODELS_DIR, voltageOf } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { all, crystal, diode, regulator, type ToolWrite } from "../../../fixtures/sim-models/veriloga.ts";
import { serve } from "./index.ts";
import { placeOf } from "./workspace.ts";
import { findOpenvaf, loadModels } from "./sim/models.ts";
import { findNgspice, osdiLoadFailed, problems } from "./sim/ngspice.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const WS = mkdtempSync(join(tmpdir(), "zhinu-va-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-va-cfg-"));
process.env.ZHINU_FEATURES = "sim-models"; // the add-on under test (D0127)
const CACHE = mkdtempSync(join(tmpdir(), "zhinu-va-cache-"));
process.env.ZHINU_CACHE_DIR = CACHE;
const REAL_OPENVAF = process.env.ZHINU_OPENVAF;

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const agent: Actor = { kind: "agent", id: "model-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const ngspice = await findNgspice(true);
const openvaf = await findOpenvaf(true);

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const tools = (c: SessionClient) => {
  const ctx: ToolContext = { call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project };
  return async (name: string, args: unknown) => {
    const r = await runTool(name, args, ctx);
    expect(r.isError, r.text).toBe(false);
    return r.text;
  };
};
async function useOpenvaf(bin: string | undefined) {
  if (bin === undefined) delete process.env.ZHINU_OPENVAF;
  else process.env.ZHINU_OPENVAF = bin;
  return findOpenvaf(true);
}

describe("without OpenVAF (mocked; always runs)", { timeout: 120_000 }, () => {
  afterAll(() => useOpenvaf(REAL_OPENVAF));

  it("ngspice's messages for an OSDI file it can't load get a hint about OSDI versions", () => {
    const log = 'Error opening osdi lib "/c/osdi/x.osdi": /c/osdi/x.osdi: file too short\nError: Library /c/osdi/x.osdi couldn\'t be loaded!\nUnknown model type x - ignored';
    expect(osdiLoadFailed(log)).toBe(true);
    expect(problems(log)).toMatch(/OSDI version .*ngspice 43 loads OSDI 0\.3/);
    expect(osdiLoadFailed("No. of Data Rows : 1")).toBe(false);
  });

  it("writing a Verilog-A model says clearly that OpenVAF is missing; nothing is recorded as failed", async () => {
    expect((await useOpenvaf("none")).available).toBe(false);
    const c = await connect(agent);
    const run = tools(c);
    const t = await run("sim_model_write", { ...diode, part: { mpn: "VA-MISSING", aliases: [] } });
    if (ngspice.available) expect(t).toMatch(/Checks didn't run: OpenVAF isn't installed, so Verilog-A models can't be compiled\. Download OpenVAF/);
    expect(t).toMatch(/Not the default/);
    const doc = (await c.call("sim.model.list", { part: "VA-MISSING" })).models[0]!.doc;
    expect(doc.validation).toBeUndefined();
    expect(await run("sim_model_list", {})).toMatch(/OpenVAF: not installed \(only needed for Verilog-A models\)/);
    c.close();
  });

  // The stand-in OpenVAF is a #!/bin/sh script, which Windows can't start (batch 40 q6).
  it.skipIf(process.platform === "win32")("OpenVAF's compile errors reach the person in plain lines, as a failed validation of this text", async () => {
    // A stand-in program that answers --version and prints an error the way OpenVAF 23.5.0 does.
    const bin = join(mkdtempSync(join(tmpdir(), "zhinu-fake-openvaf-")), "openvaf");
    writeFileSync(bin, [
      "#!/bin/sh",
      'if [ "$1" = "--version" ]; then echo "openvaf 23.5.0"; exit 0; fi',
      'echo "error: \'q\' was not found in the current scope" >&2',
      'echo "  --> $1:4:26" >&2',
      'echo "  |" >&2',
      'echo "4 |   analog I(p, n) <+ V(p, q) / r;" >&2',
      'echo "  |                          ^ not found" >&2',
      'echo "error: could not compile model.va due to previous error" >&2',
      "exit 65",
    ].join("\n"));
    chmodSync(bin, 0o755);
    expect(await useOpenvaf(bin)).toMatchObject({ available: true, version: "OpenVAF 23.5.0" });
    const c = await connect(agent);
    const w = await c.call("sim.model.write", { ...toWrite(diode), part: { mpn: "VA-BROKEN", aliases: [] } } as never);
    if (!ngspice.available) return c.close();
    expect(w.validation?.pass).toBe(false);
    expect(w.validation!.checks[0]!.error).toBe("OpenVAF couldn't compile the model: libraries/parts/VA-BROKEN.cell/views/models/agent/agent.va line 4: 'q' was not found in the current scope (analog I(p, n) <+ V(p, q) / r;)");
    expect(w.model.usable).toBe(false);
    c.close();
  });

  it.skipIf(!ngspice.available)("a design whose part uses a Verilog-A model still simulates without OpenVAF: that part is left out, with why", async () => {
    await useOpenvaf("none");
    // A model whose checks passed (on a computer with OpenVAF): its sidecar says so for this exact text.
    const c = await connect(agent);
    await c.call("sim.model.write", { ...toWrite(regulator), validate: false } as never);
    const e = loadModels(WS).find((m) => m.doc.part.mpn === "AMS1117-3.3")!;
    const passed: SimModelDoc = { ...e.doc, default: true, validation: { at: new Date().toISOString(), by: "test", simulator: "ngspice", modelHash: docHash(e), pass: true, checks: [] } };
    writeFileSync(join(WS, e.path), JSON.stringify(passed, null, 2));
    await c.call("cell.open", { id: "fixture/sim_veriloga" });
    expect((await c.call("sim.netlist", {})).elements.find((x) => x.ref === "U1")?.source).toBe("library");
    const r = await c.call("sim.run", { analysis: { kind: "op" }, record: false });
    expect(r.run.error).toBeUndefined();
    expect(r.run.warnings.join("\n")).toMatch(/U1: the Verilog-A model for AMS1117-3\.3 wasn't used\. OpenVAF isn't installed/);
    expect(r.run.models.find((m) => m.ref === "U1")).toBeUndefined();
    // The rest simulated: V1 still drives VIN.
    expect(r.run.op!.voltages, JSON.stringify(r.run.op)).toMatchObject({ "/VIN": expect.closeTo(12, 3) });
    c.close();
  });
});

/** The session method's arguments from the tool's (whyThisForm). */
const toWrite = (m: ToolWrite) => {
  const { why_this_form, ...rest } = m;
  return { ...rest, whyThisForm: why_this_form } as Record<string, unknown>;
};

// Real compiles and simulations: seconds alone, much longer while every package's tests run at once.
describe.skipIf(!ngspice.available || !openvaf.available)(`with ${openvaf.version ?? "OpenVAF"} and ${ngspice.version ?? "ngspice"} (real; skips without them)`, { timeout: 180_000 }, () => {
  it.each(all.map((m) => [m.part.mpn, m] as const))("an agent writes %s in Verilog-A; OpenVAF compiles it on demand; its datasheet checks pass", async (mpn, m) => {
    await useOpenvaf(REAL_OPENVAF);
    const c = await connect(agent);
    const t = await tools(c)("sim_model_write", m);
    expect(t, t).toMatch(/Validation PASS/);
    expect(t).toMatch(/It is now the default for this part \(unverified until a person verifies it\)/);
    // The compiled model is a build product: cached outside the library, per part.
    const dir = join(CACHE, "osdi", mpn.replace(/[^A-Za-z0-9._-]+/g, "_"));
    expect(readdirSync(dir).filter((f) => f.endsWith(".osdi"))).toHaveLength(1);
    // Q0020: the agent entry of the part's cell (a new cell in libraries/parts: no cell has these part numbers).
    const entryDir = join(WS, "libraries/parts", `${mpn.replace(/[^A-Za-z0-9._-]+/g, "_")}.cell`, "views/models/agent");
    expect(existsSync(join(entryDir, "agent.va"))).toBe(true);
    expect(existsSync(join(WS, SIM_MODELS_DIR))).toBe(false);
    expect(readdirSync(entryDir).some((f) => f.endsWith(".osdi"))).toBe(false);
    // Validating again reuses the cached .osdi.
    const before = readdirSync(dir);
    expect(await tools(c)("sim_model_validate", { id: mpn, make_default: true })).toMatch(/Validation PASS/);
    expect(readdirSync(dir)).toEqual(before);
    c.close();
  });

  it("a real OpenVAF error is shown in plain lines naming the model's file", async () => {
    const c = await connect(agent);
    const w = await c.call("sim.model.write", { ...toWrite(diode), part: { mpn: "VA-TYPO", aliases: [] }, text: diode.text.replace("V(ai, k);", "V(ai, kk);") } as never);
    expect(w.validation?.pass).toBe(false);
    expect(w.validation!.checks[0]!.error).toMatch(/^OpenVAF couldn't compile the model: libraries\/parts\/VA-TYPO\.cell\/views\/models\/agent\/agent\.va line \d+: 'kk' was not found in the current scope \(vd = V\(ai, kk\);\)/);
    c.close();
  });

  it("the design simulates with all three: operating point and the crystal's AC sweep, in run folders", async () => {
    const c = await connect(agent);
    await c.call("cell.open", { id: "fixture/sim_veriloga" });
    const n = await c.call("sim.netlist", {});
    for (const ref of ["U1", "D1", "Y1"]) expect(n.elements.find((x) => x.ref === ref)?.source, ref).toBe("library");
    expect(n.elements.filter((x) => x.library?.form === "verilog-a").map((x) => x.ref).sort()).toEqual(["D1", "U1", "Y1"]);

    const op = await c.call("sim.run", { sim: "op", analysis: { kind: "op" } });
    expect(op.run.error, op.log).toBeUndefined();
    const v = op.run.op!.voltages;
    expect(v["/3V3"]).toBeGreaterThan(3.267);
    expect(v["/3V3"]).toBeLessThan(3.333);
    expect(v["/VD"]).toBeGreaterThan(0.55);
    expect(v["/VD"]).toBeLessThan(0.7);
    expect(op.run.models.filter((m) => m.source === "library").map((m) => m.ref).sort()).toEqual(["D1", "U1", "Y1"]);
    expect(voltageOf(op.run, "3V3")!.volts).toBeCloseTo(v["/3V3"]!, 6);
    // The run folder: deck.cir loads each .osdi before the circuit.
    const dir = (await c.call("sim.files", {})).dir!;
    const deck = readFileSync(join(placeOf(dir, op.run.dir!), "deck.cir"), "utf8") /* run.dir is design-relative; on disk the spice view's */;
    expect(deck.match(/^pre_osdi .*\.osdi$/gm)).toHaveLength(3);

    // The crystal: |V(XA)| dips to ESR / (ESR + 50 Ω) at the series resonance.
    const ac = await c.call("sim.run", { sim: "xtal", analysis: { kind: "ac", sweep: "lin", points: 2001, start: "15.993Meg", stop: "16.003Meg" } });
    expect(ac.run.error, ac.log).toBeUndefined();
    const raw = readFileSync(join(placeOf(dir, ac.run.dir!), "out.raw"), "utf8");
    expect(raw).toMatch(/v\(\/xa\)/i);
    const plot = ac.run.plots[0]!;
    const xa = plot.traces.find((t) => /\/xa\b/i.test(t.name) && !/phase/i.test(t.name))!;
    expect(xa.name, plot.traces.map((t) => t.name).join(", ")).toMatch(/xa/i);
    const iMin = xa.y.reduce((bi, y, i, a) => (y < a[bi]! ? i : bi), 0);
    expect(plot.x.values[iMin]).toBeGreaterThan(15.9975e6);
    expect(plot.x.values[iMin]).toBeLessThan(15.9978e6);
    expect(xa.y[iMin]).toBeCloseTo(20 * Math.log10(40 / 90), 0);
    c.close();
  });
});
