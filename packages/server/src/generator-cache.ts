/**
 * The generators' output cache on disk (D0369): `<cache>/generated/<id>@<version>/<inputs hash>.json`,
 * each holding the output and its provenance, under memory for hits within a session. `<cache>` is
 * $ZHINU_CACHE_DIR, else ~/.cache/zhinu. It is a cache: deleting it only means outputs are made again,
 * the same (generators are pure, D0347 point 7). A file that can't be read is a miss.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type CacheEntry, type GeneratorCache, MemoryGeneratorCache } from "@zhinu/core";

export class DiskGeneratorCache implements GeneratorCache {
  private readonly dir: string;
  private readonly mem = new MemoryGeneratorCache(200);
  constructor(dir: string) {
    this.dir = dir;
  }
  private file(key: string) {
    const [gen, hash] = key.split(":") as [string, string];
    return { dir: join(this.dir, gen.replace(/[^\w.@-]+/g, "_")), name: `${hash.replace(/[^\w]+/g, "_")}.json` };
  }
  get(key: string): CacheEntry | undefined {
    const m = this.mem.get(key);
    if (m) return m;
    const f = this.file(key);
    const p = join(f.dir, f.name);
    if (!existsSync(p)) return undefined;
    try {
      const e = JSON.parse(readFileSync(p, "utf8")) as CacheEntry & { key?: string };
      if (e.key !== key) return undefined; // a hash collision or a stray file
      const entry = { output: e.output, provenance: e.provenance };
      this.mem.set(key, entry);
      return entry;
    } catch {
      return undefined;
    }
  }
  set(key: string, entry: CacheEntry): void {
    this.mem.set(key, entry);
    const f = this.file(key);
    try {
      mkdirSync(f.dir, { recursive: true });
      writeFileSync(join(f.dir, f.name), `${JSON.stringify({ key, ...entry })}\n`);
    } catch {
      // A cache that can't be written is only slower.
    }
  }
}

let shared: DiskGeneratorCache | undefined;
let sharedDir: string | undefined;
/** The process's generator cache (follows $ZHINU_CACHE_DIR, read each time so tests can point it elsewhere). */
export function generatorCache(): DiskGeneratorCache {
  const dir = join(process.env["ZHINU_CACHE_DIR"] ?? join(homedir(), ".cache", "zhinu"), "generated");
  if (!shared || sharedDir !== dir) {
    shared = new DiskGeneratorCache(dir);
    sharedDir = dir;
  }
  return shared;
}
