/**
 * "Pins, compared with the schematic" (D0528): the pins a program names in its source, constants followed, and the ones it
 * really set in a short run after its last build, each against the net the schematic puts on it.
 */
import { type CodePin, type CodeTarget, ESP32_ANALOG, ESP32_GPIOS, ESP32CAM_LIGHTS, esp32camInside, type QuickNetlist } from "@zhinu/core";
import { bare } from "./source-text.ts";
import type { LiveJob, LiveVar } from "./live-types.ts";
import type { ElfInfo } from "./elf.ts";

type Use = CodePin["use"];
/** Whose names a program's pins have. */
type Chip = "avr" | "pico" | "esp32";
/** What a program for this target calls its pins by. */
export const chipOf = (t: CodeTarget): Chip => (t === "esp32cam" ? "esp32" : t === "pico" || t === "esp32" ? t : "avr");
/** The ESP32's A0 and up, by GPIO: the core's variants/esp32/pins_arduino.h (3.3.8). */
const ESP32_A: Record<number, number> = { 0: 36, 3: 39, 4: 32, 5: 33, 6: 34, 7: 35, 10: 4, 11: 0, 12: 2, 13: 15, 14: 13, 15: 12, 16: 14, 17: 27, 18: 25, 19: 26 };
/** A GPIO as the DevKitC names its pin. */
const esp32Name = (n: number) => ({ 1: "TX", 3: "RX", 36: "VP", 39: "VN" })[n] ?? `IO${n}`;
const STRENGTH: Use[] = ["unknown", "input", "output", "analog-in", "pwm", "serial"];
const CALLS: Record<string, (args: string[]) => { arg: string; use: Use } | undefined> = {
  pinMode: (a) => ({ arg: a[0]!, use: /OUTPUT/.test(a[1] ?? "") ? "output" : /INPUT/.test(a[1] ?? "") ? "input" : "unknown" }),
  digitalWrite: (a) => ({ arg: a[0]!, use: "output" }),
  digitalRead: (a) => ({ arg: a[0]!, use: "input" }),
  pulseIn: (a) => ({ arg: a[0]!, use: "input" }),
  tone: (a) => ({ arg: a[0]!, use: "output" }),
  analogWrite: (a) => ({ arg: a[0]!, use: "pwm" }),
  analogRead: (a) => ({ arg: a[0]!, use: "analog-in" }),
  // The ESP32's own.
  analogReadMilliVolts: (a) => ({ arg: a[0]!, use: "analog-in" }),
  ledcAttach: (a) => ({ arg: a[0]!, use: "pwm" }),
};

/** `const int LED = 9;` and `#define LED 9`, over all files. */
function constants(texts: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of texts) {
    for (const m of t.matchAll(/^[ \t]*#[ \t]*define[ \t]+(\w+)[ \t]+([^\n]{1,400})$/gm)) out.set(m[1]!, m[2]!.trim());
    for (const m of t.matchAll(/\b(?:int|byte|uint8_t|int8_t|uint16_t|int16_t|short|long|unsigned|char|auto)\s+(\w+)\s*=\s*([^;,\n]{1,200})[;,]/g)) out.set(m[1]!, m[2]!.trim());
  }
  return out;
}

function pinName(expr: string, known: Map<string, string>, analog: boolean, chip: Chip, depth = 0): string | undefined {
  const e = expr.trim().replace(/^\((.*)\)$/s, "$1").trim();
  if (chip === "pico" && !known.has(e)) {
    // The Pico's pins go by their GPIO; A0 to A2 are GP26 to GP28, and its LED is GP25.
    const n = e === "LED_BUILTIN" ? 25 : /^A[0-2]$/.test(e) ? 26 + Number(e[1]) : /^(p|D|GP)?\d+$/.test(e) ? Number(e.replace(/^\D+/, "")) : -1;
    return n >= 0 && n <= 28 ? `GP${n}` : undefined;
  }
  if (chip === "esp32" && !known.has(e)) {
    const a = /^A(\d{1,2})$/.exec(e), g = /^(?:GPIO_NUM_)?(\d{1,2})$/.exec(e);
    const n = a ? ESP32_A[Number(a[1])] : g ? Number(g[1]) : ({ TX: 1, RX: 3, SDA: 21, SCL: 22, DAC1: 25, DAC2: 26 } as Record<string, number>)[e];
    return n !== undefined && ESP32_GPIOS.includes(n) ? esp32Name(n) : undefined;
  }
  if (/^A[0-7]$/.test(e)) return e;
  if (e === "LED_BUILTIN") return "D13";
  if (/^\d+$/.test(e)) {
    const n = Number(e);
    if (analog && n <= 7) return `A${n}`;
    return n <= 13 ? `D${n}` : n <= 21 ? `A${n - 14}` : undefined;
  }
  const next = known.get(e);
  return next !== undefined && depth < 8 ? pinName(next, known, analog, chip, depth + 1) : undefined;
}

export function pinsInSource(sources: Record<string, string>, chip: Chip = "avr"): Map<string, { use: Use; at: { file: string; line: number } }> {
  // As much as a program for an Uno can be: 32 KB of code never came from more. The rest isn't looked through.
  let left = 256 * 1024;
  const code = Object.entries(sources).filter(([f, t]) => !/\.(md|txt)$/i.test(f) && (left -= t.length) >= 0).map(([f, t]) => [f, bare(t)] as const);
  const known = constants(code.map(([, t]) => t));
  const out = new Map<string, { use: Use; at: { file: string; line: number } }>();
  const add = (pin: string, use: Use, file: string, text: string, index: number) => {
    const old = out.get(pin);
    if (!old || STRENGTH.indexOf(use) > STRENGTH.indexOf(old.use)) out.set(pin, { use, at: { file, line: text.slice(0, index).split("\n").length } });
  };
  for (const [file, text] of code) {
    for (const m of text.matchAll(/\b(pinMode|digitalWrite|digitalRead|pulseIn|tone|analogWrite|analogReadMilliVolts|analogRead|ledcAttach)\s*\(([^;{}]*)/g)) {
      const u = CALLS[m[1]!]!(args(m[2]!));
      const pin = u && u.arg ? pinName(u.arg, known, m[1]!.startsWith("analogRead"), chip) : undefined;
      if (pin) add(pin, u!.use, file, text, m.index);
    }
    // Arduino's Servo library: `Servo arm;` … `arm.attach(9)`.
    for (const v of text.matchAll(/\bServo\s+(\w+)/g)) for (const m of text.matchAll(new RegExp(`\\b${v[1]}\\s*(?:\\[[^\\]]*\\]\\s*)?\\.\\s*attach\\s*\\(([^;{}]*)`, "g"))) {
      const pin = pinName(args(m[1]!)[0]!, known, false, chip);
      if (pin) add(pin, "output", file, text, m.index);
    }
    // A Pico's Serial is its USB plug; Serial1 has pins.
    const s = (chip === "pico" ? /\bSerial1\s*\.\s*begin\s*\(/ : /\bSerial\s*\.\s*begin\s*\(/).exec(text);
    if (s) for (const p of chip === "pico" ? ["GP0", "GP1"] : chip === "esp32" ? ["TX", "RX"] : ["D0", "D1"]) add(p, "serial", file, text, s.index);
  }
  return out;
}
/** A call's arguments up to its closing bracket. */
function args(text: string): string[] {
  const out = [""];
  let depth = 0;
  for (const c of text) {
    if (c === "(") depth++;
    else if (c === ")" && depth-- === 0) break;
    if (c === "," && depth === 0) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((x) => x.trim());
}

/** How long a program is run after a build to see which pins it uses (s). */
export const PROBE_S = 0.3;
/** The same for an ESP32, which first starts its boot stages and FreeRTOS. */
export const PROBE_ESP32_S = 1;

/** The rows, best known first: named in the source, seen in the run, wired but not used. */
/** `loaded`: there is no source, only what the first PROBE_S of a run showed. */
export function pinRows(named: ReturnType<typeof pinsInSource>, net: QuickNetlist | undefined, onNet: (net: string) => string[], ran?: { pin: string; uses: string[] }[], loaded = false): CodePin[] {
  const wired = new Map([...(net?.pins ?? []), ...(net?.analog ?? [])].filter((p) => p.net).map((p) => [p.name, p.net!]));
  const rows: CodePin[] = [];
  const row = (pin: string, use: Use, at: CodePin["at"], why?: string) => {
    const n = wired.get(pin);
    const parts = n ? onNet(n) : [];
    let w = why;
    const held = n === undefined ? undefined : net!.fixed[n];
    if (!w && net && !net.analog && /^A[67]$/.test(pin)) w = `This board has no ${pin}: an Arduino Nano has.`;
    if (!w && /^A[67]$/.test(pin) && use !== "analog-in") w = `${pin} is an analog input only: analogRead works on it, and nothing else does.`;
    const own = net?.camera && /^IO\d+$/.test(pin) ? Number(pin.slice(2)) : { VP: 36, VN: 39 }[net?.camera ? pin : ""], inside = own === undefined ? undefined : esp32camInside(own);
    if (!w && inside) w = `${pin} ${inside} on an ESP32-CAM, and isn't on its header.`;
    if (!w && net && !n && use !== "serial" && pin !== "GP25" && !(own !== undefined && own in ESP32CAM_LIGHTS && use !== "input")) w = `Nothing is wired to ${pin} in the schematic.`;
    if (!w && held !== undefined && (use === "output" || use === "pwm")) w = `The code drives ${pin}, and the schematic ties it to ${n}: that shorts the pin when they differ.`;
    const gpio = net?.chip === "esp32" ? net.pins.find((p) => p.name === pin)?.bit : undefined;
    if (!w && gpio !== undefined && gpio >= 34 && (use === "output" || use === "pwm")) w = `${pin} is an input only on an ESP32: it can't drive anything.`;
    if (!w && n && use === "analog-in" && !(gpio !== undefined ? ESP32_ANALOG.includes(gpio) : /^(A|GP2[678]$)/.test(pin))) w = `${pin} can't be read with analogRead.`;
    rows.push({ pin, use, ...(at ? { at } : {}), ...(n ? { net: n } : {}), parts, verdict: w ? "check" : "match", ...(w ? { why: w } : {}) });
  };
  for (const [pin, u] of named) {
    const did = ran?.find((r) => r.pin === pin)?.uses;
    const notDriven = ran && (u.use === "output" || u.use === "pwm") && !did?.includes("output");
    row(pin, u.use, u.at, notDriven && wired.has(pin) ? `The code names ${pin} as an output, but didn't drive it in the first moments of a run.` : undefined);
  }
  for (const r of ran ?? []) {
    if (named.has(r.pin)) continue;
    const use: Use = r.uses.includes("switching") ? "pwm" : r.uses.includes("output") ? "output" : r.uses.includes("analog-in") ? "analog-in" : "input";
    row(r.pin, use, undefined, wired.has(r.pin) || r.pin === "GP25" ? undefined : `The program uses ${r.pin} when it runs, and nothing is wired to it.`);
  }
  for (const [pin, n] of wired) if (!rows.some((r) => r.pin === pin)) {
    const parts = onNet(n);
    rows.push({ pin, use: "unknown", net: n, parts, verdict: "check", why: `The schematic wires ${pin} to ${parts.join(", ") || n}, and ${loaded ? `the program wasn't seen to use it in its first ${PROBE_S} s` : "the code doesn't use it"}.` });
  }
  const order = (p: string) => (p[0] === "A" ? 100 : 0) + Number(p.replace(/^\D+/, ""));
  return rows.sort((a, b) => order(a.pin) - order(b.pin));
}

// ---------- What the debugger half needs from a build ----------

/** Statement starts in the program's own files, and its global variables with the types its source declares. */
export function debugInfo(elf: ElfInfo, sources: Record<string, string>): Pick<LiveJob, "lines" | "vars" | "setup" | "delay"> {
  const fns = elf.symbols.filter((s) => s.kind === "function" && s.size > 0);
  const inside = (a: number) => fns.find((f) => a >= f.address && a < f.address + f.size);
  const own = (file: string) => {
    const f = file.replace(/\\/g, "/");
    const n = f.split("/").pop()!;
    // The core's files have their full path; the program's are relative to the folder it was built in.
    return n in sources && !/\/cores\/|\/variants\/|\/avr\/include\//.test(f) ? n : undefined;
  };
  const lines: LiveJob["lines"] = [];
  for (const l of elf.lines) {
    const file = own(l.file), fn = file && inside(l.address);
    if (!file || !fn) continue;
    lines.push({ address: l.address, file, line: l.line, fn: fn.name.replace(/^_Z(\d+)(\w+)$/, (_, n: string, r: string) => r.slice(0, Number(n))), fnAt: fn.address });
  }
  const setup = fns.find((f) => f.name === "setup");
  // The core's own delay(), not one the program wrote.
  const wait = fns.find((f) => f.name === "delay" && !lines.some((l) => l.fnAt === f.address));
  const at = setup && lines.filter((l) => l.fnAt === setup.address).map((l) => l.address).sort((a, b) => a - b)[0];
  const texts = Object.entries(sources).filter(([f]) => !/\.(md|txt)$/i.test(f)).map(([, t]) => bare(t)).join("\n");
  const vars: LiveVar[] = [];
  for (const s of elf.symbols) {
    if (s.kind !== "object" || !s.size) continue;
    // A static inside a function is `count.1234` in the file.
    const name = s.name.replace(/\.\d+$/, "").replace(/^_ZL\d+/, "");
    if (!/^[A-Za-z_]\w*$/.test(name)) continue;
    const d = new RegExp(`(?:^|[;{}\\n])\\s*((?:(?:static|volatile|const|unsigned|signed|long|short)\\s+)*[A-Za-z_]\\w*(?:\\s*\\*)?)\\s*(?:[A-Za-z_]\\w*\\s*(?:=[^,;]*)?,\\s*)*${name}\\s*(\\[[^\\]]*\\])?\\s*(?:=|;|,)`).exec(texts);
    if (!d) continue;
    const { type, bytes } = typeOf(d[1]!, s.size, !!d[2], elf.wide);
    vars.push({ name, address: s.address, type, bytes, count: d[2] ? Math.max(1, Math.floor(s.size / bytes)) : 1 });
  }
  const order = (v: LiveVar) => texts.search(new RegExp(`\\b${v.name}\\b`));
  return { lines, vars: vars.sort((a, b) => order(a) - order(b)).slice(0, 60), ...(at !== undefined ? { setup: at } : {}), ...(wait ? { delay: [wait.address, wait.address + wait.size] as [number, number] } : {}) };
}

/** What a declaration says, by avr-gcc's sizes, or with `wide` by those of a 32-bit chip (its double isn't shown: 8 bytes). A type it doesn't know is shown as its bytes. */
function typeOf(decl: string, size: number, array: boolean, wide: boolean): { type: string; bytes: number } {
  const t = decl.replace(/\b(static|volatile|const)\b/g, "").replace(/\s+/g, " ").trim();
  if (t.endsWith("*")) return { type: "pointer", bytes: wide ? 4 : 2 };
  if (wide) {
    if (/^(double|long double)$/.test(t)) return { type: "raw", bytes: array ? 1 : size };
    if (/^(int|signed|signed int)$/.test(t)) return { type: "signed", bytes: 4 };
    if (/^(unsigned|unsigned int|size_t)$/.test(t)) return { type: "unsigned", bytes: 4 };
  }
  if (/^(bool|boolean)$/.test(t)) return { type: "bool", bytes: 1 };
  if (t === "char") return { type: "char", bytes: 1 };
  if (/^(float|double|long double)$/.test(t)) return { type: "float", bytes: 4 };
  if (t === "byte" || /^(uint8_t|unsigned char)$/.test(t)) return { type: "unsigned", bytes: 1 };
  if (/^(int8_t|signed char)$/.test(t)) return { type: "signed", bytes: 1 };
  if (/^(int|short|short int|signed|signed int|int16_t)$/.test(t)) return { type: "signed", bytes: 2 };
  if (/^(unsigned|unsigned int|unsigned short|uint16_t|word|size_t)$/.test(t)) return { type: "unsigned", bytes: 2 };
  if (/^(long|long int|signed long|int32_t)$/.test(t)) return { type: "signed", bytes: 4 };
  if (/^(unsigned long|unsigned long int|uint32_t)$/.test(t)) return { type: "unsigned", bytes: 4 };
  return { type: "raw", bytes: array ? 1 : size };
}
