/**
 * A part's 3D shape when KiCad's own model isn't on this computer (0550): drawn from its footprint by Qixi's own
 * generators (D0430: resistors, capacitors, LEDs, diodes, common IC packages, pin headers, electrolytics), so a board
 * isn't bare where there is no KiCad. Nothing is downloaded and nothing is written into the knowledge base; the file
 * is kept in the cache, where it is safe to delete. A part no generator covers stays without.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Footprint, generateModel, generatorFamily, LED_COLOURS, MODEL_GENERATOR_VERSION } from "@zhinu/core";
import { meshCacheDir } from "./step-mesh.ts";

export function drawnModel(ref: { library: string; name: string }, footprint: (libId: string) => Footprint | undefined, value?: string): { file: string; step: string } | undefined {
  const libId = `${ref.library.replace(/\.3dshapes$/, "")}:${ref.name}`;
  if (!generatorFamily(libId)) return undefined;
  const fp = footprint(libId);
  if (!fp) return undefined;
  // Only an LED's colour is taken from the value: nothing is printed on a part that nobody chose.
  const colour = /^LED_/.test(ref.name) && value ? (Object.keys(LED_COLOURS) as (keyof typeof LED_COLOURS)[]).find((c) => new RegExp(`\\b${c}\\b`, "i").test(value)) : undefined;
  try {
    const { step } = generateModel(libId, fp, colour ? { colour } : {});
    const hash = createHash("sha256").update(step).digest("hex").slice(0, 16);
    const file = join(dirname(meshCacheDir()), "drawn-models", `v${MODEL_GENERATOR_VERSION}-${hash}`, `${ref.name}.step`);
    if (!existsSync(file)) mkdirSync(dirname(file), { recursive: true }), writeFileSync(file, step);
    return { file, step };
  } catch {
    return undefined; // an unusual footprint under a standard name: without, as before
  }
}
