/**
 * kicad-cli never writes the person's KiCad settings from a test (batch 41 f1, finding F23).
 *
 * kicad-cli rewrites `<config>/9.0/kicad_common.json` on every run (even `kicad-cli version`), and many tests run it
 * directly (the kicad-cli oracle, probes like `kicad-cli version`). So every test file gets a throwaway
 * `KICAD_CONFIG_HOME`: a copy of the person's KiCad config (library tables, path variables), so kicad-cli reads the
 * same settings, made before the file runs and removed after it. Product code does the same per run
 * (packages/server/src/kicad-cli.ts); this covers the tests that spawn kicad-cli themselves, and their children.
 *
 * Where KiCad keeps its config: KiCad 9.0.8 common/paths.cpp `PATHS::CalculateUserSettingsPath` (see kicad-cli.ts).
 * Kept here, not imported from @zhinu/server: this setup runs in every package, and most don't depend on the server.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/** The real config folder, remembered across test files in one worker (each file's own copy is set in between). */
const BASE_ENV = "ZHINU_TEST_KICAD_CONFIG_BASE";

function userConfigBase(): string {
  const own = process.env["KICAD_CONFIG_HOME"];
  if (own) return own;
  if (process.platform === "darwin") return join(homedir(), "Library", "Preferences", "kicad");
  if (process.platform === "win32") return join(process.env["APPDATA"] || join(homedir(), "AppData", "Roaming"), "kicad");
  return join(process.env["XDG_CONFIG_HOME"] || join(homedir(), ".config"), "kicad");
}

/** Plain files and folders, links followed (never copied as links: kicad-cli would write through them); as kicad-cli.ts. */
function copyTree(from: string, to: string, seen = new Set<string>()): void {
  const real = realpathSync(from);
  if (seen.has(real)) return;
  seen.add(real);
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    let st;
    try {
      st = statSync(join(from, name));
    } catch {
      continue;
    }
    try {
      if (st.isDirectory()) copyTree(join(from, name), join(to, name), seen);
      else if (st.isFile()) copyFileSync(join(from, name), join(to, name));
    } catch {
      continue; // unreadable: left out, as kicad-cli.ts (batch 41 ra)
    }
  }
}

/** Point `KICAD_CONFIG_HOME` at a fresh copy of the person's KiCad config; the returned function undoes it. */
export function isolateKicadConfig(): () => void {
  const base = (process.env[BASE_ENV] ??= userConfigBase());
  const before = process.env["KICAD_CONFIG_HOME"];
  const dir = mkdtempSync(join(tmpdir(), "zhinu-kicad-config-"));
  try {
    if (existsSync(base) && base !== dir) copyTree(base, dir);
  } catch {
    /* an unreadable config folder: an empty copy (batch 41 ra) */
  }
  process.env["KICAD_CONFIG_HOME"] = dir;
  return () => {
    if (before === undefined) delete process.env["KICAD_CONFIG_HOME"];
    else process.env["KICAD_CONFIG_HOME"] = before;
    rmSync(dir, { recursive: true, force: true });
  };
}
