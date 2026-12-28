/**
 * The schematic ↔ board link (D0063, D0067). Portable (D0019).
 *
 * Pins join pads by key: schematic part `U3` pin `7` is board pad `U3.7`
 * (`padKey`), refdes taken from the schematic's per-instance annotation, as
 * a netlist does. Nets join by **pin-set overlap**, not by name, because
 * tools name nets differently ("/IN" vs "Net-(R1-Pad1)"). Where the sets
 * don't line up the link says how: pins or parts on one side only, one
 * schematic net split over several board nets, several schematic nets merged
 * into one board net. That is how a board built from another design
 * revision shows up.
 *
 * The schematic side is a plain netlist shape (`SchematicNet`), so this file
 * doesn't depend on @zhinu/core; core's `Net` fits it.
 */
import { type Board, padIndex, padKey } from "./model.ts";

/** One schematic net: its name and the pins on it (core's `Net` has this shape). */
export interface SchematicNet {
  name: string;
  nodes: { ref: string; pin: string }[];
}

/** Something selected on the schematic, by name. */
export type SchematicRef = { type: "part"; ref: string } | { type: "pin"; ref: string; pin: string } | { type: "net"; name: string };

/** Something selected on the board. `name` of a net is the board's own net name. */
export type BoardKey = { type: "footprint"; refdes: string } | { type: "pad"; key: string } | { type: "net"; name: string };

export type LinkIssue =
  /** A schematic part with no footprint on the board (or the reverse). */
  | { kind: "partOnlyInSchematic"; ref: string }
  | { kind: "partOnlyOnBoard"; ref: string }
  /** A pin of a part that is on both sides, but whose pad (or pin) is missing on the other. */
  | { kind: "pinOnlyInSchematic"; key: string; net: string }
  | { kind: "padOnlyOnBoard"; key: string; net: string | null }
  /** One schematic net's pins are on several board nets. `null` = pads left unconnected on the board. */
  | { kind: "netSplit"; schematic: string; board: (string | null)[] }
  /** One board net carries pins of several schematic nets. */
  | { kind: "netMerged"; board: string; schematic: string[] };

export interface BoardLink {
  /** Schematic net → board nets carrying its pins (usually one). */
  toBoardNets: Map<string, string[]>;
  /** Board net → schematic nets whose pins it carries (usually one). */
  toSchematicNets: Map<string, string[]>;
  /** Pin key → schematic net. */
  pinNet: Map<string, string>;
  /** Pad key → board net (null: unconnected). */
  padNet: Map<string, string | null>;
  /** Board refdes present on the board. */
  footprints: Set<string>;
  issues: LinkIssue[];
}

const refOf = (key: string) => key.slice(0, key.lastIndexOf("."));

/** `whole`: every part must be there itself; without it a part whose cell's layout is placed as a block ("A1/R1" for A1, D0541) counts as on the board. */
export function linkBoard(board: Board, nets: SchematicNet[], opts: { whole?: boolean } = {}): BoardLink {
  const pads = padIndex(board);
  const padNet = new Map<string, string | null>();
  for (const [key, list] of pads) padNet.set(key, list[0]!.pad.net);
  const footprints = new Set(board.footprints.map((f) => f.refdes));

  const pinNet = new Map<string, string>();
  const schRefs = new Set<string>();
  for (const n of nets) {
    for (const node of n.nodes) {
      pinNet.set(padKey(node.ref, node.pin), n.name);
      schRefs.add(node.ref);
    }
  }

  const blockOf = (ref: string) => (opts.whole || !ref.includes("/") ? undefined : ref.slice(0, ref.indexOf("/")));
  const blocks = new Set([...footprints].flatMap((r) => blockOf(r) ?? []).filter((b) => schRefs.has(b) && !footprints.has(b)));
  const issues: LinkIssue[] = [];
  for (const ref of [...schRefs].sort()) if (!footprints.has(ref) && !blocks.has(ref)) issues.push({ kind: "partOnlyInSchematic", ref });
  // Footprints without any pin in the schematic: mounting holes and logos have no numbered pads; skip those.
  const boardRefs = new Set([...pads.keys()].map(refOf));
  for (const ref of [...boardRefs].sort()) if (!schRefs.has(ref) && !blocks.has(blockOf(ref) ?? "")) issues.push({ kind: "partOnlyOnBoard", ref });
  for (const [key, net] of pinNet) if (footprints.has(refOf(key)) && !padNet.has(key)) issues.push({ kind: "pinOnlyInSchematic", key, net });
  for (const [key, net] of padNet) if (schRefs.has(refOf(key)) && !pinNet.has(key)) issues.push({ kind: "padOnlyOnBoard", key, net });

  const toBoardNets = new Map<string, string[]>();
  const toSchematicNets = new Map<string, string[]>();
  for (const n of nets) {
    const on = new Set<string | null>();
    for (const node of n.nodes) {
      const key = padKey(node.ref, node.pin);
      if (padNet.has(key)) on.add(padNet.get(key)!);
    }
    const named = [...on].filter((x): x is string => x !== null).sort();
    toBoardNets.set(n.name, named);
    for (const b of named) {
      const list = toSchematicNets.get(b) ?? [];
      list.push(n.name);
      toSchematicNets.set(b, list);
    }
    // A single pin left unconnected on the board is just an unused pin, not a split.
    const linked = n.nodes.filter((node) => padNet.has(padKey(node.ref, node.pin))).length;
    if (named.length > 1 || (on.has(null) && linked > 1)) {
      issues.push({ kind: "netSplit", schematic: n.name, board: [...named, ...(on.has(null) ? [null] : [])] });
    }
  }
  for (const [b, sch] of [...toSchematicNets].sort(([a], [c]) => a.localeCompare(c))) {
    sch.sort();
    if (sch.length > 1) issues.push({ kind: "netMerged", board: b, schematic: sch });
  }
  return { toBoardNets, toSchematicNets, pinNet, padNet, footprints, issues };
}

/** Board keys for a schematic selection (what the board viewer highlights). */
export function toBoard(link: BoardLink, refs: SchematicRef[]): BoardKey[] {
  const out: BoardKey[] = [];
  const seen = new Set<string>();
  const add = (k: BoardKey) => {
    const id = JSON.stringify(k);
    if (!seen.has(id)) (seen.add(id), out.push(k));
  };
  for (const r of refs) {
    if (r.type === "part" && link.footprints.has(r.ref)) add({ type: "footprint", refdes: r.ref });
    if (r.type === "pin" && link.padNet.has(padKey(r.ref, r.pin))) add({ type: "pad", key: padKey(r.ref, r.pin) });
    if (r.type === "net") for (const name of link.toBoardNets.get(r.name) ?? []) add({ type: "net", name });
  }
  return out;
}

/** Schematic refs for a board selection (what the schematic highlights). */
export function toSchematic(link: BoardLink, keys: BoardKey[]): SchematicRef[] {
  const out: SchematicRef[] = [];
  const seen = new Set<string>();
  const add = (r: SchematicRef) => {
    const id = JSON.stringify(r);
    if (!seen.has(id)) (seen.add(id), out.push(r));
  };
  const schRefs = new Set([...link.pinNet.keys()].map(refOf));
  for (const k of keys) {
    if (k.type === "footprint" && schRefs.has(k.refdes)) add({ type: "part", ref: k.refdes });
    if (k.type === "pad" && link.pinNet.has(k.key)) {
      const dot = k.key.lastIndexOf(".");
      add({ type: "pin", ref: k.key.slice(0, dot), pin: k.key.slice(dot + 1) });
    }
    if (k.type === "net") for (const name of link.toSchematicNets.get(k.name) ?? []) add({ type: "net", name });
  }
  return out;
}

/** One line per issue, for agents and the UI. */
export function issueText(i: LinkIssue): string {
  switch (i.kind) {
    case "partOnlyInSchematic": return `${i.ref} is in the schematic but not on the board`;
    case "partOnlyOnBoard": return `${i.ref} is on the board but not in the schematic`;
    case "pinOnlyInSchematic": return `pin ${i.key} (net ${i.net}) has no pad on the board`;
    case "padOnlyOnBoard": return `pad ${i.key}${i.net ? ` (board net ${i.net})` : ""} has no pin in the schematic`;
    case "netSplit": return `schematic net ${i.schematic} is split on the board over ${i.board.map((b) => b ?? "(unconnected)").join(", ")}`;
    case "netMerged": return `board net ${i.board} joins schematic nets ${i.schematic.join(", ")}`;
  }
}
