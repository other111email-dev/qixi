/** Sensors on a Raspberry Pi Pico in the live run (D0538, D0539): its converter's 3.3 V, and an echo of 5 V on a pin that takes 3.8. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boardsOf, type QuantityKind, quickNetlist, type QuickNetlist, type Signal } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { expect, it, vi } from "vitest";
import { echo, knob, uf2 } from "../../../../fixtures/firmware/pico/programs.ts";
import { LiveRun } from "./live-run.ts";

vi.setConfig({ testTimeout: 60_000 });
const project = await importKicadSchematic("pico_button.kicad_sch", async (f) => readFileSync(join(import.meta.dirname, "../../../../fixtures/kicad/pico_button", f), "utf8"));
const plain = quickNetlist(project, boardsOf(project)[0]!.symbol);
/** The board with a sensor on the nets given, and what it senses. */
const start = (flash: Uint8Array, model: string, on: Record<string, string>, gpio: Record<string, string>, supply: number, senses: [QuantityKind, number], more: QuickNetlist["parts"] = []) => {
  const signal: Signal = { id: "q", title: "Q", t: [0], y: [senses[1]], from: "a test" };
  const net: QuickNetlist = {
    ...plain, fixed: { ...plain.fixed, SUPPLY: supply, G: 0 }, parts: [...plain.parts, { kind: "device", ref: "U1", model, pins: { supply: "SUPPLY", gnd: "G", ...on } }, ...more],
    pins: plain.pins.map((p) => (gpio[p.name] ? { ...p, net: gpio[p.name]! } : p)), nets: [...new Set([...plain.nets, "SUPPLY", ...Object.values(on), ...Object.values(gpio)])], signals: { U1: { [senses[0]]: signal } },
  };
  const run = new LiveRun({ id: "x", program: "t", hex: "", image: { name: "t.uf2", bytes: uf2(flash) }, net, lines: [], vars: [], notes: [] });
  return { run, to: (s: number) => run.run(s * 1e9, false, false), state: () => run.state("paused", 1), last: () => run.state("paused", 1).serial.map((x) => x.text.trim()).filter((x) => /^\w+ \d{4}$/.test(x)).at(-1) };
};

it("a TMP36 on 3.3 V is read by the Pico's 12 bits over 3.3 V, and follows while it runs", () => {
  const r = start(knob(), "TMP36", { out: "TEMP" }, { GP26: "TEMP" }, 3.3, ["temperature", 25]);
  r.to(0.35);
  expect(r.last()).toBe(`adc ${String(Math.floor((4096 * 0.75) / 3.3)).padStart(4, "0")}`);
  r.run.input("U1", { kind: "temperature", value: 80 });
  r.to(0.7);
  expect(r.last()).toBe(`adc ${Math.floor((4096 * 1.3) / 3.3)}`);
  expect(r.state().parts["A1"]?.warning).toBeUndefined();
});

it("an HC-SR04 on 5 V is read, and that its echo is too much for the pin is said all the time; not behind a divider", () => {
  const us = (2 * 1000) / 340 * 1000, reads = (r: ReturnType<typeof start>) => Math.abs(Number(r.last()?.slice(3)) - us);
  const r = start(echo(), "HC-SR04", { trig: "TRIG", echo: "ECHO" }, { GP14: "TRIG", GP15: "ECHO" }, 5, ["distance", 1000]);
  for (const t of [0.15, 0.25, 0.35]) {
    r.to(t);
    expect(r.state().parts["A1"]?.warning).toMatch(/GP15: U1's ECHO puts 5\.0 V on it, more than the 3\.8 V a Pico's pin takes\. Bring it down with two resistors/);
  }
  expect(reads(r)).toBeLessThan(30);
  const half = start(echo(), "HC-SR04", { trig: "TRIG", echo: "ECHO" }, { GP14: "TRIG", GP15: "LOW" }, 5, ["distance", 1000], [{ kind: "R", ref: "R8", a: "ECHO", b: "LOW", ohms: 1000 }, { kind: "R", ref: "R9", a: "LOW", b: "G", ohms: 2000 }]);
  half.to(0.35);
  expect(reads(half)).toBeLessThan(30);
  expect(half.state().parts["A1"]?.warning).toBeUndefined();
});
