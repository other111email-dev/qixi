/**
 * Meshes left without their STEP (batch 41 m1, Niulang 0238 amending D0113). A STEP's mesh (`<step>.mesh`) is derived
 * for the 3D views and goes with its STEP; one whose STEP is gone (deleted, moved, renamed by hand or by another tool)
 * is never read again. `zhinu kb check` lists them; `zhinu kb check --fix` removes them (a mesh is always safe to delete:
 * the server makes it again from its STEP).
 */
import { type Dirent, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export interface OrphanMeshFinding { severity: "warning"; code: "orphan-mesh"; path: string; message: string }

/** Folders never walked: version control, dependencies, and this machine's `_kb/local` (backups, trash, index). */
const SKIP = new Set([".git", "node_modules"]);

/** Every `<file>.mesh` under the knowledge base whose `<file>` isn't there, as knowledge base paths. */
export function orphanMeshes(kb: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(join(kb, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (SKIP.has(e.name) || r === "_kb/local") continue;
        walk(r);
      } else if (e.name.endsWith(".mesh") && e.name.length > 5 && !existsSync(join(kb, r.slice(0, -5)))) out.push(r);
    }
  };
  walk("");
  return out.sort();
}

export function orphanMeshFindings(kb: string): OrphanMeshFinding[] {
  return orphanMeshes(kb).map((path) => ({ severity: "warning", code: "orphan-mesh", path, message: `a 3D view's mesh whose STEP (${path.slice(0, -5).split("/").pop()}) isn't there any more: nothing reads it; zhinu kb check --fix removes it` }));
}

/** Remove the meshes `orphanMeshes` finds; returns them. */
export function removeOrphanMeshes(kb: string): string[] {
  const gone = orphanMeshes(kb);
  for (const r of gone) rmSync(join(kb, r), { force: true });
  return gone;
}
