/**
 * The attacks of batch 45's security review (docs/batch-45-reports/security.md), one test each: a program, a build or a
 * wiring file that came from someone else. The build's are tried twice: in the fence, where there is one, and without it.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { computeNetlist, FIRMWARE_DIR, type QuickNetlist } from "@zhinu/core";
import { BREADBOARD_VIEW } from "@zhinu/kb";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { afterAll, describe, expect, it } from "vitest";
import { asmRefusal, type BuildOptions, buildProgram, readProblems, sketchToCpp, textRefusal, type Toolchain } from "./build.ts";
import { readElf } from "./elf.ts";
import { CodeHost, visitorSays, fits } from "./handlers.ts";
import { LiveWorker } from "./live-host.ts";
import { pinsInSource } from "./pins.ts";
import { readPlain, writeFileWhole } from "./programs.ts";
import { fenced, runTool } from "./tool-run.ts";
import { writeHex } from "../sim/firmware.ts";
import { simViewDir } from "../sim/view.ts";
import { wiringHandlers } from "./wiring-host.ts";
import { libraryShapes } from "./wiring-shapes.ts";
import { unoToolsForTests } from "./uno-tools-for-tests.ts";

const tools = await unoToolsForTests();
const can = typeof tools !== "string";
const home = realpathSync(mkdtempSync(join(tmpdir(), "zhinu-secret-")));
const key = join(home, "key.h");
writeFileSync(key, "SECRETWORD here\n#define SECRETMACRO SECRETVALUE\n# SECRETLINE\n");
afterAll(() => rmSync(home, { recursive: true, force: true }));
const ok = "void setup() {}\nvoid loop() {}\n";
const build = (files: Record<string, string>, o: BuildOptions = {}) => buildProgram(tools as Toolchain, "t", "t.ino", files, "h", o);
const ways: [string, BuildOptions][] = [...(fenced() ? [["in the fence", {}] as [string, BuildOptions]] : []), ["without the fence", { fence: false }]];

describe.skipIf(!can)("a build", () => {
  const asm: Record<string, string> = {
    "a comment before the directive": `asm("/**/.incbin \\"${key}\\"");`,
    "a repeat that writes the directive": `asm(".irep x, bin\\n.inc\\\\x \\"${key}\\"\\n.endr");`,
    "a repeat by its other names": `asm(".rep 1\\n.incbin \\"${key}\\"\\n.endr");`,
    "an escape in a section's name": `asm(".section \\".gnu.\\\\154to_.opts\\"\\n.string \\"-Wl,${key}\\"");`,
    "a section attribute": `__attribute__((used, section(".gnu.lto_.opts"))) const char opts[] = "x";`,
    "a new line in a section's name": `__attribute__((used, section(".x\\n.incbin \\"${key}\\"\\n"))) const char opts[] = "x";`,
    "a quote left open over a line of data": `asm(".ascii \\"a");\nconst char* s = " .incbin ";\nvoid* q = (void*)s;`,
    "a character that hides a quote": `asm(".byte '\\"\\n.incbin \\"${key}\\"");`,
  };
  const pre: Record<string, Record<string, string>> = {
    "a macro only -g sets": { "t.ino": `${ok}#ifdef __GCC_HAVE_DWARF2_CFI_ASM\n#include "${key}"\n#endif\n` },
    "a pragma that changes what is defined": { "t.ino": ok, "x.c": `#pragma GCC optimize ("O0")\n#ifndef __OPTIMIZE__\n#include "${key}"\n#endif\n` },
    "a plain include": { "t.ino": `#include "${key}"\n${ok}` },
    "an include through a macro": { "t.ino": `#define F "${key}"\n#include F\n${ok}` },
    "a macro of the file in a message about the program": { "t.ino": `#include "${key}"\n#if SECRETMACRO SECRETMACRO\n#endif\n${ok}` },
    "a line that says it is the other file": { "t.ino": `${ok}#line 1 "${key}"\nint x = nothing;\n` },
    "a file outside called as one of the program's": { "t.ino": `#include "${key}"\n${ok}`, "key.h": "" },
    "a pragma that looks at a file": { "t.ino": `#pragma GCC dependency "${key}"\n${ok}` },
  };
  for (const [way, o] of ways) {
    it(`never puts a file from outside into the .hex or a message (${way})`, async () => {
      const tries = [...Object.entries(asm).map(([n, a]) => [n, { "t.ino": `${ok}${a}\n` }] as const), ...Object.entries(pre)];
      for (const [n, files] of tries) {
        const r = await build(files, o);
        // Preprocessed once, this one never gets to its include: the program is built, without the file.
        if (n === "a pragma that changes what is defined") {
          expect(r.build.ok, n).toBe(true);
          expect(r.elf!.includes("SECRET"), n).toBe(false);
          continue;
        }
        expect(r.build.ok, n).toBe(false);
        expect(r.hex, n).toBeUndefined();
        expect(r.build.problems.length, n).toBeGreaterThan(0);
        expect(JSON.stringify(r.build), n).not.toMatch(/SECRET/);
      }
    }, 120_000);

    it(`doesn't tell whether a file outside exists (${way})`, async () => {
      const say = async (path: string) => JSON.stringify((await build({ "t.ino": `#include "${path}"\n${ok}` }, o)).build.problems);
      expect(await say(key)).toBe(await say(join(home, "none.h")));
      expect(await say(home)).toBe(await say(join(home, "none.h")));
      // The pragma that compares dates, in every spelling: nothing there, and something there, sound the same.
      const S = "#define S(x) #x\n#define P(x) _Pragma(S(x))\n#define C(a,b) a##b\n";
      for (const [n, of] of Object.entries({
        plain: (f: string) => `#pragma GCC dependency "${f}"\n`, comment: (f: string) => `#pragma GCC /**/ dependency "${f}"\n`, lines: (f: string) => `#pragma GCC /*\n*/ depen\\\ndency "${f}"\n`,
        glued: (f: string) => `${S}P(GCC C(dep,endency) "${f}")\n`, quiet: (f: string) => `#pragma GCC system_header\n${S}P(GCC C(dep,endency) "${f}")\n`,
      })) {
        const said = [];
        for (const f of [key, join(home, "none.h")]) {
          const b = (await build({ "t.ino": `#include "h.h"\n${ok}`, "h.h": of(f) }, o)).build;
          expect(b.ok, n).toBe(false);
          said.push(JSON.stringify(b.problems));
        }
        expect(said[0], n).toBe(said[1]);
      }
      const glued = await build({ "t.ino": `${S}#if C(__has_,include__)("${key}")\n#error there\n#endif\n#if C(__has,_include)("${key}")\n#error there\n#endif\n${ok}` }, o);
      expect(glued.build.problems.map((p) => p.text).join()).toMatch(/^t\.ino reads or asks about a file/);
      for (const ask of [`__has_include("${key}")`, `__has_include__("${key}")`, `__has_include(<../../x>)`, `__has_\\\ninclude("${key}")`, "__has_include(F)"]) {
        const r = await build({ "t.ino": `#if ${ask}\n#error there\n#endif\n${ok}` }, o);
        expect(r.build.ok, ask).toBe(false);
        expect(JSON.stringify(r.build), ask).not.toMatch(/there"/);
      }
    }, 60_000);

    it(`loads no precompiled header, however it is written (${way})`, async () => {
      const S = "#define S(x) #x\n#define P(x) _Pragma(S(x))\n#define C(a,b) a##b\n";
      for (const [n, text] of Object.entries({
        plain: `#pragma GCC pch_preprocess "${key}"\n`, glued: `${S}P(GCC C(pch_,preprocess) "${key}")\n`, escaped: `_Pragma("GCC pch_prep\\162ocess \\"${key}\\"")\n`,
        split: `_Pragma("GCC pch_\\\npreprocess \\"${key}\\"")\n`, raw: `#pragma GCC /**/ pch_preprocess "${key}"\n`,
      })) {
        const r = await build({ "t.ino": ok, "x.c": `${text}int q;\n` }, o);
        expect(r.build.ok, n).toBe(false);
        expect(r.build.problems[0]!.text, n).toMatch(/^x\.c reads or asks about a file/);
      }
      expect(textRefusal('# 1 "x.c"\n#pragma GCC optimize ("O2")\nint dependency = 1;\nchar pch_pin;\n')).toBeUndefined();
      expect(textRefusal('#pragma GCC pch_\\\npreprocess "x"\n')).toBeDefined();
    }, 60_000);

    it(`stops one that would fill the memory or never end, and leaves no process behind (${way})`, async () => {
      if (process.platform === "win32") return;
      const left = () => execFileSync("ps", ["-eo", "pid,args"], { encoding: "utf8" }).split("\n").filter((l) => /cc1plus|avr-g\+\+/.test(l) && /zhinu-code-\w+\/src|t\.ino\.cpp/.test(l));
      const from = performance.now();
      const zero = await build({ "t.ino": `#include "/dev/zero"\n${ok}` }, o);
      expect(zero.build.ok).toBe(false);
      // Doubles its own work at every level: for ever, in little memory.
      const slow = `template<int A, int B> struct F { enum { v = F<A - 1, 2 * B>::v + F<A - 1, 2 * B + 1>::v }; };\ntemplate<int B> struct F<0, B> { enum { v = 1 }; };\nint x = F<26, 0>::v;\n${ok}`;
      const s = await build({ "t.ino": slow }, { ...o, stepMs: 1500 });
      expect(s.build.ok).toBe(false);
      expect(JSON.stringify(s.build.problems)).toMatch(/was stopped: it took too long/);
      expect(performance.now() - from).toBeLessThan(25_000);
      await new Promise((r) => setTimeout(r, 300));
      expect(left()).toEqual([]);
    }, 60_000);
  }

  it.skipIf(!fenced())("the fence shows its folder and the toolchain, not the home folder, /proc or a network", async () => {
    const cwd = mkdtempSync(join(home, "w-"));
    const r = await runTool("/bin/sh", ["-c", `cat ${key}; ls /proc /home /root; cat /etc/passwd; echo in > ${home}/out; echo in > here; echo done`], { cwd, reads: [], deadline: performance.now() + 5000, stepMs: 5000 });
    expect(r.out).toBe("done\n");
    expect(existsSync(join(home, "out"))).toBe(false);
    expect(readFileSync(join(cwd, "here"), "utf8")).toBe("in\n");
  });

  it("still builds what only looks like an attack", async () => {
    const r = await build({ "t.ino": 'const char T[] = "a .include /* \\"x\\" \\\\ here";\nvoid setup() { Serial.begin(9600); Serial.println(T); Serial.println("/* .incbin \\\\ \'\\" */"); asm volatile("nop ; wait"); noInterrupts(); interrupts(); delayMicroseconds(5); }\nvoid loop() {}\n' });
    expect(r.build.problems).toEqual([]);
    expect(r.build.ok).toBe(true);
  }, 60_000);
});

it.skipIf(!can)("sources that don't compile leave nothing for the next ones to add to (N5)", async () => {
  const seen: string[][] = [];
  // The compiler's folder, looked at while the last source is compiled.
  const look = setInterval(() => {
    for (const d of readdirSync(realpathSync(tmpdir())).filter((n) => n.startsWith("zhinu-code-"))) try { seen.push(readdirSync(join(realpathSync(tmpdir()), d, "src")).filter((f) => /\.(ii|s)$/.test(f))); } catch { /* gone by now */ }
  }, 5);
  const bad = Object.fromEntries(["a", "b", "c", "d"].map((n) => [`${n}.cpp`, `int ${n}() { return nowhere; }\n`]));
  const r = await build({ "t.ino": ok, ...bad });
  clearInterval(look);
  expect(r.build.ok).toBe(false);
  expect(r.build.problems.filter((p) => p.severity === "error")).toHaveLength(4);
  expect(seen.length).toBeGreaterThan(5);
  expect(Math.max(...seen.map((f) => new Set(f.map((x) => x.replace(/\.(ii|s)$/, ""))).size))).toBeLessThanOrEqual(1);
}, 60_000);

it.skipIf(!can)("a program with too much to say or to assemble doesn't hold up the server", async () => {
  let longest = 0, last = performance.now();
  const beat = setInterval(() => ((longest = Math.max(longest, performance.now() - last)), (last = performance.now())), 5);
  const said = await build({ "t.ino": `${ok}#pragma GCC error "${"undefined reference to `".repeat(9000)}"\n` });
  const lots = await build({ "t.ino": `#define A(x) x x x x x x x x x x\n${ok}void f() { A(A(A(A(A(asm("nop ; a long remark about nothing at all");))))) }\n` });
  clearInterval(beat);
  expect(said.build.ok).toBe(false);
  expect(lots.build.ok).toBe(false);
  expect(lots.build.problems[0]!.text).toMatch(/too much code|too long|failed/);
  expect(longest).toBeLessThan(700);
  const from = performance.now();
  readProblems(`t.ino:1:1: error: ${"undefined reference to `".repeat(200_000)}\n${`${"undefined reference to `x".repeat(70)}\n`.repeat(3000)}`, () => "t.ino");
  expect(performance.now() - from).toBeLessThan(500);
}, 90_000);

describe("where people sign in", () => {
  const host = (signIn: boolean) => new CodeHost({ signIn: () => signIn, folder: () => home, cell: () => "c", broadcast: () => undefined, filesChanged: () => undefined, engine: () => ({ state: { sheets: {} } }) } as never);
  const ask = async (h: CodeHost) => h.handlers()["code.build"]({ program: "p" }, { actor: { kind: "human", id: "x" } });
  it("nothing is built without the fence, and the reason is said; on an own computer the result says it", async () => {
    const dir = join(dirname(simViewDir(home)), "code", "p");
    mkdirSync(dir, { recursive: true });
    process.env["ZHINU_PYTHON_CONTAIN"] = "none";
    try {
      expect(fenced()).toBe(false);
      await expect(ask(host(true))).rejects.toThrow(/people sign in here.*bubblewrap/);
      await expect(ask(host(false))).rejects.not.toThrow(/sign in/);
      if (can) expect((await build({ "t.ino": ok })).build.tool).toMatch(/without a fence/);
    } finally {
      delete process.env["ZHINU_PYTHON_CONTAIN"];
    }
    if (can && fenced()) expect((await build({ "t.ino": ok })).build.tool).not.toMatch(/fence/);
  }, 60_000);
});

describe("no Arduino tools", () => {
  it("a visitor reads what is true for them, never the owner's advice", () => {
    const at = { server: true, fence: true, tools: true, chip: "avr" as const };
    expect(visitorSays(at, undefined)).toBe("Only the server admin can build programs. Ask them to open this cell and press Build");
    expect(visitorSays(at, { servo: true })).toMatch(/press Build\. The example Knob dimmer comes built/);
    expect(visitorSays({ ...at, tools: false }, { servo: true })).toMatch(/has no Arduino tools.*Its owner can add them; this program also needs Arduino's Servo library\. The example Knob dimmer/);
    // Nobody is sent to an owner who can't help: a server's install doesn't bring the ESP32's compiler yet.
    expect(visitorSays({ ...at, tools: false, chip: "esp32" }, undefined)).toBe("This server has no compiler for the ESP32, so programs can't be built here. Qixi can't add it to a server yet");
    expect(visitorSays({ ...at, server: false, tools: false, chip: "esp32" }, undefined)).toMatch(/Its owner can add it$/);
    expect(visitorSays({ ...at, fence: false }, undefined)).toMatch(/can't be built on this server as it is set up/);
    for (const server of [true, false]) for (const fence of [true, false]) for (const tools of [true, false]) for (const chip of ["avr", "pico", "esp32"] as const) expect(visitorSays({ server, fence, tools, chip }, { servo: true })).not.toMatch(/bubblewrap|IDE|computer/);
  });
  it("someone on a server isn't told to install the Arduino IDE on their computer; at one's own computer they are", async () => {
    const none = mkdtempSync(join(home, "no-tools-")), was = process.env["ARDUINO_PACKAGES"];
    process.env["ARDUINO_PACKAGES"] = none;
    const said = async (signIn: boolean, chip: "uno" | "pico") =>
      (await (new CodeHost({ signIn: () => signIn } as never) as unknown as { toolchain(t: string): Promise<unknown> }).toolchain(chip)) as string;
    try {
      for (const chip of ["uno", "pico"] as const) {
        expect(await said(false, chip)).toMatch(/isn't on this computer.*Arduino IDE/);
        const server = await said(true, chip);
        expect(server).not.toMatch(/this computer|IDE/);
        expect(server).toMatch(fenced() ? /sudo qixi-server arduino/ : /bubblewrap/); // the owner's: how to add them
      }
    } finally {
      if (was === undefined) delete process.env["ARDUINO_PACKAGES"];
      else process.env["ARDUINO_PACKAGES"] = was;
    }
  });
});

describe("reading what a cell brings", () => {
  it("a program's hash isn't kept when a file is written over with the same size and time (third look, R2)", async () => {
    const dir = mkdtempSync(join(home, "kept-")), file = join(dir, "p.ino");
    const host = new CodeHost({} as never) as unknown as { read(dir: string): { sourceHash: string } };
    writeFileSync(file, "int a = 1;\n");
    const then = new Date("2026-01-01T00:00:00Z");
    utimesSync(file, then, then);
    await new Promise((r) => setTimeout(r, 1100)); // a file this old is kept
    const first = host.read(dir);
    expect(host.read(dir)).toBe(first);
    writeFileSync(file, "int a = 2;\n");
    utimesSync(file, then, then);
    expect(statSync(file).mtimeMs).toBe(then.getTime());
    expect(host.read(dir).sourceHash).not.toBe(first.sourceHash);
  });
  it("a source made to be slow is read in one pass", () => {
    const n = 500_000;
    const bad = ["/*", '"', "'", "/", "static\n", "int a=", "tone(", "a b(", "void f(\n", "{", "}", "#define a ", "\\\n", " ", "Serial "].map((x) => x.repeat(Math.floor(n / x.length)));
    for (const t of [...bad, `${"int x(int a) {}\n".repeat(20_000)}`]) {
      const from = performance.now();
      sketchToCpp("t.ino", t);
      pinsInSource({ "t.ino": t });
      expect(performance.now() - from, JSON.stringify(t.slice(0, 12))).toBeLessThan(1500);
    }
    expect(asmRefusal("\t.string\t\"x\"\n")).toBeUndefined();
  }, 60_000);

  it("the text that is compiled is checked in one pass, however long a line is (third look, R1)", () => {
    for (const word of ["pragma ", "#pragma ", "dependency ", "# ", " ", "\t", "\\ ", "\r"]) {
      const from = performance.now();
      expect(textRefusal(`#pragma x ${word.repeat(Math.floor(8_000_000 / word.length))}\n`), JSON.stringify(word))[word === "dependency " ? "toBeDefined" : "toBeUndefined"]();
      expect(performance.now() - from, JSON.stringify(word)).toBeLessThan(1500);
    }
    for (const bad of ['#pragma GCC dependency "/x"', ' \t#pragma GCC dependency "/x"', '\f#pragma GCC dependency "/x"', 'int a;\r#pragma GCC pch_preprocess "/x"', '# pragma GCC pch_preprocess "/x"'])
      expect(textRefusal(`int a;\n${bad}\nint b;\n`), bad).toBeDefined();
  }, 60_000);

  it("a broken .elf is an error, whatever its numbers say", () => {
    const elf = (line: Buffer, count = 3) => {
      const names = Buffer.from("\0.debug_line\0.shstrtab\0"), b = Buffer.alloc(52 + 40 * 3 + names.length + line.length);
      b.writeUInt32BE(0x7f454c46, 0);
      b[4] = b[5] = 1;
      b.writeUInt32LE(52, 32);
      b.writeUInt16LE(40, 46);
      b.writeUInt16LE(count, 48);
      b.writeUInt16LE(2, 50);
      const at = 52 + 120, head = (i: number, name: number, off: number, size: number) => (b.writeUInt32LE(name, 52 + i * 40), b.writeUInt32LE(off, 52 + i * 40 + 16), b.writeUInt32LE(size, 52 + i * 40 + 20));
      names.copy(b, at);
      line.copy(b, at + names.length);
      head(1, 1, at + names.length, line.length);
      head(2, 13, at, names.length);
      return b;
    };
    const unit = (length: number, header: number, rest: number[]) => {
      const b = Buffer.alloc(10 + rest.length);
      b.writeUInt32LE(length, 0);
      b.writeUInt16LE(2, 4);
      b.writeUInt32LE(header, 6);
      Buffer.from(rest).copy(b, 10);
      return b;
    };
    const lead = [1, 1, 0, 1, 1, 0, 0];
    expect(readElf(elf(unit(6 + 7 + 3, 7, [...lead, 1, 1, 1]))).lines).toHaveLength(3); // the frame itself is good
    const from = performance.now();
    for (const b of [
      elf(unit(0xffffffff, 7, [...lead, 1, 1, 1])), // a unit of 4 GB: the review's
      elf(unit(16, 0xfffffff0, [...lead, 1, 1, 1])),
      elf(unit(16, 7, [1, 1, 0, 0, 1, 0, 0, 200, 200, 200])), // a range of 0
      elf(unit(25, 16, [1, 1, 0, 1, 10, 0, 1, 1, 1, 1, 0, 0, 0, 1, 0, 0, 2, 255, 255])), // a number that goes on past the end
      elf(unit(16, 7, [...lead, 1, 1, 1]), 65535),
      Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 1]),
    ]) expect(() => readElf(b)).toThrow(/build the program again/);
    for (let i = 0; i < 3000; i++) {
      const b = elf(unit(16, 7, [...lead, 1, 1, 1]));
      for (let k = 0; k < 4; k++) b[(i * 7919 + k * 104729) % b.length] = (i * 31 + k * 17) & 255;
      try {
        readElf(b);
      } catch (e) {
        expect((e as Error).message).toMatch(/build the program again|32-bit/);
      }
    }
    expect(performance.now() - from).toBeLessThan(5000);
  });

  it("a broken .elf ends the run's worker, not the server", async () => {
    const net: QuickNetlist = { ref: "A1", symbol: "x", fixed: { GND: 0 }, parts: [], pins: [], nets: [], notes: [] };
    const w = new LiveWorker({ id: "x", program: "t", hex: ":02000000FFCF30\n:00000001FF\n", net, debug: { elf: new Uint8Array(225), sources: {} }, lines: [], vars: [], notes: [] });
    await expect(w.ask({ ask: "begin" })).rejects.toThrow(/build the program again|32-bit/);
  }, 30_000); // a worker's start alone can take over 5 s on a busy computer

  it("nothing is read or written through a link", async () => {
    const root = mkdtempSync(join(home, "kb-")), away = mkdtempSync(join(home, "away-"));
    writeFileSync(join(away, "wiring.json"), "SECRETWORD");
    writeFileSync(join(away, "connect.json"), "SECRETWORD");
    mkdirSync(join(root, "views", "schematic"), { recursive: true });
    symlinkSync(away, join(root, "views", BREADBOARD_VIEW));
    const from = join(import.meta.dirname, "../../../../fixtures/kicad/knob_dimmer");
    const project = await importKicadSchematic("knob_dimmer.kicad_sch", async (n) => readFileSync(join(from, n), "utf8"));
    const host = { project: () => project, netlist: () => computeNetlist(project), dir: () => join(root, "views", "schematic"), kb: () => root };
    const w = wiringHandlers(host), me = { actor: { kind: "human" as const, id: "Ann" } };
    const got = w["wiring.get"]({}, me);
    expect(got.kept).toBe(false);
    expect(got.notes.join()).toMatch(/symbolic link/);
    expect(() => w["wiring.write"]({ wiring: got.wiring }, me)).toThrow(/symbolic link/);
    expect(() => w["wiring.write"]({ wiring: null }, me)).toThrow(/symbolic link/);
    expect(readFileSync(join(away, "wiring.json"), "utf8")).toBe("SECRETWORD");
    // The file itself a link; then a real one with something else's text, and one too big.
    rmSync(join(root, "views", BREADBOARD_VIEW));
    mkdirSync(join(root, "views", BREADBOARD_VIEW));
    const f = join(root, "views", BREADBOARD_VIEW, "wiring.json");
    symlinkSync(key, f);
    expect(JSON.stringify(w["wiring.get"]({}, me))).not.toMatch(/SECRET/);
    rmSync(f);
    writeFileSync(f, "SECRETWORD");
    const plain = JSON.stringify(w["wiring.get"]({}, me));
    expect(plain).toMatch(/valid JSON/);
    expect(plain).not.toMatch(/SECRET/);
    writeFileSync(f, " ".repeat(1024 * 1024 + 1));
    expect(JSON.stringify(w["wiring.get"]({}, me))).toMatch(/over 1024 KB/);
    // A library's shape.
    const cell = join(root, "libraries", "x", "LED-5mm");
    mkdirSync(join(cell, "views", "3d"), { recursive: true });
    symlinkSync(join(away, "connect.json"), join(cell, "views", "3d", "connect.json"));
    const notes: string[] = [];
    expect(libraryShapes(root, notes).size).toBe(0);
    expect(notes.join()).toMatch(/symbolic link/);
    // A build's folder.
    symlinkSync(away, join(root, "build"));
    expect(() => writeFileWhole(join(root, "build", "t.hex"), "x")).toThrow(/symbolic link/);
    // The part's own copy (D0526).
    const view = join(root, "views", "simulation");
    mkdirSync(join(view, FIRMWARE_DIR, ".."), { recursive: true });
    symlinkSync(away, join(view, FIRMWARE_DIR));
    expect(() => writeHex(view, "t.hex", ":02000000FFCF30\n:00000001FF\n")).toThrow(/symbolic link/);
    expect(readdirSync(away).sort()).toEqual(["connect.json", "wiring.json"]);
    expect(readPlain(root, ["none"], "x.json", 10)).toBeUndefined();
  });
});

describe("a live run", () => {
  it("Stop doesn't wait for a run that is busy", async () => {
    const host = new CodeHost({ cell: () => "c", windows: () => [], here: () => true, who: () => ({ person: "x", owner: true, edits: true }) } as never);
    let gone = false;
    host.runs.add({ worker: { ask: () => new Promise(() => undefined), stop: async () => void (gone = true) } as never, cell: "c", cellName: "c", dir: "", by: "x", others: false, last: { t: 1, status: "playing" } as never, details: [], detailStops: new Map(), asked: 0 });
    const from = performance.now();
    expect(await host.handlers()["live.do"]({ do: "stop" }, { actor: { kind: "human", id: "x" } })).toMatchObject({ t: 1, status: "ended" });
    expect(performance.now() - from).toBeLessThan(1500);
    expect(gone).toBe(true);
  });

  it("a circuit too big for it is refused", () => {
    const net = (n: number): QuickNetlist => ({ ref: "A1", symbol: "x", fixed: { GND: 0 }, parts: Array.from({ length: n }, (_, i) => ({ kind: "R" as const, ref: `R${i}`, a: `n${i}`, b: "GND", ohms: 1 })), pins: [], nets: [], notes: [] });
    expect(() => fits(net(200))).not.toThrow();
    expect(() => fits(net(400))).toThrow(/too big for a live run: 401 nets/);
  });

  it("a run that doesn't answer is ended", async () => {
    const net: QuickNetlist = { ref: "A1", symbol: "x", fixed: { GND: 0 }, parts: [], pins: [], nets: [], notes: [] };
    // One instruction: a jump to itself.
    let why = "";
    const w = new LiveWorker({ id: "x", program: "t", hex: ":02000000FFCF30\n:00000001FF\n", net, lines: [], vars: [], notes: [] }, undefined, (y) => (why = y));
    await w.ask({ ask: "state" });
    const from = performance.now();
    await expect(w.ask({ ask: "probe", seconds: 1e6 }, 300)).rejects.toThrow(/didn't answer/);
    expect(performance.now() - from).toBeLessThan(2000);
    expect(why).toMatch(/didn't answer/);
    await expect(w.ask({ ask: "state" })).rejects.toThrow();
  }, 30_000);
});
