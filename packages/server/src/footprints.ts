/**
 * KiCad footprint libraries for the footprint chooser (D0176, D0177): the
 * `.pretty` folders of the local KiCad install, used by reference like the
 * symbol libraries (PLAN §9, offline D0009). The index (names, descriptions,
 * tags, pad numbers of every footprint) is built on the first search (or
 * warmed when a part is selected), asynchronously, like
 * KiCad's FOOTPRINT_LIST_IMPL; a footprint is parsed in full only for its
 * preview.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { type FootprintHit, type FootprintPadLookup, type FootprintSearchOptions, searchFootprints } from "@zhinu/core";
import { type Footprint, footprintIndexEntry, parseFootprint } from "@zhinu/kicad-io";
import { kicadFootprintDir } from "./export.ts";

interface Entry extends FootprintHit {
  padNumbers: string[];
}

export class FootprintLibraries {
  private dirs: string[];
  private index?: Entry[];
  private building?: Promise<Entry[]>;
  private byId = new Map<string, Entry>();

  /** Library folders: each holds `<Lib>.pretty` folders. Default: KiCad's install (KICAD9_FOOTPRINT_DIR, else the usual places). */
  constructor(dirs?: string[]) {
    this.dirs = (dirs ?? [kicadFootprintDir()]).filter((d): d is string => !!d && existsSync(d));
  }

  get available(): boolean {
    return this.dirs.length > 0;
  }

  /** Library nicknames (the `.pretty` folder names). */
  libraries(): string[] {
    return [...new Set(this.dirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".pretty")).map((f) => f.slice(0, -".pretty".length))))].sort();
  }

  private file(libId: string): string | undefined {
    const i = libId.indexOf(":");
    if (i <= 0 || /[\\/]|\.\./.test(libId)) return undefined; // a library id, not a path
    for (const d of this.dirs) {
      const f = join(d, `${libId.slice(0, i)}.pretty`, `${libId.slice(i + 1)}.kicad_mod`);
      if (existsSync(f)) return f;
    }
    return undefined;
  }

  /**
   * Read every library, one file at a time with async reads, so the session
   * keeps answering while it runs (synchronous reads blocked it for ~2 s, far
   * longer on a busy machine). `byId` fills as it goes; `index` only at the end.
   */
  private async build(): Promise<Entry[]> {
    const out: Entry[] = [], seen = new Set<string>();
    for (const d of this.dirs) {
      let libs: string[];
      try {
        libs = (await readdir(d)).filter((f) => f.endsWith(".pretty")).sort();
      } catch {
        continue;
      }
      for (const lib of libs) {
        const nick = lib.slice(0, -".pretty".length);
        let files: string[];
        try {
          if (!(await stat(join(d, lib))).isDirectory()) continue;
          files = (await readdir(join(d, lib))).filter((f) => f.endsWith(".kicad_mod")).sort();
        } catch {
          continue;
        }
        for (const f of files) {
          const libId = `${nick}:${f.slice(0, -".kicad_mod".length)}`;
          if (seen.has(libId)) continue; // first folder wins
          seen.add(libId);
          try {
            const e = { libId, ...footprintIndexEntry(await readFile(join(d, lib, f), "utf8")) };
            out.push(e);
            this.byId.set(libId, e);
          } catch {
            /* unreadable: leave it out */
          }
        }
      }
    }
    this.index = out;
    return out;
  }

  /** The index, built once (concurrent callers share the build). */
  private all(): Promise<Entry[]> {
    if (this.index) return Promise.resolve(this.index);
    this.building ??= this.build();
    return this.building;
  }

  /** Start building the index in the background (e.g. when a part is selected), so the chooser's first search is quick. */
  warm(): void {
    if (this.available) void this.all();
  }

  async search(query: string, opts: FootprintSearchOptions = {}): Promise<FootprintHit[]> {
    return searchFootprints(await this.all(), query, opts).map(({ libId, description, tags, padCount }) => ({ libId, description, tags, padCount }));
  }

  /** How many footprints match (for "N more"), without the limit. */
  async count(query: string, opts: FootprintSearchOptions = {}): Promise<number> {
    return searchFootprints(await this.all(), query, { ...opts, limit: Infinity }).length;
  }

  /** The full footprint, for the preview; undefined when it isn't in the libraries. */
  get(libId: string): Footprint | undefined {
    const f = this.file(libId);
    return f ? parseFootprint(readFileSync(f, "utf8")) : undefined;
  }

  /** Pads by footprint id for core's checkFootprints: undefined = not in the libraries; null = no libraries here. */
  lookup(): FootprintPadLookup {
    return (libId) => {
      if (!this.available) return null;
      const hit = this.byId.get(libId);
      if (hit) return { padNumbers: hit.padNumbers };
      const f = this.file(libId);
      return f ? { padNumbers: footprintIndexEntry(readFileSync(f, "utf8")).padNumbers } : undefined;
    };
  }
}
