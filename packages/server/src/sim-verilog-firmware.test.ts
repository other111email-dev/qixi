/**
 * Firmware (D0526) and Verilog (D0527) in one circuit: an Uno's sketch and a GAL16V8's Verilog talking to each other on
 * fixtures/kicad/sim_uno. Skips where Icarus with libvvp, ngspice, or ngspice's link to Icarus isn't there.
 */
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type Methods, pinLocation, type SessionClient, SIMS_DIR } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { findNgspice } from "./sim/ngspice.ts";
import { verilogTool } from "./sim/verilog.ts";
import { simViewDir } from "./sim/view.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const tool = await verilogTool(await findNgspice(true), true);
const hex = (name: string) => readFileSync(join(REPO, "fixtures/firmware", `${name}.hex`), "utf8");

let close: () => void;
let c: SessionClient;
let a1 = "", u1 = "";
const project = async () => (await c.call("state.get", {}))!.project;
const find = async (ref: string) => Object.values((await project()).sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === ref)!.uuid;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  close = () => http.close();
  c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  // The GAL's symbol as the Verilog fixture has it.
  await c.call("cell.open", { id: "fixture/sim_verilog" });
  const gal = Object.values((await project()).sheets).flatMap((d) => Object.values(d.libSymbols)).find((s) => s.libId === "Logic_Programmable:GAL16V8")!;
  await c.call("cell.open", { id: "fixture/sim_uno" });
  const sheet = (await project()).rootFile;
  await c.call("dispatch", { commands: { type: "symbol.place", args: { sheet, libSymbol: gal, at: { x: 254, y: 101.6 }, reference: "U1" } } as never });
  const p = await project();
  const label = (text: string, ref: string, pin: string) => ({ type: "label.add", args: { sheet, kind: "local", text, at: pinLocation(p, ref, pin)!.at } });
  // The Uno's 5 V feeds the GAL; pin 2 reads the Uno's PWM (D9), pin 19 drives what the sketch reads on D2.
  await c.call("dispatch", { commands: [label("5V", "A1", "5"), label("5V", "U1", "20"), label("PWM", "U1", "2"), label("BTN", "U1", "19")] as never });
  a1 = await find("A1");
  u1 = await find("U1");
});
afterAll(() => {
  c?.close();
  close?.();
});

const verilog = async (text: string) => {
  const was = await c.call("files.text", { root: "design", path: "sims/verilog/t.v" }).catch(() => undefined);
  await c.call("sim.verilog.set", { symbol: u1, file: "t.v", text, ...(was ? { baseHashes: { "t.v": was.hash } } : {}) });
  await c.call("sim.verilog.approve", { symbol: u1, hash: (await c.call("sim.part", { symbol: u1 })).verilog!.hash! });
};
const firmware = (name: string) => c.call("sim.firmware.set", { symbol: a1, file: `${name}.hex`, text: hex(name) });
type Run = Methods["sim.run"]["result"];
const said = (r: Run) => r.firmware!.parts[0]!.lines.map((l) => l.text);
const trace = (r: Run, name: string) => ({ x: r.run.plots[0]!.x.values, y: r.run.plots[0]!.traces.find((t) => t.name === name)!.y });
/** When a trace rises through half of 5 V. */
const rises = (t: { x: ArrayLike<number>; y: ArrayLike<number> }) => Array.from(t.x).filter((_, i) => i > 0 && t.y[i - 1]! < 2.5 && t.y[i]! >= 2.5);

describe.skipIf(!tool.available)("firmware and Verilog in one circuit", () => {
  it("the sketch reads what the Verilog drives", async () => {
    await firmware("button");
    // Low for 1 ms, then high: the sketch says each change it sees.
    await verilog("module t(input i2, output reg io1);\ninitial begin io1 = 0; #1000000 io1 = 1; end\nendmodule\n");
    const r = await c.call("sim.run", { text: ".tran 10u 2m" });
    expect(r.run.error).toBeUndefined();
    expect(said(r)).toEqual(["pressed", "open"]);
    const dir = join(simViewDir((await c.call("sim.files", {})).dir!), r.run.dir!.replace(new RegExp(`^${SIMS_DIR}/`), ""));
    expect(readdirSync(dir)).toEqual(expect.arrayContaining(["t.v", "firmware.json"]));
    expect(readdirSync(dir).filter((n) => n.startsWith("zhinu-"))).toEqual([]);
  }, 240_000);

  it("the Verilog counts the sketch's PWM", async () => {
    await firmware("pwm-adc");
    await verilog("module t(input i2, output reg io1);\ninitial io1 = 0;\nalways @(posedge i2) io1 <= ~io1;\nendmodule\n");
    const r = await c.call("sim.run", { text: ".tran 10u 2m" });
    expect(r.run.error).toBeUndefined();
    const pwm = rises(trace(r, "V(/PWM)")), out = rises(trace(r, "V(/BTN)"));
    // 510 clocks of 16 MHz a period: about 60 of them in 2 ms, and the GAL halves it.
    expect(pwm.length).toBeGreaterThan(50);
    expect(out).toHaveLength(Math.ceil(pwm.length / 2));
    // Each rise of the output follows its edge at once: the link's 1 ns, the bridges' 10 ns, and one time step.
    out.forEach((t, i) => expect(Math.abs(t - pwm[2 * i]!)).toBeLessThan(1e-6));
  }, 240_000);
});
