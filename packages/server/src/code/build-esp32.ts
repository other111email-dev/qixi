/**
 * Building a sketch for an ESP32 (Q0114) with Espressif's Arduino core and its compiler, where the Arduino IDE has
 * installed them: read only, nothing is downloaded. The steps, the fence and the checks are build.ts's; here is only what
 * this board's boards.txt and platform.txt (3.3.8, "ESP32 Dev Module") say.
 *
 * An ESP32-CAM (Q0160) is boards.txt's "AI Thinker ESP32-CAM" (`esp32cam`): the same chip, with PSRAM and one big place for the
 * program. Of its menus' first choices one isn't taken: the flash stays in mode DIO at 40 MHz, as for the other board.
 *
 * Other than there: no debug information in the .elf (6 MB with it, nearly all of it Espressif's own libraries'), since a
 * run follows no source lines yet; and the flash is put together here (live-esp32-image.ts), not by esptool.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { ESP32_CORE_TRIED, esp32OtherCore } from "@zhinu/core";
import { type Kit, newest, type Toolchain } from "./build.ts";
import { esp32Flash } from "./live-esp32-image.ts";

/**
 * Espressif's xtensa-esp32-elf-* are a small launcher: it finds its folder through /proc/self/exe, names the chip's file in
 * a variable and a flag, and starts xtensa-esp-elf-*. The fence (Linux) has no /proc, so there the compiler itself is
 * started, told the same. Elsewhere the launcher does it.
 */
const DIRECT = process.platform === "linux", CHIP_FILE = "xtensa_esp32.so", PREFIX = DIRECT ? "xtensa-esp-elf" : "xtensa-esp32-elf", CHIP = DIRECT ? [`-mdynconfig=${CHIP_FILE}`] : [];
const EXE = process.platform === "win32" ? ".exe" : "";

/** The Arduino data folder that has the ESP32's core, libraries and compiler, looked for as the Pico's, else what to do. */
export async function findEsp32Toolchain(env: NodeJS.ProcessEnv = process.env): Promise<Toolchain | string> {
  const home = homedir();
  const places = env["ARDUINO_PACKAGES"]
    ? [join(dirname(env["ARDUINO_PACKAGES"]), "esp32")]
    : [env["ARDUINO_DIRECTORIES_DATA"], join(home, ".arduino15"), join(home, "Library", "Arduino15"), env["LOCALAPPDATA"] && join(env["LOCALAPPDATA"], "Arduino15"), join(home, "snap", "arduino", "current", ".arduino15")].filter((x): x is string => !!x).map((d) => join(d, "packages", "esp32"));
  /** A core that is there, but not laid out as this build needs it. */
  let other: string | undefined;
  // Where a server's script puts them when its owner asks for them (Q0500).
  if (env["QIXI_ESP32_TOOLS"]) places.unshift(env["QIXI_ESP32_TOOLS"]);
  for (const pk of places) {
    const v = newest(join(pk, "hardware", "esp32"));
    if (!v) continue;
    const core = join(pk, "hardware", "esp32", v), tool = (n: string) => { const x = newest(join(pk, "tools", n)); return x && join(pk, "tools", n, x); };
    const gcc = tool("esp-x32"), sdk = tool("esp32-libs");
    if (!gcc || !sdk || !existsSync(join(core, "variants", "esp32", "pins_arduino.h")) || !existsSync(join(sdk, "flags", "ld_libs")) || !existsSync(join(gcc, "bin", `${PREFIX}-gcc${EXE}`)) || (DIRECT && !existsSync(join(gcc, "lib", CHIP_FILE)))) {
      other ??= v;
      continue;
    }
    return { core, coreVersion: v, bin: join(gcc, "bin"), gcc, sdk, label: `Arduino core for the ESP32 ${v}` };
  }
  if (other) return `Espressif's Arduino core ${other} is on this computer, but Qixi can't build with it: it is another version than Qixi knows, or parts of it are missing. In the Arduino IDE's Boards Manager, install esp32 by Espressif Systems, version ${ESP32_CORE_TRIED}`;
  return `The ESP32's compiler isn't on this computer. Install it with the Arduino IDE (Boards Manager: esp32 by Espressif Systems, version ${ESP32_CORE_TRIED}: the one Qixi was tried with)`;
}

/** boards.txt 3.3.8, esp32cam.build.defines. */
const CAM = ["-DBOARD_HAS_PSRAM", "-mfix-esp32-psram-cache-issue", "-mfix-esp32-psram-cache-strategy=memw"];

export function esp32Kit(t: Toolchain, cam = false): Kit {
  const src = join(t.core, "cores", "esp32"), variant = join(t.core, "variants", "esp32"), sdk = t.sdk!, flags = (n: string) => `@${join(sdk, "flags", n)}`;
  return {
    prefix: PREFIX, ...(DIRECT ? { env: { XTENSA_GNU_CONFIG: join(t.gcc, "lib", CHIP_FILE) } } : {}),
    common: [
      ...CHIP, "-Os", "-DF_CPU=240000000L", "-DARDUINO=10819", "-DARDUINO_ESP32_DEV", "-DARDUINO_ARCH_ESP32", '-DARDUINO_BOARD="ESP32_DEV"', '-DARDUINO_VARIANT="esp32"', `-DARDUINO_PARTITION_${cam ? "huge_app" : "default"}`, ...(cam ? CAM : []), "-DESP32=ESP32", "-DCORE_DEBUG_LEVEL=0", "-DARDUINO_USB_CDC_ON_BOOT=0",
      flags("defines"), "-iprefix", `${join(sdk, "include")}/`, flags("includes"), `-I${join(sdk, "dio_qspi", "include")}`, `-I${src}`, `-I${variant}`,
    ],
    // The flags files ask for debug information; the last word counts.
    c: [flags("c_flags"), "-g0"], cxx: [flags("cpp_flags"), "-g0"],
    machine: [...CHIP, flags("S_flags"), "-g0"], own: ["-DARDUINO_CORE_BUILD"], ownC: [],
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
    // A program with WiFi.h has 14 of the core's own library sources to compile the first time: over two minutes on a busy laptop.
    also: [], buildMs: 300_000, ...(esp32OtherCore(t.label) ? { note: esp32OtherCore(t.label)! } : {}),
    // The headers of the core and of ESP-IDF that a sketch meets and that leave something out when they are told no.
    asksFirst: ["#ifdef __cplusplus", "#include <cstddef>", "#endif", ...["esp_idf_version.h", "soc/soc_caps.h", "esp_log.h", "hal/log.h", "hal/regi2c_ctrl.h", "esp32/rom/cache.h", "esp_wifi_types.h"].map((h) => `#include <${h}>`), ""].join("\n"),
    link: (objects, core) => [
      // The flags ask for a list of every symbol: into a file, not into what is read as messages.
      ...CHIP, "-Wl,-Map=out.map", "-w", `-L${join(sdk, "lib")}`, `-L${join(sdk, "ld")}`, `-L${join(sdk, "dio_qspi")}`, "-Wl,--wrap=esp_panic_handler", flags("ld_flags"), flags("ld_scripts"), "-Wl,--strip-debug",
      "-Wl,--start-group", ...objects, join(core, "core.a"), flags("ld_libs"), "-Wl,--end-group", "-Wl,-EL", "-o", "out.elf",
    ],
    after: "", hex: false, architecture: "esp32", chip: "ESP32",
    image: (elf) => esp32Flash(readFileSync(join(sdk, "bin", "bootloader_dio_40m.elf")), elf, cam),
  };
}
