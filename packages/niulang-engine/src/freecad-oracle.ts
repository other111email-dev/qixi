/**
 * FreeCAD as the test oracle (Niulang D0005 §4, hard rule 5; like kicad-cli
 * for Zhinü, Zhinü D0014): hand FreeCAD our STEP files and read back what it
 * sees (volume, area, topology counts, validity). Tests skip when FreeCAD
 * isn't installed.
 *
 * Which FreeCAD: `FREECADCMD` (a native `freecadcmd`), else the Flatpak
 * `org.freecad.FreeCAD` (1.1.4 when tested). The Flatpak sees the home
 * folder but not the host's /tmp, so files go under ~/.cache/niulang.
 * Pattern from the engine spike's `freecad_oracle.py`.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface FreecadView {
  volume: number;
  area: number;
  solids: number;
  faces: number;
  edges: number;
  vertices: number;
  valid: boolean;
}

function command(): { cmd: string; args: (script: string, env: Record<string, string>) => string[] } | undefined {
  const own = process.env.FREECADCMD;
  if (own) return { cmd: own, args: (s) => [s] };
  const r = spawnSync("flatpak", ["info", "org.freecad.FreeCAD"], { encoding: "utf8" });
  if (r.status !== 0) return undefined;
  return { cmd: "flatpak", args: (s, env) => ["run", ...Object.entries(env).map(([k, v]) => `--env=${k}=${v}`), "--command=freecadcmd", "org.freecad.FreeCAD", s] };
}

let cached: ReturnType<typeof command> | null = null;
/** Is a FreeCAD to ask there? */
export function freecadAvailable(): boolean {
  if (cached === null) cached = command();
  return !!cached;
}

const SCRIPT = `import json, os, Part
res = {}
for p in os.environ["NIULANG_ORACLE_FILES"].split(":"):
    s = Part.read(p)
    res[os.path.basename(p)] = {"volume": s.Volume, "area": s.Area, "solids": len(s.Solids), "faces": len(s.Faces), "edges": len(s.Edges), "vertices": len(s.Vertexes), "valid": s.isValid()}
with open(os.environ["NIULANG_ORACLE_OUT"], "w") as f:
    json.dump(res, f)
`;

/** Read STEP texts (name → text) in FreeCAD; returns what it sees, by name. */
export function freecadRead(steps: Record<string, string>, timeoutMs = 120_000): Record<string, FreecadView> {
  if (!freecadAvailable()) throw new Error("FreeCAD isn't installed (set FREECADCMD or install the org.freecad.FreeCAD Flatpak)");
  const base = join(homedir(), ".cache", "niulang", "freecad-oracle");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "run-"));
  try {
    const files = Object.entries(steps).map(([name, text]) => {
      const p = join(dir, name.endsWith(".step") ? name : `${name}.step`);
      writeFileSync(p, text);
      return p;
    });
    const script = join(dir, "oracle.py");
    writeFileSync(script, SCRIPT);
    const out = join(dir, "out.json");
    const env = { NIULANG_ORACLE_FILES: files.join(":"), NIULANG_ORACLE_OUT: out, FREECAD_USER_HOME: dir }; // its settings go in the throwaway folder too
    execFileSync(cached!.cmd, cached!.args(script, env), { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs });
    const res = JSON.parse(readFileSync(out, "utf8")) as Record<string, FreecadView>;
    return Object.fromEntries(Object.keys(steps).map((n) => [n, res[n.endsWith(".step") ? n : `${n}.step`]!]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Run a Python script in FreeCAD (FreeCADCmd: App only, no GUI) and read the JSON it writes to the path in
 * `os.environ["NIULANG_ORACLE_OUT"]`. For oracles that build the same model with FreeCAD's own features
 * (PartDesign Pad, Pocket, Fillet, Chamfer: Niulang D0031), not just read our STEP.
 */
export function freecadRun<T = unknown>(python: string, timeoutMs = 180_000): T {
  if (!freecadAvailable()) throw new Error("FreeCAD isn't installed (set FREECADCMD or install the org.freecad.FreeCAD Flatpak)");
  const base = join(homedir(), ".cache", "niulang", "freecad-oracle");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "run-"));
  try {
    const script = join(dir, "oracle.py");
    writeFileSync(script, python);
    const out = join(dir, "out.json");
    const env = { NIULANG_ORACLE_OUT: out, FREECAD_USER_HOME: join(dir, "home") }; // never the person's own settings
    mkdirSync(env.FREECAD_USER_HOME);
    const ran = spawnSync(cached!.cmd, cached!.args(script, env), { env: { ...process.env, ...env }, encoding: "utf8", timeout: timeoutMs });
    if (ran.error || ran.status !== 0 || !existsSync(out)) throw new Error(`FreeCAD gave no answer${ran.error ? ` (${ran.error.message})` : ran.status ? ` (exit ${ran.status})` : ""}: ${`${ran.stderr || ran.stdout}`.trim().slice(-1500) || "it said nothing"}`); // it exits 0 after a script error
    return JSON.parse(readFileSync(out, "utf8")) as T;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
