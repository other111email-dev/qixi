/**
 * PADS Logic schematics → a Zhinü project (D0062): the ASCII export
 * ("*PADS-LOGIC-V9.0*", File » Export… » .txt; the native .sch is binary).
 *
 * KiCad 9.0.8 has no PADS schematic importer; this follows the one on KiCad's
 * master branch (commit fbf29339, eeschema/sch_io/pads), reimplemented:
 * - sections and records: pads_sch_parser.cpp (Parse, parseSectionSCH,
 *   parseSymbolDef, parseGraphicPrimitive, parseSectionPARTTYPE,
 *   parsePartPlacement, parseSectionOFFPAGEREFS, parseSectionTIEDOTS,
 *   parseSignalDef, parseSectionTEXT, parseSectionLINES); geometry in mils, y up;
 * - pins: a decal's T line is the pin's connection point; orientation from the
 *   T line's angle and side (PADS_SCH_SYMBOL_BUILDER::createPin), length from
 *   the pin decal's first line (parseSectionCAEDECAL), numbers, names and types
 *   from the part type's gate (applyGateOverrides);
 * - parts: rotation, mirror bit 1 = KiCad mirror Y, bit 2 = mirror X; multi-gate
 *   parts are one symbol with a unit per gate ("U3-A" → U3 unit 1); connector
 *   pins placed one by one ("J1-3") are units of one connector symbol
 *   (SCH_IO_PADS::LoadSchematicFile);
 * - wires: every signal's segments; tie dots and 3-way ends are junctions
 *   (findJunctionPoints); named signals get global labels at their off-page
 *   references (CreateNetLabels: PADS net names are design-wide); power and
 *   ground off-page references become global labels named after their net.
 * FITTED (checked against the wires of the test designs, not KiCad's code):
 * single-gate parts pick their decal variant by the placement's gate field;
 * a named signal with no off-page reference on a sheet still gets one label,
 * so its name survives; hidden signal pins (SIGPIN) are hidden power inputs.
 * FITTED for EasyEDA Pro's export (MYNOVA-SmartPower, batch 33 x1), where KiCad's parser relies on blank
 * lines it doesn't write: a part type ends at the next part-type header once it has its gates; a decal's
 * embedded text ends at the next decal header; a named signal's wire pieces that don't touch each get a label.
 *
 * PADS states each wire's end points ("R1.2", "@@@D3"), so the import checks
 * itself: a pin that isn't where its wire ends is reported as a warning.
 */
import { applyTransform, type Project, reorient, type Rotation, SCHEMA_VERSION, type SheetDoc, type SheetRef, type SymbolInstance, symbolTransform } from "@zhinu/core";
import { CODEPAGES } from "./codepages.ts";
import { parseSymbolLibrary } from "./schematic.ts";

type P = { x: number; y: number };
const MIL = 0.0254;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const mm = (mils: number) => r4(mils * MIL);
const f = (n: number) => String(r4(n));
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const num = (s: string | undefined, d = 0) => {
  const v = Number(s);
  return Number.isFinite(v) ? v : d;
};
const tokens = (line: string) => line.trim().split(/\s+/).filter(Boolean);

/** A stable uuid from a string (FNV-1a, formatted as a v4-shaped uuid). */
function uuidOf(seed: string): string {
  let h = "";
  for (let k = 0; k < 4; k++) {
    let x = 0x811c9dc5 ^ k;
    for (let i = 0; i < seed.length; i++) x = Math.imul(x ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    h += x.toString(16).padStart(8, "0");
  }
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// ---------- The file's records ----------

interface Graphic {
  kind: "polyline" | "rect" | "circle";
  pts: { at: P; arc?: { angle: number; center: P } }[];
  width: number;
  filled: boolean;
  center?: P;
  radius?: number;
}
interface DecalPin {
  at: P;
  angle: number;
  side: number;
  decal: string;
  length: number;
  nameHidden: boolean;
}
interface Decal {
  name: string;
  isPinDecal: boolean;
  graphics: Graphic[];
  texts: { at: P; angle: number; size: number; text: string }[];
  pins: DecalPin[];
}
interface GatePin {
  id: string;
  type: string;
  name: string;
}
interface Gate {
  decals: string[];
  pins: GatePin[];
}
interface PartType {
  name: string;
  category: string;
  gates: Gate[];
  /** $PWR_SYMS / $GND_SYMS / $OSR_SYMS: the keyword (PWR, GND, OFF) and its variants. */
  special?: { keyword: string; variants: { decal: string; type: string; net: string }[] };
  connector: boolean;
  sigpins: { pin: string; net: string }[];
}
interface Attr {
  name: string;
  at: P;
  angle: number;
  hidden: boolean;
}
interface Part {
  ref: string;
  type: string;
  at: P;
  rotation: number;
  mirror: number;
  gate: number;
  /** Power symbols placed as parts: their net. */
  powerNet: string;
  attrs: Attr[];
  values: Map<string, string>;
  sheet: number;
}
interface WireSeg {
  a: string;
  b: string;
  pts: P[];
}
interface Signal {
  name: string;
  wires: WireSeg[];
  sheet: number;
}
interface OffPage {
  id: string;
  net: string;
  lib: string;
  at: P;
  rotation: number;
  variant: number;
  sheet: number;
}
interface Bus {
  handle: string;
  name: string;
  pts: P[];
  sheet: number;
}
interface FreeText {
  at: P;
  angle: number;
  size: number;
  text: string;
  sheet: number;
}

export interface PadsDesign {
  product: string;
  jobName: string;
  /** Page in mils, and its PADS size name (A, B, … A0…A4). */
  page: { w: number; h: number; name: string };
  border: string;
  fields: Map<string, string>;
  sheets: Map<number, string>;
  decals: Map<string, Decal>;
  partTypes: Map<string, PartType>;
  parts: Part[];
  signals: Signal[];
  offPage: OffPage[];
  dots: { id: string; at: P; sheet: number }[];
  buses: Bus[];
  texts: FreeText[];
  lines: { name: string; sheet: number; graphics: Graphic[]; texts: FreeText[] }[];
}

const PAGES: Record<string, [number, number]> = {
  A: [11000, 8500], B: [17000, 11000], C: [22000, 17000], D: [34000, 22000], E: [44000, 34000],
  A0: [46811, 33110], A1: [33110, 23386], A2: [23386, 16535], A3: [16535, 11693], A4: [11693, 8268],
};

/** PADS_SCH_PARSER::isSectionMarker / extractSectionName: "*NAME*" at the start of a line. */
const sectionOf = (line: string) => {
  if (line.length < 3 || line[0] !== "*") return undefined;
  const end = line.indexOf("*", 1);
  return end > 1 ? line.slice(1, end) : undefined;
};
const quoted = (s: string) => s.match(/"([^"]*)"/)?.[1] ?? "";

/** The text of a PADS ASCII file: the code page named in its header ("-CP1250"), else UTF-8, else Windows-1252. */
export function decodePadsText(bytes: Uint8Array): string {
  let head = "";
  for (let i = 0; i < Math.min(bytes.length, 80) && bytes[i] !== 10; i++) head += String.fromCharCode(bytes[i]!);
  const cp = head.match(/-CP(\d{3,4})\*/)?.[1];
  const table = CODEPAGES[cp ?? ""];
  if (!table) {
    let raw = "";
    for (const b of bytes) raw += String.fromCharCode(b);
    try {
      return decodeURIComponent(raw.replace(/[%\x80-\xff]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`));
    } catch {
      /* not UTF-8 */
    }
  }
  const t = table ?? CODEPAGES["1252"]!;
  let s = "";
  for (const b of bytes) s += b < 0x80 ? String.fromCharCode(b) : t[b - 0x80]!;
  return s;
}

export const isPadsLogic = (text: string) => /^\*PADS-(POWER)?LOGIC/i.test(text);

/** Read a PADS Logic ASCII schematic (PADS_SCH_PARSER::Parse). */
export function parsePadsLogic(text: string): PadsDesign {
  const lines = text.split("\n").map((l) => l.replace(/\r$/, ""));
  if (!isPadsLogic(lines[0] ?? "")) throw new Error("Not a PADS Logic ASCII file (expected *PADS-LOGIC… on the first line)");
  const d: PadsDesign = {
    product: sectionOf(lines[0]!) ?? "", jobName: "", page: { w: 11000, h: 8500, name: "A" }, border: "", fields: new Map(), sheets: new Map(),
    decals: new Map(), partTypes: new Map(), parts: [], signals: [], offPage: [], dots: [], buses: [], texts: [], lines: [],
  };
  let sheet = 0;
  let i = 1;
  const blank = (l: string | undefined) => l === undefined || !l.trim();
  /** Lines of the current section, up to the next section marker. */
  const body = () => {
    const out: string[] = [];
    for (i++; i < lines.length && sectionOf(lines[i]!) === undefined; i++) out.push(lines[i]!);
    i--;
    return out;
  };

  /** parseGraphicPrimitive: "OPEN n width style" + n points; CLOSED rectangles reduce to two corners. */
  const graphic = (ls: string[], k: number): [Graphic, number] => {
    const [type, n, width] = tokens(ls[k]!);
    const g: Graphic = { kind: type === "CIRCLE" ? "circle" : type === "OPEN" ? "polyline" : "rect", pts: [], width: num(width), filled: type === "COPCLS" };
    let j = k + 1;
    for (let p = 0; p < num(n) && j < ls.length && !blank(ls[j]); p++, j++) {
      const t = tokens(ls[j]!);
      const at = { x: num(t[0]), y: num(t[1]) };
      g.pts.push(t.length >= 8 ? { at, arc: { angle: num(t[3]), center: { x: (num(t[4]) + num(t[6])) / 2, y: (num(t[5]) + num(t[7])) / 2 } } } : { at });
    }
    if (g.kind === "rect") {
      const xs = new Set(g.pts.map((p) => p.at.x)), ys = new Set(g.pts.map((p) => p.at.y));
      if (g.pts.length >= 4 && xs.size === 2 && ys.size === 2) g.pts = [{ at: { x: Math.min(...xs), y: Math.min(...ys) } }, { at: { x: Math.max(...xs), y: Math.max(...ys) } }];
      else g.kind = "polyline";
    }
    if (g.kind === "circle" && g.pts.length === 2) {
      const [a, b] = [g.pts[0]!.at, g.pts[1]!.at];
      g.center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      g.radius = Math.hypot(b.x - a.x, b.y - a.y) / 2;
    }
    return [g, j - 1];
  };

  for (; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("*REMARK*")) continue;
    const sec = sectionOf(line);
    if (sec === undefined) continue;
    if (sec === "END") break;
    switch (sec) {
      case "SCH": {
        for (const l of body()) {
          const t = tokens(l);
          if (t[0] === "SHEET" && t[1]?.startsWith("SIZE")) {
            const code = t[1] === "SIZE" ? t[2] ?? "" : t[1].slice(4);
            const size = PAGES[code];
            if (size) d.page = { w: size[0], h: size[1], name: code };
          } else if (t[0] === "BORDER" && t[1] === "NAME") d.border = t[2] ?? "";
          else if (t[0] === "JOBNAME") d.jobName = l.replace(/^\s*JOBNAME\s+/, "").replace(/^"|"$/g, "");
        }
        break;
      }
      case "FIELDS":
        for (const l of body()) {
          const m = l.match(/^"([^"]*)"\s*(.*)$/);
          if (m) d.fields.set(m[1]!, m[2]!.trim());
        }
        break;
      case "SHT": {
        const t = tokens(line.slice(line.indexOf("*", 1) + 1));
        sheet = num(t[0], 1);
        d.sheets.set(sheet, t[1] && t[1] !== "$$$NONE" ? t[1] : `Sheet${sheet}`);
        break;
      }
      case "CAEDECAL": {
        const ls = body();
        for (let k = 0; k < ls.length; k++) {
          if (blank(ls[k])) continue;
          const t = tokens(ls[k]!);
          if (t.length < 13) continue; // only the full header form (name f1 f2 h w h2 w2 attrs pieces polarity pins origin isPinDecal)
          const dec: Decal = { name: t[0]!, isPinDecal: num(t[12]) !== 0, graphics: [], texts: [], pins: [] };
          const nAttrs = num(t[7]), nPieces = num(t[8]), nPins = num(t[10]);
          let j = k + 1;
          if (ls[j]?.startsWith("TIMESTAMP")) j++;
          if (ls[j]?.startsWith('"')) j++;
          if (ls[j]?.startsWith('"')) j++;
          j += nAttrs * 2;
          for (let p = 0; p < nPieces && j < ls.length; p++) {
            if (blank(ls[j])) {
              j++, p--;
              continue;
            }
            const [g, end] = graphic(ls, j);
            dec.graphics.push(g);
            j = end + 1;
          }
          // Embedded text: a position line, then its text; until the first pin's T line.
          // FITTED (EasyEDA Pro writes no blank line between decals): a text's position line starts with a
          // number; a decal header (name and twelve numbers, no font in quotes) ends a decal with no pins.
          const textLine = (l: string) => /^-?\d/.test(l.trim()) && (l.includes('"') || tokens(l).length < 13);
          while (j < ls.length && !blank(ls[j]) && !/^T[-\d]/.test(ls[j]!) && textLine(ls[j]!)) {
            const tt = tokens(ls[j]!);
            dec.texts.push({ at: { x: num(tt[0]), y: num(tt[1]) }, angle: num(tt[2]), size: num(tt[4]), text: ls[j + 1] ?? "" });
            j += 2;
          }
          for (let p = 0; p < nPins && j < ls.length; p++) {
            if (blank(ls[j])) {
              j++, p--;
              continue;
            }
            const tl = ls[j]!;
            if (tl[0] !== "T") break;
            const tt = tokens(tl.slice(1));
            const pin: DecalPin = { at: { x: num(tt[0]), y: num(tt[1]) }, angle: num(tt[2]), side: num(tt[3]), decal: tt[12] ?? "", length: 0, nameHidden: false };
            pin.length = !pin.decal ? 0 : pin.decal.includes("SHORT") ? 100 : pin.decal.includes("LONG") ? 300 : 200;
            j++;
            if (ls[j]?.[0] === "P") {
              pin.nameHidden = (num(tokens(ls[j]!.slice(1))[8]) & 128) !== 0;
              j++;
            }
            dec.pins.push(pin);
          }
          d.decals.set(dec.name, dec);
          k = j - 1;
        }
        // Pin lengths from the pin decals' first line (parseSectionCAEDECAL).
        const lengths = new Map<string, number>();
        for (const dec of d.decals.values()) {
          if (!dec.isPinDecal) continue;
          const g = dec.graphics.find((x) => x.kind === "polyline" && x.pts.length >= 2);
          if (g) lengths.set(dec.name, Math.hypot(g.pts.at(-1)!.at.x - g.pts[0]!.at.x, g.pts.at(-1)!.at.y - g.pts[0]!.at.y));
        }
        for (const dec of d.decals.values()) for (const p of dec.pins) if (lengths.has(p.decal)) p.length = lengths.get(p.decal)!;
        break;
      }
      case "PARTTYPE": {
        const ls = body();
        for (let k = 0; k < ls.length; k++) {
          if (blank(ls[k])) continue;
          const t = tokens(ls[k]!);
          const pt: PartType = { name: t[0]!, category: t[1] ?? "", gates: [], connector: t[1] === "CN" || t[1] === "CON", sigpins: [] };
          let j = k + 1;
          if (ls[j]?.startsWith("TIMESTAMP")) j++;
          const special = /^\$(GND|PWR|OSR)_SYMS$/.test(pt.name);
          if (special && !ls[j]?.startsWith("G:")) {
            const [keyword, n] = tokens(ls[j] ?? "");
            pt.special = { keyword: keyword ?? "", variants: [] };
            j++;
            for (let v = 0; v < num(n) && j < ls.length; v++, j++) {
              const vt = tokens(ls[j]!);
              pt.special.variants.push({ decal: vt[0] ?? "", type: vt[1] ?? "", net: vt[2] ?? "" });
            }
          } else {
            const nGates = num(t[2]);
            for (; j < ls.length && !blank(ls[j]); ) {
              // FITTED (EasyEDA Pro's export, MYNOVA): part types follow each other with no blank line between
              // them. KiCad's parser (parseSectionPARTTYPE) ends a part type only at a blank line, so every
              // later one would be read as this one's swap lines and their parts numbered in decal order.
              // Once this part type has its gates, a header-shaped line (name, category, four counts) followed
              // by TIMESTAMP or a gate line starts the next part type.
              if (pt.gates.length >= Math.max(nGates, 1) && startsPartType(ls[j]!, ls[j + 1])) break;
              const gt = tokens(ls[j]!);
              if (gt[0] === "GATE" || gt[0] === "CONN") {
                const gate: Gate = { decals: [], pins: [] };
                const nDecals = num(gt[1]), nPins = num(gt[2]);
                if (gt[0] === "CONN") pt.connector = true;
                j++;
                for (let v = 0; v < nDecals && j < ls.length && !blank(ls[j]); v++, j++) gate.decals.push(tokens(ls[j]!)[0]!);
                for (let p = 0; p < nPins && j < ls.length && !blank(ls[j]); p++, j++) {
                  const pp = tokens(ls[j]!);
                  gate.pins.push({ id: pp[0] ?? "", type: pp[2] ?? "U", name: pp[3] ?? "" });
                }
                pt.gates.push(gate);
              } else if (gt[0]!.startsWith("G:")) {
                // PowerLogic 5.2: G:decal1:decal2 swap pins, then dot-separated pin fields, several per line.
                const gate: Gate = { decals: gt[0]!.slice(2).split(":").filter(Boolean), pins: [] };
                const nPins = num(gt[2]);
                j++;
                while (gate.pins.length < nPins && j < ls.length && !blank(ls[j]) && !ls[j]!.startsWith("G:") && !ls[j]!.startsWith("SIGPIN")) {
                  for (const tok of tokens(ls[j]!)) {
                    if (gate.pins.length >= nPins) break;
                    const [id, , type, name] = tok.split(".");
                    gate.pins.push({ id: id ?? "", type: type || "U", name: name ?? "" });
                  }
                  j++;
                }
                if (special) {
                  pt.special ??= { keyword: pt.name.slice(1, 4) === "OSR" ? "OFF" : pt.name.slice(1, 4), variants: [] };
                  pt.special.variants.push({ decal: gate.decals[0] ?? "", type: gate.pins[0]?.type ?? "", net: "" });
                } else pt.gates.push(gate);
              } else if (gt[0] === "SIGPIN") {
                if (gt[1]?.includes(".")) {
                  const fs = gt[1].split(".");
                  pt.sigpins.push({ pin: fs[0]!, net: fs.length >= 3 ? fs.at(-1)! : "" });
                } else pt.sigpins.push({ pin: gt[1] ?? "", net: gt[2] ?? "" });
                j++;
              } else j++;
            }
          }
          d.partTypes.set(pt.name, pt);
          k = j - 1;
        }
        break;
      }
      case "PART": {
        const ls = body();
        for (let k = 0; k < ls.length; k++) {
          if (blank(ls[k]) || !/^[A-Za-z]/.test(ls[k]!)) continue;
          const t = tokens(ls[k]!);
          const part: Part = { ref: t[0]!, type: t[1]!, at: { x: 0, y: 0 }, rotation: 0, mirror: 0, gate: 0, powerNet: "", attrs: [], values: new Map(), sheet };
          let rest: string[];
          if (!Number.isFinite(Number(t[2]))) {
            // Power symbol: ref net $type x y angle mirror variant
            part.powerNet = t[1]!;
            part.type = t[2]!;
            rest = t.slice(3);
            part.gate = num(rest[4]);
          } else {
            rest = t.slice(2);
            part.gate = num(rest[12]);
          }
          part.at = { x: num(rest[0]), y: num(rest[1]) };
          const code = num(rest[2]);
          part.rotation = code >= 0 && code <= 3 ? code * 90 : code;
          part.mirror = num(rest[3]);
          // Multi-gate parts carry the gate as a letter suffix (U17-A, U1.B).
          const sfx = part.ref.match(/[-.]([A-Za-z])[^-.]*$/);
          if (sfx && part.gate === 0) part.gate = sfx[1]!.toUpperCase().charCodeAt(0) - 65;
          const nAttrs = part.powerNet ? 0 : num(rest[8]), nValues = part.powerNet ? 0 : num(rest[9]);
          let j = k + 1;
          if (nAttrs > 0 || nValues > 0) {
            if (ls[j]?.startsWith('"')) j++;
            if (ls[j]?.startsWith('"')) j++;
            for (let a = 0; a < nAttrs && j + 1 < ls.length; a++, j += 2) {
              const at = tokens(ls[j]!);
              part.attrs.push({ name: ls[j + 1]!.trim(), at: { x: num(at[0]), y: num(at[1]) }, angle: num(at[2]), hidden: (num(at[6]) & 8) !== 0 });
            }
            for (let v = 0; v < nValues && j < ls.length; v++, j++) {
              if (/^\d/.test(ls[j]!)) j++;
              const m = ls[j]?.match(/^"([^"]*)"\s*(.*)$/);
              if (m) part.values.set(m[1]!, m[2]!.trim());
            }
          }
          while (j < ls.length && !blank(ls[j]) && !/^[A-Za-z]/.test(ls[j]!)) j++;
          d.parts.push(part);
          k = j - 1;
        }
        break;
      }
      case "BUSSES": {
        const ls = body();
        for (let k = 0; k < ls.length; k++) {
          const t = tokens(ls[k]!);
          if (!t[0]?.startsWith("@@@B") || t.length !== 3) continue;
          const bus: Bus = { handle: t[0], name: t[1]!, pts: [], sheet };
          for (k++; k < ls.length && bus.pts.length < num(t[2]); k++) {
            const pt = tokens(ls[k]!);
            if (pt.length === 2) bus.pts.push({ x: num(pt[0]), y: num(pt[1]) });
          }
          k--;
          if (bus.pts.length === num(t[2])) d.buses.push(bus);
        }
        break;
      }
      case "OFFPAGE REFS":
        for (const l of body()) {
          const t = tokens(l);
          if (!t[0]?.startsWith("@@@O")) continue;
          d.offPage.push({ id: t[0], net: t[1] ?? "", lib: t[2] ?? "", at: { x: num(t[3]), y: num(t[4]) }, rotation: num(t[5]), variant: num(t[7]), sheet });
        }
        break;
      case "TIEDOTS":
        for (const l of body()) {
          const t = tokens(l);
          if (t[0]?.startsWith("@@@D")) d.dots.push({ id: t[0], at: { x: num(t[1]), y: num(t[2]) }, sheet });
        }
        break;
      case "CONNECTION":
        break; // its *SIGNAL* blocks follow as their own markers
      case "SIGNAL": {
        const t = tokens(line.slice(line.indexOf("*", 1) + 1));
        const sig: Signal = { name: t[0] ?? "", wires: [], sheet };
        const ls = body();
        for (let k = 0; k < ls.length; k++) {
          const w = tokens(ls[k]!);
          if (w.length < 3 || w[0]!.startsWith('"') || !Number.isFinite(Number(w[2]))) continue;
          const seg: WireSeg = { a: w[0]!, b: w[1]!, pts: [] };
          for (let v = 0; v < num(w[2]) && k + 1 < ls.length && !blank(ls[k + 1]); v++) {
            const pt = tokens(ls[++k]!);
            seg.pts.push({ x: num(pt[0]), y: num(pt[1]) });
          }
          if (seg.pts.length >= 2) sig.wires.push(seg);
        }
        if (sig.name) d.signals.push(sig);
        break;
      }
      case "TEXT": {
        const ls = body();
        for (let k = 0; k < ls.length; k++) {
          if (blank(ls[k])) continue;
          const t = tokens(ls[k]!);
          d.texts.push({ at: { x: num(t[0]), y: num(t[1]) }, angle: num(t[2]), size: num(t[4]), text: ls[k + 1] ?? "", sheet });
          k++;
        }
        break;
      }
      case "LINES": {
        const ls = body();
        let item: PadsDesign["lines"][number] | undefined;
        let origin = { x: 0, y: 0 };
        for (let k = 0; k < ls.length; k++) {
          if (blank(ls[k])) continue;
          const t = tokens(ls[k]!);
          if (t[1] === "LINES") {
            item = { name: t[0]!, sheet, graphics: [], texts: [] };
            origin = { x: num(t[2]), y: num(t[3]) };
            d.lines.push(item);
          } else if (item && ["OPEN", "CLOSED", "CIRCLE", "COPCLS"].includes(t[0]!)) {
            const [g, end] = graphic(ls, k);
            for (const p of g.pts) p.at = { x: p.at.x + origin.x, y: p.at.y + origin.y };
            if (g.center) g.center = { x: g.center.x + origin.x, y: g.center.y + origin.y };
            for (const p of g.pts) if (p.arc) p.arc.center = { x: p.arc.center.x + origin.x, y: p.arc.center.y + origin.y };
            item.graphics.push(g);
            k = end;
          } else if (item && /^[-+\d]/.test(t[0]!) && ls[k]!.includes('"')) {
            item.texts.push({ at: { x: num(t[0]) + origin.x, y: num(t[1]) + origin.y }, angle: num(t[2]), size: num(t[4]), text: ls[k + 1] ?? "", sheet });
            k++;
          }
        }
        break;
      }
      case "CAM":
      case "MISC":
      case "CAE":
      case "NETNAMES":
      default:
        body();
    }
  }
  return d;
}

// ---------- Building the Zhinü project ----------

export interface PadsImport {
  project: Project;
  warnings: string[];
}

const PIN_TYPES: Record<string, string> = { L: "input", S: "output", B: "bidirectional", P: "power_in", G: "power_in", U: "passive", T: "tri_state", C: "open_collector", O: "open_collector", E: "open_emitter" };

/** PADS_SCH_SYMBOL_BUILDER::createPin: the pin's direction (KiCad angle) from its T line. */
function pinAngle(p: DecalPin): number {
  const a = ((p.angle % 360) + 360) % 360;
  if (p.decal.includes("VRT")) return p.side === 2 ? 90 : 270;
  if (a >= 45 && a < 135) return p.side >= 2 ? 270 : 90;
  if (a >= 225 && a < 315) return p.side >= 2 ? 90 : 270;
  if (a >= 135 && a < 225) return p.side & 1 ? 0 : 180;
  return p.side & 1 ? 180 : 0;
}

/** padsSchArcMidpoint: the midpoint of the arc from `a` to `b` around `c` (the major arc past 180°). */
function arcMid(a: P, b: P, c: P, angle: number): P {
  const s = { x: a.x - c.x, y: a.y - c.y }, e = { x: b.x - c.x, y: b.y - c.y };
  const r = Math.hypot(s.x, s.y);
  const m = { x: s.x + e.x, y: s.y + e.y };
  const len = Math.hypot(m.x, m.y);
  let mid = len > 1e-3 ? { x: c.x + (r * m.x) / len, y: c.y + (r * m.y) / len } : { x: c.x - (s.y * r) / Math.max(r, 1), y: c.y + (s.x * r) / Math.max(r, 1) };
  if (Math.abs(angle) > 1800) mid = { x: 2 * c.x - mid.x, y: 2 * c.y - mid.y };
  return mid;
}

/** KiCad symbol-library items for a graphic, in library coordinates (mm, y up), around `o` (mils). */
function graphicItems(g: Graphic, o: P = { x: 0, y: 0 }): string[] {
  const at = (p: P) => `${f(mm(p.x - o.x))} ${f(mm(p.y - o.y))}`;
  const stroke = `(stroke (width ${f(mm(g.width))}) (type default))`;
  const fill = `(fill (type ${g.filled ? "outline" : "none"}))`;
  if (g.kind === "circle" && g.center) return [`(circle (center ${at(g.center)}) (radius ${f(mm(g.radius ?? 0))}) ${stroke} ${fill})`];
  if (g.kind === "rect" && g.pts.length === 2) return [`(rectangle (start ${at(g.pts[0]!.at)}) (end ${at(g.pts[1]!.at)}) ${stroke} ${fill})`];
  if (!g.pts.some((p) => p.arc)) return g.pts.length >= 2 ? [`(polyline (pts ${g.pts.map((p) => `(xy ${at(p.at)})`).join(" ")}) ${stroke} ${fill})`] : [];
  const out: string[] = [];
  for (let k = 0; k + 1 < g.pts.length; k++) {
    const a = g.pts[k]!, b = g.pts[k + 1]!;
    if (a.arc) out.push(`(arc (start ${at(a.at)}) (mid ${at(arcMid(a.at, b.at, a.arc.center, a.arc.angle))}) (end ${at(b.at)}) ${stroke} ${fill})`);
    else if (a.at.x !== b.at.x || a.at.y !== b.at.y) out.push(`(polyline (pts (xy ${at(a.at)}) (xy ${at(b.at)})) ${stroke} ${fill})`);
  }
  return out;
}

/** A signal's wires grouped into the pieces that touch: by shared end names ("@@@D3", "R1.2") or end points. */
function wirePieces(wires: WireSeg[]): WireSeg[][] {
  const parent = wires.map((_, k) => k);
  const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k]!)));
  const seen = new Map<string, number>();
  wires.forEach((w, k) => {
    for (const key of [`n:${w.a}`, `n:${w.b}`, `p:${w.pts[0]!.x},${w.pts[0]!.y}`, `p:${w.pts.at(-1)!.x},${w.pts.at(-1)!.y}`]) {
      const o = seen.get(key);
      if (o === undefined) seen.set(key, k);
      else parent[find(k)] = find(o);
    }
  });
  const out = new Map<number, WireSeg[]>();
  wires.forEach((w, k) => out.set(find(k), [...(out.get(find(k)) ?? []), w]));
  return [...out.values()];
}

/** A *PARTTYPE* header ("MT1470 UND 1 0 0 0") followed by its TIMESTAMP or first gate line. */
function startsPartType(line: string, next: string | undefined): boolean {
  const t = line.trim().split(/\s+/);
  if (t.length !== 6 || !t.slice(2).every((x) => /^-?\d+$/.test(x))) return false;
  const n = (next ?? "").trim();
  return /^(TIMESTAMP|GATE|CONN)\b/.test(n) || n.startsWith("G:");
}

/** One unit's drawing and pins from a decal, with the gate's pin numbers, names and types. */
function unitItems(dec: Decal, gate: Gate | undefined, connectorPin?: string): string[] {
  const items = dec.graphics.flatMap((g) => graphicItems(g));
  for (const t of dec.texts) if (t.text.trim()) items.push(`(text "${esc(t.text)}" (at ${f(mm(t.at.x))} ${f(mm(t.at.y))} ${(((t.angle % 180) + 180) % 180) * 10}) (effects (font (size 1.27 1.27))))`);
  dec.pins.forEach((p, k) => {
    const gp = gate?.pins[k];
    const number = connectorPin ?? gp?.id ?? String(k + 1);
    const name = p.nameHidden ? "" : gp?.name ?? "";
    const type = PIN_TYPES[(gp?.type ?? "U").toUpperCase()] ?? "passive";
    const shape = /^(PINB|PINORB|PCLKB|PINIEB|PINCLKB)$/.test(p.decal) ? "inverted" : /^(PCLK|PINCLK)$/.test(p.decal) ? "clock" : "line";
    items.push(`(pin ${type} ${shape} (at ${f(mm(p.at.x))} ${f(mm(p.at.y))} ${pinAngle(p)}) (length ${f(mm(p.length))}) (name "${esc(name || "~")}" (effects (font (size 1.27 1.27)))) (number "${esc(number)}" (effects (font (size 1.27 1.27)))))`);
  });
  return items;
}

/** KiCad library item names can't hold ":" or "/" (LIB_ID). */
const libSafe = (s: string) => s.replace(/[:/\\]/g, "_");
const prop = (k: string, v: string, hide = false) => `(property "${k}" "${esc(v)}" (at 0 0 0) (effects (font (size 1.27 1.27))${hide ? " (hide yes)" : ""}))`;

/** Strip a gate letter ("U1-A" → "U1"; stripGateSuffix) or a connector pin ("J1-3" → "J1"; extractConnectorBaseRef). */
const baseRef = (ref: string, digits: boolean) => {
  const m = ref.match(digits ? /^(.*)[-.](\d[^-.]*)$/ : /^(.*)[-.]([A-Za-z][^-.]*)$/);
  return m ? { base: m[1]!, suffix: m[2]! } : { base: ref, suffix: "" };
};

/** Import a PADS Logic ASCII schematic. */
export function importPadsLogic(input: Uint8Array | string, name = "PADS design"): PadsImport {
  const d = parsePadsLogic(typeof input === "string" ? input : decodePadsText(input));
  const warnings: string[] = [];
  const H = d.page.h;
  const pt = (p: P): P => ({ x: mm(p.x), y: mm(H - p.y) });
  const sheetNums = [...new Set([...d.sheets.keys(), ...d.parts.map((p) => p.sheet), ...d.signals.map((s) => s.sheet)])].filter((n) => n > 0).sort((a, b) => a - b);
  if (!sheetNums.length) sheetNums.push(1);
  const single = sheetNums.length === 1;
  const safe = (s: string) => s.replace(/[^\w.-]+/g, "_");
  const fileOf = (n: number) => (single ? `${safe(name)}.kicad_sch` : `${safe(name)}_${n}_${safe(d.sheets.get(n) ?? `Sheet${n}`)}.kicad_sch`);
  const paper = d.page.name && PAGES[d.page.name] ? d.page.name : "A";
  const docs: Record<string, SheetDoc> = {};
  const docOf = new Map<number, SheetDoc>();
  for (const n of sheetNums) {
    const file = fileOf(n);
    const uuid = uuidOf(`pads-sheet:${name}:${n}`);
    const doc: SheetDoc = {
      file, uuid, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [],
      paper: { x: mm(d.page.w), y: mm(d.page.h) },
      kicad: { head: [`(version 20250114)`, `(generator "zhinu")`, `(generator_version "9.0")`, `(uuid "${uuid}")`, `(paper "${paper}")`], libSymbols: {}, items: {}, passthrough: [] },
    };
    docs[file] = doc;
    docOf.set(n, doc);
  }

  // ---------- Library symbols ----------
  const libText = new Map<string, string>(); // lib id → symbol text, built once
  const addLib = (doc: SheetDoc, id: string, make: () => string) => {
    if (doc.libSymbols[id]) return id;
    let text = libText.get(id);
    if (!text) libText.set(id, (text = make()));
    const entry = [...parseSymbolLibrary(`(kicad_symbol_lib (version 20241209) (generator "zhinu")\n${text}\n)`, "PADS").values()][0]!;
    doc.libSymbols[entry.symbol.libId] = entry.symbol;
    doc.kicad!.libSymbols[entry.symbol.libId] = entry.kicad;
    return entry.symbol.libId;
  };
  const symbolText = (id: string, prefix: string, value: string, units: string[], extraPins: string[], description: string) =>
    `(symbol "${esc(id)}" (pin_names (offset 0.508)) (exclude_from_sim no) (in_bom yes) (on_board yes)
${prop("Reference", prefix)} ${prop("Value", value)} ${prop("Footprint", "", true)} ${prop("Datasheet", "", true)} ${prop("Description", description, true)}
${units.map((u, k) => `(symbol "${esc(id)}_${k + 1}_1" ${u})`).join("\n")}${extraPins.length ? `\n(symbol "${esc(id)}_0_1" ${extraPins.join(" ")})` : ""}
)`;
  const hiddenPins = (t: PartType) => t.sigpins.map((s) => `(pin power_in line (at 0 0 0) (length 0) (hide yes) (name "${esc(s.net)}" (effects (font (size 1.27 1.27)))) (number "${esc(s.pin)}" (effects (font (size 1.27 1.27)))))`);

  // Connectors placed pin by pin: one symbol per connector, a unit per placed pin (pins in number order).
  const connectorPins = new Map<string, string[]>();
  for (const p of d.parts) {
    const t = d.partTypes.get(p.type);
    if (!t?.connector) continue;
    const { base, suffix } = baseRef(p.ref, true);
    if (suffix) connectorPins.set(base, [...(connectorPins.get(base) ?? []), suffix]);
  }
  for (const [k, v] of connectorPins) connectorPins.set(k, [...new Set(v)].sort((a, b) => num(a) - num(b) || (a < b ? -1 : 1)));

  // ---------- Parts ----------
  const pinAt = new Map<string, P>(); // "R1.2" → sheet position (mm), for the self-check
  for (const part of d.parts) {
    const doc = docOf.get(part.sheet) ?? docOf.get(sheetNums[0]!)!;
    const t = d.partTypes.get(part.type);
    if (part.powerNet || t?.special) {
      // Power symbols placed as parts: a global label named after the net.
      const net = part.powerNet || part.type;
      doc.labels.push({ uuid: uuidOf(`${name}:power:${part.ref}`), kind: "global", text: net, at: pt(part.at), angle: 0, size: 1.27, shape: "passive" });
      continue;
    }
    let ref = part.ref, unit = 1, id: string, gate: Gate | undefined;
    const value0 = part.type;
    const prefix = (r: string) => r.match(/^[A-Za-z_#]+/)?.[0] ?? "U";
    const conn = t?.connector ? baseRef(part.ref, true) : undefined;
    if (t && conn?.suffix && connectorPins.has(conn.base)) {
      const pins = connectorPins.get(conn.base)!;
      gate = t.gates[0];
      const dec = d.decals.get(gate?.decals[Math.min(part.gate, (gate?.decals.length ?? 1) - 1)] ?? gate?.decals[0] ?? "");
      if (!dec) {
        warnings.push(`${part.ref}: decal for part type ${part.type} not found, part skipped`);
        continue;
      }
      ref = conn.base;
      unit = pins.indexOf(conn.suffix) + 1;
      id = addLib(doc, libSafe(`${t.name}_${conn.base}`), () => symbolText(libSafe(`${t.name}_${conn.base}`), prefix(conn.base), t.name, pins.map((n) => unitItems(dec, undefined, n).join(" ")), hiddenPins(t), `Imported from PADS Logic (${t.name})`));
    } else if (t && t.gates.length > 1) {
      const decs = t.gates.map((g) => d.decals.get(g.decals[0] ?? ""));
      if (decs.some((x) => !x)) {
        warnings.push(`${part.ref}: a gate decal of part type ${part.type} is missing, part skipped`);
        continue;
      }
      ref = baseRef(part.ref, false).base;
      unit = part.gate + 1;
      gate = t.gates[part.gate];
      id = addLib(doc, libSafe(t.name), () => symbolText(libSafe(t.name), prefix(ref), t.name, t.gates.map((g, k) => unitItems(decs[k]!, g).join(" ")), hiddenPins(t), `Imported from PADS Logic (${t.name})`));
    } else {
      gate = t?.gates[0];
      const decalName = gate ? gate.decals[part.gate] ?? gate.decals[0] ?? "" : part.type;
      const dec = d.decals.get(decalName);
      if (!dec) {
        warnings.push(`${part.ref}: decal ${decalName || "?"} for part type ${part.type} not found, part skipped`);
        continue;
      }
      const libName = libSafe(t ? `${t.name}_${dec.name}` : dec.name);
      id = addLib(doc, libName, () => symbolText(libName, prefix(part.ref), t?.name ?? dec.name, [unitItems(dec, gate).join(" ")], t ? hiddenPins(t) : [], `Imported from PADS Logic (${t?.name ?? dec.name})`));
    }
    // Orientation: rotation, then mirror (bit 1: KiCad mirror Y; bit 2: mirror X).
    let o: { rotation: Rotation; mirror: "x" | "y" | null } = { rotation: ((((Math.round(part.rotation / 90) * 90) % 360) + 360) % 360) as Rotation, mirror: null };
    if (part.mirror & 1) o = reorient(o.rotation, o.mirror, "mirrorY");
    if (part.mirror & 2) o = reorient(o.rotation, o.mirror, "mirrorX");
    const at = pt(part.at);
    // Value: the part type, or for passives the VALUE attribute.
    const value = t && ["CAP", "RES", "IND"].includes(t.category) ? part.values.get("VALUE") || part.values.get("VALUE1") || value0 : value0;
    const footprint = part.values.get("PCB DECAL") ?? "";
    const fields: Record<string, string> = { Reference: ref, Value: value, Footprint: footprint, Datasheet: "" };
    for (const [k, v] of part.values) if (v && !["PCB DECAL", "VALUE", "VALUE1"].includes(k) && !fields[k]) fields[k] = v;
    const fieldAt = (attr: string, dy: number) => {
      const a = part.attrs.find((x) => x.name === attr);
      if (!a) return { at: { x: at.x, y: r4(at.y + dy) }, hidden: false };
      const x = part.mirror & 1 ? -a.at.x : a.at.x;
      return { at: pt({ x: part.at.x + x, y: part.at.y + a.at.y }), hidden: a.hidden };
    };
    const style = (hidden: boolean) => ({ size: 1.27, angle: 0, h: "left" as const, v: "bottom" as const, hidden, bold: false, italic: false });
    const rf = fieldAt("REF-DES", -2.54), vf = fieldAt(part.attrs.some((x) => x.name === "VALUE") ? "VALUE" : "PART-TYPE", 2.54);
    const sym: SymbolInstance = {
      uuid: uuidOf(`${name}:part:${part.sheet}:${part.ref}`),
      libId: id,
      at,
      rotation: o.rotation,
      mirror: o.mirror,
      unit,
      bodyStyle: 1,
      fields,
      fieldStyles: { Reference: { at: rf.at, style: style(rf.hidden) }, Value: { at: vf.at, style: style(vf.hidden) } },
      inBom: true,
      onBoard: true,
      dnp: false,
      fieldsAutoplaced: false,
      annotations: [],
    };
    doc.symbols.push(sym);
    // Where its pins are, by the names the wires use ("U3-A.5" and "U3.5" alike).
    const lib = doc.libSymbols[id]!;
    const tr = symbolTransform(sym.rotation, sym.mirror);
    for (const p of lib.pins) {
      if (p.hidden || (p.unit !== 0 && p.unit !== unit)) continue;
      const q = applyTransform(at, tr, p.at);
      const w = { x: r4(q.x), y: r4(q.y) };
      pinAt.set(`${part.ref}.${p.number}`, w);
      if (conn?.suffix) pinAt.set(`${part.ref}.1`, w);
    }
  }

  // ---------- Wires, junctions, labels ----------
  const opcById = new Map(d.offPage.map((o) => [`${o.sheet}:${o.id}`, o]));
  const busHandles = new Set(d.buses.map((b) => `${b.sheet}:${b.handle}`));
  const misplaced: string[] = [];
  for (const sig of d.signals) {
    const doc = docOf.get(sig.sheet) ?? docOf.get(sheetNums[0]!)!;
    const ends = new Map<string, number>();
    sig.wires.forEach((w, k) => {
      const pts = w.pts.map(pt);
      for (let v = 0; v + 1 < pts.length; v++) if (pts[v]!.x !== pts[v + 1]!.x || pts[v]!.y !== pts[v + 1]!.y) doc.wires.push({ uuid: uuidOf(`${name}:${sig.sheet}:${sig.name}:wire:${k}:${v}`), a: pts[v]!, b: pts[v + 1]! });
      for (const p of [pts[0]!, pts.at(-1)!]) ends.set(`${p.x},${p.y}`, (ends.get(`${p.x},${p.y}`) ?? 0) + 1);
      // Self-check: a pin named as a wire end must be where the wire ends.
      for (const [ref, p] of [[w.a, pts[0]!], [w.b, pts.at(-1)!]] as const) {
        if (ref.startsWith("@@@")) continue;
        const pin = pinAt.get(ref);
        if (pin && (Math.abs(pin.x - p.x) > 1e-3 || Math.abs(pin.y - p.y) > 1e-3)) misplaced.push(ref);
      }
    });
    for (const [k, c] of ends) if (c >= 3) {
      const [x, y] = k.split(",").map(Number);
      doc.junctions.push({ x: x!, y: y! });
    }
    if (sig.name.startsWith("$")) continue; // unnamed nets ($$$…) keep PADS's generated name out of the drawing
    // Global labels at the signal's off-page references (not power, not bus entries), else one at its first wire.
    const sites: { at: P; next: P }[] = [];
    for (const w of sig.wires)
      for (const [ref, at, next] of [[w.a, w.pts[0]!, w.pts[1]!], [w.b, w.pts.at(-1)!, w.pts.at(-2)!]] as const) {
        const o = opcById.get(`${sig.sheet}:${ref}`);
        if (o && !busHandles.has(`${sig.sheet}:${o.lib}`) && !d.partTypes.get(o.lib)?.special) sites.push({ at, next });
      }
    const isPower = d.offPage.some((o) => o.net === sig.name && o.sheet === sig.sheet && d.partTypes.get(o.lib)?.special && d.partTypes.get(o.lib)!.special!.keyword !== "OFF");
    if (!sites.length && !isPower && sig.wires.length) {
      const w = sig.wires.find((x) => !busHandles.has(`${sig.sheet}:${opcById.get(`${sig.sheet}:${x.a}`)?.lib}`)) ?? sig.wires[0]!;
      sites.push({ at: w.pts[0]!, next: w.pts[1]! });
    }
    // FITTED (EasyEDA Pro's export, MYNOVA's EN): one *SIGNAL* may hold wire pieces that don't touch on the
    // sheet. PADS names nets design-wide, so they are one net: a piece that reaches no off-page reference
    // (of any kind) gets its own label, else it would come out as an unnamed net of its own.
    const pieces = wirePieces(sig.wires);
    if (pieces.length > 1)
      for (const piece of pieces) {
        const covered = piece.some((w) => opcById.has(`${sig.sheet}:${w.a}`) || opcById.has(`${sig.sheet}:${w.b}`) || sites.some((st) => st.at === w.pts[0] || st.at === w.pts.at(-1)));
        if (!covered) sites.push({ at: piece[0]!.pts[0]!, next: piece[0]!.pts[1]! });
      }
    sites.forEach((s, k) => {
      const dx = s.at.x - s.next.x, dy = s.at.y - s.next.y;
      const angle = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 0 : 180) : dy >= 0 ? 90 : 270;
      doc.labels.push({ uuid: uuidOf(`${name}:${sig.sheet}:${sig.name}:label:${k}`), kind: "global", text: sig.name, at: pt(s.at), angle, size: 1.27, shape: "passive" });
    });
  }
  if (misplaced.length) warnings.push(`${misplaced.length} pin(s) aren't where their wires end, so they may not connect: ${[...new Set(misplaced)].slice(0, 10).join(", ")}${misplaced.length > 10 ? ", …" : ""}`);
  for (const dot of d.dots) {
    const doc = docOf.get(dot.sheet) ?? docOf.get(sheetNums[0]!)!;
    const at = pt(dot.at);
    if (!doc.junctions.some((j) => j.x === at.x && j.y === at.y)) doc.junctions.push(at);
  }
  // Power, ground and off-sheet symbols: global labels named after their net.
  for (const o of d.offPage) {
    const t = d.partTypes.get(o.lib);
    if (!t?.special || !o.net) continue;
    const doc = docOf.get(o.sheet) ?? docOf.get(sheetNums[0]!)!;
    const variant = t.special.variants[Math.min(Math.max(0, o.variant), t.special.variants.length - 1)];
    const shape = t.special.keyword === "OFF" ? (variant?.type === "S" ? "output" : variant?.type === "L" ? "input" : "bidirectional") : "passive";
    doc.labels.push({ uuid: uuidOf(`${name}:${o.sheet}:${o.id}`), kind: "global", text: o.net, at: pt(o.at), angle: [0, 90, 180, 270][((o.rotation % 4) + 4) % 4] ?? 0, size: 1.27, shape });
  }
  for (const b of d.buses) {
    const doc = docOf.get(b.sheet) ?? docOf.get(sheetNums[0]!)!;
    const pts = b.pts.map(pt);
    for (let v = 0; v + 1 < pts.length; v++) doc.buses.push({ uuid: uuidOf(`${name}:${b.sheet}:${b.handle}:${v}`), a: pts[v]!, b: pts[v + 1]! });
  }

  // ---------- Text and drawings ----------
  const textNote = (t: FreeText) => ({ kind: "text" as const, at: pt(t.at), text: t.text, style: { size: 1.27, angle: ((t.angle % 360) + 360) % 180 === 90 ? 90 : 0, h: "left" as const, v: "bottom" as const, hidden: false, bold: false, italic: false } });
  for (const t of d.texts) if (t.text.trim()) (docOf.get(t.sheet) ?? docOf.get(sheetNums[0]!)!).notes.push(textNote(t));
  let border = 0;
  for (const item of d.lines) {
    if (item.name === d.border) {
      border++;
      continue;
    }
    const doc = docOf.get(item.sheet) ?? docOf.get(sheetNums[0]!)!;
    for (const g of item.graphics) {
      const pts = g.kind === "rect" && g.pts.length === 2 ? [g.pts[0]!.at, { x: g.pts[1]!.at.x, y: g.pts[0]!.at.y }, g.pts[1]!.at, { x: g.pts[0]!.at.x, y: g.pts[1]!.at.y }, g.pts[0]!.at] : g.pts.map((p) => p.at);
      if (g.kind === "circle" && g.center) {
        const r = g.radius ?? 0;
        const circle = Array.from({ length: 33 }, (_, k) => ({ x: g.center!.x + r * Math.cos((k * Math.PI) / 16), y: g.center!.y + r * Math.sin((k * Math.PI) / 16) }));
        doc.notes.push({ kind: "polyline", pts: circle.map(pt), width: mm(g.width) });
      } else if (pts.length >= 2) doc.notes.push({ kind: "polyline", pts: pts.map(pt), width: mm(g.width) });
    }
    for (const t of item.texts) if (t.text.trim()) doc.notes.push(textNote(t));
  }
  void border;

  // ---------- Hierarchy ----------
  let rootFile = fileOf(sheetNums[0]!);
  if (!single) {
    rootFile = `${safe(name)}.kicad_sch`;
    const rootUuid = uuidOf(`pads-root:${name}`);
    const boxes: SheetRef[] = sheetNums.map((n, k) => ({ uuid: uuidOf(`pads-box:${name}:${n}`), name: `${n} ${d.sheets.get(n) ?? `Sheet${n}`}`, file: fileOf(n), at: { x: 25.4 + (k % 4) * 63.5, y: 25.4 + Math.floor(k / 4) * 38.1 }, size: { x: 50.8, y: 25.4 }, pins: [] }));
    docs[rootFile] = {
      file: rootFile, uuid: rootUuid, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: boxes, buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      kicad: { head: [`(version 20250114)`, `(generator "zhinu")`, `(generator_version "9.0")`, `(uuid "${rootUuid}")`, `(paper "A4")`], libSymbols: {}, items: {}, passthrough: [] },
    };
    warnings.push(`${sheetNums.length} PADS sheets: Zhinü made a top sheet holding them; PADS net names are design-wide, so named nets are global labels.`);
  }
  const project: Project = { schemaVersion: SCHEMA_VERSION, name, rootFile, sheets: docs, warnings, provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {} };
  // Designators: one per sheet copy (each PADS sheet is used once).
  const walk = (file: string, path: string) => {
    for (const s of project.sheets[file]!.symbols) s.annotations = [{ path, reference: s.fields["Reference"]!, unit: s.unit }];
    for (const b of project.sheets[file]!.sheets) walk(b.file, `${path}/${b.uuid}`);
  };
  walk(rootFile, `/${project.sheets[rootFile]!.uuid}`);
  return { project, warnings };
}

/** The design's own netlist, as its signals state it: net name → "REF.PIN" set (nets joined through tie dots and off-page references). */
export function padsStatedNets(d: PadsDesign): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const s of d.signals)
    for (const w of s.wires)
      for (const e of [w.a, w.b])
        if (!e.startsWith("@@@") && e.includes(".")) {
          const set = out.get(s.name) ?? new Set<string>();
          set.add(e);
          out.set(s.name, set);
        }
  return out;
}
