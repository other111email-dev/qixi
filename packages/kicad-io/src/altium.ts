/**
 * Altium Designer schematics (.SchDoc) → a Zhinü project (D0059).
 *
 * Follows KiCad 9.0.8's Altium importer, reimplemented
 * (eeschema/sch_io/altium/sch_io_altium.cpp and altium_parser_sch.cpp):
 * - units: Altium2KiCadUnit, 10 mil per unit plus a 1/100000 fraction (*_FRAC);
 *   sheet entries in 1/10 of that (ReadKiCadUnitFrac1); y points up;
 * - pins: ASCH_PIN, PINCONGLOMERATE bits 0-1 orientation, bit 2 hidden; the
 *   connection point is LOCATION + PINLENGTH along the orientation;
 *   ELECTRICAL 0..7 = input, bidi, output, open collector, passive, tristate,
 *   open emitter, power;
 * - net labels → local labels (ParseNetLabel); ports → hierarchical labels at
 *   the end that meets a wire (ParsePortHelper); power ports → global nets by
 *   their text (ParsePowerPort makes power symbols); sheet symbols and
 *   entries → sheet boxes and pins (ParseSheetSymbol, ParseSheetEntry);
 *   junctions, no-ERC markers;
 * - designator (record 34), value = the "Comment" parameter (record 41,
 *   "=Name" refers to another parameter), footprint = the current PCBLIB
 *   implementation (records 44/45).
 * Each placed part becomes a symbol drawn exactly where Altium drew it (pins
 * and graphics are stored in sheet coordinates in a .SchDoc), so connections
 * don't depend on reproducing Altium's orientation rules.
 *
 * - signal harnesses (D0062): connectors, entries and harness types from the
 *   "Additional" stream; a harness is a bus group named after the port or sheet
 *   entry it reaches ("Port{0 1 2}"), each entry's wire labelled with its member.
 * Not yet: text frames, images. Each is reported as a warning.
 */
import { onSegment, type Project, SCHEMA_VERSION, type SheetDoc, type SheetRef, type SymbolInstance } from "@zhinu/core";
import { type AltiumRecord, schDocAdditional, schDocRecords } from "./altium-records.ts";
import { parseSymbolLibrary } from "./schematic.ts";

type P = { x: number; y: number };

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
/** Altium2KiCadUnit: value in 10 mil plus a 1/100000 fraction, in mm. */
const unit = (r: AltiumRecord, key: string) => r4((Number(r[key] ?? 0) * 10 + Number(r[`${key}_FRAC`] ?? 0) / 10000) * 0.0254);
/** ReadKiCadUnitFrac1 (sheet entries): ten times finer. */
const unit1 = (r: AltiumRecord, key: string) => r4((Number(r[key] ?? 0) * 100 + Number(r[`${key}_FRAC1`] ?? 0) / 10000) * 0.0254);
const loc = (r: AltiumRecord, k = "LOCATION"): P => ({ x: unit(r, `${k}.X`), y: unit(r, `${k}.Y`) });
const int = (r: AltiumRecord, k: string, d = 0) => (r[k] !== undefined ? Number.parseInt(r[k]!, 10) : d);
const points = (r: AltiumRecord): P[] => {
  const n = int(r, "LOCATIONCOUNT");
  const out: P[] = [];
  for (let i = 1; i <= n; i++) out.push({ x: unit(r, `X${i}`), y: unit(r, `Y${i}`) });
  return out;
};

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

const PIN_TYPE = ["input", "bidirectional", "output", "open_collector", "passive", "tri_state", "open_emitter", "power_in"] as const;
/** Altium pin orientation (direction from body to tip) → KiCad pin angle (direction from tip to body). */
const PIN_ANGLE = [180, 270, 0, 90];
const DIR = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
/**
 * Altium marks an overbarred letter with "\\" after it ("R\\S\\T\\" is RST with a bar);
 * KiCad writes ~{RST}. Runs of barred letters become one ~{…} (AltiumPinNamesToKiCad).
 */
export function altiumOverbars(s: string): string {
  let out = "", bar = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\") continue;
    if (s[i + 1] === "\\") bar += c;
    else {
      if (bar) out += `~{${bar}}`, (bar = "");
      out += c;
    }
  }
  if (bar) out += `~{${bar}}`;
  return out;
}
const pinName = (s: string) => altiumOverbars(s) || "~";
const f = (n: number) => String(r4(n));

export interface AltiumImport {
  project: Project;
  warnings: string[];
}

interface Sheet {
  name: string;
  file: string;
  recs: AltiumRecord[];
  /** The "Additional" stream's records: harnesses. */
  additional: AltiumRecord[];
  /** Height used to turn Altium's y-up coordinates into the sheet's y-down ones. */
  height: number;
}

/** Turn y up into y down for this sheet. */
const flip = (s: Sheet, p: P): P => ({ x: r4(p.x), y: r4(s.height - p.y) });

/**
 * Import Altium schematics. `files`: .SchDoc file name → bytes (one design: a
 * single sheet, or the sheets of a project). The root is the sheet no other
 * sheet uses; several roots (a flat project) get a generated top sheet.
 */
export function importAltium(files: Record<string, Uint8Array>, name = "Altium design"): AltiumImport {
  const warnings: string[] = [];
  const key = (file: string) => file.split(/[\\/]/).pop()!.toLowerCase();
  const sheets = new Map<string, Sheet>();
  for (const [file, bytes] of Object.entries(files)) {
    const recs = schDocRecords(bytes);
    const additional = schDocAdditional(bytes);
    let top = 0;
    for (const r of [...recs, ...additional]) for (const k of Object.keys(r)) if (/^(LOCATION\.Y|CORNER\.Y|Y\d+)$/.test(k)) top = Math.max(top, unit(r, k));
    const height = Math.ceil((top + 12.7) / 2.54) * 2.54;
    sheets.set(key(file), { name: file.replace(/\.schdoc$/i, ""), file: `${file.replace(/\.schdoc$/i, "").replace(/[^\w.-]+/g, "_")}.kicad_sch`, recs, additional, height });
  }
  const used = new Set<string>();
  // A sheet symbol may name several files ("a.SchDoc;b.SchDoc"): the pages of one block.
  const blocks = new Map<string, Set<string>>();
  for (const s of sheets.values())
    for (const r of s.recs)
      if (r.RECORD === "33") {
        const files = (r.TEXT ?? "").split(";").map((f) => key(f.trim())).filter(Boolean);
        for (const f of files) used.add(f);
        if (files.length > 1) for (const f of files) blocks.set(f, new Set([...(blocks.get(f) ?? []), ...files]));
      }
  const roots = [...sheets.keys()].filter((k) => !used.has(k));
  const hierarchical = used.size > 0;
  if (!roots.length) throw new Error("No top sheet: every sheet is used by another");

  // Harness types (Altium signal harnesses): type name → its entries, from every sheet's connectors.
  const harnessTypes = new Map<string, string[]>();
  for (const s of sheets.values()) for (const h of harnessConnectors(s)) if (h.type) harnessTypes.set(h.type.toLowerCase(), [...new Set([...(harnessTypes.get(h.type.toLowerCase()) ?? []), ...h.entries.map((e) => e.name)])]);

  const docs: Record<string, SheetDoc> = {};
  for (const [k, s] of sheets) docs[s.file] = sheetDoc(s, k, hierarchical || sheets.size === 1, sheets, warnings, harnessTypes, blocks);

  // A flat project with several sheets: a generated top sheet holding them (D0059).
  let rootFile: string;
  if (roots.length === 1) rootFile = sheets.get(roots[0]!)!.file;
  else {
    rootFile = `${name.replace(/[^\w.-]+/g, "_")}.kicad_sch`;
    const boxes: SheetRef[] = roots.map((k, i) => ({ uuid: uuidOf(`root-box:${k}`), name: sheets.get(k)!.name, file: sheets.get(k)!.file, at: { x: 25.4 + (i % 4) * 63.5, y: 25.4 + Math.floor(i / 4) * 38.1 }, size: { x: 50.8, y: 25.4 }, pins: [] }));
    docs[rootFile] = { ...emptyDoc(rootFile, uuidOf(`root:${name}`)), sheets: boxes };
    warnings.push(`A flat project (${roots.length} top-level sheets): Zhinü made a top sheet holding them; net labels and ports are global, as in Altium's automatic scope.`);
  }

  const project: Project = { schemaVersion: SCHEMA_VERSION, name, rootFile, sheets: docs, warnings, provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {} };
  annotate(project);
  return { project, warnings };
}

function emptyDoc(file: string, uuid: string): SheetDoc {
  return { file, uuid, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 420, y: 297 }, kicad: { head: [], libSymbols: {}, items: {}, passthrough: [] } };
}

interface Harness {
  type: string;
  tl: P;
  size: P;
  primary: P;
  entries: { name: string; at: P; side: number }[];
}

/** A point on a box's side: 0 left, 1 right, 2 top, 3 bottom; `d` from the top (or the left). */
const onSide = (tl: P, size: P, side: number, d: number): P =>
  side === 1 ? { x: r4(tl.x + size.x), y: r4(tl.y + d) } : side === 2 ? { x: r4(tl.x + d), y: tl.y } : side === 3 ? { x: r4(tl.x + d), y: r4(tl.y + size.y) } : { x: tl.x, y: r4(tl.y + d) };

/**
 * Harness connectors of a sheet (records 215, with their entries 216 and type
 * 217 following each in the "Additional" stream): ParseHarnessConnector,
 * ParseHarnessEntry, ParseHarnessType. The primary connection (where the
 * signal harness leaves) and the entries sit on the box's sides.
 */
function harnessConnectors(s: Sheet): Harness[] {
  const out: Harness[] = [];
  let cur: Harness | undefined;
  for (const r of s.additional) {
    if (r.RECORD === "215") {
      const tl = flip(s, loc(r)), size = { x: unit(r, "XSIZE"), y: unit(r, "YSIZE") };
      cur = { type: "", tl, size, primary: onSide(tl, size, int(r, "HARNESSCONNECTORSIDE", 0), unit(r, "PRIMARYCONNECTIONPOSITION")), entries: [] };
      out.push(cur);
    } else if (r.RECORD === "216" && cur) {
      const side = int(r, "SIDE", 0);
      cur.entries.push({ name: r.NAME ?? "", side, at: onSide(cur.tl, cur.size, side, unit1(r, "DISTANCEFROMTOP")) });
    } else if (r.RECORD === "217" && cur) cur.type = r.TEXT ?? "";
  }
  return out;
}

/** Sheet boxes made for Altium Repeat channels → their channel number (for designator letters). */
const channelOf = new Map<string, number>();

function sheetDoc(s: Sheet, k: string, hierarchical: boolean, all: Map<string, Sheet>, warnings: string[], harnessTypes: Map<string, string[]>, blocks: Map<string, Set<string>>): SheetDoc {
  /** A harness as a KiCad bus group: "Port{0 1 2}" carries Port.0, Port.1, Port.2. */
  const group = (name: string, type: string) => `${name}{${(harnessTypes.get(type.toLowerCase()) ?? []).join(" ")}}`;
  const doc = emptyDoc(s.file, uuidOf(`sheet:${k}`));
  const recs = s.recs;
  const childrenOf = new Map<number, number[]>();
  recs.forEach((r, i) => {
    if (r.OWNERINDEX === undefined) return;
    const owner = int(r, "OWNERINDEX") + 1; // OWNERINDEX counts records after the header
    childrenOf.set(owner, [...(childrenOf.get(owner) ?? []), i]);
  });
  const kids = (i: number) => (childrenOf.get(i) ?? []).map((j) => ({ j, r: recs[j]! }));
  const skipped = new Map<string, number>();
  const skip = (what: string) => skipped.set(what, (skipped.get(what) ?? 0) + 1);

  // ---------- Parts, grouped by designator (all units of one part share a symbol) ----------
  const parts = new Map<string, { units: Map<number, { i: number; r: AltiumRecord }>; value: string; footprint: string; libRef: string; description: string }>();
  recs.forEach((r, i) => {
    if (r.RECORD !== "1") return;
    const ks = kids(i);
    const des = ks.find((c) => c.r.RECORD === "34")?.r.TEXT ?? `U?${i}`;
    const params = new Map(ks.filter((c) => c.r.RECORD === "41").map((c) => [(c.r.NAME ?? "").toLowerCase(), c.r.TEXT ?? ""]));
    let value = params.get("comment") ?? r.LIBREFERENCE ?? "";
    if (value.startsWith("=")) value = params.get(value.slice(1).toLowerCase()) ?? value;
    let footprint = "";
    for (const list of ks.filter((c) => c.r.RECORD === "44"))
      for (const impl of kids(list.j)) if (impl.r.RECORD === "45" && impl.r.MODELTYPE === "PCBLIB" && (impl.r.ISCURRENT === "T" || !footprint)) footprint = impl.r.MODELNAME ?? footprint;
    const p = parts.get(des) ?? { units: new Map(), value, footprint, libRef: r.LIBREFERENCE ?? "", description: r.COMPONENTDESCRIPTION ?? "" };
    p.units.set(int(r, "CURRENTPARTID", 1), { i, r });
    parts.set(des, p);
  });

  for (const [des, part] of parts) {
    const name = `${des}`.replace(/[^\w.+-]/g, "_");
    const unitTexts: string[] = [];
    const placed: { u: number; at: P; des?: AltiumRecord; val?: AltiumRecord }[] = [];
    for (const [u, { i, r }] of part.units) {
      const origin = loc(r);
      const rel = (p: P) => ({ x: p.x - origin.x, y: p.y - origin.y }); // library coordinates: y up, like Altium
      const mode = int(r, "DISPLAYMODE", 0);
      const mine = kids(i).filter((c) => (c.r.OWNERPARTID === undefined || int(c.r, "OWNERPARTID") === u || int(c.r, "OWNERPARTID") === -1) && int(c.r, "OWNERPARTDISPLAYMODE", 0) === mode);
      const items: string[] = [];
      for (const { r: c } of mine) {
        const stroke = `(stroke (width ${f(Math.max(0, int(c, "LINEWIDTH", 0)) * 0.254)}) (type default))`;
        const fill = c.ISSOLID === "T" ? "(fill (type background))" : "(fill (type none))";
        switch (c.RECORD) {
          case "2": {
            const conglomerate = int(c, "PINCONGLOMERATE");
            const o = conglomerate & 3;
            const hidden = (conglomerate & 4) !== 0;
            const len = unit(c, "PINLENGTH");
            const base = rel(loc(c));
            const tip = { x: base.x + DIR[o]!.x * len, y: base.y + DIR[o]!.y * len };
            const type = PIN_TYPE[int(c, "ELECTRICAL", 0)] ?? "passive";
            // Hidden power pins join the net named after them (KiCad's rule for hidden power inputs).
            const pname = hidden && c.HIDDENNETNAME ? c.HIDDENNETNAME : pinName(c.NAME ?? "");
            items.push(`(pin ${type} line (at ${f(tip.x)} ${f(tip.y)} ${PIN_ANGLE[o]}) (length ${f(len)})${hidden ? " (hide yes)" : ""} (name "${esc(pname)}" (effects (font (size 1.27 1.27)))) (number "${esc(c.DESIGNATOR ?? "")}" (effects (font (size 1.27 1.27)))))`);
            break;
          }
          case "13": {
            const a = rel(loc(c)), b = rel(loc(c, "CORNER"));
            items.push(`(polyline (pts (xy ${f(a.x)} ${f(a.y)}) (xy ${f(b.x)} ${f(b.y)})) ${stroke} (fill (type none)))`);
            break;
          }
          case "6":
          case "7": {
            const pts = points(c).map(rel);
            if (pts.length >= 2) items.push(`(polyline (pts ${pts.map((p) => `(xy ${f(p.x)} ${f(p.y)})`).join(" ")}${c.RECORD === "7" ? ` (xy ${f(pts[0]!.x)} ${f(pts[0]!.y)})` : ""}) ${stroke} ${c.RECORD === "7" && c.ISSOLID !== "F" ? "(fill (type background))" : "(fill (type none))"})`);
            break;
          }
          case "14":
          case "10": {
            const a = rel(loc(c)), b = rel(loc(c, "CORNER"));
            items.push(`(rectangle (start ${f(a.x)} ${f(a.y)}) (end ${f(b.x)} ${f(b.y)}) ${stroke} ${fill})`);
            break;
          }
          case "12":
          case "11": {
            const cen = rel(loc(c)), rad = unit(c, "RADIUS");
            const a0 = (Number(c.STARTANGLE ?? 0) * Math.PI) / 180, a1 = (Number(c.ENDANGLE ?? 360) * Math.PI) / 180;
            const span = ((a1 - a0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
            const at = (a: number) => ({ x: cen.x + rad * Math.cos(a), y: cen.y + rad * Math.sin(a) });
            if (span >= 2 * Math.PI - 1e-6) items.push(`(circle (center ${f(cen.x)} ${f(cen.y)}) (radius ${f(rad)}) ${stroke} (fill (type none)))`);
            else {
              const [p0, pm, p1] = [at(a0), at(a0 + span / 2), at(a0 + span)];
              items.push(`(arc (start ${f(p0.x)} ${f(p0.y)}) (mid ${f(pm.x)} ${f(pm.y)}) (end ${f(p1.x)} ${f(p1.y)}) ${stroke} (fill (type none)))`);
            }
            break;
          }
          case "8": {
            const cen = rel(loc(c));
            items.push(`(circle (center ${f(cen.x)} ${f(cen.y)}) (radius ${f(unit(c, "RADIUS"))}) ${stroke} ${fill})`);
            break;
          }
          case "4": {
            // Text in a part (ParseLabel): symbol text angles are in tenths of a degree.
            const at = rel(loc(c));
            const [v, h] = [["bottom", "center", "top"][Math.floor(int(c, "JUSTIFICATION", 0) / 3)] ?? "bottom", ["left", "center", "right"][int(c, "JUSTIFICATION", 0) % 3] ?? "left"];
            if (c.TEXT) items.push(`(text "${esc(c.TEXT)}" (at ${f(at.x)} ${f(at.y)} ${(int(c, "ORIENTATION") % 2) * 900}) (effects (font (size 1.27 1.27)) (justify ${h === "center" ? "" : h} ${v === "center" ? "" : v})))`.replace(" (justify  )", ""));
            break;
          }
          case "28": {
            // Text frames (ParseTextFrame → AddLibTextBox): the frame, and its text from the top left.
            const a = rel(loc(c)), b = rel(loc(c, "CORNER"));
            if (c.SHOWBORDER === "T") items.push(`(rectangle (start ${f(a.x)} ${f(a.y)}) (end ${f(b.x)} ${f(b.y)}) ${stroke} (fill (type none)))`);
            const text = (c.TEXT ?? "").replace(/~1/g, "\n");
            if (text) items.push(`(text "${esc(text)}" (at ${f(Math.min(a.x, b.x) + 0.635)} ${f(Math.max(a.y, b.y) - 0.635)} 0) (effects (font (size 1.27 1.27)) (justify left top)))`);
            break;
          }
          case "34":
          case "41":
          case "44":
          case "45":
          case "46":
          case "48":
            break;
          default:
            skip(`part drawing record ${c.RECORD}`);
        }
      }
      unitTexts.push(`(symbol "${esc(name)}_${u}_1" ${items.join(" ")})`);
      const ks = kids(i);
      const des = ks.find((c) => c.r.RECORD === "34")?.r;
      const val = ks.find((c) => c.r.RECORD === "41" && (c.r.NAME ?? "").toLowerCase() === "comment")?.r;
      placed.push({ u, at: flip(s, loc(r)), ...(des ? { des } : {}), ...(val ? { val } : {}) });
    }
    const prefix = des.match(/^[A-Za-z_#]+/)?.[0] ?? "U";
    const prop = (k: string, v: string, hide = false) => `(property "${k}" "${esc(v)}" (at 0 0 0) (effects (font (size 1.27 1.27))${hide ? " (hide yes)" : ""}))`;
    const text = `(kicad_symbol_lib (version 20241209) (generator "zhinu")
(symbol "${esc(name)}" (pin_names (offset 0.508)) (exclude_from_sim no) (in_bom yes) (on_board yes)
${prop("Reference", prefix)} ${prop("Value", part.value)} ${prop("Footprint", part.footprint, true)} ${prop("Datasheet", "", true)} ${prop("Description", part.description || `Imported from Altium (${part.libRef})`, true)}
${unitTexts.join("\n")}
))`;
    const entry = [...parseSymbolLibrary(text, "Altium").values()][0]!;
    doc.libSymbols[entry.symbol.libId] = entry.symbol;
    doc.kicad!.libSymbols[entry.symbol.libId] = entry.kicad;
    for (const { u, at, des: dRec, val: vRec } of placed) {
      // Designator and value text where Altium put them (records 34 and the Comment parameter).
      const style = (r?: AltiumRecord) => ({ size: 1.27, angle: (int(r ?? {}, "ORIENTATION") % 2) * 90, h: "left" as const, v: "bottom" as const, hidden: r?.ISHIDDEN === "T", bold: false, italic: false });
      const fieldAt = (r: AltiumRecord | undefined, dy: number) => (r ? flip(s, loc(r)) : { x: at.x, y: r4(at.y + dy) });
      const sym: SymbolInstance = {
        uuid: uuidOf(`${k}:part:${des}:${u}`),
        libId: entry.symbol.libId,
        at,
        rotation: 0,
        mirror: null,
        unit: u,
        bodyStyle: 1,
        fields: { Reference: des, Value: part.value, Footprint: part.footprint, Datasheet: "" },
        fieldStyles: {
          Reference: { at: fieldAt(dRec, -2.54), style: style(dRec) },
          Value: { at: fieldAt(vRec, 2.54), style: style(vRec) },
        },
        inBom: true,
        onBoard: true,
        dnp: false,
        // Placed as in Altium: don't move them on rotate unless the person asks (O).
        fieldsAutoplaced: false,
        annotations: [],
      };
      doc.symbols.push(sym);
    }
  }

  // ---------- Wiring ----------
  const terminals = new Set<string>();
  const pk = (p: P) => `${r4(p.x)},${r4(p.y)}`;
  recs.forEach((r, i) => {
    switch (r.RECORD) {
      case "27": {
        const pts = points(r).map((p) => flip(s, p));
        for (let n = 0; n + 1 < pts.length; n++) doc.wires.push({ uuid: uuidOf(`${k}:wire:${i}:${n}`), a: pts[n]!, b: pts[n + 1]! });
        for (const p of pts) terminals.add(pk(p));
        break;
      }
      case "29":
        doc.junctions.push(flip(s, loc(r)));
        break;
      case "4":
      case "28": {
        // Free text and text frames on the sheet (ParseLabel, ParseTextFrame → AddTextBox), as notes.
        if (r.OWNERINDEX !== undefined && int(r, "OWNERINDEX") >= 0) break;
        const style = { size: 1.27, angle: (int(r, "ORIENTATION") % 2) * 90, h: "left" as const, v: "bottom" as const, hidden: false, bold: false, italic: false };
        if (r.RECORD === "4") {
          if (r.TEXT && !r.TEXT.startsWith("=")) doc.notes.push({ kind: "text", at: flip(s, loc(r)), text: r.TEXT, style });
          break;
        }
        const a = flip(s, loc(r)), b = flip(s, loc(r, "CORNER"));
        if (r.SHOWBORDER === "T") doc.notes.push({ kind: "polyline", pts: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a], width: 0.254 });
        const text = (r.TEXT ?? "").replace(/~1/g, "\n");
        if (text) doc.notes.push({ kind: "text", at: { x: r4(Math.min(a.x, b.x) + 0.635), y: r4(Math.min(a.y, b.y) + 0.635) }, text, style: { ...style, angle: 0, v: "top" } });
        break;
      }
      case "22":
        doc.noConnects.push(flip(s, loc(r)));
        break;
      case "26": {
        // Buses: members join wires by their labels' names (Zhinü's bus model), so bus entries are drawing only.
        const pts = points(r).map((p) => flip(s, p));
        for (let n = 0; n + 1 < pts.length; n++) doc.buses.push({ uuid: uuidOf(`${k}:bus:${i}:${n}`), a: pts[n]!, b: pts[n + 1]! });
        break;
      }
      case "37": {
        // Bus entries (ParseBusEntry): from the location to the corner (D0089: modelled since format v7).
        const at = flip(s, loc(r)), corner = flip(s, loc(r, "CORNER"));
        doc.busEntries.push({ uuid: uuidOf(`${k}:busentry:${i}`), at: { x: Number(f(at.x)), y: Number(f(at.y)) }, size: { x: Number(f(corner.x - at.x)), y: Number(f(corner.y - at.y)) } });
        break;
      }
    }
  });
  // Signal harnesses (record 218, "Additional" stream; ParseSignalHarness): drawn as buses.
  s.additional.forEach((r, i) => {
    if (r.RECORD !== "218") return;
    const pts = points(r).map((p) => flip(s, p));
    for (let n = 0; n + 1 < pts.length; n++) doc.buses.push({ uuid: uuidOf(`${k}:harness:${i}:${n}`), a: pts[n]!, b: pts[n + 1]! });
  });
  for (const sym of doc.symbols) for (const p of doc.libSymbols[sym.libId]!.pins) terminals.add(pk({ x: sym.at.x + p.at.x, y: sym.at.y - p.at.y }));
  for (const b of doc.buses) terminals.add(pk(b.a)).add(pk(b.b));

  recs.forEach((r, i) => {
    const uuid = uuidOf(`${k}:label:${i}`);
    switch (r.RECORD) {
      case "25":
        if (/,/.test(r.TEXT ?? "") && !/\[/.test(r.TEXT ?? "")) skip("bus net labels listing members");
        // Altium's automatic scope: net labels are local when there are sheet symbols and ports, global in a flat project.
        else doc.labels.push({ uuid, kind: hierarchical ? "local" : "global", text: r.TEXT ?? "", at: flip(s, loc(r)), angle: (int(r, "ORIENTATION") % 4) * 90, size: 1.27, ...(hierarchical ? {} : { shape: "passive" }) });
        break;
      case "17":
        doc.labels.push({ uuid, kind: "global", text: r.TEXT ?? "", at: flip(s, loc(r)), angle: 0, size: 1.27, shape: "passive" });
        break;
      case "18": {
        const start = flip(s, loc(r));
        const w = unit(r, "WIDTH");
        const style = int(r, "STYLE", 0);
        const end = style <= 3 ? { x: r4(start.x + w), y: start.y } : { x: start.x, y: r4(start.y - w) };
        const at = terminals.has(pk(start)) ? start : end;
        if (!terminals.has(pk(start)) && !terminals.has(pk(end))) warnings.push(`${s.name}: port ${r.NAME} has no connections`);
        const shape = (["passive", "output", "input", "bidirectional"] as const)[int(r, "IOTYPE", 0)] ?? "passive";
        const portName = (r.NAME ?? "").replace(/^Repeat\((.*)\)$/i, "$1");
        doc.labels.push({ uuid, kind: hierarchical ? "hierarchical" : "global", text: r.HARNESSTYPE ? group(portName, r.HARNESSTYPE) : portName, at, angle: at === start ? 180 : 0, size: 1.27, shape });
        break;
      }
      case "15": {
        const ks = kids(i);
        const sheetName = ks.find((c) => c.r.RECORD === "32")?.r.TEXT ?? `Sheet${i}`;
        const fileName = ks.find((c) => c.r.RECORD === "33")?.r.TEXT ?? "";
        const fileKeys = fileName.split(";").map((f) => f.trim().split(/[\\/]/).pop()!.toLowerCase()).filter(Boolean);
        const targets = fileKeys.map((f) => all.get(f)).filter((t): t is Sheet => t !== undefined);
        const repeat = sheetName.match(/^Repeat\((\w+),\s*(\d+),\s*(\d+)\)$/i);
        const size = { x: unit(r, "XSIZE"), y: unit(r, "YSIZE") };
        const pinAt = (tl: P, e: AltiumRecord) => {
          const d = unit1(e, "DISTANCEFROMTOP"), side = int(e, "SIDE", 0);
          return side === 1 ? { x: r4(tl.x + size.x), y: r4(tl.y + d) } : side === 2 ? { x: r4(tl.x + d), y: tl.y } : side === 3 ? { x: r4(tl.x + d), y: r4(tl.y + size.y) } : { x: tl.x, y: r4(tl.y + d) };
        };
        // Pages of one block referring to each other (OrCAD-derived designs, KiCad QA ticket 1303): the
        // reference is dropped, and its pins become hierarchical labels so their wires still connect.
        if (fileKeys.some((f) => blocks.get(k)?.has(f))) {
          for (const { r: e } of ks.filter((c) => c.r.RECORD === "16")) doc.labels.push({ uuid: uuidOf(`${k}:xref:${i}:${e.NAME}`), kind: "hierarchical", text: e.NAME ?? "", at: pinAt(flip(s, loc(r)), e), angle: int(e, "SIDE", 0) === 1 ? 0 : 180, size: 1.27, shape: "passive" });
          break;
        }
        if (!targets.length || targets.length < fileKeys.length) {
          warnings.push(`${s.name}: sheet "${sheetName}" uses ${fileName}, which wasn't among the imported files`);
          if (!targets.length) break;
        }
        const target = targets[0]!;
        // Altium "Repeat(name, first, last)": one copy of the sheet per channel (Altium's multi-channel design).
        // The copies are stacked below where Altium drew the symbol, clear of the wires that met it
        // (those carry the channels' bus, not one channel), and connect only through labels. A
        // "Repeat(SIG)" entry gives each channel its own member SIG<n> of the parent's bus SIG[…];
        // other entries are shared by every channel. Designators get the channel letter (C23A…).
        const channels = repeat ? Array.from({ length: Number(repeat[3]) - Number(repeat[2]) + 1 }, (_, n) => Number(repeat[2]) + n) : [0];
        // A block of several pages: a box per page, the later ones stacked below and joined by labels.
        const pages = repeat ? channels.map(() => target) : targets;
        const multi = !repeat && pages.length > 1;
        pages.forEach((page, n) => {
          const ch = repeat ? channels[n]! : 0;
          const tl0 = flip(s, loc(r));
          const tl = { x: tl0.x, y: r4(tl0.y + (repeat ? n + 1 : n) * (size.y + 10.16)) };
          const box: SheetRef = { uuid: uuidOf(`${k}:sheet:${i}${ch ? `:${ch}` : ""}${n && !repeat ? `:page${n}` : ""}`), name: repeat ? `${repeat[1]}${ch}` : multi ? `${sheetName} (${page.name})` : sheetName, file: page.file, at: tl, size, pins: [] };
          if (ch) channelOf.set(box.uuid, ch);
          for (const { r: e } of ks.filter((c) => c.r.RECORD === "16")) {
            const side = int(e, "SIDE", 0);
            const at = pinAt(tl, e);
            const repeated = (e.NAME ?? "").match(/^Repeat\((.*)\)$/i);
            const pinName = repeated ? repeated[1]! : e.HARNESSTYPE ? group(e.NAME ?? "", e.HARNESSTYPE) : e.NAME ?? "";
            box.pins.push({ name: pinName, at, angle: [180, 0, 90, 270][side] ?? 180, shape: (["passive", "output", "input", "bidirectional"] as const)[int(e, "IOTYPE", 0)] ?? "passive" });
            // Outside: the channel's own member, or (for the stacked copies) the shared signal by name.
            if (repeated) doc.labels.push({ uuid: uuidOf(`${box.uuid}:${pinName}`), kind: hierarchical ? "local" : "global", text: `${pinName}${ch}`, at, angle: side === 1 ? 0 : 180, size: 1.27, ...(hierarchical ? {} : { shape: "passive" }) });
            else if (repeat || multi) doc.labels.push({ uuid: uuidOf(`${box.uuid}:${pinName}`), kind: hierarchical ? "local" : "global", text: pinName, at, angle: side === 1 ? 0 : 180, size: 1.27, ...(hierarchical ? {} : { shape: "passive" }) });
          }
          doc.sheets.push(box);
        });
        if (repeat) warnings.push(`${s.name}: "${sheetName}" made ${channels.length} copies of ${fileName} (Altium channels ${repeat[2]}–${repeat[3]})`);
        break;
      }
    }
  });
  // Harness connectors: the signal harness leaving one is a bus named by the harness port or sheet
  // entry it reaches ("Port{0 1 2}"), else by the harness type; each entry's wire gets the member's
  // name (Port.0), which joins it to the bus. KiCad 9.0.8 (CreateAliases) draws harnesses but
  // doesn't name the entries' wires, so their signals don't reach other sheets; this follows
  // Altium's meaning instead (FITTED: checked with kicad-cli on KiCad's QA design issue16903).
  harnessConnectors(s).forEach((h, hi) => {
    const net = new Set<number>();
    const todo = [h.primary];
    const seen = new Set<string>();
    while (todo.length) {
      const p = todo.pop()!;
      if (seen.has(pk(p))) continue;
      seen.add(pk(p));
      doc.buses.forEach((b, n) => {
        if (!net.has(n) && onSegment(p, b.a, b.b)) net.add(n), todo.push(b.a, b.b);
      });
    }
    const onNet = (p: P) => [...net].some((n) => onSegment(p, doc.buses[n]!.a, doc.buses[n]!.b));
    const label = doc.labels.find((l) => l.text.includes("{") && onNet(l.at))?.text;
    const pin = doc.sheets.flatMap((b) => b.pins).find((x) => x.name.includes("{") && onNet(x.at))?.name;
    const prefix = (label ?? pin)?.replace(/\{.*$/, "") || h.type || `HARNESS${hi + 1}`;
    // A bus only a sheet pin names is weakly driven: KiCad links its members to the sheet's wires only
    // in some cases (connection_graph.cpp processSubGraphs, sheet pin promotion). A local bus label is a
    // strong driver, so the entries' wires join the bus the same way in KiCad and Zhinü.
    if (!label) doc.labels.push({ uuid: uuidOf(`${k}:harnessbus:${hi}`), kind: "local", text: group(prefix, h.type), at: h.primary, angle: 0, size: 1.27 });
    for (const e of h.entries) doc.labels.push({ uuid: uuidOf(`${k}:harness:${hi}:${e.name}`), kind: "local", text: `${prefix}.${e.name}`, at: e.at, angle: [180, 0, 90, 270][e.side] ?? 180, size: 1.27 });
    const { tl, size } = h;
    doc.notes.push({ kind: "polyline", pts: [tl, { x: r4(tl.x + size.x), y: tl.y }, { x: r4(tl.x + size.x), y: r4(tl.y + size.y) }, { x: tl.x, y: r4(tl.y + size.y) }, tl], width: 0.254 });
    if (h.type) doc.notes.push({ kind: "text", at: { x: tl.x, y: r4(tl.y - 1.27) }, text: h.type, style: { size: 1.27, angle: 0, h: "left", v: "bottom", hidden: false, bold: false, italic: false } });
  });
  for (const [what, n] of skipped) warnings.push(`${s.name}: ${n} ${what} not imported yet`);
  return doc;
}

/** Every symbol gets its designator on every copy of its sheet (paths as sheetInstances makes them). */
function annotate(project: Project) {
  const paths = new Map<string, string[]>();
  const walk = (file: string, path: string) => {
    paths.set(file, [...(paths.get(file) ?? []), path]);
    for (const b of project.sheets[file]!.sheets) if (project.sheets[b.file]) walk(b.file, `${path}/${b.uuid}`);
  };
  walk(project.rootFile, `/${project.sheets[project.rootFile]!.uuid}`);
  // In a repeated channel, designators get the channel's letter, as Altium's default "$Component$ChannelAlpha" names them.
  const letter = (path: string) => {
    const ch = path.split("/").map((u) => channelOf.get(u)).filter((c): c is number => c !== undefined).at(-1);
    return ch ? String.fromCharCode(64 + ch) : "";
  };
  for (const [file, doc] of Object.entries(project.sheets))
    for (const s of doc.symbols) s.annotations = (paths.get(file) ?? []).map((path) => ({ path, reference: `${s.fields["Reference"]!}${letter(path)}`, unit: s.unit }));
}
