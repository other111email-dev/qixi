/**
 * Where designs come from (development): this repo's test designs and KiCad's
 * bundled demos. Read-only, limited to these folders.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, normalize, relative, resolve } from "node:path";
import type { DesignInfo } from "@zhinu/core";
import { isInside, relKey } from "@zhinu/kb-host";

export interface DesignSource extends DesignInfo {
  dir: string;
  /** Root schematic, relative to `dir`. */
  root: string;
  /** Made in Zhinü (lives only in the workspace, no KiCad source files). */
  own?: boolean;
  /** Zhinü's copy whose KiCad original is gone: `dir` is the copy's folder (D0058). */
  copyOnly?: boolean;
  /** The KiCad file it is a copy of, by its address (`demo/ecc83`): its `id` is the copy's own (Qixi Q0084). */
  source?: string;
}

export interface DesignRoots {
  fixtures?: string;
  demos?: string;
}

/**
 * The test designs are Qixi's own, for working on Qixi: listed only when it runs from a source checkout (the repo's
 * `.git`), never in an installed copy (Q0062). What people may start from are the examples (examples.ts).
 * $QIXI_TEST_DESIGNS=1 or 0 says it outright. KiCad's demos stay: they come with the person's own KiCad.
 */
export const showTestDesigns = (repo: string): boolean => {
  const said = process.env["QIXI_TEST_DESIGNS"];
  return said === "1" || (said !== "0" && existsSync(join(repo, ".git")));
};

export function defaultRoots(repo: string): DesignRoots {
  return { ...(showTestDesigns(repo) ? { fixtures: join(repo, "fixtures/kicad") } : {}), demos: process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos" };
}

export function listDesigns(roots: DesignRoots): DesignSource[] {
  const out: DesignSource[] = [];
  const { fixtures, demos } = roots;
  if (fixtures && existsSync(fixtures)) {
    for (const name of readdirSync(fixtures).sort()) {
      const dir = join(fixtures, name);
      if (statSync(dir).isDirectory() && existsSync(join(dir, `${name}.kicad_sch`))) {
        out.push({ id: `fixture/${name}`, label: `Test design: ${name}`, dir, root: `${name}.kicad_sch` });
      }
    }
  }
  if (demos && existsSync(demos)) {
    for (const name of readdirSync(demos).sort()) {
      const dir = join(demos, name);
      if (!statSync(dir).isDirectory()) continue;
      const pro = readdirSync(dir).find((f) => f.endsWith(".kicad_pro"));
      const root = pro?.replace(/\.kicad_pro$/, ".kicad_sch");
      if (root && existsSync(join(dir, root))) out.push({ id: `demo/${relKey(demos, dir)}`, label: `KiCad demo: ${root.replace(/\.kicad_sch$/, "")}`, dir, root });
    }
  }
  return out;
}

/** Read a schematic file inside a design folder (refuses anything outside it). */
export function readDesignFile(d: DesignSource, rel: string): string {
  const file = normalize(join(d.dir, rel));
  if (!isInside(file, d.dir) || !file.endsWith(".kicad_sch")) throw new Error(`Not allowed: ${rel}`);
  return readFileSync(file, "utf8");
}
