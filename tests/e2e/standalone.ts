/**
 * What the e2e specs need from outside Qixi (batch 38 b1, Qixi Q0041): KiCad's demo designs (test data), its symbol and
 * footprint libraries, ngspice. Qixi itself runs without them (scripts/standalone-check.sh); a spec that uses one on
 * purpose skips with the reason below when it isn't installed, as kicad-oracle does.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { KICAD_DEMOS } from "./demos.ts";

const firstDir = (dirs: (string | undefined)[]) => dirs.find((d): d is string => !!d && existsSync(d));

/** KiCad's ecc83 demo (and the other installed demos) as test data. */
export const HAS_KICAD_DEMOS = existsSync(join(KICAD_DEMOS, "ecc83"));
export const NO_KICAD_DEMOS = "uses KiCad's demo designs as test data, and KiCad isn't installed here (scripts/standalone-check.sh)";

/** KiCad's symbol libraries (placing Device:R, an op-amp from Amplifier_Operational, …). */
export const HAS_KICAD_SYMBOLS = !!firstDir([process.env["KICAD9_SYMBOL_DIR"], process.env["KICAD_SYMBOL_DIR"], "/usr/share/kicad/symbols", "/usr/local/share/kicad/symbols"]);
export const NO_KICAD_SYMBOLS = "places parts from KiCad's symbol libraries, which aren't installed here (scripts/standalone-check.sh)";

/** KiCad's footprint libraries (comparing a generated footprint with KiCad's own). */
export const HAS_KICAD_FOOTPRINTS = !!firstDir([process.env["KICAD9_FOOTPRINT_DIR"], process.env["KICAD_FOOTPRINT_DIR"], "/usr/share/kicad/footprints", "/usr/local/share/kicad/footprints"]);
export const NO_KICAD_FOOTPRINTS = "compares with KiCad's footprint libraries, which aren't installed here (scripts/standalone-check.sh)";

/** ngspice: the program on the PATH, or KiCad's shared library (what packages/server/src/sim/ngspice.ts looks for). */
export const HAS_NGSPICE = (() => {
  if (process.env["ZHINU_NGSPICE"] && process.env["ZHINU_NGSPICE"] !== "none" && existsSync(process.env["ZHINU_NGSPICE"])) return true;
  try {
    execFileSync("ngspice", ["--version"], { stdio: "ignore", timeout: 5_000 });
    return true;
  } catch {
    /* not on the PATH */
  }
  return ["/usr/lib/x86_64-linux-gnu/libngspice.so.0", "/usr/lib/libngspice.so.0", "/usr/local/lib/libngspice.so", "/usr/lib64/libngspice.so.0", "/opt/homebrew/lib/libngspice.dylib", "/usr/local/lib/libngspice.dylib", "/Applications/KiCad/KiCad.app/Contents/Frameworks/libngspice.dylib"].some((p) => existsSync(p));
})();
export const NO_NGSPICE = "runs a simulation, and ngspice isn't installed here (scripts/standalone-check.sh)";

/** KiCad's ecc83 demo board, which Niulang's demo knowledge base (fixtures/niulang/ecc83-kb) reads in place (GPL, never copied). */
export const HAS_ECC83_BOARD = existsSync("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_pcb");
export const NO_ECC83_BOARD = "Niulang's demo reads KiCad's ecc83 board in place, and KiCad isn't installed here: the board item is empty (scripts/standalone-check.sh)";
