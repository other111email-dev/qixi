/**
 * Layout versus schematic (D0237, D0267): does the layout build the circuit the schematic draws?
 * Findings have the DRC's shape (`DrcFinding`), so one list shows both (the board view's Check panel).
 *
 * PCB, two levels:
 * 1. **Labels** (KiCad's schematic parity, `kicad-cli pcb drc --schematic-parity`: missing_footprint,
 *    extra_footprint, net_conflict): the layout's own net names on pads against the schematic's pin sets,
 *    through `linkBoard` (link.ts, D0063: nets matched by pin-set overlap, not by name).
 * 2. **Copper** (extraction, the part a label check can't see): the pieces of copper that actually touch
 *    (`copperPieces`), each pad a pin. A schematic net whose pins are on more than one piece is **open**
 *    (not routed yet, or broken); a piece carrying pins of two schematic nets is a **short**, whatever the
 *    labels say.
 * IC: device recognition (MOS from Poly2 over COMP, with Nplus / Pplus) and comparison against a SPICE
 * netlist, with KLayout's gf180mcu.lvs as the oracle, is the next step (not built; D0267 says what it needs).
 *
 * Portable (D0019).
 */
import { linkBoard, issueText, type SchematicNet } from "../link.ts";
import { boardFromLayout } from "./board-view.ts";
import { expandBlocks, schematicWithBlocks } from "./blocks.ts";
import { copperPieces, type DrcFinding } from "./drc.ts";
import type { Layout } from "./model.ts";
import { featureBox } from "./poly.ts";

export interface LvsReport {
  findings: DrcFinding[];
  /** Schematic nets that the copper builds in one piece, out of all with two or more pins on the board. */
  nets: { total: number; complete: number; open: number; shorted: number };
  parts: { schematic: number; layout: number; missing: number; extra: number };
  /** In words: "LVS: 31 of 33 nets built; 2 open (…); no shorts; parts match." */
  summary: string;
  /**
   * The cross-reference by ids (batch 27 e17 "ready for PEX", D0483): for each schematic net with pins on the layout, its
   * pins as `<schematic part id>.<pin>` (the instance's `sourceId`; its name when it has none) and the layout objects
   * (top-cell shapes, vias, zones, by id) on the copper pieces those pins are on. The net's name is only an alias: a
   * stored result is keyed on pins and object ids, which a rename doesn't change (PEX results key the same way).
   */
  xref: LvsXref[];
}

export interface LvsXref {
  /** The net as the schematic names it now (shown, never a key). */
  alias: string;
  /** `<schematic part id>.<pin>`, sorted. */
  pins: string[];
  /** Layout object ids on its copper, sorted. */
  objects: string[];
}

const RULE = { id: "lvs", name: "layout matches the schematic", why: "The board must connect exactly what the schematic connects", source: "the design's schematic netlist (D0063)" };

export function lvsPcb(dbIn: Layout, schematicIn: SchematicNet[], optsIn: { schematicParts?: string[] } = {}): LvsReport {
  // A block stands for its part of the schematic (D0541): its pads take the place of the part's pins.
  const db = expandBlocks(dbIn), { schematic, opts } = schematicWithBlocks(dbIn, schematicIn, optsIn);
  const findings: DrcFinding[] = [];
  const board = boardFromLayout(db);
  const link = linkBoard(board, schematic, { whole: true });
  const fpAt = new Map(board.footprints.map((f) => [f.refdes, { x: Math.round(f.at.x * 1e6), y: Math.round(f.at.y * 1e6) }]));
  const near = (p: { x: number; y: number }) => ({ x0: p.x - 2e6, y0: p.y - 2e6, x1: p.x + 2e6, y1: p.y + 2e6 });
  const schParts = new Set([...(opts.schematicParts ?? []), ...schematic.flatMap((n) => n.nodes.map((x) => x.ref))]);
  let missing = 0, extra = 0;
  for (const i of link.issues) {
    const ref = "ref" in i ? i.ref : "key" in i ? i.key.slice(0, i.key.lastIndexOf(".")) : undefined;
    const at = (ref ? fpAt.get(ref) : undefined) ?? { x: 0, y: 0 };
    const check = i.kind === "partOnlyInSchematic" ? "missing_footprint" : i.kind === "partOnlyOnBoard" ? "extra_footprint" : "net_conflict";
    if (check === "missing_footprint") missing++;
    if (check === "extra_footprint") extra++;
    const id = `${check}:${Object.values(i).flat().join("|")}`.replace(/\s+/g, "_");
    findings.push({ id, check, severity: "warning", message: issueText(i), at, box: near(at), items: ref ? [{ id: ref, label: ref }] : [], rule: RULE });
  }

  // Copper: pins on pieces.
  const { pieceOf, items } = copperPieces(db);
  const pinPiece = new Map<string, Set<string>>();
  const pinItem = new Map<string, (typeof items)[number]>();
  for (const it of items) {
    if (it.kind !== "pad" || !it.owner || !it.pad?.number) continue;
    const key = `${it.owner}.${it.pad.number}`;
    (pinPiece.get(key) ?? pinPiece.set(key, new Set()).get(key)!).add(pieceOf.get(it.id)!);
    pinItem.set(key, it);
  }
  const pieceNets = new Map<string, Set<string>>();
  let total = 0, complete = 0, open = 0;
  for (const net of schematic) {
    const keys = net.nodes.map((n) => `${n.ref}.${n.pin}`).filter((k) => pinPiece.has(k));
    if (keys.length < 2) continue;
    total++;
    const pieces = new Set(keys.flatMap((k) => [...pinPiece.get(k)!]));
    for (const p of pieces) (pieceNets.get(p) ?? pieceNets.set(p, new Set()).get(p)!).add(net.name);
    if (pieces.size === 1) {
      complete++;
      continue;
    }
    open++;
    const groups = [...pieces].map((p) => keys.filter((k) => pinPiece.get(k)!.has(p)));
    const first = pinItem.get(keys[0]!)!;
    const b = featureBox(first.feature);
    findings.push({
      id: `lvs_open:${net.name}`.replace(/\s+/g, "_"), check: "lvs_open", severity: "error",
      message: `${net.name} is in ${pieces.size} pieces of copper: ${groups.map((g) => g.slice(0, 4).join(" ") + (g.length > 4 ? " …" : "")).join(" | ")}`,
      at: { x: Math.round((b.x0 + b.x1) / 2), y: Math.round((b.y0 + b.y1) / 2) }, box: b, items: keys.slice(0, 8).map((k) => ({ id: k, label: k, net: net.name })), rule: RULE,
    });
  }
  let shorted = 0;
  for (const [piece, nets] of pieceNets) {
    if (nets.size < 2) continue;
    shorted++;
    const keys = [...pinPiece].filter(([, ps]) => ps.has(piece)).map(([k]) => k);
    const first = pinItem.get(keys[0]!)!;
    const b = featureBox(first.feature);
    findings.push({
      id: `lvs_short:${[...nets].sort().join("|")}`.replace(/\s+/g, "_"), check: "lvs_short", severity: "error",
      message: `Copper joins schematic nets ${[...nets].join(", ")} (pins ${keys.slice(0, 6).join(" ")}${keys.length > 6 ? " …" : ""})`,
      at: { x: Math.round((b.x0 + b.x1) / 2), y: Math.round((b.y0 + b.y1) / 2) }, box: b, items: keys.slice(0, 8).map((k) => ({ id: k, label: k })), rule: RULE,
    });
  }
  // The cross-reference by ids (D0483).
  const top = db.cells.find((c) => c.name === db.top);
  const partId = new Map((top?.instances ?? []).map((i) => [i.name, i.sourceId ?? i.id ?? i.name]));
  const pieceObjs = new Map<string, Set<string>>();
  for (const it of items) {
    if (!it.obj) continue;
    const p = pieceOf.get(it.id);
    if (p) (pieceObjs.get(p) ?? pieceObjs.set(p, new Set()).get(p)!).add(it.obj);
  }
  const xref: LvsXref[] = [];
  for (const net of schematic) {
    const keys = net.nodes.map((n) => `${n.ref}.${n.pin}`).filter((k) => pinPiece.has(k));
    if (!keys.length) continue;
    const objs = new Set<string>();
    for (const k of keys) for (const p of pinPiece.get(k)!) for (const o of pieceObjs.get(p) ?? []) objs.add(o);
    const pins = keys.map((k) => {
      const dot = k.lastIndexOf(".");
      const ref = k.slice(0, dot);
      return `${partId.get(ref) ?? ref}.${k.slice(dot + 1)}`;
    });
    xref.push({ alias: net.name, pins: [...new Set(pins)].sort(), objects: [...objs].sort() });
  }
  xref.sort((a, b) => (a.pins[0]! < b.pins[0]! ? -1 : a.pins[0]! > b.pins[0]! ? 1 : 0));
  const layoutParts = board.footprints.length;
  const summary = `LVS: ${complete} of ${total} nets built in one piece of copper${open ? `, ${open} open` : ""}${shorted ? `, ${shorted} shorts` : ", no shorts"}; parts: ${schParts.size} in the schematic, ${layoutParts} on the layout${missing ? `, ${missing} missing` : ""}${extra ? `, ${extra} extra` : ""}${link.issues.some((i) => i.kind.startsWith("net")) ? `; ${link.issues.filter((i) => i.kind.startsWith("net")).length} net label conflicts` : ""}.`;
  return { findings, nets: { total, complete, open, shorted }, parts: { schematic: schParts.size, layout: layoutParts, missing, extra }, summary, xref };
}
