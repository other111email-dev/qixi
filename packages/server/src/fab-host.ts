/**
 * Fab files for the open design (D0275, D0276): Gerber X2 + Excellon from Zhinü's own writers
 * (@zhinu/board `writeFabFiles`), from the same layout the DRC checks (drc-host.ts `drcLayout`: the
 * design's own layout database, else its .kicad_pcb, else its board). An IC cell (the GF180 sample)
 * writes GDS through the same call. Files go to `<design>/exports/fab/` unless a folder is given; the
 * last result is kept per design for the board view's Fab files section (`layout.fab.get`).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { writeFabFiles } from "@zhinu/board";
import type { FabFilesResult } from "@zhinu/core";
import { drcLayout, type DrcEnv } from "./drc-host.ts";

const last = new Map<string, FabFilesResult>();
export const lastFabFiles = (designId: string): FabFilesResult | undefined => last.get(designId);

export async function writeDesignFabFiles(
  env: DrcEnv,
  opts: { dir?: string; defaultDir: string; layers?: string[]; sample?: "gf180"; by: string },
): Promise<FabFilesResult> {
  const { db, from, files: sources } = await drcLayout(env, opts.sample);
  const dir = resolve(opts.dir ?? opts.defaultDir);
  const name = ((sources[0] ? basename(sources[0]) : undefined) ?? db.top).replace(/\.(kicad_pcb|json)$/, "").replace(/[^\w.-]+/g, "_") || "board";
  const out = writeFabFiles(db, { name, date: new Date().toISOString(), ...(opts.layers ? { layers: opts.layers } : {}) });
  mkdirSync(dir, { recursive: true });
  for (const f of out.files) writeFileSync(join(dir, f.name), f.bytes ?? f.text ?? "");
  const result: FabFilesResult = {
    designId: env.designId,
    dir,
    from,
    technology: out.technology,
    files: out.files.map((f) => ({ name: f.name, kind: f.kind, what: f.what, summary: f.summary })),
    warnings: out.warnings,
    text: `${out.text}\nIn ${dir}.`,
    at: new Date().toISOString(),
    by: opts.by,
  };
  if (!opts.sample) last.set(env.designId, result);
  return result;
}
