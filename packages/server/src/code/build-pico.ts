/**
 * Building a sketch for a Raspberry Pi Pico (D0538) with "Arduino Mbed OS RP2040 Boards" and its compiler, where the
 * Arduino IDE has installed them: read only, nothing is downloaded. The steps, the fence and the checks are build.ts's;
 * here is only what this board's boards.txt and platform.txt (4.1.5) say.
 *
 * Left out of platform.txt's flags: -g3 for the core, which only makes files bigger.
 */
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { askCli, type Kit, newest, type Toolchain } from "./build.ts";

const EXE = process.platform === "win32" ? ".exe" : "";
const CPU = ["-mcpu=cortex-m0plus", "-mthumb"];

/** The Arduino data folder that has the Pico's core and compiler, looked for as the Uno's (findToolchain), else what to do. */
export async function findPicoToolchain(env: NodeJS.ProcessEnv = process.env): Promise<Toolchain | string> {
  const home = homedir();
  const places = env["ARDUINO_PACKAGES"]
    ? [env["ARDUINO_PACKAGES"]]
    : [env["ARDUINO_DIRECTORIES_DATA"], join(home, ".arduino15"), join(home, "Library", "Arduino15"), env["LOCALAPPDATA"] && join(env["LOCALAPPDATA"], "Arduino15"), join(home, "snap", "arduino", "current", ".arduino15")].filter((x): x is string => !!x).map((d) => join(d, "packages", "arduino"));
  const at = (pk: string): Toolchain | undefined => {
    const v = newest(join(pk, "hardware", "mbed_rp2040")), g = newest(join(pk, "tools", "arm-none-eabi-gcc"));
    if (!v || !g) return undefined;
    const core = join(pk, "hardware", "mbed_rp2040", v), gcc = join(pk, "tools", "arm-none-eabi-gcc", g);
    if (!existsSync(join(core, "variants", "RASPBERRY_PI_PICO", "libs", "libmbed.a")) || !existsSync(join(gcc, "bin", `arm-none-eabi-gcc${EXE}`))) return undefined;
    return { core, coreVersion: v, bin: join(gcc, "bin"), gcc, label: `Arduino Mbed OS RP2040 core ${v}, arm-none-eabi-gcc ${g}` };
  };
  for (const p of places) {
    const t = at(p);
    if (t) return t;
  }
  const cli = env["ARDUINO_PACKAGES"] ? undefined : (env["PATH"] ?? "").split(delimiter).filter(Boolean).map((d) => join(d, `arduino-cli${EXE}`)).find((f) => existsSync(f));
  const dir = cli && (await askCli(cli)).trim(), t = dir && !dir.includes("\n") ? at(join(dir, "packages", "arduino")) : undefined;
  if (t) return t;
  return "The Pico's compiler isn't on this computer. Install it with the Arduino IDE (Boards Manager: Arduino Mbed OS RP2040 Boards), or load a program built elsewhere";
}

export function picoKit(t: Toolchain): Kit {
  const src = join(t.core, "cores", "arduino"), variant = join(t.core, "variants", "RASPBERRY_PI_PICO");
  return {
    prefix: "arm-none-eabi",
    common: [
      `@${join(variant, "defines.txt")}`, "-DARDUINO_ARCH_RP2040", ...CPU, "-DARDUINO=10819", "-DARDUINO_RASPBERRY_PI_PICO", "-DARDUINO_ARCH_MBED_RP2040", "-DARDUINO_ARCH_MBED", "-nostdlib",
      `-I${src}`, `-I${variant}`, `-I${join(src, "api", "deprecated")}`, `-I${join(src, "api", "deprecated-avr-comp")}`, `-iprefix${src}/`, `@${join(variant, "includes.txt")}`,
    ],
    c: [`@${join(variant, "cflags.txt")}`], cxx: [`@${join(variant, "cxxflags.txt")}`],
    machine: CPU, own: [], ownC: [],
    sources: () => {
      const out: { from: string; name: string }[] = [];
      const go = (dir: string, rel: string) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          if (e.isDirectory()) go(join(dir, e.name), `${rel}${e.name}-`);
          else if (e.isFile() && /\.(c|cpp|S)$/.test(e.name)) out.push({ from: join(dir, e.name), name: `${rel}${e.name}` });
        }
      };
      go(src, "core-");
      go(variant, "variant-");
      return out;
    },
    also: [["-E", "-P", "-x", "c", join(variant, "linker_script.ld"), "-o", "link.ld"]],
    link: (objects, core) => [
      "-Wl,--gc-sections", "-w", "-Wl,--as-needed", `@${join(variant, "ldflags.txt")}`, `-T${join(core, "link.ld")}`, "--specs=nosys.specs", "-o", "out.elf", ...objects,
      "-Wl,--whole-archive", join(core, "core.a"), join(variant, "libs", "libmbed.a"), "-Wl,--no-whole-archive", "-Wl,--start-group", "-lstdc++", "-lsupc++", "-lm", "-lc", "-lgcc", "-lnosys", "-Wl,--end-group",
    ],
    // mbed_retarget.h asks for this file with __has_include, which the guard takes away; without it `struct stat` would be another one than the core's.
    after: "#define HAVE_SYS_STAT_H\n#include <sys/stat.h>\n",
    hex: false, architecture: "mbed_rp2040", chip: "Pico",
  };
}
