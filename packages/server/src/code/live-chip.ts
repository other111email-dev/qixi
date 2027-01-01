/**
 * What a live run needs of a chip's emulator (D0538). The run itself (live-run.ts) knows breakpoints, the way back, knobs
 * and waveforms, and nothing of the chip: an Uno's or Nano's is live-emulator.ts, a Pico's live-pico.ts, and another
 * chip is another file like these, with a line in `chipFor`.
 *
 * Its side of the bargain: the chip and the quick circuit go together (`quick`), a pin's change reaches the circuit at
 * its own moment, and from a saved moment the same inputs at the same `cycles` give the same run again, to the bit.
 */
import type { LiveInput, QuickCircuit } from "@zhinu/core";

/** An address of `marks` where a run stops at a breakpoint, and where a source line's statement begins. */
export const BREAK = 1;
export const STATEMENT = 2;

/** Everything a chip and its circuit are at a moment; only the chip that made it looks inside. */
export interface ChipSnapshot {
  cycles: number;
  /** About how many bytes it takes beside `pages`; rather too many than too few, since a run's budget goes by it. */
  bytes: number;
  /** A big memory in pages, by their place; one that didn't change since the snapshot before is that one's own object. */
  pages?: readonly Uint8Array[];
}

export interface LiveChip {
  /** `cycles` a second. What a cycle is, is the chip's own (a Pico's are nanoseconds, since its clock changes). */
  readonly hz: number;
  /** How far the program has come. */
  readonly cycles: number;
  readonly quick: QuickCircuit;
  /** Pins with a net, as indexes into the netlist's `pins`. */
  readonly wired: number[];
  /** By `wired`: seconds each pin has been driven high, and low; `onRise` when one goes high. */
  readonly side: { readonly up: Float64Array; readonly down: Float64Array; onRise?: ((pin: number) => void) | undefined };
  /** What an address is, by `slot`: BREAK, STATEMENT. */
  readonly marks: Uint8Array;
  /** The slot of a program address (bytes); one the program can't stop at has none (−1). */
  slot(address: number): number;
  /** The slot of the next instruction. */
  readonly at: number;
  /** The slot of the source line that began last, −1 before the first. */
  statement: number;
  /** Longest the core's own start may take before setup() (`cycles`). */
  readonly startWithin: number;
  /** The chip's memory, and the address its first byte has. */
  readonly memory: Uint8Array;
  readonly memoryFrom: number;
  /** What the code has done with each pin so far: "output", "pullup", "analog-in". */
  readonly seen: ReadonlyMap<string, ReadonlySet<string>>;
  /** What it did that isn't simulated, in words. */
  readonly noteList: string[];
  /** The most one pin may give or take (A), where the chip has such a limit. */
  readonly pinLimit?: number;
  /** What else is wrong for the chip, in words: `amps`, what each of `wired` gives (+) and takes (−) on average. */
  strain?(amps: number[]): string[];

  /** Run until `until`, or a slot whose marks have one of `stops`. True when it stopped at one. `skipFirst`: not at the one it stands on. */
  runTo(until: number, stops: number, skipFirst: boolean): boolean;
  /** Bring the circuit to the chip's own moment. */
  catchUp(): void;
  /** Something outside changed, at this very moment. */
  work(ref: string, kind: Exclude<LiveInput["kind"], "serial">, value: number): boolean;
  /** Text sent to the program's Serial; not there where a run can't do it. */
  serialIn?(text: string): void;
  /** Tell it where the core's delay() is, if it can skip through it. */
  setDelay(from: number, to: number): void;
  pinMode(i: number): "input" | "output" | "pullup";
  /** An unwired pin's own level (V). */
  pinLevel(i: number): number;
  serialSince(count: number): { t: number; text: string }[];
  save(): ChipSnapshot;
  load(s: ChipSnapshot): void;
  /** Do something elsewhere in the run, then be here again, with the serial text there was. */
  aside<T>(what: () => T): T;
}
