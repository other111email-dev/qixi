/**
 * Footprint 3D model files (D0303, D0304): a `(model …)` path resolved on this computer, never
 * downloaded (hard rule 1, D0009). Like KiCad 9.0.8's common/filename_resolver.cpp,
 * FILENAME_RESOLVER::ResolvePath: expand `${VAR}` / `$(VAR)` first, use the result when it exists,
 * else try it relative to the project (`${KIPRJMOD}`), else relative to the 3D model folder. The
 * 3D-model variables (`KICAD9_3DMODEL_DIR`, and 8/7/6 for older footprints) mean KiCad's installed
 * `3dmodels` folder when they aren't set. Reimplemented from reading the source (D0023).
 *
 * Ours (D0304): a `.step` / `.stp` next to a `.wrl` is read instead (the 3D view reads STEP only), and
 * only files inside the model folder, the project, the design's folder or the workspace are served.
 * Results are cached per path (the bytes, up to a total size).
 *
 * Batch 22 H1 (D0426): KiCad library models fetched into the workspace (`common/models3d/files/kicad/<tag>/`) stand
 * in for KiCad's model folder after it (`fetched`), so a footprint's `${KICAD9_3DMODEL_DIR}/…` path resolves with no
 * KiCad installed. A miss for a KiCad library path says it can be fetched (`fetchable`).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { KICAD_MODELS, kicadModelRef, modelFileCandidates } from "@zhinu/core";
import { kicadFootprintDir } from "./export.ts";
import { isInside } from "@zhinu/kb-host";

const MODEL_VARS = ["KICAD9_3DMODEL_DIR", "KICAD8_3DMODEL_DIR", "KICAD7_3DMODEL_DIR", "KICAD6_3DMODEL_DIR", "KISYS3DMOD", "KICAD_3DMODEL_DIR"];

/** KiCad's installed 3D model folder: the variable when set, else the usual places, else next to the footprints. */
export function kicad3dModelDir(): string | undefined {
  for (const v of MODEL_VARS) {
    const set = process.env[v];
    if (set) return existsSync(set) ? set : undefined;
  }
  const fp = kicadFootprintDir();
  const candidates = [
    "/usr/share/kicad/3dmodels",
    "/usr/local/share/kicad/3dmodels",
    "/var/lib/flatpak/app/org.kicad.KiCad/current/active/files/share/kicad/3dmodels",
    "/Applications/KiCad/KiCad.app/Contents/SharedSupport/3dmodels",
    "C:\\Program Files\\KiCad\\9.0\\share\\kicad\\3dmodels",
    ...(fp ? [join(dirname(fp), "3dmodels")] : []),
  ];
  return candidates.find((d) => existsSync(d));
}

export interface ModelRoots {
  /** KiCad's 3D model folder (default: kicad3dModelDir()). */
  modelDir?: string;
  /** `${KIPRJMOD}`: the KiCad project's folder (the design's source), else its folder in the workspace. */
  project?: string;
  /** Other folders a model may be in (the design's folder, the workspace). */
  others?: string[];
  /** Folders standing in for KiCad's model folder, after it: models fetched into the workspace (D0426). */
  fetched?: string[];
}

export type ModelResult = { found: true; file: string; base64: string } | { found: false; reason: string; tried: string[]; fetchable?: { library: string; name: string; tag: string } };

const CACHE_BYTES = 96 * 1024 * 1024;
const MAX_FILE = 64 * 1024 * 1024;

export class ModelFiles {
  private cache = new Map<string, ModelResult & { size: number }>();
  private bytes = 0;

  /** `${VAR}` and `$(VAR)` expanded (ExpandEnvVarSubstitutions): model variables to the model folder, KIPRJMOD to the project, others from the environment. */
  expand(path: string, roots: ModelRoots, modelDir = roots.modelDir): string | undefined {
    let missing = false;
    const out = path.replace(/\\/g, "/").replace(/\$\{([^}]+)\}|\$\(([^)]+)\)/g, (_, a: string | undefined, b: string | undefined) => {
      const v = (a ?? b)!;
      const value = v === "KIPRJMOD" ? roots.project : MODEL_VARS.includes(v) ? modelDir : process.env[v];
      if (!value) missing = true;
      return value ?? "";
    });
    return missing ? undefined : out;
  }

  resolve(path: string, roots: ModelRoots = {}): ModelResult {
    const r: ModelRoots = { ...roots, modelDir: roots.modelDir ?? kicad3dModelDir() };
    const key = JSON.stringify([path, r.modelDir, r.project, r.others, r.fetched]);
    const hit = this.cache.get(key);
    if (hit) {
      // Most recently used last.
      this.cache.delete(key);
      this.cache.set(key, hit);
      const { size: _, ...res } = hit;
      return res;
    }
    const res = this.find(path, r);
    const size = res.found ? res.base64.length : 0;
    this.cache.set(key, { ...res, size });
    this.bytes += size;
    for (const [k, v] of this.cache) {
      if (this.bytes <= CACHE_BYTES) break;
      this.cache.delete(k);
      this.bytes -= v.size;
    }
    return res;
  }

  /** Forget cached lookups (a model was fetched into the workspace). */
  clear(): void {
    this.cache.clear();
    this.bytes = 0;
  }

  private find(path: string, r: ModelRoots): ModelResult {
    const res = this.findIn(path, r);
    if (res.found) return res;
    // A KiCad library path not found here: it can be fetched from KiCad's library (models3d.fetchKicad).
    if (/\$[{(](KICAD\d*_3DMODEL_DIR|KISYS3DMOD)[})]/.test(path)) {
      try {
        const { library, name } = kicadModelRef({ path });
        return { ...res, fetchable: { library, name, tag: KICAD_MODELS.tag } };
      } catch {
        return res;
      }
    }
    return res;
  }

  private findIn(path: string, r: ModelRoots): ModelResult {
    if (!path.trim()) return { found: false, reason: "The footprint names no 3D model file", tried: [] };
    if (/^kicad-embed:\/\//.test(path)) return { found: false, reason: "The model is embedded in a KiCad file, which Zhinü doesn't read yet", tried: [] };
    const bases: string[] = [];
    const modelDirs = [r.modelDir, ...(r.fetched ?? [])].filter((d): d is string => !!d);
    for (const md of modelDirs.length ? modelDirs : [undefined]) {
      const expanded = this.expand(path, r, md);
      if (expanded === undefined) continue;
      if (isAbsolute(expanded)) bases.push(expanded);
      else for (const d of [r.project, md, ...(r.others ?? [])]) if (d) bases.push(join(d, expanded));
    }
    if (!bases.length) {
      const what = path.match(/\$\{([^}]+)\}|\$\(([^)]+)\)/);
      return { found: false, reason: modelDirs.length || !what ? `Can't resolve ${path} on this computer` : `KiCad's 3D models aren't installed on this computer (set ${what[1] ?? what[2]}, or fetch the model from KiCad's library)`, tried: [] };
    }
    const allowed = [r.modelDir, ...(r.fetched ?? []), r.project, ...(r.others ?? [])].filter((d): d is string => !!d).map((d) => normalize(d));
    const inside = (f: string) => allowed.some((d) => isInside(f, d, { orSame: true }));
    const tried: string[] = [];
    let vrmlOnly = false;
    for (const base of new Set(bases)) {
      for (const f of modelFileCandidates(normalize(base))) {
        tried.push(f);
        if (!existsSync(f) || !statSync(f).isFile()) continue;
        if (!inside(f)) return { found: false, reason: `${f} is outside KiCad's 3D models and the design's folders, so it isn't read`, tried };
        if (!/\.(step|stp)$/i.test(f)) {
          vrmlOnly = true;
          continue;
        }
        if (statSync(f).size > MAX_FILE) return { found: false, reason: `${f} is too large to show (over 64 MB)`, tried };
        return { found: true, file: f, base64: readFileSync(f).toString("base64") };
      }
    }
    return { found: false, reason: vrmlOnly ? "Only a VRML (.wrl) model is installed, and the 3D view reads STEP" : `No model file at ${tried[0] ?? path}`, tried };
  }
}
