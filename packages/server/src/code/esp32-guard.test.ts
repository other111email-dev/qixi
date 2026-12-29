/**
 * What a program for an ESP32 may read (D0528, Q0114), without Espressif's core: the build is Qixi's own, over a made-up
 * core of a few small headers, with this computer's gcc in place of Espressif's. Reading the files is real; compiling and
 * linking aren't, so a program that is let through ends at LINK. With the real core: esp32-live.test.ts.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildProgram, type Toolchain } from "./build.ts";

const gcc = (() => {
  if (process.platform !== "linux") return undefined;
  try {
    return execFileSync("sh", ["-c", "command -v gcc && command -v g++"], { encoding: "utf8" }).trim().split("\n");
  } catch {
    return undefined;
  }
})();
const home = realpathSync(mkdtempSync(join(tmpdir(), "zhinu-esp32-guard-")));
afterAll(() => rmSync(home, { recursive: true, force: true }));
const put = (files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(home, f)), { recursive: true });
    writeFileSync(join(home, f), text);
  }
};
const LINK = "The program doesn't link", LIBRARY = "A library has a file with the name of one of the core's: it isn't built";
const core = "pk/hardware/esp32/3.3.8", x32 = "pk/tools/esp-x32/1", sdk = "pk/tools/esp32-libs/3.3.8";
put({
  [`${core}/cores/esp32/Arduino.h`]: "#pragma once\n#include <esp_log.h>\nvoid setup();\nvoid loop();\n",
  [`${core}/cores/esp32/main.cpp`]: "", [`${core}/variants/esp32/pins_arduino.h`]: "",
  // The core asks, and has to be answered: with no it stops, as Espressif's does in its way.
  ...Object.fromEntries(["cstddef", "esp_idf_version.h", "soc/soc_caps.h", "hal/log.h", "hal/regi2c_ctrl.h", "esp32/rom/cache.h", "esp_wifi_types.h"].map((h) => [`${core}/cores/esp32/${h}`, "#pragma once\n"])),
  [`${core}/cores/esp32/esp_log.h`]: "#pragma once\n#if !__has_include(<esp_idf_version.h>)\n#error the core was told no\n#endif\n",
  // A library of the core's that asks, and that needs another.
  [`${core}/libraries/Net/library.properties`]: "name=Net\nversion=1.0.0\narchitectures=esp32\n",
  [`${core}/libraries/Net/src/Net.h`]: "#pragma once\n#if __has_include(<esp_log.h>)\n#include <Helper.h>\n#endif\n",
  [`${core}/libraries/Net/src/Net.cpp`]: '#include "Net.h"\n',
  // The same with nothing more to bring in.
  [`${core}/libraries/Radio/library.properties`]: "name=Radio\nversion=1.0.0\narchitectures=esp32\n",
  [`${core}/libraries/Radio/src/Radio.h`]: "#pragma once\n#if !__has_include(<esp_log.h>)\n#error the core's library was told no\n#endif\n",
  [`${core}/libraries/Radio/src/Radio.cpp`]: '#include "Radio.h"\n',
  ...Object.fromEntries(["defines", "includes", "c_flags", "cpp_flags", "S_flags", "ld_flags", "ld_scripts", "ld_libs"].map((f) => [`${sdk}/flags/${f}`, ""])),
  "outside/secret.h": "#define SECRET 42\n",
});
for (const [i, n] of ["gcc", "g++"].entries()) {
  put({ [`${x32}/bin/xtensa-esp-elf-${n}`]: `#!/bin/sh
read= make= out= was=
for a; do
  shift
  case "$was" in -o) out=$a ;; esac
  was=$a
  case "$a" in -E|-M) read=1 ;; -S|-c) make=1 ;; -mdynconfig=*) continue ;; esac
  set -- "$@" "$a"
done
[ -n "$read" ] && exec ${gcc?.[i]} -nostdinc "$@"
[ -n "$make" ] && { : > "$out"; exit 0; }
exit 1
` });
}
put({ [`${x32}/bin/xtensa-esp-elf-gcc-ar`]: '#!/bin/sh\n: > "$2"\n' });
for (const n of ["gcc", "g++", "gcc-ar"]) chmodSync(join(home, x32, "bin", `xtensa-esp-elf-${n}`), 0o755);

const tools: Toolchain = { core: join(home, core), coreVersion: "3.3.8", bin: join(home, x32, "bin"), gcc: join(home, x32), sdk: join(home, sdk), label: "Arduino core for the ESP32 3.3.8" };
const LOOP = "\nvoid setup() {}\nvoid loop() {}\n";
/** Without the fence: what is tried here is the check behind it. */
const build = async (sources: Record<string, string>, ...libraries: string[]) =>
  (await buildProgram(tools, "p", "p.ino", sources, "h", { target: "esp32", fence: false, libraries: [join(home, core, "libraries"), ...libraries.map((l) => join(home, l))] })).build.problems;
const said = async (...a: Parameters<typeof build>) => (await build(...a)).map((p) => p.text);

describe.skipIf(!gcc)("what a program for an ESP32 may read", () => {
  it("its own headers, in several files, C and C++", async () => {
    expect(await said({
      "p.ino": `#include "motor.h"\n#include "pins.h"${LOOP}`, "motor.h": '#pragma once\n#include "pins.h"\nint speed(int);\n', "pins.h": "#pragma once\n#define LEFT 14\n",
      "motor.cpp": '#include "motor.h"\nint speed(int v) { return v + LEFT; }\n', "ramp.c": '#include "pins.h"\nint ramp(void) { return LEFT; }\n',
    })).toEqual([LINK]);
  });
  it("a library from outside the core, and one of the core's that asks", async () => {
    put({ "mine/Wheels/Wheels.h": '#pragma once\n#include "turn.h"\n', "mine/Wheels/turn.h": "int turn();\n", "mine/Wheels/Wheels.cpp": '#include "Wheels.h"\nint turn() { return 1; }\n' });
    expect(await said({ "p.ino": `#include <Wheels.h>\n#include "own.h"${LOOP}`, "own.h": "" }, "mine")).toEqual([LINK]);
    expect(await said({ "p.ino": `#include <Radio.h>\n#include <Wheels.h>\n#include "own.h"${LOOP}`, "own.h": "" }, "mine")).toEqual([LINK]);
  });
  it("a header of its own with the name of one of the core's isn't read by the core", async () => {
    expect(await said({ "p.ino": `#include "esp_log.h"${LOOP}`, "esp_log.h": "#if __has_inc\\\nlude(<x>)\n#endif\n" })).not.toContain(LINK);
    expect(await said({ "p.ino": LOOP, "cstddef.h": "", "esp_log.h": "#error the program's\n" })).toEqual([LINK]);
  });

  const there = join(home, "outside/secret.h"), not = join(home, "outside/no-such-file.h");
  const ask = (f: string, word = "include") => `#define C(a, b) a##b\n#if C(__has_, ${word})("${f}")\n#error YES\n#else\n#error NO\n#endif\n`;
  const ways: Record<string, (f: string) => string> = {
    "asked by a macro": (f) => ask(f),
    "asked for the next one": (f) => ask(f, "include_next"),
    "asked to be put in": (f) => ask(f, "embed"),
    "asked after pop_macro": (f) => `#pragma pop_macro("__has_include")\n${ask(f)}`,
    "read": (f) => `#include "${f}"\n#ifdef SECRET\n#error YES\n#endif\n`,
    "read by a way up": (f) => `#include "${"../".repeat(12)}${f.slice(1)}"\n#ifdef SECRET\n#error YES\n#endif\n`,
    "read by a macro": (f) => `#define F "${f}"\n#include F\n#ifdef SECRET\n#error YES\n#endif\n`,
  };
  for (const [name, way] of Object.entries(ways)) {
    it(`nothing outside: a file there and one that isn't give the same answer, ${name}`, async () => {
      const places: Record<string, (f: string) => ReturnType<typeof build>> = {
        "the program": (f) => build({ "p.ino": way(f) + LOOP }),
        "its own header": (f) => build({ "p.ino": `#include "own.h"${LOOP}`, "own.h": way(f) }),
        "its own header, in C": (f) => build({ "p.ino": LOOP, "own.h": way(f), "more.c": '#include "own.h"\n' }),
        "a library from outside": (f) => (put({ "ask/Ask/Ask.h": way(f) }), build({ "p.ino": `#include <Ask.h>${LOOP}` }, "ask")),
      };
      for (const [where, of] of Object.entries(places)) {
        const yes = await of(there), no = await of(not);
        expect(yes, where).toEqual(no);
        expect(yes.map((p) => p.text), where).not.toContain(LINK);
        expect(JSON.stringify(yes), where).not.toMatch(/YES|SECRET|secret/);
      }
    });
  }
  it("a library from outside that one of the core's reads, while the compiler still answers, isn't built, whatever it asks", async () => {
    for (const f of [there, not]) {
      put({ "helps/Helper/Helper.h": `#pragma once\n#if __has_include("${f}")\n#error YES\n#endif\n` });
      expect(await said({ "p.ino": `#include <Net.h>${LOOP}` }, "helps"), f).toEqual([LIBRARY]);
    }
    put({ "helps/Helper/Helper.h": "#pragma once\n" });
    expect(await said({ "p.ino": `#include <Net.h>${LOOP}` }, "helps")).toEqual([LIBRARY]);
  });
});
