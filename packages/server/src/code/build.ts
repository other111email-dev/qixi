/**
 * Building a sketch (D0528) with the Arduino AVR core and avr-gcc already on the computer: what the Arduino IDE installed,
 * read only. Nothing is downloaded.
 *
 * The compiler reads files, so someone else's source could try to have it read more than the program (`#include
 * "/home/…"` shows a file's lines in the errors; `.incbin` in assembly copies one into the .hex). So:
 *  - fixed programs with fixed arguments, started directly, in a fence and under limits (tool-run.ts);
 *  - the sources are copied by plain name into a new temporary folder and built there, one build at a time;
 *  - each source is preprocessed once and only the text that came out is compiled, so what was checked is what is built.
 *    Every file the preprocessor opened (its -H and -MD) must be the program's, the core's or the compiler's; if not, the
 *    build stops with a message of Qixi's own, never one of the compiler's, which could quote the file;
 *  - what a later program obeys is checked in the very text it reads: pragmas in the preprocessed text, directives in the
 *    assembly. A check of the source alone is got round by a macro that glues the words together;
 *  - it is compiled to assembly text first, and directives that read files or write others piece by piece (.incbin,
 *    .include, macros, repeats) stop it before the assembler runs.
 *
 * Libraries (D0540): a header the program doesn't have is looked for in the person's Arduino folders (libraries.ts). That
 * library's source is copied beside the program's and goes the same way, checks and all: it is somebody else's code too.
 *
 * The flags are the core's platform.txt's for an Uno (as in fixtures/firmware/build.sh), except: the sketch itself is
 * compiled without -flto and without sibling calls, and with -g. Then every global stays in memory where the live run can
 * read it, and lines follow each other as written. The .hex is a few bytes bigger than the IDE's.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import type { CodeBuild, CodeProblem, CodeTarget } from "@zhinu/core";
import { isInside } from "@zhinu/kb-host";
import { copyLibrary, librariesFound, type Library, libraryLabel, libraryPlaces, libraryWith } from "./libraries.ts";
import { functionHeads } from "./source-text.ts";
import { esp32Kit } from "./build-esp32.ts";
import { picoKit } from "./build-pico.ts";
import { fenced, runTool, type Tools } from "./tool-run.ts";

const EXE = process.platform === "win32" ? ".exe" : "";
/** One program, and the whole build with the core the first time (3 s on the laptop this was written on). */
const STEP_MS = 60_000;
const BUILD_MS = 120_000;
/** The core alone, the first time: a Pico's has over 200 files. */
const CORE_MS = 300_000;
/** Most of what is read of the compiler's messages, of a source preprocessed (the example: 0.1 MB) and as assembly, and of all objects. */
const SAID_MAX = 256 * 1024;
const TEXT_MAX = 8 << 20;
const ASM_MAX = 4 << 20;
const OBJECTS_MAX = 64 << 20;

export interface Toolchain { core: string; coreVersion: string; bin: string; gcc: string; label: string; /** More that a build reads: the ESP32's ready-built libraries. */ sdk?: string }

/** What differs from one chip's compiler to another's; the steps and their checks are the same for all (D0538). */
export interface Kit {
  /** The compiler's name before `-gcc`, and what its folder is called in what is built. */
  prefix: string;
  /** What its programs need to be told by a variable. */
  env?: Record<string, string>;
  /** For every source: the chip, the board and the folders to look in. Then what C and C++ add. */
  common: string[];
  c: string[];
  cxx: string[];
  /** For assembly, and what the core's own sources add. */
  machine: string[];
  own: string[];
  ownC: string[];
  /** The core's sources by their names in the library that is made of them. */
  sources(): { from: string; name: string }[];
  /** Other files the link needs, made once beside the core: arguments of the C++ compiler, in that folder. */
  also: string[][];
  /** The link's arguments. `core`: the core's folder, with its core.a. */
  link(objects: string[], core: string): string[];
  /** More for the start of every unit, after the guard: nothing at all may be read before that. */
  after: string;
  /**
   * For a compiler whose own headers need __has_include (gcc 14's bits/c++config.h does, and Espressif's core): the
   * headers of the core that ask, read first, while the compiler still answers. After them the answer is always no, for
   * whatever file, so nothing can be learned by asking. Left out: the word is taken away altogether (GUARD_TEXT).
   */
  asksFirst?: string;
  /** Longest a build may take, the core's own not counted. Left out: BUILD_MS. */
  buildMs?: number;
  /** Said with every build, e.g. that this version of the core was never tried. */
  note?: string;
  /** Whether a .hex is made of the .elf; a Pico runs the .elf. */
  hex: boolean;
  /** What the board runs, made of the .elf, where that is another file (`build/<program>.bin`). */
  image?(elf: Buffer): Buffer;
  /** What a library says it is for when it is for this board. */
  architecture: string;
  chip: string;
}

export const newest = (dir: string): string | undefined => {
  try {
    return readdirSync(dir).filter((n) => /^\d/.test(n)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).pop();
  } catch {
    return undefined;
  }
};

/** arduino-cli is the person's own program and gets their environment; it is only asked where its folder is. */
export const askCli = (cli: string) => new Promise<string>((done) => void execFile(cli, ["config", "get", "directories.data"], { timeout: 10_000, windowsHide: true }, (_, out) => done(out)));

/** The Arduino data folder that has the AVR core: $ARDUINO_PACKAGES, the IDE's usual places, else where arduino-cli says. */
export async function findToolchain(env: NodeJS.ProcessEnv = process.env): Promise<Toolchain | string> {
  const home = homedir();
  const places = env["ARDUINO_PACKAGES"]
    ? [env["ARDUINO_PACKAGES"]]
    : [env["ARDUINO_DIRECTORIES_DATA"], join(home, ".arduino15"), join(home, "Library", "Arduino15"), env["LOCALAPPDATA"] && join(env["LOCALAPPDATA"], "Arduino15"), join(home, "snap", "arduino", "current", ".arduino15")].filter((x): x is string => !!x).map((d) => join(d, "packages", "arduino"));
  const at = (pk: string): Toolchain | undefined => {
    const v = newest(join(pk, "hardware", "avr")), g = newest(join(pk, "tools", "avr-gcc"));
    if (!v || !g) return undefined;
    const core = join(pk, "hardware", "avr", v), gcc = join(pk, "tools", "avr-gcc", g);
    if (!existsSync(join(core, "cores", "arduino", "Arduino.h")) || !existsSync(join(gcc, "bin", `avr-gcc${EXE}`))) return undefined;
    return { core, coreVersion: v, bin: join(gcc, "bin"), gcc, label: `Arduino AVR core ${v}, avr-gcc ${g.split("-")[0]}` };
  };
  for (const p of places) {
    const t = at(p);
    if (t) return t;
  }
  if (!env["ARDUINO_PACKAGES"]) {
    const cli = (env["PATH"] ?? "").split(delimiter).filter(Boolean).map((d) => join(d, `arduino-cli${EXE}`)).find((f) => existsSync(f));
    if (cli) {
      const dir = (await askCli(cli)).trim();
      const t = dir && !dir.includes("\n") ? at(join(dir, "packages", "arduino")) : undefined;
      if (t) return t;
      return 'arduino-cli is here but has no AVR core yet. In a terminal: "arduino-cli core install arduino:avr"';
    }
  }
  return "The Arduino AVR core isn't on this computer. Install the Arduino IDE and open it once (Boards Manager: Arduino AVR Boards); Qixi then uses its compiler";
}

// ---------- The sketch as C++ ----------

/**
 * An .ino as C++, as the Arduino builder does it: Arduino.h first, and a declaration of each function before the first
 * one, so a sketch may use a function written further down. Line numbers stay the file's own (#line).
 */
export function sketchToCpp(name: string, src: string): string {
  const defs = functionHeads(src);
  const file = JSON.stringify(name);
  if (!defs.length) return `#include <Arduino.h>\n#line 1 ${file}\n${src}\n`;
  const at = defs[0]!.at, line = src.slice(0, at).split("\n").length;
  return `#include <Arduino.h>\n#line 1 ${file}\n${src.slice(0, at)}\n#line ${line} ${file}\n${defs.map((d) => d.line).join(" ")}\n#line ${line} ${file}\n${src.slice(at)}\n`;
}

// ---------- Refusals ----------

/** Assembly directives that read a file, or that could write another directive piece by piece. After any character: gas needs no space. */
const ASM_REFUSED = /\.(incbin|include|macro|irpc?|irepc?|rept?|altmacro)(?!\w)/i;
/** A line of data as the compiler writes it: one string and nothing else. */
const ASM_DATA = /^\t\.(?:string|ascii|asciz)\t"(?:\\.|[^"\\])*"$/;
/** The compiler's own remarks. */
const ASM_REMARK = /^\s*\/\* [#\w :=]+ \*\/$/;

/**
 * Why this assembly isn't assembled. It takes no part in gas's own parsing: anything that could make the two read a line
 * differently (a comment, an escape or a quote where the compiler writes none) is refused.
 */
export function asmRefusal(asm: string): string | undefined {
  for (const l of asm.split("\n")) {
    if (ASM_DATA.test(l) || ASM_REMARK.test(l)) continue;
    const m = ASM_REFUSED.exec(l);
    if (m) return `the code has the assembler directive .${m[1]}, which a build here doesn't run`;
    if (/\.gnu\b/i.test(l)) return "the code has an assembler section of the linker's own (.gnu…), which a build here doesn't take";
    // In a remark after ";" the compiler quotes the source's name; anything the program writes there is held to the same.
    if (/\\|\/\*|\*\/|'"/.test(l) || (l.split('"').length - 1) % 2) return "the code has assembly with an escape, a comment or an open quote, which a build here doesn't take";
  }
  return undefined;
}

/**
 * First into every unit: names that ask about files or load a precompiled header can't be used, however a macro puts them
 * together. gcc says so with an error, which `asksIn` finds. __has_include itself is undefined, so that a library that
 * asks whether the compiler has it (`#ifdef __has_include`) goes the way it has for one that hasn't; used, it is an error
 * like any unknown name, whether the file is there or not. Should a compiler keep it all the same, it is poisoned too.
 */
const GUARD = ".guard.h";
const GUARD_TEXT = `${["__has_include", "__has_include_next", "__has_embed"].map((n) => `#undef ${n}\n#ifdef ${n}\n#pragma GCC poison ${n}\n#endif\n`).join("")}#pragma GCC poison __has_include__ __has_include_next__ pch_preprocess\n`;
/** Read last of what `Kit.asksFirst` names: what the compiler opened before it had to be the core's. */
const GUARD_END = ".guard-end.h";
/**
 * The same for a kit with `asksFirst`. The words stay known, since the core uses them everywhere, but as macros that say no
 * and look at nothing. gcc forgets its own at the #undef, and nothing a program can write brings them back: a push_macro
 * from here on keeps ours.
 */
const NO_ANSWER = `${["__has_include", "__has_include_next", "__has_embed"].map((n) => `#undef ${n}\n#define ${n}(...) 0\n`).join("")}#pragma GCC poison __has_include__ __has_include_next__ pch_preprocess\n`;
/** For the core's own libraries, which nobody's program is part of: they may ask. */
const CORE_GUARD = ".guard-core.h", CORE_GUARD_TEXT = "#pragma GCC poison pch_preprocess\n";
/**
 * Whether a program's own text asks for a file with __has_include or __has_embed, or puts one in with #embed. Only so that
 * its writer is told: put together by a macro it isn't found here, and is answered with no. Open ends match to the end of the
 * text, so no text makes this slow.
 */
export const asksInSource = (text: string): boolean => {
  const code = text.replace(/\\[ \t]*\r?\n/g, "").replace(/\/\*[^]*?(?:\*\/|$)|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"?/g, (m) => (m[0] === '"' ? '""' : " "));
  return /\b__has_(include|include_next|embed)\b/.test(code) || /^[ \t]*(#|%:)[ \t]*embed\b/m.test(code);
};
/** One sentence whether the file is there or not, so it tells nothing about files outside. */
const ASKS = "reads or asks about a file in a way a build here doesn't: only the program's own files, the Arduino core and libraries can be included, and not looked for with __has_include, #pragma GCC dependency or pch_preprocess";
/**
 * Whether the preprocessor was asked about a file. `#pragma GCC dependency` leaves no trace in the text, only this
 * warning when the file is newer than the source: the sources are given a date in 1970, so it always is.
 */
export const asksIn = (err: string): boolean => /attempt to use poisoned "|current file is older than |cannot find source file /.test(err);
/**
 * The same in the text that is compiled: the compiler obeys these there. Plain searches of each line, no pattern with two
 * open ends: one line of `pragma pragma …` took such a pattern seconds, with the whole server waiting (third look, R1).
 */
export const textRefusal = (text: string): string | undefined => {
  for (const line of text.replace(/\\[ \t]*\r?\n/g, "").split("\n")) {
    if (!line.includes("#") || !(line.includes("\r") || line.trimStart().startsWith("#"))) continue;
    if (line.includes("pch_p") || (line.includes("pragma") && line.includes("dependency"))) return ASKS;
  }
  return undefined;
};

/** A path that isn't simply below the folders the compiler looks in. */
const leaves = (path: string) => /^[/\\~]|^[A-Za-z]:|(^|[/\\])\.\.([/\\]|$)/.test(path);

/** The files gcc's -H says it opened, one a line, and the rest of what it said. */
export function openedIn(err: string): { files: string[]; rest: string } {
  const files: string[] = [], rest: string[] = [];
  for (const l of err.split("\n")) {
    const m = /^\.+[!x]? (.+)$/.exec(l);
    if (m) files.push(m[1]!);
    else rest.push(l);
  }
  return { files, rest: rest.join("\n") };
}

/** asmRefusal over a long text, giving way to the server's other work: it looks at each line by itself. */
async function refusedIn(asm: string): Promise<string | undefined> {
  for (let at = 0; at < asm.length; ) {
    const e = asm.indexOf("\n", at + 200_000), to = e < 0 ? asm.length : e + 1;
    const no = asmRefusal(asm.slice(at, to));
    if (no) return no;
    at = to;
    await new Promise((r) => setImmediate(r));
  }
  return undefined;
}

/** The files a `-M` rule names. */
export function depsOf(rule: string): string[] {
  const body = rule.replace(/\\\r?\n/g, " ").replace(/^.*?:(?=\s)/s, "");
  return [...body.matchAll(/(?:\\.|[^\s\\])+/g)].map((m) => m[0].replace(/\\([ #])/g, "$1").replace(/\$\$/g, "$"));
}

/**
 * gcc's messages as problems with file and line. `own`: the program's file a path is, `ours`: one of the toolchain's. Of a
 * message about any other file only that there was one is said.
 */
export function readProblems(err: string, own: (path: string) => string | undefined, ours: (path: string) => boolean = () => false, chip = "ATmega328P"): CodeProblem[] {
  const out: CodeProblem[] = [];
  // A program can have gcc say anything, at any length (#pragma GCC error): long lines and very long answers aren't read.
  for (const l of err.slice(0, SAID_MAX).split("\n")) {
    if (l.length > 2000) continue;
    const m = /^(.*?):(\d+)(?::\d+)?: (?:fatal )?(error|warning): (.*)$/.exec(l);
    if (m) {
      const file = own(m[1]!);
      if (file) out.push({ file, line: Number(m[2]), text: m[4]!, severity: m[3] as "error" | "warning" });
      else if (m[3] === "error") out.push({ text: ours(m[1]!) ? `${m[4]} (in ${basename(m[1]!.replace(/\\/g, "/"))})` : "There is an error in a file that isn't the program's", severity: "error" });
      continue;
    }
    const u = /undefined reference to [`']([^`']{1,500})'/.exec(l);
    if (u) out.push({ text: u[1] === "setup" || u[1] === "loop" ? `The sketch has no ${u[1]}() function` : `${u[1]} is used but written nowhere`, severity: "error" });
    else if (/region .* overflowed|will not fit in region|cannot move location counter backwards/.test(l)) out.push({ text: `The program is too big for the ${chip}'s memory`, severity: "error" });
  }
  const seen = new Set<string>();
  return out.filter((p) => {
    const k = `${p.file}:${p.line}:${p.text}`;
    return !seen.has(k) && !!seen.add(k);
  }).slice(0, 100);
}

// ---------- Building ----------

const MCU = "-mmcu=atmega328p";
/** What platform.txt and boards.txt give each board: its name for the core, and its pins' variant (the Nano's has A6 and A7). */
export type ArduinoTarget = Exclude<CodeTarget, "pico" | "esp32" | "esp32cam">;
const BOARD: Record<ArduinoTarget, { define: string; variant: string }> = { uno: { define: "AVR_UNO", variant: "standard" }, nano: { define: "AVR_NANO", variant: "eightanaloginputs" } };
const CXX = ["-std=gnu++11", "-fpermissive", "-fno-exceptions", "-fno-threadsafe-statics", "-Wno-error=narrowing"];
const avrKit = (t: Toolchain, target: ArduinoTarget): Kit => {
  const src = join(t.core, "cores", "arduino");
  return {
    prefix: "avr",
    common: ["-Os", "-ffunction-sections", "-fdata-sections", MCU, "-DF_CPU=16000000L", "-DARDUINO=10819", `-DARDUINO_${BOARD[target].define}`, "-DARDUINO_ARCH_AVR", `-I${src}`, `-I${join(t.core, "variants", BOARD[target].variant)}`],
    c: ["-std=gnu11"], cxx: CXX, machine: [MCU], own: ["-flto"], ownC: ["-fno-fat-lto-objects"],
    sources: () => readdirSync(src).filter((n) => /\.(c|cpp|S)$/.test(n)).map((n) => ({ from: join(src, n), name: n })),
    also: [],
    link: (objects, core) => ["-Os", "-w", "-flto", "-fuse-linker-plugin", "-Wl,--gc-sections", MCU, "-o", "out.elf", ...objects, join(core, "core.a"), "-lm"],
    after: "", hex: true, architecture: "avr", chip: "ATmega328P",
  };
};

/** asmRefusal's way for textRefusal: piece by piece, never between a line and the one that goes on with it. */
async function textRefusedIn(text: string): Promise<string | undefined> {
  for (let at = 0; at < text.length; ) {
    let e = text.indexOf("\n", at + 50_000);
    while (e >= 0 && text.slice(text.lastIndexOf("\n", e - 1) + 1, e).trimEnd().endsWith("\\")) e = text.indexOf("\n", e + 1);
    const to = e < 0 ? text.length : e + 1, no = textRefusal(text.slice(at, to));
    if (no) return no;
    at = to;
    await new Promise((r) => setImmediate(r));
  }
  return undefined;
}

/** The core as a library, built once for as long as this server runs: its folder. */
const cores = new Map<string, Promise<string>>();
let coreHome: string | undefined;
/** Where what is built of the core is kept, gone when this server ends. */
function keptHome(): string {
  if (!coreHome) {
    const made = (coreHome = mkdtempSync(join(realpathSync(tmpdir()), "zhinu-code-core-")));
    process.on("exit", () => rmSync(made, { recursive: true, force: true }));
  }
  return coreHome;
}
/**
 * The objects of the core's own libraries (`free` in buildOne: nothing of anybody else's is in them), by a hash of the
 * checked text they are made of and how. Wi-Fi's are minutes of work, and the same in every program.
 */
const keptObjects = new Map<string, string>();
async function coreLibrary(t: Toolchain, target: CodeTarget, kit: Kit): Promise<string> {
  const key = `${target} ${t.core}`;
  let p = cores.get(key);
  if (p) {
    const f = await p.catch(() => undefined);
    if (f && existsSync(join(f, "core.a"))) return f;
  }
  p = (async () => {
    const dir = mkdtempSync(join(keptHome(), "c-"));
    const box: Tools = { cwd: dir, reads: [t.core, t.gcc, ...(t.sdk ? [t.sdk] : [])], deadline: performance.now() + CORE_MS, stepMs: STEP_MS, ...(kit.env ? { env: kit.env } : {}) };
    const jobs = kit.sources();
    const objects = jobs.map((j) => `${j.name}.o`);
    const next = async (): Promise<void> => {
      for (let j = jobs.pop(); j; j = jobs.pop()) {
        const c = /\.c$/.test(j.name), s = /\.S$/.test(j.name);
        const r = await runTool(join(t.bin, `${kit.prefix}-${c || s ? "gcc" : "g++"}${EXE}`), ["-c", ...(s ? ["-x", "assembler-with-cpp"] : ["-w", ...kit.own]), ...kit.common, ...(c ? [...kit.c, ...kit.ownC] : s ? [] : kit.cxx), j.from, "-o", join(dir, `${j.name}.o`)], box);
        if (r.code) throw new Error(`The Arduino core didn't build (${j.name}): ${r.err.slice(0, 300)}`);
      }
    };
    await Promise.all([next(), next()]);
    const r = await runTool(join(t.bin, `${kit.prefix}-gcc-ar${EXE}`), ["rcs", "core.a", ...objects.sort()], box);
    if (r.code) throw new Error(`The Arduino core didn't build: ${r.err.slice(0, 300)}`);
    for (const o of objects) rmSync(join(dir, o), { force: true });
    for (const args of kit.also) {
      const m = await runTool(join(t.bin, `${kit.prefix}-g++${EXE}`), args, box);
      if (m.code) throw new Error(`The Arduino core didn't build: ${m.err.slice(0, 300)}`);
    }
    return dir;
  })();
  cores.set(key, p);
  return p;
}

/**
 * A build goes with its cell to other people, and shouldn't name this person's folders. The debug information doesn't
 * (-fdebug-prefix-map), but `__FILE__` in a header of the core and the linker's own files are text in the program itself:
 * there the folder is written over with one of the same length, "arduino////…", which is as good a path.
 */
/** On Windows a path may come back in other letter case (`anyCase`). */
export function unnamed(elf: Buffer, folder: string, anyCase = process.platform === "win32"): Buffer {
  // Byte for byte as characters, so places in one are places in the other.
  const plain = (b: Buffer) => (anyCase ? b.toString("latin1").toLowerCase() : b.toString("latin1")), text = plain(elf);
  for (const f of new Set([folder, folder.replaceAll("\\", "/")])) {
    const was = Buffer.from(f), now = Buffer.from("arduino".slice(0, was.length).padEnd(was.length, "/"));
    for (let i = text.indexOf(plain(was)); i >= 0; i = text.indexOf(plain(was), i + was.length)) now.copy(elf, i);
  }
  return elf;
}

export interface Built { build: CodeBuild; hex?: string; elf?: Buffer; image?: Buffer }
/** For the tests: `fence: false` leaves only the checks behind it, `stepMs` a shorter time for each program. */
export interface BuildOptions { fence?: boolean; stepMs?: number; /** The board it is for; an Uno when nothing is said. */ target?: CodeTarget; /** Where to look for libraries, instead of this computer's places. */ libraries?: string[] }

let building: Promise<unknown> = Promise.resolve();
let waiting = 0;
/** Build a program's sources, after any build already going. A refusal or an error in the code is a build with problems, not an exception. */
export async function buildProgram(t: Toolchain, name: string, main: string, sources: Record<string, string>, sourceHash: string, o: BuildOptions = {}): Promise<Built> {
  if (waiting >= 10) throw new Error("Many programs are being built already: try again in a moment");
  waiting++;
  const mine = building.then(() => buildOne(t, name, main, sources, sourceHash, o)).finally(() => waiting--);
  building = mine.catch(() => undefined);
  return mine;
}

/** The most libraries one program brings in, directly and through each other. */
const LIBRARIES_MAX = 40;
/** The header a program or a library asks for that isn't there. */
const MISSING = /^(.*?):\d+:\d+: fatal error: ([^:\n]{1,200}): No such file or directory$/m;

async function buildOne(t: Toolchain, name: string, main: string, sources: Record<string, string>, sourceHash: string, o: BuildOptions): Promise<Built> {
  // realpath: the temporary folder may be a link (macOS), and the compiler's messages name files inside it.
  const target = o.target ?? "uno", kit = target === "pico" ? picoKit(t) : target === "esp32" || target === "esp32cam" ? esp32Kit(t, target === "esp32cam") : avrKit(t, target);
  const work = mkdtempSync(join(realpathSync(tmpdir()), "zhinu-code-"));
  /** The libraries it uses, each copied to `libs/<n>-<folder's name>`. */
  const used: { library: Library; at: string; assembly: boolean; /** It came with the core. */ core: boolean }[] = [];
  const at = new Date().toISOString(), unfenced = o.fence === false || !fenced() ? ", without a fence round it (bubblewrap, on Linux)" : "";
  const base = () => ({ at, sourceHash, tool: `${[t.label, ...used.map((x) => libraryLabel(x.library))].join(", ")}${unfenced}` });
  const failed = (problems: CodeProblem[]): Built => ({ build: { ok: false, ...base(), problems } });
  const refuse = (text: string, file?: string) => failed([{ ...(file ? { file } : {}), text, severity: "error" }]);
  try {
    const src = join(work, "src"), libs = join(work, "libs");
    mkdirSync(src);
    mkdirSync(libs);
    /** What is compiled: the program's files, then those of each library as it turns out to be needed. `path` is from `src`. */
    const units: { path: string; library?: Library }[] = [];
    for (const [f, text] of Object.entries(sources)) {
      if (/\.(md|txt)$/i.test(f)) continue;
      if (/\.ino$/i.test(f)) {
        if (f !== main) return refuse(`Only one .ino is built, the main one (${main}): put the rest in .cpp and .h files`, f);
        writeFileSync(join(src, `${f}.cpp`), sketchToCpp(f, text));
        units.push({ path: `${f}.cpp` });
      } else {
        writeFileSync(join(src, f), text);
        if (/\.(c|cc|cpp)$/i.test(f)) units.push({ path: f });
      }
    }
    if (!units.length) return refuse("There is nothing to compile");
    /** Headers of the core's own libraries that ask for files: read with `asksFirst`. */
    const askers: string[] = [];
    const writeGuards = () => {
      const texts: Record<string, string> = kit.asksFirst === undefined ? { [GUARD]: `${GUARD_TEXT}${kit.after}` } : {
        [GUARD]: `${kit.asksFirst}${askers.length ? `#ifdef __cplusplus\n${askers.map((h) => `#include <${h}>\n`).join("")}#endif\n` : ""}#include "${GUARD_END}"\n${NO_ANSWER}${kit.after}`, [GUARD_END]: "", [CORE_GUARD]: CORE_GUARD_TEXT,
      };
      for (const [f, text] of Object.entries(texts)) (writeFileSync(join(src, f), text), utimesSync(join(src, f), 1, 1));
    };
    writeGuards();
    for (const f of readdirSync(src)) utimesSync(join(src, f), 1, 1);
    if (kit.asksFirst !== undefined) for (const [f, text] of Object.entries(sources)) if (!/\.(md|txt)$/i.test(f) && asksInSource(text)) return refuse(`${f} ${ASKS}`, f);

    /** The compiler names the same few hundred headers for every source: each is looked up once. */
    const places = new Map<string, string>();
    const real = (f: string) => {
      const p = resolve(src, f), was = places.get(p);
      if (was !== undefined) return was;
      let is = p; // judged by its name
      try {
        is = realpathSync(p);
        places.set(p, is);
      } catch { /* not there, or not yet */ }
      return is;
    };
    /** `test` for every file, giving way to the server's other work. */
    const every = async (files: Iterable<string>, test: (f: string) => boolean): Promise<boolean> => {
      let until = performance.now() + 8;
      for (const f of files) {
        if (!test(f)) return false;
        if (performance.now() < until) continue;
        await new Promise((r) => setImmediate(r));
        until = performance.now() + 8;
      }
      return true;
    };
    const toolchain = [realpathSync(t.core), realpathSync(t.gcc), ...(t.sdk ? [realpathSync(t.sdk)] : []), libs];
    /** A yes about a file that is there stays one while a build runs: asked once a file. */
    const once = (test: (f: string) => boolean) => {
      const yes = new Set<string>();
      return (f: string) => {
        if (yes.has(f)) return true;
        const is = test(f);
        if (is && places.has(resolve(src, f))) yes.add(f);
        return is;
      };
    };
    const ours = once((f) => toolchain.some((a) => isInside(real(f), a)));
    /** The program's file a path is: right in the build's folder and by its own name, not any file called the same. */
    const own = (f: string) => {
      const p = resolve(src, f);
      return dirname(p) === src && Object.hasOwn(sources, basename(p)) ? basename(p) : undefined;
    };
    const known = (f: string) => ours(f) || isInside(real(f), src);
    const coreDir = realpathSync(t.core), ofCore = (l: Library) => kit.asksFirst !== undefined && isInside(realpathSync(l.dir), coreDir);
    /** The toolchain's, or of a library that came with the core: read while the compiler still answers for files. */
    const trusted = once((f) => {
      const p = real(f);
      return toolchain.some((a) => a !== libs && isInside(p, a)) || used.some((x) => x.core && isInside(p, resolve(src, x.at)));
    });

    /**
     * What is read while the compiler still answers for files: the guard's headers by themselves, before any program (`-H`
     * doesn't name files that come by `-include`). A header that is missing yet (of a library still to be brought in) is
     * passed over (`-MG`), so every file that is read is named here. Undefined: they can't be read.
     */
    const isOne = (f: string, ...of: string[]) => of.some((x) => resolve(src, f) === join(src, x));
    const readBefore = new Map<string, string[] | undefined>();
    const readFirst = async (gcc: string, c: boolean, flags: string[]): Promise<string[] | undefined> => {
      const key = `${c} ${askers.length} ${used.length}`;
      if (!readBefore.has(key)) {
        const at = c ? ".first.c" : ".first.cpp", deps = ".first.d";
        writeFileSync(join(src, at), "");
        const e = await runTool(gcc, ["-M", "-MG", "-MF", deps, "-w", "-include", GUARD, ...flags, at], box);
        const names = !e.code && !e.stopped && existsSync(join(src, deps)) ? depsOf(readFileSync(join(src, deps), "utf8")).filter((f) => !isOne(f, at, GUARD, GUARD_END) && existsSync(resolve(src, f))) : undefined;
        for (const f of [at, deps]) rmSync(join(src, f), { force: true });
        readBefore.set(key, names);
      }
      return readBefore.get(key);
    };

    let installed: Library[] | undefined;
    /** Brings in the library that has a header; else says why there is none. `by`: the library that asks for it. */
    const bring = async (header: string, by: Library | undefined): Promise<string | undefined> => {
      installed ??= await librariesFound(o.libraries ?? libraryPlaces(t));
      const { library, other } = libraryWith(installed, header, kit.architecture);
      await new Promise((r) => setImmediate(r));
      if (library && !used.some((x) => x.library.dir === library.dir)) {
        if (used.length >= LIBRARIES_MAX) return `The program needs more than ${LIBRARIES_MAX} libraries: it isn't built`;
        const to = `${used.length}-${basename(library.dir).replace(/[^\w.-]/g, "_")}`;
        let got: ReturnType<typeof copyLibrary>;
        try {
          got = copyLibrary(library, join(libs, to));
        } catch (e) {
          // The system's own words name folders.
          return e instanceof Error && !("code" in e) ? e.message : `${library.name} couldn't be read from the Arduino folder`;
        }
        const core = ofCore(library);
        used.push({ library, at: `../libs/${to}`, assembly: got.assembly, core });
        if (core && /\b__has_include\b/.test(readFileSync(join(libs, to, header), "latin1"))) (askers.push(header), writeGuards());
        units.push(...got.units.map((u) => ({ path: `../libs/${to}/${u}`, library })));
        return undefined;
      }
      if (other) return `${header} is from the library ${other.name}, which says it is for ${other.architectures.join(", ")}: not for this board`;
      const wants = by && ` ${by.name} asks for it${by.depends.length ? ` (it says it needs ${by.depends.join(", ")})` : ""}.`;
      return `${header} isn't on this computer: not in the program's folder, the Arduino core or a library in the Arduino folders.${wants || ""} The Code window can look it up and add it, as can the Arduino IDE (Tools, Manage Libraries…). Then build again`;
    };

    // The .elf goes with the cell to other people: no folder of this computer in it.
    const nameless = [`-fdebug-prefix-map=${src}=.`, `-fdebug-prefix-map=${t.core}=arduino`, `-fdebug-prefix-map=${t.gcc}=${kit.prefix}-gcc`, `-fdebug-prefix-map=${toolchain[1]}=${kit.prefix}-gcc`];
    const box: Tools = { cwd: src, reads: [t.core, t.gcc, ...(t.sdk ? [t.sdk] : []), libs], deadline: performance.now() + (kit.buildMs ?? BUILD_MS), stepMs: o.stepMs ?? STEP_MS, ...(kit.env ? { env: kit.env } : {}), ...(o.fence === undefined ? {} : { fence: o.fence }) };
    const problems: CodeProblem[] = kit.note ? [{ text: kit.note, severity: "warning" }] : [];
    const objects: string[] = [];
    let size = 0;
    /** What one source leaves on the way to its object: gone before the next, also when it didn't compile, so a program of many files doesn't fill the disk (N5). */
    let left: string[] = [];
    const clear = () => { for (const f of left.splice(0)) rmSync(join(src, f), { force: true }); };
    for (let i = 0; i < units.length; i++) {
      clear();
      const { path: u, library } = units[i]!;
      // A program that doesn't compile isn't kept waiting for its libraries.
      if (library && problems.some((p) => p.severity === "error")) break;
      const c = /\.c$/i.test(u);
      const gcc = join(t.bin, `${kit.prefix}-${c ? "gcc" : "g++"}${EXE}`);
      const flags = () => [...(library ? [] : ["-g", ...nameless]), "-Wall", "-fno-optimize-sibling-calls", "-fno-diagnostics-show-caret", ...kit.common, ...used.map((x) => `-I${x.at}`), ...(c ? kit.c : kit.cxx)];
      // A library's are called by number: two may have a file of the same name.
      const out = library ? `.lib${i}` : u, text = `${out}.${c ? "i" : "ii"}`, deps = `${out}.d`;
      left = [text, deps, `${out}.s`];
      const name = library ? `${library.name}'s ${basename(u)}` : (own(u.replace(/\.cpp$/, "")) ?? u), file = library ? undefined : name;
      const outside = () => refuse(`${name} ${ASKS}`, file);
      /** A problem in a library, said of it: its files aren't the person's to open here. */
      const said = (all: CodeProblem[]) => (library ? all.filter((p) => p.severity === "error").map((p) => ({ text: `The library ${library.name} doesn't build for this board: ${p.text}`, severity: p.severity })) : all);
      let ready = false, free = !!library && ofCore(library);
      while (!ready) {
        const e = await runTool(gcc, ["-E", "-H", "-MD", "-MF", deps, "-Wsystem-headers", "-include", free ? CORE_GUARD : GUARD, ...flags(), u, "-o", text], box);
        const { files, rest } = openedIn(e.err);
        // First of all: which files did it open? If one isn't allowed, nothing the compiler said is shown.
        const all = new Set([...files, ...(existsSync(join(src, deps)) ? depsOf(readFileSync(join(src, deps), "utf8")) : [])]);
        if (kit.asksFirst !== undefined) {
          // What was read while the compiler answered for files must be the core's, or its answer could be somebody's question. Before
          // anything else, so that what is said doesn't depend on the answer either.
          const first = free ? [...all].filter((f) => !isOne(f, CORE_GUARD)) : await readFirst(gcc, c, flags());
          // Not readable: with a library of somebody else's it may be that one's doing (`#error` if a file is there), so nothing else is said than of its file.
          if (!first && !used.some((x) => !x.core)) return refuse("The core's own headers can't be read: it isn't built");
          if (!first || !(await every(first, trusted))) {
            if (!free) return refuse("A library has a file with the name of one of the core's: it isn't built");
            free = false; // a library of somebody else's in one of the core's: under the same rule as the program
            continue;
          }
        }
        if (!(await every(all, known))) return outside();
        if (asksIn(rest)) {
          // Asked in a library's header that a program includes: that isn't the program's doing.
          const by = library ?? used.find((x) => rest.split("\n").some((l) => l.startsWith(`${x.at}/`) && asksIn(l)))?.library;
          return by ? refuse(`The library ${by.name} ${ASKS}`) : outside();
        }
        if (rest.length > SAID_MAX) return refuse(`The compiler has too much to say about ${name}: it isn't built`, file);
        if (e.stopped) return failed([{ text: rest.trim().split("\n").pop()!, severity: "error" }]);
        if (!e.code) {
          problems.push(...said(readProblems(rest, own, ours)));
          ready = true;
          break;
        }
        // Whether a file outside exists isn't said either.
        if ([...rest.matchAll(/: ([^:\n]+): (?:No such file|Permission denied|Not a directory|Is a directory)/g)].some((m) => leaves(m[1]!))) return outside();
        const missing = MISSING.exec(rest);
        const why = missing && await bring(missing[2]!, library ?? used.find((x) => missing[1]!.startsWith(`${x.at}/`))?.library);
        if (missing && !why) continue; // with that library, once more
        const p = readProblems(rest, own, ours);
        if (why) {
          const where = p.find((x) => x.file && x.text.includes("No such file"));
          problems.push(...p.filter((x) => !x.text.includes("No such file")), { ...(where?.file ? { file: where.file, line: where.line! } : {}), text: why, severity: "error" });
        } else problems.push(...said(p.length ? p : [{ text: "The compiler failed on this program", severity: "error" }]));
        break;
      }
      if (!ready) continue;
      // From here on only this text counts: what the next program obeys is checked in what it reads.
      if (statSync(join(src, text)).size > TEXT_MAX) return refuse(`${name} is too much code for a build here`, file);
      const checked = readFileSync(join(src, text));
      if (await textRefusedIn(checked.toString("latin1"))) return outside();
      let key: string | undefined;
      if (free) {
        const hash = createHash("sha256").update([t.core, t.label, c, ...kit.common, ...(c ? kit.c : kit.cxx), ...kit.machine, ""].join("\0"));
        for (let i = 0; i < checked.length; i += 500_000) {
          hash.update(checked.subarray(i, i + 500_000));
          await new Promise((r) => setImmediate(r));
        }
        key = hash.digest("hex");
      }
      const kept = key && keptObjects.get(key);
      if (kept && existsSync(kept)) {
        copyFileSync(kept, join(src, `${out}.o`));
        objects.push(`${out}.o`);
        if ((size += statSync(kept).size) > OBJECTS_MAX) return refuse("The program is far too big for this board");
        continue;
      }
      const s = await runTool(gcc, ["-S", "-x", c ? "cpp-output" : "c++-cpp-output", "-fpreprocessed", ...flags(), ...(library ? ["-w"] : []), text, "-o", `${out}.s`], box);
      problems.push(...said(readProblems(s.err, own, ours)));
      if (s.code) {
        if (!problems.some((p) => p.severity === "error")) problems.push({ text: s.stopped ? s.err.trim().split("\n").pop()! : `The compiler failed on ${library ? name : "this program"} (it may need more memory or time than a build here has)`, severity: "error" });
        if (s.stopped) return failed(problems);
        continue;
      }
      if (statSync(join(src, `${out}.s`)).size > ASM_MAX) return refuse(`${name} is too much code for a build here`, file);
      const no = await refusedIn(readFileSync(join(src, `${out}.s`), "latin1"));
      if (no) return refuse(library ? `${name}: ${no}` : no, file);
      const a = await runTool(join(t.bin, `${kit.prefix}-gcc${EXE}`), ["-c", ...kit.machine, "-x", "assembler", `${out}.s`, "-o", `${out}.o`], box);
      if (a.code) problems.push({ text: a.stopped ? a.err.trim().split("\n").pop()! : `The assembler refused ${library ? name : "the code"}: ${/Error: (.{0,200})/.exec(a.err)?.[1] ?? "it gave no reason"}`, severity: "error" });
      if (key && !a.code) {
        const to = join(keptHome(), `${key}.o`);
        copyFileSync(join(src, `${out}.o`), to);
        keptObjects.set(key, to);
      }
      objects.push(`${out}.o`);
      clear(); // only the object is needed further
      if (!a.code && (size += statSync(join(src, `${out}.o`)).size) > OBJECTS_MAX) return refuse("The program is far too big for this board");
    }
    if (problems.some((p) => p.severity === "error")) return failed(problems);
    const core = await coreLibrary(t, target, kit);
    const l = await runTool(join(t.bin, `${kit.prefix}-${kit.hex ? "gcc" : "g++"}${EXE}`), kit.link(objects, core), { ...box, reads: [...box.reads, core], deadline: performance.now() + BUILD_MS });
    if (l.code) {
      const p = readProblems(l.err, own, ours, kit.chip).map(({ text, severity }) => ({ text, severity }));
      const asm = used.filter((x) => x.assembly).map((x) => x.library.name);
      if (asm.length) p.push({ text: `${asm.join(", ")} has assembly files (.S), which aren't built here: that may be what is missing`, severity: "error" });
      return failed([...problems, ...(p.length ? p : [{ text: l.stopped ? l.err.trim().split("\n").pop()! : "The program doesn't link", severity: "error" as const }])]);
    }
    const elf = `build/${name}.elf`;
    if (kit.image) {
      const whole = readFileSync(join(src, "out.elf"));
      let made: Buffer;
      try {
        made = kit.image(unnamed(whole, dirname(dirname(dirname(t.core)))));
      } catch (e) {
        return failed([...problems, { text: (e as Error).message, severity: "error" }]);
      }
      return { build: { ok: true, ...base(), elf, image: `build/${name}.bin`, problems }, elf: whole, image: made };
    }
    if (!kit.hex) return { build: { ok: true, ...base(), elf, image: elf, problems }, elf: unnamed(readFileSync(join(src, "out.elf")), dirname(dirname(dirname(t.core)))) };
    const h = await runTool(join(t.bin, `avr-objcopy${EXE}`), ["-O", "ihex", "-R", ".eeprom", "out.elf", "out.hex"], box);
    if (h.code) return failed([...problems, { text: "No .hex could be made from the program", severity: "error" }]);
    return { build: { ok: true, ...base(), hex: `build/${name}.hex`, elf, problems }, hex: readFileSync(join(src, "out.hex"), "latin1"), elf: readFileSync(join(src, "out.elf")) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
