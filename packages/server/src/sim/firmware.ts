/**
 * Firmware in a simulation (D0526), the server's half: the cell's `.hex` files, and what a run with one needs around
 * ngspice (the emulator's files in the run folder, the one `.model` line that lets ngspice start it, the serial text and
 * the pin limits afterwards). The circuit half is core firmware.ts, the emulator firmware-child.ts.
 *
 * In a run's folder: `firmware-<part>.hex` (the code as it ran) and `firmware.json` (FirmwareRun: serial text with times,
 * warnings, how long it took) stay; the files the emulator is started with go when the run ends.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { isInside } from "@zhinu/kb-host";
import { programFolder } from "../fence.ts";
import {
  FIRMWARE_CLOCK_HZ, FIRMWARE_DIR, FIRMWARE_MAX_S, FIRMWARE_RESULT_FILE, FIRMWARE_START, FIRMWARE_TMAX, firmwareHash, firmwareModelLine, firmwareNameOk, type FirmwareRun, type FirmwareSerial, firmwareSpeed,
  FW_PIN_MAX_A, FW_PIN_OVER_V, FW_PIN_TEST_A, FW_VCC_16MHZ, FW_VCC_ABS, FW_VCC_MAX, HEX_MAX_BYTES, parseIntelHex, type RawPlot, readFirmwareJson, type RunDeck, type SpiceNetlist, WAKE_CYCLES,
} from "@zhinu/core";
import { notLinked, writeFileWhole } from "../code/programs.ts";
import type { LiveWay } from "../code/detail-chip.ts";
import type { FirmwareJob } from "./firmware-child.ts";

/** The emulator, run from its source as Qixi's other helpers are (build-node.ts keeps import.meta naming the source). */
const PROGRAM = join(import.meta.dirname, "firmware-child.ts");
/** What it needs to start in a fence (fence.ts), when it is in one circuit with Verilog: Qixi's code, its libraries and Node. */
export const firmwareReads = () => [...["packages", "node_modules"].map((d) => resolve(import.meta.dirname, "../../../..", d)), programFolder(process.execPath)];
/** How long a run with firmware may take (Stop ends it sooner). */
export const FIRMWARE_TIMEOUT_MS = 10 * 60_000;

const START = `// Qixi starts a part's firmware with this (D0526); it goes when the run ends.
import { pathToFileURL } from "node:url";
const { runFirmware } = await import(pathToFileURL(process.env.ZHINU_FIRMWARE_PROGRAM).href);
await runFirmware(process.argv[2]);
`;

/** A `.hex` file of the cell's simulation view, or undefined. */
export function readHex(view: string, name: string): string | undefined {
  if (!firmwareNameOk(name)) return undefined;
  const f = join(view, FIRMWARE_DIR, name);
  try {
    if (!statSync(f).isFile()) return undefined;
    // Too big to be one: read only enough for parseIntelHex to say so (a cell from elsewhere may hold any file under this name).
    const b = Buffer.alloc(HEX_MAX_BYTES + 1);
    const fd = openSync(f, "r");
    try {
      let n = 0;
      for (let k = 1; k > 0 && n < b.length; n += k) k = readSync(fd, b, n, b.length - n, null);
      return b.toString("latin1", 0, n);
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

/** Keep a `.hex` in the cell (checked first). Runs keep their own copy, so replacing one changes no past run. */
export function writeHex(view: string, name: string, text: string): { file: string; bytes: number } {
  if (!firmwareNameOk(name)) throw new Error(`"${name.slice(0, 80)}" can't be a firmware file's name: letters, digits, "-", "_", ".", ending in .hex`);
  const { bytes } = parseIntelHex(text);
  const dir = join(view, FIRMWARE_DIR);
  // The cell may come from someone else: not through a link in the folder's place, or its parents' in the cell.
  notLinked(dirname(view), view, dir);
  writeFileWhole(join(dir, name), text);
  return { file: name, bytes };
}

/** A `.hex` elsewhere in the knowledge base, for an agent that built it there: only a real file inside, never a path out. */
export function hexFromKb(kb: string | undefined, path: string): string {
  if (!kb) throw new Error("No knowledge base is open");
  const p = path.replace(/\\/g, "/");
  const abs = resolve(kb, p);
  if (isAbsolute(p) || p.split("/").includes("..") || !/\.hex$/i.test(p) || !existsSync(abs) || !isInside(realpathSync(abs), realpathSync(kb))) throw new Error(`${path}: give a .hex file inside the knowledge base (a relative path), or its text as \`text\``);
  if (statSync(abs).size > HEX_MAX_BYTES) throw new Error(`${path} is too big to be an ATmega328P's .hex file`);
  return readFileSync(abs, "latin1");
}

/** What buildRunDeck needs for a circuit with firmware: the time step, the longest time, and the results kept. */
export function firmwareDeckOptions(n: SpiceNetlist): { tmax: number; maxStop: number; save: string[] } {
  const digital = new Set(n.digital.map((d) => d.node.toLowerCase()));
  const nodes = [...new Set([...Object.values(n.nodes), ...n.elements.flatMap((e) => e.pins.map((p) => p.node))].map((x) => x.toLowerCase()))].filter((x) => x && x !== "0" && x !== "gnd" && !digital.has(x));
  const sources = n.elements.filter((e) => /^v/i.test(e.name)).map((e) => `i(${e.name.toLowerCase()})`);
  return { tmax: FIRMWARE_TMAX, maxStop: FIRMWARE_MAX_S, save: [...nodes.map((x) => `v(${x})`), ...sources, ...n.firmware.flatMap((f) => f.meters.map((m) => `i(${m.vector})`))] };
}

/**
 * Values (time points times vectors) one run with firmware may give. The server reads a run's whole raw file at once: 4
 * million values are 89 MB of text and took 1.1 GB of memory to read (measured in batch 44's review), and code that
 * toggles a pin as fast as it can makes ten times that within the ten minutes allowed, which would end the server.
 */
export const FIRMWARE_MAX_VALUES = 4_000_000;
/** Time points ngspice takes for each exchange (measured: 13.7 to 14, with pins toggling at 4 MHz). */
const POINTS_PER_EXCHANGE = 14;
/** What `.save all` keeps of the chip's own circuit (measured: about 90 vectors for the test's four wired pins). */
const INNER_VECTORS = 100;

/** Exchanges each emulator may make in one analysis, for the vectors and transients this deck has. */
export function exchangesFor(n: SpiceNetlist, rd: Pick<RunDeck, "deck" | "commands">): number {
  const saved = rd.deck.split("\n").filter((l) => /^\s*\.save\b/i.test(l));
  const all = !saved.length || saved.some((l) => /\ball\b/i.test(l));
  const named = saved.reduce((a, l) => a + l.trim().split(/\s+/).length - 1, 0);
  const vectors = 1 + named + (all ? Object.keys(n.nodes).length + n.elements.length + INNER_VECTORS * n.firmware.length : 0);
  const transients = Math.max(1, rd.commands.filter((c) => c.some((x) => /^tran\b/i.test(x))).length);
  return Math.max(1, Math.floor(FIRMWARE_MAX_VALUES / (POINTS_PER_EXCHANGE * vectors * transients * n.firmware.length)));
}

/** Write the emulator's files in the run folder and give the deck its `.model` lines. `hex`: a file's text by name. */
export function startFirmware(n: SpiceNetlist, rd: Pick<RunDeck, "deck" | "commands">, dir: string, hex: (name: string) => string | undefined, /** Parts that start in mid-program (D0530), by reference. */ starts: Record<string, LiveWay> = {}): { deck: string; env: NodeJS.ProcessEnv } {
  const maxExchanges = exchangesFor(n, rd);
  const other = Object.keys(starts).length ? n.firmware.find((f) => !starts[f.ref]) : undefined;
  if (other) throw new Error(`${other.ref} runs firmware too, and only one part's program is followed in a live run`);
  writeFileSync(join(dir, FIRMWARE_START), START);
  for (const f of n.firmware) {
    const text = hex(f.file);
    if (text === undefined) throw new Error(`${f.ref}'s firmware ${f.file} isn't in the cell any more`);
    // The circuit and the run's record name the code by its hash: never run another one under it.
    if (firmwareHash(text) !== f.hash) throw new Error(`${f.ref}'s firmware ${f.file} was changed after this run began: run it again`);
    if (starts[f.ref] && starts[f.ref]!.hash !== f.hash) throw new Error(`${f.ref}'s program was built again since this run began: stop the run and play it again`);
    writeFileSync(join(dir, `firmware-${f.key}.hex`), text);
    const job: FirmwareJob = { layout: f.layout, wake: [...WAKE_CYCLES], flash: Buffer.from(parseIntelHex(text).flash).toString("base64"), maxCycles: Math.round(FIRMWARE_MAX_S * 1.01 * FIRMWARE_CLOCK_HZ), maxExchanges, ...(starts[f.ref] ? { start: starts[f.ref]! } : {}) };
    writeFileSync(join(dir, `firmware-${f.key}.json`), JSON.stringify(job));
  }
  const [title = "", ...rest] = rd.deck.split("\n");
  const lines = ["* Zhinü: starts the parts' firmware (D0526); only Qixi adds these lines", ...n.firmware.map((f) => firmwareModelLine(f.key, process.execPath))];
  return { deck: [title, ...lines, ...rest].join("\n"), env: { ZHINU_FIRMWARE_PROGRAM: PROGRAM, NODE_OPTIONS: "--max-old-space-size=256", ...(process.versions["electron"] ? { ELECTRON_RUN_AS_NODE: "1" } : {}) } };
}

/** Has every program that wrote in this file written its last line? */
const ended = (file: string): boolean => {
  try {
    const t = readFileSync(file, "utf8");
    return t.includes("\"error\"") || (t.match(/^\{"id"/gm)?.length ?? 0) >= Math.max(1, t.match(/^\{"begin"/gm)?.length ?? 0);
  } catch {
    return false;
  }
};
/** An emulator says two lines for each transient, of which there are at most FIRMWARE_MAX_EMULATORS. */
const LINES_MAX = 100;
/** Bytes of one part's file that are read (chosen; each transient keeps SERIAL_MAX of text at most). */
const OUT_MAX = 20e6;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** After ngspice ended: collect what each emulator said, check the pins, write firmware.json, clear the helper files. */
export async function finishFirmware(n: SpiceNetlist, dir: string, plots: RawPlot[], seconds: number): Promise<FirmwareRun & { error?: string }> {
  // ngspice closes the pipes as it ends, and the emulators write their last line then: give them a moment.
  const outs = n.firmware.map((f) => join(dir, `firmware-${f.key}.out`));
  // One this big isn't an emulator's: a script in the circuit wrote it.
  const big = (f: string) => (statSync(f, { throwIfNoEntry: false })?.size ?? 0) > OUT_MAX;
  for (let i = 0; !outs.some(big) && i < 60 && !outs.every(ended); i++) await sleep(50);
  const parts: FirmwareSerial[] = [];
  const errors: string[] = [];
  n.firmware.forEach((f, i) => {
    let lines: string[] = [];
    if (big(outs[i]!)) errors.push(`${f.ref}'s firmware wrote more than Qixi reads (${OUT_MAX / 1e6} MB)`);
    else try {
      lines = readFileSync(outs[i]!, "utf8").split("\n", LINES_MAX).filter((l) => l.trim());
    } catch {
      errors.push(`${f.ref}'s firmware didn't run (its emulator didn't start or was stopped)`);
    }
    const order: string[] = [];
    for (const l of lines) {
      let r: Omit<FirmwareSerial, "ref" | "file" | "hash" | "analysis"> & { begin?: string; id?: string };
      try {
        r = JSON.parse(l) as typeof r;
      } catch {
        errors.push(`${f.ref}'s firmware stopped in the middle`);
        continue;
      }
      if (r.begin) {
        order.push(r.begin);
        continue;
      }
      if (r.error) errors.push(`${f.ref}: ${r.error}`);
      const { id, begin: _begin, ...rest } = r;
      parts.push({ ref: f.ref, file: f.file, hash: f.hash, analysis: Math.max(0, order.indexOf(id ?? "")), ...rest });
    }
    // Began, and no last line: its serial text and its errors are lost, so say so instead of showing a run without them.
    if (parts.filter((p) => p.ref === f.ref).length < order.length) errors.push(`${f.ref}'s firmware was stopped before it gave its results`);
    parts.sort((x, y) => (x.ref === y.ref ? x.analysis - y.analysis : 0));
  });
  const warnings = [...new Set([...parts.flatMap((p) => p.notes.map((x) => `${p.ref}: ${x}`)), ...pinWarnings(n, plots)])];
  const run: FirmwareRun = { firmwareSchemaVersion: 1, parts, warnings, seconds };
  for (const f of n.firmware) for (const x of ["json", "out"]) rmSync(join(dir, `firmware-${f.key}.${x}`), { force: true });
  rmSync(join(dir, FIRMWARE_START), { force: true });
  writeFileSync(join(dir, FIRMWARE_RESULT_FILE), `${JSON.stringify(run, null, 2)}\n`);
  return { ...run, ...(errors.length ? { error: [...new Set(errors)].join("; ") } : {}) };
}

/** Emulators one deck may have: a part's in each transient, and ngspice keeps every one open until it ends. */
export const FIRMWARE_MAX_EMULATORS = 8;

export function refuseTooMany(n: SpiceNetlist, rd: RunDeck): void {
  const transients = rd.commands.filter((c) => c.some((x) => /^tran\b/i.test(x))).length;
  if (n.firmware.length > FIRMWARE_MAX_EMULATORS) throw new Error(`One simulation runs at most ${FIRMWARE_MAX_EMULATORS} parts with firmware; this circuit has ${n.firmware.length}`);
  if (transients * n.firmware.length > FIRMWARE_MAX_EMULATORS) throw new Error(`With firmware on ${n.firmware.length === 1 ? "a part" : `${n.firmware.length} parts`} one simulation runs at most ${Math.floor(FIRMWARE_MAX_EMULATORS / n.firmware.length)} transients: make it a sweep of the simulation's setup instead (each point runs by itself).`);
}

/** How long (in all) a pin's current was over the maximum, in words: charging a capacitor takes microseconds, a short circuit stays. */
function timeOver(t: ArrayLike<number> | undefined, i: ArrayLike<number>): string {
  let s = 0;
  for (let k = 1; t && k < i.length; k++) if (Math.abs(i[k]!) > FW_PIN_MAX_A || Math.abs(i[k - 1]!) > FW_PIN_MAX_A) s += t[k]! - t[k - 1]!;
  return s >= 1e-3 ? `${Number((s * 1e3).toPrecision(2))} ms` : `${Number((s * 1e6).toPrecision(2))} µs`;
}

/** Pins over the datasheet's limits (§29.1 absolute maximum ratings; 20 mA is Table 30-1's test current). */
export function pinWarnings(n: SpiceNetlist, plots: RawPlot[]): string[] {
  const out: string[] = [];
  for (const p of plots) {
    if (!/^transient/i.test(p.plotname)) continue;
    const vec = (name: string) => p.vectors.find((v) => v.name.toLowerCase() === name.toLowerCase())?.real;
    const volts = (node: string) => (/^(0|gnd)$/i.test(node) ? undefined : vec(`v(${node})`));
    for (const f of n.firmware) {
      const vcc = volts(f.vcc), gnd = volts(f.gnd);
      if (vcc?.length) {
        let low = Infinity, high = -Infinity;
        vcc.forEach((x, k) => {
          const v = x - (gnd?.[k] ?? 0);
          low = Math.min(low, v);
          high = Math.max(high, v);
        });
        if (high > FW_VCC_MAX) out.push(`${f.ref}'s supply goes up to ${high.toFixed(2)} V: ${high > FW_VCC_ABS ? `over the ATmega328P's absolute maximum of ${FW_VCC_ABS} V, which can damage it` : `the ATmega328P works to ${FW_VCC_MAX} V`}.`);
        if (low < FW_VCC_16MHZ) out.push(`${f.ref}'s supply goes down to ${low.toFixed(2)} V: at 16 MHz the ATmega328P's datasheet asks for ${FW_VCC_16MHZ.toFixed(2)} V, and a real chip may not run its code there. The simulation runs it at any supply.`);
      }
      for (const m of f.meters) {
        const i = vec(`i(${m.vector})`) ?? vec(`${m.vector}#branch`);
        const peak = i?.reduce((a, x) => (Math.abs(x) > Math.abs(a) ? x : a), 0) ?? 0;
        const what = `${f.ref} pin ${m.name} (${m.net}) ${peak > 0 ? "gives" : "takes"} up to ${Number((Math.abs(peak) * 1000).toPrecision(3))} mA`;
        if (i && Math.abs(peak) > FW_PIN_MAX_A) out.push(`${what}, ${timeOver(vec("time"), i)} above ${FW_PIN_MAX_A * 1000} mA: over the ATmega328P's absolute maximum of ${FW_PIN_MAX_A * 1000} mA per pin, which can damage it.`);
        else if (Math.abs(peak) > FW_PIN_TEST_A) out.push(`${what}: more than the ${FW_PIN_TEST_A * 1000} mA its datasheet gives output voltages for.`);
        const v = volts(m.node);
        if (!v || !vcc) continue;
        let over = 0, under = 0;
        v.forEach((x, k) => {
          over = Math.max(over, x - vcc[k]!);
          under = Math.max(under, (gnd?.[k] ?? 0) - x);
        });
        if (over > FW_PIN_OVER_V) out.push(`${f.ref} pin ${m.name} (${m.net}) goes ${over.toFixed(2)} V above the chip's supply: the datasheet allows ${FW_PIN_OVER_V} V.`);
        if (under > FW_PIN_OVER_V) out.push(`${f.ref} pin ${m.name} (${m.net}) goes ${under.toFixed(2)} V below the chip's ground: the datasheet allows ${FW_PIN_OVER_V} V.`);
      }
    }
  }
  return [...new Set(out)];
}

/** `firmware.json` of a run's test folder, if it has one. */
export function readFirmwareRun(dir: string): FirmwareRun | undefined {
  try {
    return readFirmwareJson(readFileSync(join(dir, FIRMWARE_RESULT_FILE), "utf8"));
  } catch {
    return undefined;
  }
}

/** One line on how slow it was. */
export const speedLine = (r: FirmwareRun): string | undefined => {
  const t = r.parts.length ? Math.max(...[...new Set(r.parts.map((p) => p.ref))].map((ref) => r.parts.filter((p) => p.ref === ref).reduce((a, p) => a + p.simulated, 0))) : 0;
  return t > 0 ? firmwareSpeed(r.seconds, t) : undefined;
};
