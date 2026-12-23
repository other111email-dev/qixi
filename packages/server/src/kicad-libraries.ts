/**
 * Where KiCad 9's symbol and footprint libraries are read from (Zhinü D0523, batch 43 a1; before it D0335, D0177):
 *
 * 1. a folder named in KiCad's own variable (KICAD9_SYMBOL_DIR / KICAD_SYMBOL_DIR, KICAD9_FOOTPRINT_DIR /
 *    KICAD_FOOTPRINT_DIR). One that is set is the only one looked at, even when its folder is missing (then: none);
 * 2. a KiCad 9 installed in the usual place (Linux packages, Flatpak, macOS, Windows);
 * 3. the copy that ships with Qixi (scripts/fetch-kicad-libraries.mjs: pinned version, KiCad's files unchanged):
 *    $QIXI_KICAD_LIBRARIES (a folder, or `none`), else the packaged app's resources/kicad, else a source checkout's
 *    vendor/kicad-libraries.
 *
 * 2 and 3 count only when the folder holds a library: an empty one (left behind when KiCad was removed) hides nothing.
 * Symbols and footprints are looked up apart, since Linux packages install them apart. Offline: only the disk is read.
 */
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

export type KicadLibraryKind = "symbols" | "footprints";
export interface KicadLibraryFolder {
  dir: string;
  /** Named in a variable, a KiCad on this computer, or Qixi's own copy. */
  from: "named" | "installed" | "shipped";
}

const VARIABLES: Record<KicadLibraryKind, string[]> = {
  symbols: ["KICAD9_SYMBOL_DIR", "KICAD_SYMBOL_DIR"],
  footprints: ["KICAD9_FOOTPRINT_DIR", "KICAD_FOOTPRINT_DIR"],
};

/** KiCad 9's data folders where its installers put them. */
const INSTALLED = [
  "/usr/share/kicad",
  "/usr/local/share/kicad",
  "/var/lib/flatpak/app/org.kicad.KiCad/current/active/files/share/kicad",
  "/Applications/KiCad/KiCad.app/Contents/SharedSupport",
  "C:\\Program Files\\KiCad\\9.0\\share\\kicad",
];

/** Does this folder hold at least one library of this kind? */
export function holdsLibraries(kind: KicadLibraryKind, dir: string): boolean {
  try {
    return readdirSync(dir).some((n) => n.endsWith(kind === "symbols" ? ".kicad_sym" : ".pretty"));
  } catch {
    return false;
  }
}

/** Qixi's own copy (a folder with symbols/ and footprints/), or undefined when this Qixi has none. */
export function shippedKicadLibraries(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const named = env["QIXI_KICAD_LIBRARIES"];
  if (named) return named !== "none" && existsSync(named) ? named : undefined;
  const resources = (process as { resourcesPath?: string }).resourcesPath;
  return [...(resources ? [join(resources, "kicad")] : []), resolve(import.meta.dirname, "../../../vendor/kicad-libraries")].find((d) => existsSync(d));
}

/** The folder KiCad's symbols or footprints are read from; undefined when there is none. */
export function kicadLibraryFolder(kind: KicadLibraryKind, env: NodeJS.ProcessEnv = process.env, installed: readonly string[] = INSTALLED): KicadLibraryFolder | undefined {
  const set = VARIABLES[kind].map((v) => env[v]).find((v) => !!v);
  if (set) return existsSync(set) ? { dir: set, from: "named" } : undefined;
  const found = installed.map((d) => join(d, kind)).find((d) => holdsLibraries(kind, d));
  if (found) return { dir: found, from: "installed" };
  const own = shippedKicadLibraries(env);
  const dir = own && join(own, kind);
  return dir && holdsLibraries(kind, dir) ? { dir, from: "shipped" } : undefined;
}
