/** What a cell's sensors sense (`sources.*`, Q0071) through the session's API, and a run that takes it. */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type LiveState, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "../index.ts";
import { unoToolsForTests } from "./uno-tools-for-tests.ts";

const kb = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
const REPO = join(import.meta.dirname, "../../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const can = typeof (await unoToolsForTests()) !== "string";

let c: SessionClient, close: () => void, told = 0;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  close = () => http.close();
  c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  c.on("sources", () => void told++);
  await c.call("cell.open", { id: "fixture/uno_tmp36" });
});
afterAll(async () => {
  await c?.call("live.do", { do: "stop" }).catch(() => undefined);
  c?.close();
  close();
});
const file = async () => (await import("node:child_process")).execFileSync("find", [kb, "-name", "sources.json"], { encoding: "utf8" }).trim();

describe("the source of a sensor", () => {
  it("is a slider of its own until someone gives one, and says that its start is only a choice", async () => {
    const v = await c.call("sources.get", {});
    expect(v.sensors).toMatchObject([{ ref: "U1", model: "TMP36", senses: [{ kind: "temperature", unit: "°C", from: -40, to: 125, text: expect.stringMatching(/a slider: nobody gave it a source.*only a choice/) }] }]);
    expect(v.quantities).toEqual([]);
  });

  it("is kept with the cell, versioned, with who set it; everyone is told", async () => {
    const v = await c.call("sources.set", { ref: "U1", source: { kind: "fixed", value: 37 }, title: "The heatsink" });
    expect(v.sensors[0]!.senses[0]).toMatchObject({ quantity: "temperature-1", text: "The heatsink: fixed at 37 °C" });
    const f = await file();
    expect(f).toMatch(/views\/simulation\/sources\/sources\.json$/);
    expect(JSON.parse(readFileSync(f, "utf8"))).toMatchObject({ schemaVersion: 2, quantities: [{ id: "temperature-1", title: "The heatsink", kind: "temperature", source: { kind: "fixed", value: 37 }, by: { id: "Ben" } }], uses: [{ path: expect.stringMatching(/^\//), ref: "U1", kind: "temperature", quantity: "temperature-1" }] });
    await expect.poll(() => told).toBeGreaterThan(0);
  });

  it("can be a curve from a file, refused in words when it can't be read; nothing is written then", async () => {
    const set = (source: never, csv?: string) => c.call("sources.set", { ref: "U1", source, ...(csv === undefined ? {} : { csv }) });
    await expect(set({ kind: "curve", file: "oven.csv", then: "hold" } as never)).rejects.toThrow(/oven\.csv isn't there/);
    await expect(set({ kind: "curve", file: "oven.csv", then: "hold" } as never, "time (s),T (°F)\n0,70")).rejects.toThrow(/says °F/);
    await expect(set({ kind: "curve", file: "../x.csv", then: "hold" } as never, "0,1")).rejects.toThrow(/isn't a source/);
    await expect(set({ kind: "slider", start: 5, from: 10, to: 20 } as never)).rejects.toThrow(/`start` is between/);
    await expect(set({ kind: "fixed", value: -300 } as never)).rejects.toThrow(/colder than/);
    await expect(set({ kind: "wind" } as never)).rejects.toThrow(/isn't a source/);
    await expect(c.call("sources.set", { ref: "R9", source: null })).rejects.toThrow(/isn't a sensor.*U1 TMP36/);
    expect((await c.call("sources.get", {})).sensors[0]!.senses[0]!.text).toMatch(/37 °C/);
    const v = await set({ kind: "curve", file: "oven.csv", then: "hold" } as never, "time (s),T (°C)\n0,20\n1,120");
    expect(v).toMatchObject({ files: ["oven.csv"], sensors: [{ senses: [{ text: "The heatsink: the curve oven.csv" }] }] });
    expect(existsSync((await file()).replace(/sources\.json$/, "oven.csv"))).toBe(true);
  });

  it("a file of another version isn't read as if it were this one", async () => {
    const f = await file(), was = readFileSync(f, "utf8");
    writeFileSync(f, was.replace('"schemaVersion": 2', '"schemaVersion": 3'));
    await expect(c.call("sources.get", {})).rejects.toThrow(/a version this Qixi doesn't know \(3\)/);
    writeFileSync(f, was);
  });

  it.skipIf(!can)("a run takes it, and a value set while it runs leads until it is handed back", { timeout: 60_000 }, async () => {
    await c.call("code.write", { program: "tmp36", files: { "tmp36.ino": readFileSync(join(REPO, "fixtures/firmware/tmp36.ino"), "utf8") } });
    expect(await c.call("code.build", { program: "tmp36" })).toMatchObject({ buildState: "current" });
    await c.call("sources.set", { ref: "U1", source: { kind: "fixed", value: 37 } });
    const now = (s: LiveState) => s.parts["U1"]!.device!.senses![0]!;
    const s = await c.call("live.start", { program: "tmp36", paused: true });
    expect(now(s)).toMatchObject({ value: 37, from: "fixed at 37 °C", quantity: "temperature-1", title: "The heatsink" });
    expect(now(await c.call("live.input", { ref: "U1", input: { kind: "temperature", value: 80 } }))).toMatchObject({ value: 80, set: true });
    expect(now(await c.call("live.input", { ref: "U1", input: { kind: "temperature", value: null } })).value).toBe(37);
    await expect(c.call("live.input", { ref: "U1", input: { kind: "distance", value: 1 } })).rejects.toThrow(/U1 isn't a distance sensor/);
    await expect(c.call("live.input", { ref: "U1", input: { kind: "temperature", value: "hot" as never } })).rejects.toThrow(/is a number/);
    await c.call("live.do", { do: "stop" });
  });

  it("goes away again with null, and the file with the last one", async () => {
    const v = await c.call("sources.set", { ref: "U1", source: null });
    expect(v.quantities).toEqual([]);
    expect(await file()).toBe("");
  });

  it("stands on the breadboard by its legs, as itself", async () => {
    const v = await c.call("wiring.get", {});
    expect(v.parts.find((p) => p.ref === "U1")).toMatchObject({ kind: "sensor", model: "TMP36", value: "TMP36" });
    expect(v.left ?? []).toEqual([]);
    expect(v.differs ?? []).toEqual([]);
    for (const [id, model] of [["uno_hcsr04", "HC-SR04"], ["uno_dht22", "DHT22"]] as const) {
      await c.call("cell.open", { id: `fixture/${id}` });
      const w = await c.call("wiring.get", {});
      expect(w.parts.find((p) => p.ref === "U1")).toMatchObject({ kind: "sensor", model });
      expect([w.left ?? [], w.differs ?? []]).toEqual([[], []]);
    }
  });
});

describe("a heat simulation as the source", () => {
  it("is asked of whoever has one, and refused in words where nobody does", async () => {
    await c.call("cell.open", { id: "fixture/uno_tmp36" });
    await expect(c.call("sources.set", { ref: "U1", source: { kind: "result", of: "heat", cell: "bracket", at: [0, 0, 0] } })).rejects.toThrow(/Niulang.s Heat is off/);
  });
});
