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
 * One library so far: Arduino's Servo, from where Arduino keeps it on this computer (D0532), read and trusted as the core is.
 *
 * The flags are the core's platform.txt's for an Uno (as in fixtures/firmware/build.sh), except: the sketch itself is
 * compiled without -flto and without sibling calls, and with -g. Then every global stays in memory where the live run can
 * read it, and lines follow each other as written. The .hex is a few bytes bigger than the IDE's.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import type { CodeBuild, CodeProblem, CodeTarget } from "@zhinu/core";
import { isInside } from "@zhinu/kb-host";
import { functionHeads } from "./source-text.ts";
import { fenced, runTool, type Tools } from "./tool-run.ts";

const EXE = process.platform === "win32" ? ".exe" : "";
/** One program, and the whole build with the core the first time (3 s on the laptop this was written on). */
const STEP_MS = 60_000;
const BUILD_MS = 120_000;
/** Most of what is read of the compiler's messages, of a source preprocessed (the example: 0.1 MB) and as assembly, and of all objects. */
const SAID_MAX = 256 * 1024;
const TEXT_MAX = 8 << 20;
const ASM_MAX = 4 << 20;
const OBJECTS_MAX = 64 << 20;

export interface Toolchain { core: string; coreVersion: string; bin: string; gcc: string; label: string }

const newest = (dir: string): string | undefined => {
  try {
    return readdirSync(dir).filter((n) => /^\d/.test(n)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).pop();
  } catch {
    return undefined;
  }
};

/** arduino-cli is the person's own program and gets their environment; it is only asked where its folder is. */
const askCli = (cli: string) => new Promise<string>((done) => void execFile(cli, ["config", "get", "directories.data"], { timeout: 10_000, windowsHide: true }, (_, out) => done(out)));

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

/** A library that a build may use, where Arduino put it on this computer. */
export interface Library { name: string; /** The only folder of it a build may read. */ src: string; label: string }

/** The one library built so far. Its licence is LGPL-2.1-or-later: Qixi uses the computer's own copy and ships none. */
const SERVO = "Servo";
export const NO_SERVO = 'Servo.h is from Arduino\'s Servo library, which isn\'t on this computer. In the Arduino IDE: Tools, Manage Libraries…, Servo by Arduino. In a terminal: "arduino-cli lib install Servo". Then build again';

/** Where Arduino keeps libraries: the person's own (the sketchbook) first, as the Arduino builder chooses, then those that came with it. */
export function libraryPlaces(t: Toolchain, env: NodeJS.ProcessEnv = process.env): string[] {
  const home = homedir(), data = resolve(t.core, "..", "..", "..", "..", "..");
  const books = [env["ARDUINO_DIRECTORIES_USER"], join(home, "Arduino"), join(home, "Documents", "Arduino")].filter((x): x is string => !!x);
  return [...books.map((b) => join(b, "libraries")), join(data, "libraries"), "/usr/share/arduino/libraries"];
}

export function findServo(places: string[]): Library | undefined {
  for (const p of places) {
    const dir = join(p, SERVO);
    try {
      const props = readFileSync(join(dir, "library.properties"), "utf8"), of = (k: string) => new RegExp(`^${k}=(.*)$`, "m").exec(props)?.[1]?.trim();
      const src = realpathSync(join(dir, "src"));
      if (of("name") !== SERVO || !existsSync(join(src, "Servo.h")) || !existsSync(join(src, "avr", "Servo.cpp"))) continue;
      return { name: SERVO, src, label: `Servo library ${/^[\w.-]{1,30}$/.exec(of("version") ?? "")?.[0] ?? "(no version given)"}` };
    } catch {
      // not here
    }
  }
  return undefined;
}

/** The program asks for the library and has no Servo.h of its own. */
const wantsServo = (sources: Record<string, string>) => !Object.hasOwn(sources, "Servo.h") && Object.values(sources).some((x) => /^[ \t]*#[ \t]*include[ \t]*[<"]Servo\.h[>"]/m.test(x));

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
 * together. gcc says so with an error, which `asksIn` finds.
 */
const GUARD = ".guard.h";
const GUARD_TEXT = "#pragma GCC poison __has_include __has_include__ __has_include_next __has_include_next__ pch_preprocess\n";
/** One sentence whether the file is there or not, so it tells nothing about files outside. */
const ASKS = "reads or asks about a file in a way a build here doesn't: only the program's own files and the Arduino core can be included, and not looked for with __has_include, #pragma GCC dependency or pch_preprocess";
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
export function readProblems(err: string, own: (path: string) => string | undefined, ours: (path: string) => boolean = () => false): CodeProblem[] {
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
    else if (/region .* overflowed|will not fit in region/.test(l)) out.push({ text: "The program is too big for the ATmega328P's memory", severity: "error" });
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
const BOARD: Record<CodeTarget, { define: string; variant: string }> = { uno: { define: "AVR_UNO", variant: "standard" }, nano: { define: "AVR_NANO", variant: "eightanaloginputs" } };
const common = (t: Toolchain, target: CodeTarget) => ["-Os", "-ffunction-sections", "-fdata-sections", MCU, "-DF_CPU=16000000L", "-DARDUINO=10819", `-DARDUINO_${BOARD[target].define}`, "-DARDUINO_ARCH_AVR", `-I${join(t.core, "cores", "arduino")}`, `-I${join(t.core, "variants", BOARD[target].variant)}`];
const CXX = ["-std=gnu++11", "-fpermissive", "-fno-exceptions", "-fno-threadsafe-statics", "-Wno-error=narrowing"];

/** The core as a library, built once for as long as this server runs. */
const cores = new Map<string, Promise<string>>();
let coreHome: string | undefined;
async function coreLibrary(t: Toolchain, target: CodeTarget): Promise<string> {
  const key = `${target} ${t.core}`;
  let p = cores.get(key);
  if (p) {
    const f = await p.catch(() => undefined);
    if (f && existsSync(f)) return f;
  }
  p = (async () => {
    if (!coreHome) {
      const made = (coreHome = mkdtempSync(join(realpathSync(tmpdir()), "zhinu-code-core-")));
      process.on("exit", () => rmSync(made, { recursive: true, force: true }));
    }
    const dir = mkdtempSync(join(coreHome, "c-"));
    const box: Tools = { cwd: dir, reads: [t.core, t.gcc], deadline: performance.now() + BUILD_MS, stepMs: STEP_MS };
    const src = join(t.core, "cores", "arduino");
    const jobs = readdirSync(src).filter((n) => /\.(c|cpp|S)$/.test(n));
    const objects = jobs.map((n) => `${n}.o`);
    const next = async (): Promise<void> => {
      for (let n = jobs.pop(); n; n = jobs.pop()) {
        const c = /\.c$/.test(n), s = /\.S$/.test(n);
        const r = await runTool(join(t.bin, `${c || s ? "avr-gcc" : "avr-g++"}${EXE}`), ["-c", ...(s ? ["-x", "assembler-with-cpp"] : ["-w", "-flto"]), ...common(t, target), ...(c ? ["-std=gnu11", "-fno-fat-lto-objects"] : s ? [] : CXX), join(src, n), "-o", join(dir, `${n}.o`)], box);
        if (r.code) throw new Error(`The Arduino core didn't build (${n}): ${r.err.slice(0, 300)}`);
      }
    };
    await Promise.all([next(), next()]);
    const r = await runTool(join(t.bin, `avr-gcc-ar${EXE}`), ["rcs", "core.a", ...objects.sort()], box);
    if (r.code) throw new Error(`The Arduino core didn't build: ${r.err.slice(0, 300)}`);
    return join(dir, "core.a");
  })();
  cores.set(key, p);
  return p;
}

export interface Built { build: CodeBuild; hex?: string; elf?: Buffer }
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

async function buildOne(t: Toolchain, name: string, main: string, sources: Record<string, string>, sourceHash: string, o: BuildOptions): Promise<Built> {
  // realpath: the temporary folder may be a link (macOS), and the compiler's messages name files inside it.
  const target = o.target ?? "uno";
  const work = mkdtempSync(join(realpathSync(tmpdir()), "zhinu-code-"));
  const servo = wantsServo(sources) ? findServo(o.libraries ?? libraryPlaces(t)) : undefined;
  const base = { at: new Date().toISOString(), sourceHash, tool: `${t.label}${servo ? `, ${servo.label}` : ""}${o.fence === false || !fenced() ? ", without a fence round it (bubblewrap, on Linux)" : ""}` };
  const failed = (problems: CodeProblem[]): Built => ({ build: { ok: false, ...base, problems } });
  const refuse = (text: string, file?: string) => failed([{ ...(file ? { file } : {}), text, severity: "error" }]);
  try {
    const src = join(work, "src");
    mkdirSync(src);
    const units: string[] = [];
    for (const [f, text] of Object.entries(sources)) {
      if (/\.(md|txt)$/i.test(f)) continue;
      if (/\.ino$/i.test(f)) {
        if (f !== main) return refuse(`Only one .ino is built, the main one (${main}): put the rest in .cpp and .h files`, f);
        writeFileSync(join(src, `${f}.cpp`), sketchToCpp(f, text));
        units.push(`${f}.cpp`);
      } else {
        writeFileSync(join(src, f), text);
        if (/\.(c|cc|cpp)$/i.test(f)) units.push(f);
      }
    }
    if (!units.length) return refuse("There is nothing to compile");
    writeFileSync(join(src, GUARD), GUARD_TEXT);
    for (const f of readdirSync(src)) utimesSync(join(src, f), 1, 1);

    const real = (f: string) => {
      const p = resolve(src, f);
      try {
        return realpathSync(p);
      } catch {
        return p; // judged by its name
      }
    };
    const toolchain = [realpathSync(t.core), realpathSync(t.gcc), ...(servo ? [servo.src] : [])];
    const ours = (f: string) => toolchain.some((a) => isInside(real(f), a));
    /** The program's file a path is: right in the build's folder and by its own name, not any file called the same. */
    const own = (f: string) => {
      const p = resolve(src, f);
      return dirname(p) === src && Object.hasOwn(sources, basename(p)) ? basename(p) : undefined;
    };
    const known = (f: string) => ours(f) || isInside(real(f), src);
    const outside = (unit: string) => ((name) => refuse(`${name} ${ASKS}`, name))(own(unit.replace(/\.cpp$/, "")) ?? unit);

    // The .elf goes with the cell to other people: no folder of this computer in it.
    const nameless = [`-fdebug-prefix-map=${src}=.`, `-fdebug-prefix-map=${t.core}=arduino`, `-fdebug-prefix-map=${t.gcc}=avr-gcc`, `-fdebug-prefix-map=${toolchain[1]}=avr-gcc`, ...(servo ? [`-fdebug-prefix-map=${servo.src}=Servo`] : [])];
    const include = servo ? [`-I${servo.src}`] : [];
    const box: Tools = { cwd: src, reads: [t.core, t.gcc, ...(servo ? [servo.src] : [])], deadline: performance.now() + BUILD_MS, stepMs: o.stepMs ?? STEP_MS, ...(o.fence === undefined ? {} : { fence: o.fence }) };
    const problems: CodeProblem[] = [];
    const objects: string[] = [];
    let size = 0;
    /** What one source leaves on the way to its object: gone before the next, also when it didn't compile, so a program of many files doesn't fill the disk (N5). */
    let left: string[] = [];
    const clear = () => { for (const f of left.splice(0)) rmSync(join(src, f), { force: true }); };
    for (const u of units) {
      clear();
      const c = /\.c$/i.test(u);
      const gcc = join(t.bin, `${c ? "avr-gcc" : "avr-g++"}${EXE}`);
      const flags = ["-g", ...nameless, "-Wall", "-fno-optimize-sibling-calls", "-fno-diagnostics-show-caret", ...common(t, target), ...include, ...(c ? ["-std=gnu11"] : CXX)];
      const text = `${u}.${c ? "i" : "ii"}`, deps = `${u}.d`;
      left = [text, deps, `${u}.s`];
      const e = await runTool(gcc, ["-E", "-H", "-MD", "-MF", deps, "-Wsystem-headers", "-include", GUARD, ...flags, u, "-o", text], box);
      const { files, rest } = openedIn(e.err);
      // First of all: which files did it open? If one isn't allowed, nothing the compiler said is shown.
      const all = new Set([...files, ...(existsSync(join(src, deps)) ? depsOf(readFileSync(join(src, deps), "utf8")) : [])]);
      const name = own(u.replace(/\.cpp$/, "")) ?? u;
      if (![...all].every(known)) return outside(u);
      if (asksIn(rest)) return outside(u);
      if (rest.length > SAID_MAX) return refuse(`The compiler has too much to say about ${name}: it isn't built`, name);
      if (e.stopped) return failed([{ text: rest.trim().split("\n").pop()!, severity: "error" }]);
      if (e.code) {
        // Whether a file outside exists isn't said either.
        if ([...rest.matchAll(/: ([^:\n]+): (?:No such file|Permission denied|Not a directory|Is a directory)/g)].some((m) => leaves(m[1]!))) return outside(u);
        const p = readProblems(rest, own, ours).map((x) => {
          const lib = /^([\w./-]+\.h): No such file/.exec(x.text);
          return lib ? { ...x, text: lib[1] === "Servo.h" ? NO_SERVO : `${lib[1]} isn't in the program's folder or the Arduino core. Of the libraries only Servo is built so far (not Wire, SPI, …)` } : x;
        });
        problems.push(...(p.length ? p : [{ text: "The compiler failed on this program", severity: "error" as const }]));
        continue;
      }
      // From here on only this text counts: what the next program obeys is checked in what it reads.
      if (statSync(join(src, text)).size > TEXT_MAX) return refuse(`${name} is too much code for a build here`, name);
      if (textRefusal(readFileSync(join(src, text), "latin1"))) return outside(u);
      const s = await runTool(gcc, ["-S", "-x", c ? "cpp-output" : "c++-cpp-output", "-fpreprocessed", ...flags, text, "-o", `${u}.s`], box);
      problems.push(...readProblems(`${rest}\n${s.err}`, own, ours));
      if (s.code) {
        if (!problems.some((p) => p.severity === "error")) problems.push({ text: s.stopped ? s.err.trim().split("\n").pop()! : "The compiler failed on this program (it may need more memory or time than a build here has)", severity: "error" });
        if (s.stopped) return failed(problems);
        continue;
      }
      if (statSync(join(src, `${u}.s`)).size > ASM_MAX) return refuse(`${name} is too much code for a build here`, name);
      const no = await refusedIn(readFileSync(join(src, `${u}.s`), "latin1"));
      if (no) return refuse(no, name);
      const a = await runTool(join(t.bin, `avr-gcc${EXE}`), ["-c", MCU, "-x", "assembler", `${u}.s`, "-o", `${u}.o`], box);
      if (a.code) problems.push({ text: a.stopped ? a.err.trim().split("\n").pop()! : `The assembler refused the code: ${/Error: (.{0,200})/.exec(a.err)?.[1] ?? "it gave no reason"}`, severity: "error" });
      objects.push(`${u}.o`);
      clear(); // only the object is needed further
      if (!a.code && (size += statSync(join(src, `${u}.o`)).size) > OBJECTS_MAX) return refuse("The program is far too big for this board");
    }
    if (problems.some((p) => p.severity === "error")) return failed(problems);
    if (servo) {
      // The computer's own copy, as the core is: compiled where it stands, its object linked with the program's.
      const l = await runTool(join(t.bin, `avr-g++${EXE}`), ["-c", "-w", "-flto", ...common(t, target), ...include, ...CXX, join(servo.src, "avr", "Servo.cpp"), "-o", ".servo.o"], box);
      if (l.code) return refuse(`Arduino's Servo library on this computer didn't build: ${l.err.slice(0, 300)}`);
      objects.push(".servo.o");
    }
    const core = await coreLibrary(t, target);
    const l = await runTool(join(t.bin, `avr-gcc${EXE}`), ["-Os", "-w", "-flto", "-fuse-linker-plugin", "-Wl,--gc-sections", MCU, "-o", "out.elf", ...objects, core, "-lm"], { ...box, reads: [...box.reads, core] });
    if (l.code) {
      const p = readProblems(l.err, own, ours).map(({ text, severity }) => ({ text, severity }));
      return failed([...problems, ...(p.length ? p : [{ text: l.stopped ? l.err.trim().split("\n").pop()! : "The program doesn't link", severity: "error" as const }])]);
    }
    const h = await runTool(join(t.bin, `avr-objcopy${EXE}`), ["-O", "ihex", "-R", ".eeprom", "out.elf", "out.hex"], box);
    if (h.code) return failed([...problems, { text: "No .hex could be made from the program", severity: "error" }]);
    return { build: { ok: true, ...base, hex: `build/${name}.hex`, elf: `build/${name}.elf`, problems }, hex: readFileSync(join(src, "out.hex"), "latin1"), elf: readFileSync(join(src, "out.elf")) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
