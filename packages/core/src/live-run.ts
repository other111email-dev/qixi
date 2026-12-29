/**
 * The contract of batch 45's day run (docs/batch-45.md): programs of a cell (the Code view) and the live run that the
 * Code view, Zhinü's Plot and Niulang's wired-up view all follow. One run a session, one clock: pausing it in one window
 * pauses it in all. Every method here is one a person's window and an agent's tool call alike.
 *
 * Prototype: additive in the session API, no knowledge base migration. Proposed, unreviewed.
 */
import type { BridgeDoes } from "./motor-driver.ts";
import type { BoardId } from "./boards.ts";
import type { Actor } from "./provenance.ts";
import type { LiveDisplay } from "./quick-lcd.ts";
import type { HeaterPart, QuantityKind, ResultPlace, SenseSource, SourcesView } from "./sources.ts";
import type { TextFile } from "./text-edit.ts";
import type { ArmEvent, LiveArm, LiveAssembly, ServoArm, ServoArmView } from "./servo-load.ts";

/** A cell's programs: `<cell>/views/code/<program>/code.json` beside its sources; what a build makes is in `build/`. */
export const CODE_DIR = "code";
export const CODE_FILE = "code.json";
/** 2 (batch 48, D0538): the target "pico", and `build.image`.
 * 3 (batch 53, Q0114): the target "esp32", which has both `build.elf` and `build.image`. 
 * 4 (batch 58, Q0160): the target "esp32cam", and only that: every other program stays at 3 (`codeVersionFor`). */
export const CODE_SCHEMA_VERSION = 4;

export type CodeTarget = "uno" | "nano" | "pico" | "esp32" | "esp32cam";
/** Whether a program for it is kept as an image (`build.image`), not a .hex. */
export const runsImage = (t: CodeTarget): t is "pico" | "esp32" | "esp32cam" => t === "pico" || t === "esp32" || t === "esp32cam";
/** Whether a file of a program is source; the rest are its notes. */
export const isSource = (file: string): boolean => !/\.(md|txt)$/i.test(file);
/** A program that came built (`code.load`): what runs is here, no source it was made from. Its notes don't count. */
export const cameBuilt = (code: CodeJson, files: string[]): boolean => code.build?.image !== undefined && code.build.elf === undefined && !files.some(isSource);
export const CODE_TARGETS: Record<CodeTarget, string> = { uno: "Arduino Uno (ATmega328P)", nano: "Arduino Nano (ATmega328P)", pico: "Raspberry Pi Pico (RP2040)", esp32: "ESP32-DevKitC V4 (ESP32)", esp32cam: "AI-Thinker ESP32-CAM (ESP32)" };
/** A program built elsewhere that a Pico runs: a `.uf2`, `.elf` or `.bin`. Biggest file taken. */
export const IMAGE_MAX = 16 * 1024 * 1024;
export const imageNameOk = (n: string): boolean => /^[A-Za-z0-9][\w.+-]{0,80}\.(uf2|elf|bin)$/i.test(n) && !n.includes("..");

/**
 * The version a program's file is written as: only one for an ESP32-CAM needs the newest, so an older Qixi still opens the
 * rest (Q0160).
 */
export const codeVersionFor = (target: CodeTarget): CodeJson["schemaVersion"] => (target === "esp32cam" ? CODE_SCHEMA_VERSION : 3);
/** A `code.json` of any version as one this Qixi writes. An older file is read as it is and becomes such a one when it is next written. */
export function upgradeCode(raw: unknown): unknown {
  const v = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  return v === 1 || v === 2 ? { ...(raw as object), schemaVersion: 3 } : raw;
}

export interface CodeJson {
  /** 4 only for an ESP32-CAM (`codeVersionFor`). */
  schemaVersion: 3 | 4;
  title: string;
  target: CodeTarget;
  /** The part it runs on, by its symbol's uuid. */
  part?: string;
  /** The main source, e.g. `knob-dimmer.ino`. */
  main: string;
  /** What the program does, in a few plain sentences. Never made up by Qixi: a person or an agent wrote it. */
  summary?: { text: string; by: Actor; at: string; /** `CodeProgram.sourceHash` it was written about; another one means out of date. */ sourceHash: string };
  build?: CodeBuild;
}

/** Who did what to a program and why: a line each in `<program>/log.jsonl`, the newest last, never changed or taken away. */
export const CODE_LOG_FILE = "log.jsonl";
export interface CodeLogEntry {
  schemaVersion: 1;
  at: string;
  by: Actor;
  what: "write" | "build";
  why?: string;
  /** The source files written, and the hash of each as it was written (`TextFile.hash`). */
  files?: string[];
  hashes?: Record<string, string>;
  /** The sources after it, or the ones built. */
  sourceHash: string;
  /** A build's outcome. */
  ok?: boolean;
}

export interface CodeProblem { file?: string; line?: number; text: string; severity: "error" | "warning" }

export interface CodeBuild {
  ok: boolean;
  at: string;
  sourceHash: string;
  /** The tool and version, e.g. "Arduino AVR core 1.8.6, avr-gcc 7.3.0". */
  tool: string;
  /** Under the program's folder: `build/<program>.hex`, `.elf` (kept for its line table). */
  hex?: string;
  elf?: string;
  /** A Pico's: `build/<program>.uf2`, `.elf` or `.bin`. An ESP32's: `build/<program>.bin`, its flash from the first byte. */
  image?: string;
  problems: CodeProblem[];
  /** What a short run of this build did with each pin, for the pin check: "output", "pullup", "analog-in", "switching". */
  pinsSeen?: { pin: string; uses: string[] }[];
}

/** One row of "Pins, compared with the schematic". */
export interface CodePin {
  /** As the board prints it: "A0", "D9". */
  pin: string;
  use: "input" | "output" | "pwm" | "analog-in" | "serial" | "unknown";
  /** Where the code says so. */
  at?: { file: string; line: number };
  /** The schematic's net and what else is on it, e.g. ["RV1.2"]; absent when nothing is wired there. */
  net?: string;
  parts: string[];
  verdict: "match" | "check";
  /** Why to check, in plain words. */
  why?: string;
}

export interface CodeProgram {
  /** Its folder's name. */
  name: string;
  code: CodeJson;
  /** Reference designator of `code.part`, e.g. "A1". */
  ref?: string;
  files: string[];
  sourceHash: string;
  /** "none": never built; "old": the source changed since; "failed": the last build had errors. */
  buildState: "none" | "current" | "old" | "failed";
  /** The last write of its sources and the last build (`log.jsonl`); none for a program made before there was a log. */
  written?: CodeLogEntry;
  built?: CodeLogEntry;
  pins: CodePin[];
  /** What to know before a run, in sentences: a wait that never ends here (Q0160). */
  before?: string[];
}

// ---------- The live run ----------

/** Something a person or an agent can work on a part while it runs. */
export type LiveInput = { kind: "position"; /** 0 to 1 */ value: number } | { kind: "pressed"; value: boolean }
  /** What another simulation knows of a servo (D0532, Niulang's motion): the arm's real angle (deg) and the current it draws (A). null hands it back to the run. It is also handed back when the connection that set it goes, or sends nothing more for 10 s of play. */
  | { kind: "arm"; value: number | null }
  | { kind: "draw"; value: number | null }
  /** Text sent to the program's Serial, as from a computer; `ref` is the board. */
  | { kind: "serial"; value: string }
  /** What a sensor senses, in its quantity's unit (sources.ts: °C, %RH, mm): its slider moved, or a value from another simulation. Every sensor of the same quantity senses it. null hands it back to its source. */
  | { kind: QuantityKind; value: number | null };
/** An input as one number: a button 0 or 1, handed back NaN. */
export const inputNumber = (i: LiveInput): number => (i.value === null ? NaN : Number(i.value));

export interface LivePart {
  /** A pot's or slider's position, 0 to 1. */
  position?: number;
  pressed?: boolean;
  /** An LED's average current over the last frame (A) and how bright to draw it, 0 to 1. */
  amps?: number;
  light?: number;
  /** Anything the person should see at the part, e.g. "42 mA: more than this pin is rated for". */
  warning?: string;
  servo?: LiveServo;
  motor?: LiveMotor;
  /** A motor driver: what each of its bridges does now, by its letter, or why they do nothing. */
  driver?: { does: Record<string, BridgeDoes>; why?: string };
  sound?: LiveSound;
  /** A sensor or a display (quick-devices.ts). */
  device?: DeviceLook & { model: string };
}

/** One quantity a sensor senses now, and where that comes from (sources.ts). */
export interface LiveSense {
  kind: QuantityKind;
  unit: string;
  value: number;
  /** "23.5 °C", "42 cm". */
  text: string;
  /** Its source, in words. */
  from: string;
  /** The quantity's id: sensors with the same one sense the same. */
  quantity: string;
  title: string;
  slider?: { from: number; to: number };
  /** Set by a person or another simulation, not by its source. */
  set?: true;
  /** The parts of the circuit that warm it, and what each gives off now (W, over the last hundredth of a second). */
  warmed?: { ref: string; watts: number }[];
}
export interface DeviceLook {
  /** What a display shows (quick-lcd.ts). */
  display?: LiveDisplay;
  senses?: LiveSense[];
  /** What it gives on its pins, in a few words. */
  does?: string;
  /** Why it doesn't work, or what its data sheet says against how it is used. */
  why?: string;
}

/** A servo, from the pulses really on its pin (quick-servo.ts). What isn't known isn't there. */
export interface LiveMotor {
  /** Turns a minute of the shaft that comes out now, + with + on its first pin. */
  rpm?: number;
  /** Where that shaft is (deg since the start): it goes on over whole turns. */
  turn?: number;
  /** Current from + to −, averaged over the last frame (A). */
  amps?: number;
  /** Held by friction and load though it has a current. */
  stands?: true;
  /** Why it doesn't turn here: a number it needs isn't given. */
  why?: string;
}
export interface LiveServo {
  /** Width of the last pulse (s). */
  pulse?: number;
  /** The angle that pulse asks for (deg), by the figures of its data sheet. */
  command?: number;
  /** Where its arm is (deg), no faster than the data sheet's speed; or where another simulation put it. Not there before its first pulse, unless someone said where it stands. */
  angle?: number;
  /** Current from + to − now (A). */
  amps?: number;
  /** It follows its pulses. False: none come, or none it answers to. */
  held: boolean;
  /** What its arm asks of it (N·mm, + the way its angle rises), the mean over 20 ms, when it turns an assembly's joint in this run (Q0066). */
  load?: number;
  /** That assembly's arm, and how it does. */
  arm?: LiveArm;
  /** Set by another simulation: the arm's angle, the current. */
  set?: ("arm" | "draw")[];
  /** Why it stands still or isn't where it is asked to be, in words. */
  why?: string;
}

/** A buzzer's pitch (quick-sound.ts): now (0: silent), and each change of about the last second, by the run's time. */
export interface LiveSound { hz: number; tones: { t: number; hz: number }[] }

export interface LiveState {
  /** Changes with each start. */
  id: string;
  /** The cell it runs in (its id), since two cells can both have an A1. */
  cell?: string;
  /** Whose run it is (D0532). Everyone on the cell sees one: their own, else the newest. */
  by?: string;
  /** What the one asking may do: it is theirs, its person lets others work it, or they only watch. */
  may?: "own" | "steer" | "watch";
  /** Its person lets the other editors on the cell work it. */
  others?: boolean;
  /** For its own person: who else sees this run now. */
  watching?: string[];
  /** The one asking may end it (its person, someone let in, a server admin). */
  mayStop?: boolean;
  program: string;
  /** The sources it was built from (`CodeBuild.sourceHash`): another `CodeProgram.sourceHash` means the text is not what runs. */
  sourceHash?: string;
  ref: string;
  status: "playing" | "paused" | "ended" | "error";
  error?: string;
  /** Simulated time now, and how far the run has been taken (s). Seeking back never loses what was run. */
  t: number;
  reached: number;
  /** Simulated seconds per real second, measured over the last second (1 is real time). */
  speed: number;
  /** Where the code is, while paused; it hasn't run this line yet. */
  at?: { file: string; line: number; fn?: string };
  /** Why it stopped: "breakpoint", "step", "you paused". */
  stopped?: string;
  /** Globals and what else can be read, while paused. */
  vars: { name: string; value: string }[];
  /** By the board's name ("D9"). `duty` 0 to 1 while it switches faster than a frame. */
  pins: Record<string, { mode: "input" | "output" | "pullup"; volts: number; duty?: number }>;
  /** By net name: volts, averaged over the last frame. */
  nets: Record<string, number>;
  /** By reference designator. */
  parts: Record<string, LivePart>;
  /** The assemblies its servos move, where they are now (Q0066). */
  assemblies?: LiveAssembly[];
  /** What happened to their arms, in words; the newest last. */
  events?: ArmEvent[];
  /** The newest lines only (at most 200). */
  serial: { t: number; text: string }[];
  /** Text can be sent to the program's Serial too: `live.input` with `ref` the board's and kind "serial" (Q0160). */
  takesSerial?: true;
  /** Stretches run again in full SPICE. */
  detail: LiveDetail[];
  /** What the quick circuit leaves out here, in plain words: a part with no quick model, no ripple, … */
  notes: string[];
}

export interface LiveDetail { id: string; from: number; to: number; state: "running" | "done" | "failed"; error?: string; /** The recorded run's folder, for the Plot. */ dir?: string; /** What stood in for a part and what was left out, in plain words. */ notes?: string[] }

export interface LiveTrace {
  name: string;
  /** "deg": a servo's `angle(M1)` and `command(M1)`; "N·mm": its `torque(M1)`. "rpm": a motor's `speed(M1)`. "°C": what a sensor senses, `temperature(U1)`; "W": what a part gives off that warms one, `power(R1)`. */
  unit: "V" | "A" | "deg" | "N·mm" | "°C" | "W" | "rpm";
  t: number[];
  y: number[];
  /** Only when thinned: the time average around each point, as long as `t`. */
  mean?: number[];
}

export type LiveDo =
  | { do: "play" | "pause" | "step" | "back" | "toBreak" | "stop" }
  /** Go to a moment already run. */
  | { do: "seek"; t: number }
  /** Run on to a moment not run yet, as fast as it goes, and pause there: heat takes minutes. */
  | { do: "ahead"; t: number };

export interface CodeMethods {
  "code.list": { params: Record<string, never>; result: { programs: CodeProgram[]; /** Why nothing can be built here, if so. */ noBuild?: string; /** The schematic's Raspberry Pi Picos, which take a program built elsewhere (`code.load`). */ picos?: string[] } };
  /** Make a program, or change its source, title, part or summary. `files` are written whole. Changing a file that is there needs what it was read at: `baseHash`, the program's `sourceHash` (its notes, .md and .txt, aren't in it), or `fileHashes`, each file's own `hash`, so two people can change two files. */
  "code.write": { params: { program: string; title?: string; target?: CodeTarget; ref?: string; main?: string; files?: Record<string, string>; summary?: string; baseHash?: string; fileHashes?: Record<string, string>; /** The cell meant: refused when another is open by now. */ cell?: string; why?: string }; result: CodeProgram & { /** Each file given, as this write left it: its hash, and who changed it last. */ wrote?: Record<string, Pick<TextFile, "hash" | "written">> } };
  "code.read": { params: { program: string; file: string }; result: TextFile };
  /** Build with the person's own tools, put the .hex on the part (as `sim.firmware.set` does). */
  "code.build": { params: { program: string; why?: string }; result: CodeProgram };
  /**
   * A program for a Pico that was built elsewhere (.uf2, .elf, .bin): its bytes as base64 (`file`, `data`), or a file on
   * the server's computer (`path`). Kept as the program's build, ready to play. Makes the program when there is none. For the owner, as building is.
   */
  "code.load": { params: { program: string; file?: string; data?: string; path?: string; title?: string; ref?: string; why?: string }; result: CodeProgram };
  /**
   * Breakpoints of a program; kept for the session. All of a file's at once (`lines`), or one line `on` or off, so two quick clicks don't undo each other.
   * One's own, and one's own run's; with `run` (a run's id) that run's, where one may work it.
   */
  "code.breaks": { params: { program: string; file?: string; lines?: number[]; line?: number; on?: boolean; run?: string }; result: { breaks: Record<string, number[]>; /** They count from its next start: the text is newer than what runs now. */ later?: boolean } };
  /** `arms: false`: without the assemblies its servos turn (Q0066). */
  "live.start": { params: { program: string; /** Start paused at the first line of setup(). */ paused?: boolean; arms?: boolean }; result: LiveState };
  /** `run`, here and below: the id of the run meant (`LiveState.id`); refused when that isn't the run one sees any more. Without it only one's own is taken. */
  "live.do": { params: LiveDo & { run?: string }; result: LiveState };
  /** Let the other editors on the cell work your run, or not any more. */
  "live.allow": { params: { others: boolean; run?: string }; result: LiveState };
  "live.input": { params: { ref: string; input: LiveInput; run?: string }; result: LiveState };
  /** The servos of the open cell, their figures, and the assembly's joint each turns (Q0066). */
  "arms.get": { params: Record<string, never>; result: { servos: ServoArmView[] } };
  /** Say which joint a servo turns (`arm`; null: none any more), and give figures its part lacks, with their source. */
  "arms.set": { params: { ref: string; arm?: { assembly: string; joint: string; zero: number; way: 1 | -1 } | null; figures?: Record<string, string>; source?: string }; result: { servos: ServoArmView[] } };
  /** The cells with a program, and which of their servos turn a joint of this assembly. */
  "arms.of": { params: { assembly: string }; result: { cells: { cell: string; title: string; arms: ServoArm[] }[] } };
  "live.state": { params: Record<string, never>; result: { state: LiveState | null } };
  /** What the open cell's sensors sense, and where each value comes from (Q0071). */
  "sources.get": { params: Record<string, never>; result: SourcesView };
  /** Simulations of this knowledge base that have a result a sensor can take (`source: {kind: "result"}`). */
  "sources.results": { params: Record<string, never>; result: { places: ResultPlace[]; /** Why there can be none. */ why?: string; /** The open cell's parts that can be what heats one. */ heaters?: HeaterPart[] } };
  /** Give a sensor (`ref`; `quantity` where it senses several) a source, or with `same` the quantity another sensor has; null takes it away again: a slider of its own. `csv`: a curve's text, kept beside it under `source.file`. A run takes it at its next start. */
  "sources.set": { params: { ref: string; quantity?: QuantityKind; source?: SenseSource | null; title?: string; /** Another sensor's ref: both sense one thing. */ same?: string; csv?: string }; result: SourcesView };
  /** `run`: refused when that one has ended; without it, of the run one sees. Kept waveforms from `from` to `to`, thinned to about `points` (min and max kept, so a short pulse still shows). */
  "live.traces": { params: { from: number; to: number; names: string[]; points?: number; run?: string }; result: { traces: LiveTrace[] } };
  /** Run this stretch again in full SPICE (at most 200 ms), starting from the quick run's state at `from`. */
  "live.detail": { params: { from: number; to: number; run?: string }; result: LiveDetail };
  /** The open cell on a breadboard: its `wiring.json`, or one laid out by rule from the schematic (`fresh`: by rule even when one is kept). Writes nothing. */
  "wiring.get": { params: { fresh?: boolean }; result: WiringView };
  /** Keep an arrangement as the cell's `wiring.json`; null takes the kept one away. One that isn't the schematic's circuit is refused. Where one is kept already, `baseHash` is the `hash` it was read at. */
  "wiring.write": { params: { wiring: Wiring | null; baseHash?: string; why?: string }; result: WiringView };
  /** Where the breadboard stands in the open cell's own assembly, and which part of that assembly a servo is; null: it isn't shown there. */
  "wiring.place": { params: { place: { at: [number, number, number]; turn: number; parts: Record<string, string> } | null; /** The `placeHash` it was read at, where there is one already. */ baseHash?: string }; result: WiringView };
}

export interface CodeEvents {
  /** The run moved: at most 20 a second while playing, at once on every other change; null when stopped. To everyone. */
  live: LiveState | null;
  /** A program's files, build or breakpoints changed. */
  code: { program: string };
  /** A cell's kept breadboard was written or taken away. To everyone: `cell` says whose it is. */
  wiring: { cell: string };
  /** What a cell's sensors sense was changed. */
  sources: { cell: string };
}

// ---------- The wired-up view ----------

/** `<cell>/views/breadboard/wiring.json` (Niulang 0257): the parts of a schematic as they stand on a breadboard, each an instance of a library cell, and the wires between. */
export const WIRING_FILE = "wiring.json";
export interface Wiring {
  schemaVersion: 2;
  /** mm, z up; `turn` in degrees about z. `shape`: the library cell it is an instance of; without one Niulang draws a plain stand-in. */
  parts: { ref: string; shape?: string; params?: Record<string, number | string>; at: [number, number, number]; turn: number }[];
  /** Ends name a part's connection point: `{ ref: "A1", point: "D9" }`; a breadboard's are its holes, "a12", "+3". */
  wires: { net: string; colour: string; from: { ref: string; point: string }; to: { ref: string; point: string } }[];
  /** Who kept it, when and why; the server's to write. `log.jsonl` beside it has the ones before. */
  saved?: { by: Actor; at: string; why?: string };
}
/**
 * A `wiring.json` of any version as the newest, or why it can't be read. 1 (batch 45) said nothing of who kept it; 2 has
 * `saved`. An older file is read as it is and becomes version 2 when it is next written.
 */
export function upgradeWiring(raw: unknown): unknown {
  const v = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (v === 1) {
    const { saved: _, ...rest } = raw as Record<string, unknown>;
    return { ...rest, schemaVersion: 2 };
  }
  if (typeof v === "number" && v > 2) throw new Error("it was written by a newer Qixi");
  return raw;
}
/**
 * `<cell>/views/breadboard/place.json` (batch 47 item 3): where the breadboard, as one piece, stands in the cell's own
 * assembly (`views/assembly`). `parts`: a servo that is one of the assembly's parts, by that part's (instance's) id: there
 * is one of it, held by the assembly, and the wires go to it there.
 */
export const PLACE_FILE = "place.json";
export interface BreadboardPlace {
  schemaVersion: 1;
  /** mm, in the assembly; `turn` in degrees about its z. */
  at: [number, number, number];
  turn: number;
  parts: Record<string, { instance: string }>;
  saved?: { by: Actor; at: string };
}
/** Beside `wiring.json`. */
export const WIRING_LOG_FILE = "log.jsonl";
/** `<cell>/views/breadboard/log.jsonl`: each time the kept arrangement was written or taken away, and what it was before. */
export interface WiringLogEntry { schemaVersion: 1; at: string; by: Actor; why?: string; what: "write" | "remove"; was?: Wiring }

/** A shape's `views/3d/connect.json`: where wires and legs go, and what moves or lights. In the shape's own mm. */
export const CONNECT_FILE = "connect.json";
export interface Connect {
  schemaVersion: 1;
  /** By the name the pin has in Zhinü or on the board's print: "D9", "A", "K", "1". */
  points: Record<string, { at: [number, number, number]; /** Which way a wire leaves. */ out: [number, number, number] }>;
  /** A body that turns or slides over an input's 0 to 1 (degrees or mm along `axis`, from `origin` between its end stops). A servo's arm: modelled at 0°, turned by its angle itself, rising about `axis`; from and to say how far it goes. Left out when it isn't known: then nothing moves. `source`: where the numbers are from, a data sheet or "measured". */
  moving?: { body: string; kind: "turn" | "slide"; origin: [number, number, number]; axis: [number, number, number]; from: number; to: number; source?: string }[];
  /** A body that glows, and its colour when fully lit. */
  light?: { body: string; colour: string };
}

export type WiringKind = "board" | "breadboard" | "led" | "resistor" | "capacitor" | "diode" | "pot" | "button" | "servo" | "buzzer" | "chip" | "header" | "sensor" | "display";

/** What the wired-up view needs besides the arrangement: what each part is, and its connection points. */
export interface WiringPart {
  ref: string;
  kind: WiringKind;
  value?: string;
  /** Which sensor or display it is (quick-devices.ts), for a "sensor" or a "display". */
  model?: string;
  /** An LED's own colour (#rrggbb), when the schematic says one; else the shape's. */
  colour?: string;
  /** A knob's place before anyone turns it, 0 to 1: where the run starts it too (quick-circuit.ts `potStart`). A servo's arm: its angle (deg, `servoStart`). */
  start?: number;
  /** Which board it is, for a "board" (boards.ts). */
  board?: BoardId;
  /** The schematic symbol, to select it in Zhinü; none for the breadboard. */
  symbol?: { uuid: string; path: string };
  /** Each of its symbols and the pins it has, when it is several on the sheets (a chip's units). */
  units?: { uuid: string; path: string; pins: string[] }[];
  /** `point`: the connection point (Connect.points) this pin is at: decided once, for the shape in `connect`. */
  pins: { number: string; name: string; net?: string; point: string }[];
  connect: Connect;
  /** A capacitor drawn with a + and a − (an electrolytic). */
  polar?: boolean;
  /** A library part's 3D view in the knowledge base; without one Niulang draws a plain stand-in. */
  shape?: { title: string; /** STEP files, from the knowledge base's top. */ files: string[]; /** The library cell's id: Niulang's `item.get` has its bodies, their colours and titles. */ cell?: string };
}

export interface WiringView {
  wiring: Wiring;
  /** Read from `wiring.json`, or laid out by rule just now. */
  kept: boolean;
  parts: WiringPart[];
  /** What isn't drawn or doesn't agree with the schematic, in plain words. */
  notes: string[];
  /** Parts of the schematic that aren't drawn at all, and why: the build isn't whole without them. */
  left?: string[];
  /** What can burn a part: a wrong voltage, two supplies tied together, a short circuit; in plain words. */
  danger?: string[];
  /** Nets whose voltage is known without a run: a board's supplies, and names that say it (V). */
  volts?: Record<string, number>;
  /** Where the arrangement isn't the schematic's circuit: nobody should build it. */
  differs?: string[];
  /** Laid out afresh it would be the schematic's circuit; absent: an update wouldn't put it right. */
  mends?: boolean;
  /** The kept file as it is now, for `wiring.write`'s `baseHash`; none is kept without it. */
  hash?: string;
  /** Why no program can run on the board drawn here, in words. */
  noRun?: string;
  /** Where it stands in the cell's own assembly (`place.json`), when someone has put it there. */
  place?: BreadboardPlace;
  /** What `place.json` is now, for `wiring.place`'s `baseHash`. */
  placeHash?: string;
  /** Servos `place` names a part of the assembly for that can't be drawn there now, so they are drawn beside the breadboard. */
  unplaced?: string[];
}
