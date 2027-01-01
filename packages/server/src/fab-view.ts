/**
 * The fab view of a written fab folder (batch 14 item 26, D0338): what Items → Outputs → Fab files opens instead
 * of the folder. The Gerbers and drill files are read back as they are on disk (a zip's members too, as JLC's
 * package keeps them) through the same importer as any fab package (@zhinu/board importFabPackage), so the
 * board view draws what the fab will get, not the layout they came from. Also the file list by kind, the drill
 * sizes and the package's README. Reads only; writes nothing (no new format).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { decodeText, detectRole, importFabPackage } from "@zhinu/board/fab";
import { type FabView, fabKinds } from "@zhinu/core";
import { readZip } from "./zip.ts";

const MAX = 60 * 1024 * 1024;

export function fabView(dir: string, path: string): FabView {
  const names = readdirSync(dir).filter((n) => !n.startsWith(".") && statSync(join(dir, n)).isFile()).sort();
  const files: FabView["files"] = [];
  const fab: { name: string; data: Uint8Array }[] = [];
  const warnings: string[] = [];
  let readme: string | undefined;
  let total = 0;
  const take = (name: string, data: Uint8Array, inZip?: string) => {
    const kind = fabKinds([name])[0]?.label;
    files.push({ name, bytes: data.byteLength, ...(kind ? { kind } : {}), ...(inZip ? { inZip } : {}) });
    if (kind === "Gerbers" || kind === "Drill" || (!kind && !/\.(txt|md|json|csv|zip|pdf)$/i.test(name))) {
      const role = detectRole(name, decodeText(data)).kind;
      if (role === "gerber" || role === "drill") fab.push({ name, data });
    }
  };
  for (const n of names) {
    const full = join(dir, n);
    total += statSync(full).size;
    if (total > MAX) {
      warnings.push(`Only the first ${MAX / 1024 / 1024} MB of files were read.`);
      break;
    }
    const data = new Uint8Array(readFileSync(full));
    if (/readme.*\.txt$/i.test(n)) readme = decodeText(data);
    if (/\.zip$/i.test(n)) {
      files.push({ name: n, bytes: data.byteLength, kind: "Archive" });
      try {
        for (const e of readZip(data)) take(e.name, e.data, n);
      } catch (err) {
        warnings.push(`${n}: ${(err as Error).message}`);
      }
    } else take(n, data);
  }
  let board: FabView["board"] = null;
  if (fab.length) {
    try {
      board = importFabPackage(fab);
    } catch (err) {
      warnings.push(`The Gerbers didn't read back: ${(err as Error).message}`);
    }
  } else warnings.push("No Gerber or drill files in this folder.");
  // Drill sizes as the fab reads them back: plated / not, diameter, how many.
  const drills = new Map<string, { mm: number; plated: boolean; count: number }>();
  const hole = (mm: number, plated: boolean) => {
    const k = `${plated ? "P" : "N"}${mm.toFixed(3)}`;
    const d = drills.get(k) ?? { mm: Number(mm.toFixed(3)), plated, count: 0 };
    d.count++;
    drills.set(k, d);
  };
  for (const f of board?.footprints ?? []) for (const p of f.pads) if (p.drill) hole(Math.min(p.drill.w, p.drill.h), p.kind !== "npth");
  for (const v of board?.vias ?? []) hole(v.drill, true);
  return {
    path,
    dir,
    board,
    files,
    drills: [...drills.values()].sort((a, b) => Number(b.plated) - Number(a.plated) || a.mm - b.mm),
    ...(readme ? { readme } : {}),
    warnings,
  };
}
