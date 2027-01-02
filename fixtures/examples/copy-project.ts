/** A project made by an example's build, copied to where it ships from: its cells' folders without `.cell` (Qixi Q0577), which adding the example puts on (packages/server/src/examples.ts). */
import { cpSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { cellNameOf, hasCellExt } from "../../packages/kb/src/index.ts";

export function copyProject(from: string, out: string): void {
  rmSync(out, { recursive: true, force: true });
  cpSync(from, out, { recursive: true });
  for (const n of readdirSync(out).filter(hasCellExt)) renameSync(join(out, n), join(out, cellNameOf(n)));
}
