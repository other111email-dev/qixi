/**
 * The readability check (batch 33 g2, D0512): does a drawn schematic read well to a person? Plain code, no
 * model, the same answer every time, so an agent can draw, check and fix, and its drawing can be scored
 * (Ben, 2026-12-11, on g13's switching demo: "is there way to encourage agents to draw schematic nicely
 * human readable?"). Findings read like the electrical check's (rule, message, where, what), so they show
 * and act like ERC markers; nothing here changes the cell.
 *
 * What it looks for, per page:
 *  - `read_overlap`: a reference, value or label written over another part's body or another text, a
 *    part's text with a wire through it, two parts' bodies on top of each other;
 *  - `read_wire_through_part`: a wire running across a part's body instead of ending at its pin;
 *  - `read_label_stub`: two pieces of one net joined by local labels that sit close together, where a short
 *    wire would read better;
 *  - `read_labels_only`: most connected pins of the page's small parts (≤ 4 pins: R, C, D, Q…) reach another
 *    part on the same page only through a label (a label on a stub of wire, or right on the pin): the switching
 *    demo's look. An IC's or connector's pins out to labels are the usual way to draw one and don't count (k7);
 *  - `read_far_part`: a part far from everything it connects to on its page;
 *  - `read_off_page`: a part, label or wire outside the paper;
 *  - the power lints the electrical check already has (D0331, D0333): `power_upside_down` (a ground pointing
 *    up, a rail pointing down) and `power_overlaps_part`.
 *
 * The score (0–100) is the share of parts, labels and wires with no finding (on a page drawn with labels only,
 * every label on a stub counts as a finding), less 25 for each such page. Text boxes are estimated (0.8 × size per character, as `symbolBox`): good enough to see
 * a value on top of a resistor, not to the tenth of a millimetre.
 *
 * Portable (D0019).
 */
import { type Box, libSymbolBox, overlaps, paperBox } from "./bounds.ts";
import { computeNetlist, type NetlistResult, sheetInstances } from "./connectivity.ts";
import type { ErcItem } from "./erc.ts";
import type { Point, Project, SheetDoc, SymbolInstance, TextStyle } from "./model.ts";
import { isPowerFlag } from "./power-nets.ts";
import { powerLints } from "./power-place.ts";

export type ReadabilityRule =
  | "read_overlap" | "read_wire_through_part" | "read_label_stub" | "read_labels_only" | "read_far_part" | "read_off_page"
  | "power_upside_down" | "power_overlaps_part";

export interface ReadabilityFinding {
  rule: ReadabilityRule;
  /** Always a warning: a drawing that reads badly still works. */
  severity: "warning";
  message: string;
  /** What would read better, in a few words. */
  fix: string;
  sheetPath: string;
  at: Point;
  items: ErcItem[];
}

export interface ReadabilityReport {
  /** 0..100: share of parts, labels and wires with no finding, less 25 per page drawn with labels only. */
  score: number;
  /** Parts, labels and wires looked at. */
  checked: number;
  /** The first `maxFindings` findings (default 500); `total` counts them all. */
  findings: ReadabilityFinding[];
  /** Every finding, also those past the cap (batch 33 review: 500 stacked labels made ~125,000). */
  total: number;
}

export interface ReadabilityOptions {
  /** Only this page (sheet path or file); default every page. */
  sheet?: string;
  /** Labels closer than this (mm) joining two pieces of a net count as stubs (default 25.4: a short wire would do). */
  stubMm?: number;
  /** A part farther than this from everything it connects to on its page is far (mm; default the larger of 76.2 and 30 % of the paper's width). */
  farMm?: number;
  /** Findings kept (default 500); the rest are only counted (`total`), the score still sees them. */
  maxFindings?: number;
  /** The cell's netlist when the caller has it (check_cell), so it isn't computed twice. */
  netlist?: Pick<NetlistResult, "ercPins" | "ercLabels">;
}

/** A part with at most this many visible pins on a page (no-connect pins counted too) is a small part for
 * `read_labels_only` (batch 35 k7). */
export const SMALL_PART_PINS = 4;
/** `read_labels_only` fires when more than this share of a page's small parts' connected pins hang on labels. */
export const LABELS_ONLY_SHARE = 0.5;
/** Part texts smaller than this (mm) aren't read, so aren't checked for overlaps (batch 35 k7). */
export const MIN_TEXT_MM = 0.6;

const r2 = (n: number) => Math.round(n * 100) / 100;
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const shrink = (b: Box, d: number): Box => ({ min: { x: b.min.x + d, y: b.min.y + d }, max: { x: b.max.x - d, y: b.max.y - d } });
const centre = (b: Box): Point => ({ x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 });

/** A text's box on the sheet, from its anchor, size, justification and angle (0 or 90). */
export function textBox(at: Point, text: string, style: Pick<TextStyle, "size" | "angle" | "h" | "v">): Box {
  const w = text.length * style.size * 0.8, h = style.size;
  const vert = Math.round(style.angle) % 180 === 90;
  const along = (j: string, len: number): [number, number] => (j === "left" ? [0, len] : j === "right" ? [-len, 0] : [-len / 2, len / 2]);
  const [a0, a1] = along(style.h, w);
  const [b0, b1] = style.v === "top" ? [0, h] : style.v === "bottom" ? [-h, 0] : [-h / 2, h / 2];
  // A vertical text runs upwards from its anchor (KiCad's 90°): x across, y along (negated).
  return vert ? { min: { x: at.x + b0, y: at.y - a1 }, max: { x: at.x + b1, y: at.y - a0 } } : { min: { x: at.x + a0, y: at.y + b0 }, max: { x: at.x + a1, y: at.y + b1 } };
}

/** A label's text box: it runs from its anchor in its angle's direction. */
function labelBox(l: SheetDoc["labels"][number]): Box {
  const w = (l.text.length + 1) * l.size * 0.8, h = l.size;
  const a = ((Math.round(l.angle) % 360) + 360) % 360;
  if (a === 0) return { min: { x: l.at.x, y: l.at.y - h }, max: { x: l.at.x + w, y: l.at.y + h / 4 } };
  if (a === 180) return { min: { x: l.at.x - w, y: l.at.y - h }, max: { x: l.at.x, y: l.at.y + h / 4 } };
  if (a === 90) return { min: { x: l.at.x - h, y: l.at.y - w }, max: { x: l.at.x + h / 4, y: l.at.y } };
  return { min: { x: l.at.x - h, y: l.at.y }, max: { x: l.at.x + h / 4, y: l.at.y + w } };
}

/** Does segment a–b cross the inside of box b (Liang–Barsky)? */
function segmentCrosses(a: Point, z: Point, b: Box): boolean {
  let t0 = 0, t1 = 1;
  const dx = z.x - a.x, dy = z.y - a.y;
  const clip = (p: number, q: number) => {
    if (p === 0) return q > 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return clip(-dx, a.x - b.min.x) && clip(dx, b.max.x - a.x) && clip(-dy, a.y - b.min.y) && clip(dy, b.max.y - a.y) && t1 - t0 > 1e-9;
}

interface Text {
  box: Box;
  what: string;
  /** The part it belongs to (a field), if any. */
  owner?: string;
  uuid?: string;
}

/**
 * Check how a cell's schematic reads (D0512). Every page once (a page used twice is checked at its first
 * use), or just `opts.sheet`.
 */
export function checkReadability(project: Project, opts: ReadabilityOptions = {}): ReadabilityReport {
  const findings: ReadabilityFinding[] = [];
  const flagged = new Set<string>();
  let checked = 0, pagePenalty = 0, total = 0;
  const { ercPins, ercLabels } = opts.netlist ?? computeNetlist(project);
  const maxFindings = opts.maxFindings ?? 500;
  const seen = new Set<string>();
  const stubMm = opts.stubMm ?? 25.4;
  const add = (f: Omit<ReadabilityFinding, "severity">, keys: (string | undefined)[]) => {
    total++;
    if (findings.length < maxFindings) findings.push({ severity: "warning", ...f });
    for (const k of keys) if (k) flagged.add(k);
  };
  for (const inst of sheetInstances(project)) {
    if (opts.sheet && inst.path !== opts.sheet && inst.file !== opts.sheet) continue;
    if (seen.has(inst.file)) continue;
    seen.add(inst.file);
    const doc = project.sheets[inst.file]!;
    const path = inst.path;
    const refOf = (s: SymbolInstance) => s.annotations.find((a) => a.path === path)?.reference ?? s.fields["Reference"] ?? "?";
    const farMm = opts.farMm ?? Math.max(76.2, 0.3 * doc.paper.x);
    const parts = doc.symbols.filter((s) => {
      const lib = doc.libSymbols[s.libId];
      return lib && !isPowerFlag(lib);
    });
    checked += parts.length + doc.labels.length + doc.wires.length;
    const body = new Map<string, Box>();
    for (const s of parts) body.set(s.uuid, libSymbolBox(doc.libSymbols[s.libId]!, s.at, s.rotation, s.mirror, s.unit));
    const isPower = (s: SymbolInstance) => doc.libSymbols[s.libId]!.power !== "none";
    const byUuid = new Map(parts.map((s) => [s.uuid, s]));
    const name = (u: string) => {
      const s = byUuid.get(u);
      return s ? (isPower(s) ? `power symbol ${s.fields["Value"] ?? ""}` : refOf(s)) : "?";
    };

    // Texts: visible fields of parts (a power symbol's own name is part of its drawing, but still a text) and labels.
    const texts: Text[] = [];
    for (const s of parts) {
      for (const [f, fs] of Object.entries(s.fieldStyles)) {
        const v = f === "Reference" ? refOf(s) : s.fields[f];
        // Text under MIN_TEXT_MM is a way to hide a field (old KiCad demos: Footprint at 0.254 or 0.508 mm); nobody reads it.
        if (fs.style.hidden || !v || v === "~" || fs.style.size < MIN_TEXT_MM) continue;
        texts.push({ box: textBox(fs.at, v, fs.style), what: `${name(s.uuid)}'s ${f === "Reference" ? "reference" : f === "Value" ? "value" : f}`, owner: s.uuid, uuid: s.uuid });
      }
    }
    for (const l of doc.labels) texts.push({ box: labelBox(l), what: `label ${l.text}`, ...(l.uuid ? { uuid: l.uuid } : {}) });

    // Overlaps: a text over another part's body, a text over another text, two bodies over each other.
    const said = new Set<string>();
    const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    for (const t of texts) {
      for (const s of parts) {
        if (s.uuid === t.owner || isPower(s)) continue;
        if (!overlaps(shrink(body.get(s.uuid)!, 0.4), shrink(t.box, 0.15))) continue;
        const k = pair(t.what, s.uuid);
        if (said.has(k)) continue;
        said.add(k);
        add({ rule: "read_overlap", message: `${t.what[0]!.toUpperCase()}${t.what.slice(1)} is written over ${name(s.uuid)}`, fix: "move the text (or the part) so nothing is drawn over it", sheetPath: path, at: centre(t.box), items: [{ text: t.what, ...(t.uuid ? { uuid: t.uuid } : {}) }, { text: name(s.uuid), uuid: s.uuid }] }, [t.uuid]);
      }
    }
    for (let i = 0; i < texts.length; i++) {
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i]!, b = texts[j]!;
        if (a.owner && a.owner === b.owner) continue; // a part's own fields are placed by its symbol
        if (!overlaps(shrink(a.box, 0.15), shrink(b.box, 0.15))) continue;
        add({ rule: "read_overlap", message: `${a.what[0]!.toUpperCase()}${a.what.slice(1)} and ${b.what} are written over each other`, fix: "move one of the texts apart", sheetPath: path, at: centre(a.box), items: [{ text: a.what, ...(a.uuid ? { uuid: a.uuid } : {}) }, { text: b.what, ...(b.uuid ? { uuid: b.uuid } : {}) }] }, [a.uuid, b.uuid]);
      }
    }
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        const a = parts[i]!, b = parts[j]!;
        if (isPower(a) || isPower(b)) continue; // power_overlaps_part says it
        if (!overlaps(shrink(body.get(a.uuid)!, 0.4), shrink(body.get(b.uuid)!, 0.4))) continue;
        add({ rule: "read_overlap", message: `${name(a.uuid)} and ${name(b.uuid)} are drawn on top of each other`, fix: "move one part clear of the other", sheetPath: path, at: a.at, items: [{ text: name(a.uuid), uuid: a.uuid }, { text: name(b.uuid), uuid: b.uuid }] }, [a.uuid, b.uuid]);
      }
    }

    // A part's text (reference, value, a rail's name) with a wire running through it. Labels sit on wires by design.
    for (const t of texts) {
      if (!t.owner) continue;
      // A power symbol's own name on the wire to its own pin is how its library draws it (KiCad's SPICE "0"
      // ground puts the 0 on the wire above the triangle): not the drawer's doing (batch 35 k7).
      const own = byUuid.get(t.owner);
      const ownPin = own && isPower(own) ? own.at : undefined;
      const atPin = (q: Point) => !!ownPin && Math.abs(q.x - ownPin.x) < 0.01 && Math.abs(q.y - ownPin.y) < 0.01;
      const w = doc.wires.find((x) => !atPin(x.a) && !atPin(x.b) && segmentCrosses(x.a, x.b, shrink(t.box, 0.2)));
      if (!w) continue;
      add({ rule: "read_overlap", message: `${t.what[0]!.toUpperCase()}${t.what.slice(1)} has a wire running through it`, fix: "move the text or the wire so the words stand clear", sheetPath: path, at: centre(t.box), items: [{ text: t.what, uuid: t.owner }, { text: "wire", ...(w.uuid ? { uuid: w.uuid } : {}) }] }, [t.owner]);
    }

    // Wires across a part's body.
    for (const w of doc.wires) {
      for (const s of parts) {
        if (isPower(s)) continue;
        if (!segmentCrosses(w.a, w.b, shrink(body.get(s.uuid)!, 1))) continue;
        add({ rule: "read_wire_through_part", message: `A wire runs across ${name(s.uuid)} from (${r2(w.a.x)}, ${r2(w.a.y)}) to (${r2(w.b.x)}, ${r2(w.b.y)})`, fix: "route the wire round the part, or end it at the pin", sheetPath: path, at: s.at, items: [{ text: "wire", ...(w.uuid ? { uuid: w.uuid } : {}) }, { text: name(s.uuid), uuid: s.uuid }] }, [w.uuid, s.uuid]);
        break;
      }
    }

    // Label stubs: local labels joining two pieces of a net that sit close together.
    const labels = ercLabels.filter((l) => l.sheetPath === path && l.kind === "local");
    const stubbed = new Set<string>();
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const a = labels[i]!, b = labels[j]!;
        if (a.net !== b.net || a.subgraph === b.subgraph || a.dangling || b.dangling) continue;
        const d = dist(a.at, b.at);
        const k = pair(a.subgraph, b.subgraph);
        if (d > stubMm || stubbed.has(k)) continue;
        stubbed.add(k);
        add({ rule: "read_label_stub", message: `Label ${a.text} joins two places only ${r2(d)} mm apart`, fix: "draw a short wire between them instead of two labels", sheetPath: path, at: a.at, items: [{ text: `label ${a.text}`, ...(a.uuid ? { uuid: a.uuid } : {}) }, { text: `label ${b.text}`, ...(b.uuid ? { uuid: b.uuid } : {}) }] }, [a.uuid, b.uuid]);
      }
    }

    // Labels only: pins of small parts (resistors, capacitors, diodes, transistors: at most SMALL_PART_PINS pins on
    // the page) whose only connection is a label on a stub of wire (or right on the pin), and that label joins them
    // to another part on this same page, where a wire would do. Batch 35 k7: counting every pin made a person's
    // MCU, FPGA or connector page (each pin out to a named label, the usual way to draw one) "labels only"; the
    // KiCad demos video and vme-wren scored 0. Pins of bigger parts, and labels that lead off the page, don't count.
    const pins = ercPins.filter((p) => p.sheetPath === path && !p.onPowerSymbol && !p.hidden);
    const partPins = new Map<string, number>();
    for (const p of pins) partPins.set(p.subgraph, (partPins.get(p.subgraph) ?? 0) + 1);
    const pinsOfPart = new Map<string, number>();
    for (const p of pins) pinsOfPart.set(p.symbolUuid, (pinsOfPart.get(p.symbolUuid) ?? 0) + 1);
    const pieces = new Map<string, Set<string>>();
    for (const p of pins) pieces.set(p.net, (pieces.get(p.net) ?? new Set()).add(p.subgraph));
    const labelled = new Set(ercLabels.filter((l) => l.sheetPath === path).map((l) => l.subgraph));
    const small = pins.filter((p) => (pinsOfPart.get(p.symbolUuid) ?? 0) <= SMALL_PART_PINS);
    const joined = small.filter((p) => p.netNamed || (partPins.get(p.subgraph) ?? 0) > 1);
    const bare = small.filter((p) => (partPins.get(p.subgraph) ?? 0) === 1 && labelled.has(p.subgraph) && (pieces.get(p.net)?.size ?? 0) > 1);
    if (joined.length >= 4 && bare.length / joined.length > LABELS_ONLY_SHARE) {
      pagePenalty += 25;
      const stubs = new Set(bare.map((p) => p.subgraph));
      add({ rule: "read_labels_only", message: `${bare.length} of ${joined.length} connected pins of small parts on this page reach parts on the same page only through a label`, fix: "draw wires between parts that sit near each other; keep labels for long or crossing runs", sheetPath: path, at: bare[0]!.at, items: bare.slice(0, 8).map((p) => ({ text: `${p.node.ref}.${p.node.pin}`, ref: p.node.ref, pin: p.node.pin, uuid: p.symbolUuid })) }, ercLabels.filter((l) => l.sheetPath === path && stubs.has(l.subgraph)).map((l) => l.uuid));
    }

    // Far parts: every connected pin far from anything else on its net on this page (its own label doesn't count).
    // Grouped by net once per page (batch 33 review: the pin-by-pin scan was O(N²)).
    const group = <T extends { net: string }>(xs: T[]) => {
      const m = new Map<string, T[]>();
      for (const x of xs) m.set(x.net, [...(m.get(x.net) ?? []), x]);
      return m;
    };
    const pagePins = ercPins.filter((p) => p.sheetPath === path);
    const pinsByNet = group(pagePins);
    const labelsByNet = group(ercLabels.filter((l) => l.sheetPath === path));
    const pinsByPart = new Map<string, typeof pagePins>();
    for (const p of pagePins) pinsByPart.set(p.symbolUuid, [...(pinsByPart.get(p.symbolUuid) ?? []), p]);
    for (const s of parts) {
      if (isPower(s)) continue;
      const mine = pinsByPart.get(s.uuid) ?? [];
      let near = Infinity, any = false;
      for (const p of mine) {
        const others = [...(pinsByNet.get(p.net) ?? []).filter((q) => q.symbolUuid !== s.uuid).map((q) => q.at), ...(labelsByNet.get(p.net) ?? []).filter((l) => l.subgraph !== p.subgraph).map((l) => l.at)];
        if (!others.length) continue;
        any = true;
        for (const o of others) near = Math.min(near, dist(p.at, o));
      }
      if (!any || near <= farMm) continue;
      add({ rule: "read_far_part", message: `${name(s.uuid)} is ${Math.round(near)} mm from the nearest thing it connects to`, fix: "place it next to what it connects to", sheetPath: path, at: s.at, items: [{ text: name(s.uuid), uuid: s.uuid }] }, [s.uuid]);
    }

    // Off the paper.
    const paper = paperBox(doc);
    const outside = (b: Box) => b.min.x < paper.min.x || b.min.y < paper.min.y || b.max.x > paper.max.x || b.max.y > paper.max.y;
    for (const s of parts) if (outside(body.get(s.uuid)!)) add({ rule: "read_off_page", message: `${name(s.uuid)} is off the page (${doc.paper.x} × ${doc.paper.y} mm)`, fix: "move it onto the page, or make the page bigger", sheetPath: path, at: s.at, items: [{ text: name(s.uuid), uuid: s.uuid }] }, [s.uuid]);
    for (const l of doc.labels) if (outside(labelBox(l))) add({ rule: "read_off_page", message: `Label ${l.text} is off the page`, fix: "move it onto the page", sheetPath: path, at: l.at, items: [{ text: `label ${l.text}`, ...(l.uuid ? { uuid: l.uuid } : {}) }] }, [l.uuid]);
    for (const w of doc.wires) if (outside({ min: { x: Math.min(w.a.x, w.b.x), y: Math.min(w.a.y, w.b.y) }, max: { x: Math.max(w.a.x, w.b.x), y: Math.max(w.a.y, w.b.y) } })) add({ rule: "read_off_page", message: `A wire at (${r2(w.a.x)}, ${r2(w.a.y)}) runs off the page`, fix: "move it onto the page", sheetPath: path, at: w.a, items: [{ text: "wire", ...(w.uuid ? { uuid: w.uuid } : {}) }] }, [w.uuid]);
  }

  // The power lints (D0331, D0333), as the electrical check has them.
  for (const l of powerLints(project)) {
    if (opts.sheet && !sheetInstances(project).some((i) => i.path === l.sheetPath && (i.path === opts.sheet || i.file === opts.sheet))) continue;
    add({ rule: l.rule, message: l.message, fix: l.rule === "power_upside_down" ? "turn it so ground points down and positive rails point up" : "move it onto a short wire clear of the part", sheetPath: l.sheetPath, at: l.at, items: [{ text: l.message.split(" is ")[0]!, uuid: l.uuid }] }, [l.uuid]);
  }
  const score = checked ? Math.max(0, Math.round(100 * (1 - flagged.size / checked)) - pagePenalty) : 100;
  return { score, checked, findings, total };
}

/** The findings as lines for an agent or a person (rule, message, what would read better). */
export function readabilityText(r: ReadabilityReport, limit = 40): string {
  const n = r.total ?? r.findings.length;
  const head = r.findings.length ? `Readability ${r.score} / 100: ${n} finding${n === 1 ? "" : "s"} over ${r.checked} parts, labels and wires.` : `Readability ${r.score} / 100: nothing to fix over ${r.checked} parts, labels and wires.`;
  const lines = r.findings.slice(0, limit).map((f) => `- [${f.rule}] ${f.message} at (${r2(f.at.x)}, ${r2(f.at.y)}): ${f.fix}.`);
  return [head, ...lines, ...(n > limit ? [`… and ${n - limit} more.`] : [])].join("\n");
}
