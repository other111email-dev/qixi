/** What the live run's worker and the server say to each other (D0528). */
import type { ArmsJob, LiveInput, LiveState, LiveTrace, QuickNetlist } from "@zhinu/core";

export interface LiveVar { name: string; address: number; type: string; bytes: number; count: number }
export interface Esp32Files { wasm: Uint8Array; rom: Uint8Array }
export interface LiveJob {
  id: string;
  program: string;
  /** The .hex text. */
  hex: string;
  net: QuickNetlist;
  /** A Pico's program (.uf2, .elf or .bin) or an ESP32's flash (.bin), instead of `hex`. */
  image?: { name: string; bytes: Uint8Array };
  /** For an ESP32: its emulator and boot ROM, read by the server, since the worker opens no file. */
  esp32?: Esp32Files;
  /** Its .elf and sources: the worker reads the next four from them, since a build may come from someone else. */
  debug?: { elf: Uint8Array; sources: Record<string, string> };
  /** Statement starts in the program's own files: address (bytes), file, line. `end` of the function it is in. */
  lines: { address: number; file: string; line: number; fn: string; fnAt: number }[];
  /** Address (bytes) of setup(), where a paused start stops. */
  setup?: number;
  /** The core's delay(): its first address and the one after its last (bytes). */
  delay?: [number, number];
  vars: LiveVar[];
  /** Longest run at full speed towards a breakpoint or the next line (real ms), for a test. */
  seekMs?: number;
  /** What moves its servos' arms (Q0066). */
  arms?: ArmsJob;
  /** Most that the run's kept states may take (bytes); the server says so again when others start or end. */
  room?: number;
  /** Said in `notes` beside the circuit's own. */
  notes: string[];
}
export type LiveAsk =
  | { ask: "play" | "pause" | "step" | "back" | "toBreak" | "begin" | "state" }
  | { ask: "seek"; t: number }
  /** On to a moment not run yet, flat out. */
  | { ask: "ahead"; t: number }
  | { ask: "breaks"; breaks: Record<string, number[]> }
  /** Most that the run's kept states may take from now on. */
  | { ask: "room"; bytes: number }
  | { ask: "input"; ref: string; input: LiveInput; /** Only where the run is at its newest moment: in the past it would drop what came after. */ newest?: boolean }
  | { ask: "traces"; from: number; to: number; names: string[]; points: number }
  /** The circuit and the inputs at a moment already run, for a stretch in full SPICE. */
  | { ask: "at"; t: number }
  /** Everything a replay to this moment needs. */
  | { ask: "startAt"; t: number }
  /** Run this long without stopping and say what the code did with each pin (the pin check). */
  | { ask: "probe"; seconds: number };
export interface LiveMoment { t: number; nets: Record<string, number>; parts: Record<string, { position?: number; pressed?: boolean }>; /** Later changes up to the end of the run. */ inputs: { t: number; ref: string; input: LiveInput }[] }
/** The run at a moment, for a replay of it elsewhere (live.detail): the same LiveEmulator, the same changes at the same clock cycles. */
export interface LiveStart {
  /** The clock cycle the chip stands at: the first instruction's start at or after the moment asked for. */
  cycles: number;
  quickNet: QuickNetlist;
  /** What was turned or pressed since reset, up to `cycles`. */
  works: [cycle: number, ref: string, kind: Exclude<LiveInput["kind"], "serial">, value: number][];
  /** Volts at that very moment, by net name. */
  nets: Record<string, number>;
  /** How fast its DC motors turned then (rad/s), by reference. */
  motors: Record<string, number>;
  /** Every knob and button then. */
  turned: Record<string, LiveInput>;
  /** Times (s) of all changes in the run, later ones too. */
  changed: number[];
  /** What each of them was, in words. */
  what: string[];
  /** `LiveJob.delay`: a replay must skip through it as the run did. */
  delay?: [number, number];
}
export interface LiveAnswers { startAt: LiveStart; state: LiveState; traces: LiveTrace[]; at: LiveMoment; probe: { pin: string; uses: string[] }[] }
