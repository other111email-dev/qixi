/**
 * KiCad symbol libraries for placing parts (Phase 2): the user's KiCad
 * install, else the copy shipped with Qixi (kicad-libraries.ts, D0523). Names, descriptions and keywords are indexed on the first search;
 * a library is parsed only when a part from it is picked.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hasPartQuery, kicadLibrariesHowTo, kindOf, type LibSymbol, partQueryScore, partQueryWords } from "@zhinu/core";
import { parseSymbolLibrary } from "@zhinu/kicad-io";
import { holdsLibraries, kicadLibraryFolder } from "./kicad-libraries.ts";
import { KICAD_STOCK_SYMBOL_LIBRARIES } from "./kicad-library-names.ts";
import { inTurns, straight } from "./in-turns.ts";

export interface LibraryHit {
  libId: string;
  description: string;
  keywords: string;
  /** Its reference prefix (R, Q, U…) and number of distinct pins (following `extends`), for telling kinds apart (D0209). */
  reference?: string;
  pins?: number;
}

/** KiCad 9's symbol folder (kicad-libraries.ts): named, else a KiCad install, else the copy shipped with Qixi. A folder that isn't there when there is none. */
export function defaultSymbolDir(): string {
  return kicadLibraryFolder("symbols")?.dir ?? process.env.KICAD9_SYMBOL_DIR ?? process.env.KICAD_SYMBOL_DIR ?? "/usr/share/kicad/symbols";
}

/**
 * What a person or agent is told when a KiCad symbol is asked for and KiCad's libraries aren't here (batch 38 b1,
 * Q0041): what's missing, what still works, how to get it. Never a bare "No library power".
 */
export function notInstalled(libId: string, what = "placed"): string {
  const power = /^power:/i.test(libId);
  return `${libId} is from KiCad's symbol libraries, which aren't here, so it can't be ${what}. ${power ? "For a supply or ground symbol use Zhinü's own rail and ground symbols (add_power). " : ""}Zhinü's generic parts and your own libraries work without them (place_library_part). ${kicadLibrariesHowTo("symbol")}`;
}

/** What mends Qixi's own copy of KiCad's libraries. */
const MEND = "Run Qixi Setup again to put it back, then restart Qixi. On a server, whoever runs it does that (the guide to setting up a server says how).";

export class SymbolLibraries {
  private dir: string;
  private index?: LibraryHit[];
  private building?: Promise<void>;
  /** The read under way: one, whoever goes on with it. */
  private reading?: Generator<void, LibraryHit[]>;
  private parsed = new Map<string, { symbol: LibSymbol; kicad: string }>();

  constructor(dir = defaultSymbolDir()) {
    this.dir = dir;
  }

  get available(): boolean {
    return holdsLibraries("symbols", this.dir);
  }

  /** These are the libraries shipped with Qixi, not a KiCad install's (D0523). */
  get shipped(): boolean {
    const f = kicadLibraryFolder("symbols");
    return f?.from === "shipped" && f.dir === this.dir;
  }

  /** Where the libraries are read from. */
  get path(): string {
    return this.dir;
  }

  /**
   * The search index is there: true, or a promise while it is made a little at a time. KiCad's 22,583 symbols take 2 to
   * 4 s to read, so a call that a page waits for asks this first; `all` and `search` alone read them at once.
   */
  ready(): true | Promise<void> {
    if (this.index) return true;
    return (this.building ??= inTurns(this.toIndex()).finally(() => (this.building = undefined)));
  }

  /** Every top-level symbol (the search index, built once). */
  all(): readonly LibraryHit[] {
    if (!this.index) straight(this.toIndex());
    return this.index!;
  }

  /** Goes on with the read under way to its end; a caller that can't wait finishes what `ready` began, and `ready` then finds it done. */
  private *toIndex(): Generator<void, void> {
    while (!this.index) {
      const r = (this.reading ??= this.build()).next();
      if (r.done) {
        this.index = r.value;
        this.reading = undefined;
      } else yield;
    }
  }

  /** Top-level symbols of every library: `(symbol "Name"` one level in, with its Description/ki_keywords. */
  private *build(): Generator<void, LibraryHit[]> {
    const out: LibraryHit[] = [];
    if (!this.available) return out;
    for (const file of readdirSync(this.dir).filter((f) => f.endsWith(".kicad_sym")).sort()) {
      const lib = file.slice(0, -".kicad_sym".length);
      let text: string;
      try {
        text = readFileSync(join(this.dir, file), "utf8");
      } catch {
        continue; // one library that can't be read doesn't stop the search; picking from it says so (blocks)
      }
      yield;
      const starts = [...text.matchAll(/^\t\(symbol "((?:[^"\\]|\\.)*)"/gm)];
      const here: (LibraryHit & { extends?: string })[] = [];
      for (const [i, m] of starts.entries()) {
        const block = text.slice(m.index, starts[i + 1]?.index ?? text.length);
        const prop = (name: string) => block.match(new RegExp(`\\(property "${name}" "((?:[^"\\\\]|\\\\.)*)"`))?.[1] ?? "";
        const pins = new Set([...block.matchAll(/\(number "((?:[^"\\]|\\.)*)"/g)].map((n) => n[1])).size;
        const ext = block.match(/^\t\t\(extends "((?:[^"\\]|\\.)*)"\)/m)?.[1];
        here.push({ libId: `${lib}:${m[1]}`, description: prop("Description"), keywords: prop("ki_keywords"), reference: prop("Reference"), pins, ...(ext ? { extends: ext } : {}) });
        yield;
      }
      // A derived symbol has its parent's pins.
      const byName = new Map(here.map((h) => [h.libId.slice(lib.length + 1), h]));
      for (const h of here) {
        let p = h, n = 0;
        while (!p.pins && p.extends && n++ < 10) p = byName.get(p.extends) ?? p;
        const { extends: _e, ...hit } = h;
        out.push({ ...hit, pins: p.pins || 0 });
      }
    }
    return out;
  }

  /**
   * Best matches (batch 7 item E, D0219): kind words ("resistor", "R", "cap") select the kind, value words
   * ("10k", "100n") don't filter symbols (a symbol has no value until placed), the other words rank
   * (name before description); not every word has to match. See core part-query.ts.
   */
  search(query: string, limit = 50): LibraryHit[] {
    const index = this.all();
    const q = partQueryWords(query);
    if (!hasPartQuery(q)) return [];
    const scored: [number, LibraryHit][] = [];
    for (const h of index) {
      const kind = kindOf({ libId: h.libId, ...(h.reference ? { reference: h.reference } : {}) });
      const score = partQueryScore(q, { kind, name: h.libId, text: `${h.description} ${h.keywords}` });
      if (score) scored.push([score - (h.libId.split(":")[1] ?? h.libId).length * 0.01, h]);
    }
    return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, h]) => h);
  }

  /** Text of each top-level symbol in a library file, by name. */
  private blocks(lib: string): Map<string, string> {
    const file = join(this.dir, `${lib}.kicad_sym`);
    if (!existsSync(file)) throw new Error(!this.available ? notInstalled(`${lib}:…`) : this.shipped && KICAD_STOCK_SYMBOL_LIBRARIES.has(lib) ? `KiCad's library ${lib} is missing from Qixi's copy of KiCad's libraries (${this.dir}). ${MEND}` : `No library ${lib}`);
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch (e) {
      throw new Error(`KiCad's library ${lib} can't be read (${(e as Error).message}).${this.shipped ? ` ${MEND}` : ""}`);
    }
    const starts = [...text.matchAll(/^\t\(symbol "((?:[^"\\]|\\.)*)"/gm)];
    const out = new Map<string, string>();
    for (const [i, m] of starts.entries()) {
      const end = starts[i + 1]?.index ?? text.lastIndexOf(")");
      out.set(m[1]!, text.slice(m.index, end).trimEnd());
    }
    return out;
  }

  /** Parse just one symbol (and the symbols it extends), not the whole library. */
  get(libId: string): { symbol: LibSymbol; kicad: string } {
    const [lib, name] = libId.split(":");
    if (!lib || !name || !/^[\w.+-]+$/.test(lib)) throw new Error(`Not a library symbol id: ${libId}`);
    const cached = this.parsed.get(libId);
    if (cached) return cached;
    const blocks = this.blocks(lib);
    const needed: string[] = [];
    for (let n: string | undefined = name; n; ) {
      const b = blocks.get(n);
      if (!b) throw new Error(`No symbol ${n} in ${lib}`);
      needed.unshift(b);
      n = b.match(/^\t\t\(extends "((?:[^"\\]|\\.)*)"\)/m)?.[1];
      if (n && needed.length > 10) throw new Error(`${libId}: extends chain too long`);
    }
    let e: { symbol: LibSymbol; kicad: string } | undefined, why = "";
    try {
      e = parseSymbolLibrary(`(kicad_symbol_lib\n${needed.join("\n")}\n)`, lib).get(name);
    } catch (err) {
      why = `: ${(err as Error).message}`;
    }
    if (!e) throw new Error(`KiCad's library ${lib} is damaged at ${name} (${join(this.dir, `${lib}.kicad_sym`)}${why}).${this.shipped ? ` ${MEND}` : ""}`);
    this.parsed.set(libId, e);
    return e;
  }
}
