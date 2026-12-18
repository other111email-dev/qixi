/**
 * KiCad symbol libraries for placing parts (Phase 2). The user's KiCad
 * install provides them (PLAN §9: use the libraries by reference, don't bundle
 * them). Names, descriptions and keywords are indexed on the first search;
 * a library is parsed only when a part from it is picked.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hasPartQuery, kindOf, type LibSymbol, partQueryScore, partQueryWords } from "@zhinu/core";
import { parseSymbolLibrary } from "@zhinu/kicad-io";

export interface LibraryHit {
  libId: string;
  description: string;
  keywords: string;
  /** Its reference prefix (R, Q, U…) and number of distinct pins (following `extends`), for telling kinds apart (D0209). */
  reference?: string;
  pins?: number;
}

/**
 * KiCad 9's symbol folder (D0335): KICAD9_SYMBOL_DIR or KICAD_SYMBOL_DIR as KiCad itself reads them, else
 * the usual install places (Linux packages, Flatpak, macOS, Windows). Offline: only the disk is looked at.
 */
export function defaultSymbolDir(): string {
  const env = process.env.KICAD9_SYMBOL_DIR ?? process.env.KICAD_SYMBOL_DIR;
  if (env) return env;
  const usual = [
    "/usr/share/kicad/symbols", "/usr/local/share/kicad/symbols",
    "/var/lib/flatpak/app/org.kicad.KiCad/current/active/files/share/kicad/symbols",
    "/Applications/KiCad/KiCad.app/Contents/SharedSupport/symbols",
    "C:\\Program Files\\KiCad\\9.0\\share\\kicad\\symbols",
  ];
  return usual.find((d) => existsSync(d)) ?? usual[0]!;
}

/**
 * What a person or agent is told when a KiCad symbol is asked for and KiCad's libraries aren't here (batch 38 b1,
 * Q0041): what's missing, what still works, how to get it. Never a bare "No library power".
 */
export function notInstalled(libId: string, what = "placed"): string {
  const power = /^power:/i.test(libId);
  return `${libId} is from KiCad's symbol libraries, which aren't installed on this computer, so it can't be ${what}. ${power ? "For a supply or ground symbol use Zhinü's own rail and ground symbols (add_power). " : ""}Zhinü's generic parts and your own libraries work without KiCad (place_library_part). To use KiCad's libraries, install KiCad 9 (or set KICAD9_SYMBOL_DIR to its symbols folder).`;
}

export class SymbolLibraries {
  private dir: string;
  private index?: LibraryHit[];
  private parsed = new Map<string, { symbol: LibSymbol; kicad: string }>();

  constructor(dir = defaultSymbolDir()) {
    this.dir = dir;
  }

  get available(): boolean {
    return existsSync(this.dir);
  }

  /** Where the libraries are read from. */
  get path(): string {
    return this.dir;
  }

  /** Every top-level symbol (the search index, built once). */
  all(): readonly LibraryHit[] {
    this.index ??= this.build();
    return this.index;
  }

  /** Top-level symbols of every library: `(symbol "Name"` one level in, with its Description/ki_keywords. */
  private build(): LibraryHit[] {
    const out: LibraryHit[] = [];
    if (!this.available) return out;
    for (const file of readdirSync(this.dir).filter((f) => f.endsWith(".kicad_sym")).sort()) {
      const lib = file.slice(0, -".kicad_sym".length);
      const text = readFileSync(join(this.dir, file), "utf8");
      const starts = [...text.matchAll(/^\t\(symbol "((?:[^"\\]|\\.)*)"/gm)];
      const here: (LibraryHit & { extends?: string })[] = [];
      for (const [i, m] of starts.entries()) {
        const block = text.slice(m.index, starts[i + 1]?.index ?? text.length);
        const prop = (name: string) => block.match(new RegExp(`\\(property "${name}" "((?:[^"\\\\]|\\\\.)*)"`))?.[1] ?? "";
        const pins = new Set([...block.matchAll(/\(number "((?:[^"\\]|\\.)*)"/g)].map((n) => n[1])).size;
        const ext = block.match(/^\t\t\(extends "((?:[^"\\]|\\.)*)"\)/m)?.[1];
        here.push({ libId: `${lib}:${m[1]}`, description: prop("Description"), keywords: prop("ki_keywords"), reference: prop("Reference"), pins, ...(ext ? { extends: ext } : {}) });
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
    this.index ??= this.build();
    const q = partQueryWords(query);
    if (!hasPartQuery(q)) return [];
    const scored: [number, LibraryHit][] = [];
    for (const h of this.index) {
      const kind = kindOf({ libId: h.libId, ...(h.reference ? { reference: h.reference } : {}) });
      const score = partQueryScore(q, { kind, name: h.libId, text: `${h.description} ${h.keywords}` });
      if (score) scored.push([score - (h.libId.split(":")[1] ?? h.libId).length * 0.01, h]);
    }
    return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, h]) => h);
  }

  /** Text of each top-level symbol in a library file, by name. */
  private blocks(lib: string): Map<string, string> {
    const file = join(this.dir, `${lib}.kicad_sym`);
    if (!existsSync(file)) throw new Error(this.available ? `No library ${lib}` : notInstalled(`${lib}:…`));
    const text = readFileSync(file, "utf8");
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
    const e = parseSymbolLibrary(`(kicad_symbol_lib\n${needed.join("\n")}\n)`, lib).get(name)!;
    this.parsed.set(libId, e);
    return e;
  }
}
