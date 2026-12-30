/**
 * The chip of a stretch in full SPICE (D0530): the live run's own emulator, taken to the stretch's start with the same
 * knobs and buttons at the same clock cycles (it then does exactly what it did), and from there joined to ngspice.
 */
import { FIRMWARE_CLOCK_HZ, type FirmwareLayout, type LiveInput, type QuickNetlist } from "@zhinu/core";
import { type Circuit, FirmwareEmulator } from "../sim/firmware-emulator.ts";
import { LiveEmulator } from "./live-emulator.ts";

/** Where a stretch starts and how the live run got there: plain data, for the program ngspice starts. */
export interface LiveWay {
  /** Clock cycles since reset. */
  cycles: number;
  /** The code that ran (core firmwareHash of its .hex). */
  hash: string;
  quickNet: QuickNetlist;
  /** Every knob and button worked, at its clock cycle (0: before the first instruction). */
  works: [cycle: number, ref: string, kind: Exclude<LiveInput["kind"], "serial">, value: number][];
  /** The core's delay() (LiveJob.delay): the live run skips through it, so the way there must too, or the cycles differ. */
  delay?: [number, number];
}

type Open = { layout: FirmwareLayout; circuit: Circuit; signals: Uint8Array; inputs: Uint8Array };

export class DetailChip extends LiveEmulator {
  private joined = false;
  /** Clock cycle the circuit took over at. */
  from = 0;

  goTo(way: LiveWay): void {
    if (way.delay) this.setDelay(...way.delay);
    for (const [at, ref, kind, value] of way.works) {
      if (at > way.cycles) break;
      if (at > this.cpu.cycles) this.runTo(at, 0, false);
      this.work(ref, kind, value);
    }
    this.runTo(way.cycles, 0, false);
    this.sync();
  }

  /** The volts by net now. */
  volts(): Record<string, number> {
    const { quick } = this;
    return Object.fromEntries(this.net.nets.flatMap((n) => ((v) => (v === undefined ? [] : [[n, v] as [string, number]]))(quick.volts(n))));
  }

  /** From here on the circuit is `circuit`, by the SPICE netlist's own list of lines. */
  join(layout: FirmwareLayout, circuit: Circuit, inputs: Uint8Array): void {
    this.sync();
    this.from = this.last;
    this.joined = true;
    const open = this as unknown as Open;
    open.layout = layout;
    open.circuit = circuit;
    open.signals = new Uint8Array(layout.signals);
    // The pins as they are now; set() would hand each over at an instant of its own.
    for (const p of layout.pins) {
      const i = this.net.pins.findIndex((q) => q.port === p.port && q.bit === p.bit);
      const mode = this.pinMode(i);
      if (mode === "output") open.signals[this.pinLevel(i) > 2.5 ? p.high : p.low] = 1;
      if (mode === "pullup") open.signals[p.pull] = 1;
      // What each input reads until the first exchange, a moment from now.
      const v = this.quick.v[this.quick.pinNode[i]!] ?? 0;
      inputs[p.isLow] = v <= 1.5 ? 1 : 0;
      inputs[p.isHigh] = v >= 3 ? 1 : 0;
    }
    open.inputs = inputs;
    this.changed = true;
    this.exchanges = 0;
    this.lines.length = 0;
    this.dropped = 0;
  }

  // The live run's quick ADC on the way (a conversion under way at the handover ends with it), the circuit's own after.
  protected override convert(input: { type: number; channel?: number; voltage?: number }): void {
    if (this.joined) FirmwareEmulator.prototype["convert"].call(this, input);
    else super.convert(input);
  }

  override result(): ReturnType<FirmwareEmulator["result"]> {
    const r = super.result();
    return { ...r, simulated: r.simulated - this.from / FIRMWARE_CLOCK_HZ, cycles: r.cycles - this.from };
  }
}
