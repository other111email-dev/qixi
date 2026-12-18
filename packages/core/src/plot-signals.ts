/**
 * The Plot tab's signal browser (D0123; its shape since D0505, batch 31 f2: one tree, local names, V / I badges): a plot's traces arranged like a file
 * explorer along the design hierarchy, as in Virtuoso's results browser.
 *
 *   V IN                       top sheet: its nets, global and power nets, then its parts' currents
 *   I R1                       a two-pin part: one row (into pin 1)
 *   ▾ U1                       a part with more pins: a folder of them
 *       I U1.OUT
 *   ▾ amp                      a sub-sheet: the same inside
 *   ▾ In this deck only        anything not matched (a deck's own elements, CSV columns, scope channels)
 *
 * Signals the design has but the run didn't keep (pin currents, a sub-circuit's
 * inside) are listed as not saved, so the person can re-run with "save all".
 * Names (D0505): a row shows its local name (FB, R1, U1.OUT), the folder says where it is; its hover the full path
 * from the simulated cell (/amp/FB), what it is (a current: its direction) and the simulator's own name (signal-names.ts).
 *
 * Portable (D0019).
 */
import { badgeOf, flatOfTrace, fromTraceName, netSignal, signalHoverText, type SignalContext, treeLabel } from "./signal-names.ts";
import { type NetlistResult, type SheetInstance, sheetInstances } from "./connectivity.ts";
import type { Project } from "./model.ts";
import { tooManyPagesToWalk } from "./page-list.ts";
import { childSheets } from "./symbol-views.ts";


export interface SignalTreePart {
  ref: string;
  /** SPICE element name(s) when they differ from ref (XU1A, XU1B for U1). */
  spice?: string | string[];
  pins: { number: string; name?: string }[];
}

export interface SignalTreeSheet {
  /** Name path as KiCad writes it in net names: "/" for the root, "/Power/" for a sub-sheet. */
  path: string;
  name: string;
  parts: SignalTreePart[];
}

export interface SignalTreeInput {
  traces: { name: string; unit?: string }[];
  /** The design's sheets (root first); without them every trace is under "Other signals". */
  sheets?: SignalTreeSheet[];
  /** Every net of the design, so nets the run didn't keep are listed too. */
  nets?: string[];
  /** A name for the leftovers group, e.g. "Channels" for a scope capture. */
  otherLabel?: string;
}

export interface SignalNode {
  /** Unique in the tree. */
  id: string;
  label: string;
  kind: "group" | "sheet" | "part" | "net" | "signal";
  /** The trace name to plot (leaf), when the run has it. */
  signal?: string;
  unit?: string;
  /** False: the design has it but this run didn't keep it ("re-run with save all"). */
  saved: boolean;
  /** The hover (D0502): the full path, what it is (a current: its direction, D0505), the simulator's name. */
  hover?: string;
  /** A signal's badge (D0505): V for a voltage, I for a current; none for a column of another unit. */
  badge?: "V" | "I";
  children?: SignalNode[];
}

const isGlobal = (net: string) => !net.startsWith("/") && !/^(Net-|unconnected-)/.test(net);
/** "/Power/VCC" → "/Power/"; "/VCC" → "/". */
const sheetPathOf = (net: string) => net.slice(0, net.lastIndexOf("/") + 1);
/** Refs named in an unnamed net: "Net-(R1-Pad2)" → R1. */
const refOfUnnamed = (net: string) => net.match(/^(?:Net|unconnected)-\(([^-)]+)-/)?.[1];

/**
 * Build the tree (D0505, batch 31 f2, the approved mockup plot-names-batch-31.html): one tree, no Nets folders.
 * The simulated cell's top sheet is the top level; each sub-sheet is a folder. Under a sheet its nets come first
 * (`V FB`), then its parts' currents: a two-pin part is one row (`I R1`), a part with more pins a folder of its pins
 * (`I U1.OUT`); then its sub-sheets. Global and power nets sit at the top with the top sheet's. Every signal row has
 * a V or I badge (`badge`). Leaves are the plot's traces (saved) and, from the design, what the run doesn't have
 * (not saved). Traces of no part of the design go under `otherLabel` (a run folder: "In this deck only", f5).
 */
export function signalTree(input: SignalTreeInput): SignalNode[] {
  // A column the file has twice (ngspice writes a B source's current that way, f5) is listed once.
  const traces = input.traces.filter((t, i, all) => all.findIndex((x) => x.name === t.name) === i);
  const used = new Set<string>();
  const unitOf = new Map(traces.map((t) => [t.name, t.unit]));
  // Each part's sheet and pins, to name its currents (D0502).
  const sheetOfPart = new Map((input.sheets ?? []).flatMap((s) => s.parts.flatMap((p) => [p.ref, ...[p.spice ?? []].flat()].map((r) => [r, s.path] as const))));
  const pinsOfPart = new Map((input.sheets ?? []).flatMap((s) => s.parts.map((p) => [p.ref, p.pins] as const)));
  const ctx: SignalContext = { sheetOf: (r) => sheetOfPart.get(r), pinsOf: (r) => pinsOfPart.get(r) };
  const badgeOfTrace = (signal: string): "V" | "I" | undefined => {
    const s = fromTraceName(signal, ctx, unitOf.get(signal));
    if (s) return badgeOf(s);
    const u = unitOf.get(signal);
    return u === "V" ? "V" : u === "A" ? "I" : /^V\(/.test(signal) ? "V" : /^I\(/.test(signal) ? "I" : undefined;
  };
  const hoverOf = (signal: string, element?: string) => {
    const s = fromTraceName(signal, ctx, unitOf.get(signal));
    return s ? { hover: signalHoverText(s, { ...(element ? { element } : {}), ctx }) } : {};
  };
  const leaf = (signal: string, label = signal, element?: string): SignalNode => {
    used.add(signal);
    const badge = badgeOfTrace(signal);
    return { id: `sig:${signal}`, label, kind: "signal", signal, ...(unitOf.get(signal) ? { unit: unitOf.get(signal)! } : {}), ...(badge ? { badge } : {}), saved: true, ...hoverOf(signal, element) };
  };
  const missing = (id: string, label: string, unit: string, hover?: string): SignalNode => ({ id: `missing:${id}`, label, kind: "signal", unit, badge: unit === "A" ? "I" : "V", saved: false, ...(hover ? { hover } : {}) });

  /** Traces of a net: V(net), and its variants (" dB", " phase", " R5=2k"). */
  const netNode = (net: string): SignalNode | undefined => {
    const exact = `V(${net})`;
    const mine = traces.filter((t) => t.name === exact || t.name.startsWith(`${exact} `)).map((t) => t.name);
    // Ground is 0 V by definition: not worth listing when the run has no trace of it.
    if (!mine.length && /^\/?(gnd\w*|0|agnd|dgnd|earth)$/i.test(net)) return undefined;
    const label = treeLabel(netSignal(net));
    if (!mine.length) return { id: `net:${net}`, label, kind: "net", unit: "V", badge: "V", saved: false, hover: signalHoverText(netSignal(net)) };
    if (mine.length === 1) return { ...leaf(mine[0]!, label), id: `net:${net}`, kind: "net" };
    return { id: `net:${net}`, label, kind: "net", saved: true, hover: signalHoverText(netSignal(net)), children: mine.map((s) => leaf(s, `${label} ${s.slice(exact.length).trim()}`.trim())) };
  };

  /** A part's currents: one row for a two-pin part (I R1), else a folder of its pins (I U1.OUT); undefined: nothing. */
  const partNodes = (p: SignalTreePart): SignalNode[] => {
    const names = [...new Set([p.ref, ...[p.spice ?? []].flat()])];
    const own: SignalNode[] = [];
    for (const n of names) {
      for (const t of traces) {
        if (used.has(t.name)) continue;
        if (t.name === `I(${n})` || t.name.startsWith(`I(${n}) `)) {
          // The part's own current: R1 (into pin 1) for a two-terminal part; a sub-circuit's element by its SPICE name (XU1).
          const sig = n === p.ref ? fromTraceName(t.name, ctx) : undefined;
          own.push(leaf(t.name, `${sig ? treeLabel(sig) : n}${t.name.slice(`I(${n})`.length)}`, n));
        }
      }
    }
    const twoTerminal = p.pins.length === 2 || (!p.pins.length && own.length > 0);
    // A sub-circuit's inside: V(XU1.7) (a Verilog-A model's node, a macro-model's), kept with its part.
    const insides = (): SignalNode[] => names.flatMap((n) => traces.filter((t) => !used.has(t.name) && t.name.startsWith(`V(${n}.`)).map((t) => leaf(t.name)));
    const children: SignalNode[] = [...own];
    if (twoTerminal) {
      // One row (D0505): the part's own current; not saved when the run didn't keep it.
      if (!own.length) {
        const sig = fromTraceName(`I(${p.ref})`, ctx)!;
        children.push(missing(p.ref, treeLabel(sig), "A", signalHoverText(sig, { ctx })));
      }
      const inside = insides();
      if (!inside.length) return children;
      children.push(...inside);
    } else {
      for (const pin of p.pins) {
        const name = `I(${p.ref}.${pin.number})`;
        const sig = fromTraceName(name, ctx)!;
        const label = treeLabel(sig);
        children.push(unitOf.has(name) ? leaf(name, label) : missing(`${p.ref}.${pin.number}`, label, "A", signalHoverText(sig, { ctx })));
      }
      children.push(...insides());
    }
    if (!children.length) return [];
    return [{ id: `part:${p.ref}`, label: p.ref, kind: "part", saved: children.some((c) => c.saved), children }];
  };

  const sheets = input.sheets ?? [];
  // Nets: the design's, and any V(…) of the run that isn't a sub-circuit's inside (V(XU1.7) goes under U1).
  const inner = new Set(sheets.flatMap((s) => s.parts.flatMap((p) => [p.ref, ...[p.spice ?? []].flat()])));
  const isInner = (n: string) => n.includes(".") && inner.has(n.slice(0, n.indexOf(".")));
  // With the design's nets given, a node of the run that isn't one of them is the deck's own (f5: a scratch deck's
  // delay line, "obuf", "tdly#i1"): it goes under `otherLabel`, not among the cell's nets.
  const designNets = sheets.length && input.nets?.length ? new Set(input.nets) : undefined;
  const nets = [...new Set([...(input.nets ?? []), ...traces.flatMap((t) => t.name.match(/^V\((.+?)\)(?: |$)/)?.[1] ?? []).filter((n) => !isInner(n) && (!designNets || designNets.has(n)))])].filter((n) => !/^(Net-|unconnected-)/.test(n) || sheets.length);
  const known = new Set(sheets.map((s) => s.path));
  const sheetOfRef = new Map(sheets.flatMap((s) => s.parts.map((p) => [p.ref, s.path] as const)));
  const netsOf = new Map<string, string[]>();
  const globals: string[] = [];
  for (const n of nets) {
    if (sheets.length && isGlobal(n)) {
      globals.push(n);
      continue;
    }
    const r = refOfUnnamed(n) ?? "";
    // "Net-(U1A--)": U1A is unit A of U1.
    const at = n.startsWith("/") ? sheetPathOf(n) : sheetOfRef.get(r) ?? sheetOfRef.get(r.replace(/[A-Z]$/, ""));
    if (at === undefined || !known.has(at)) continue;
    netsOf.set(at, [...(netsOf.get(at) ?? []), n]);
  }
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  // Sheets nest by path: "/Power/Filter/" is a child of "/Power/". The top sheet ("/") is the tree's top level.
  const rowsOf = new Map<string, SignalNode[]>();
  const order: string[] = [];
  for (const s of sheets) {
    const own = (netsOf.get(s.path) ?? []).sort((a, b) => Number(a.startsWith("Net-")) - Number(b.startsWith("Net-")) || byName(a, b));
    const netRows = own.map(netNode).filter((x): x is SignalNode => !!x);
    const partRows = [...s.parts].sort((a, b) => byName(a.ref, b.ref)).flatMap(partNodes);
    rowsOf.set(s.path, [...netRows, ...partRows]);
    order.push(s.path);
  }
  const top = sheets.find((s) => s.path === "/")?.path;
  const out: SignalNode[] = [];
  // Global and power nets: rows at the top, with the top sheet's own nets (each says "global" on hover).
  const globalRows = globals.sort(byName).map(netNode).filter((x): x is SignalNode => !!x);
  const folders = new Map<string, SignalNode>();
  const parentOf = (path: string) => (path === "/" ? undefined : path.slice(0, path.slice(0, -1).lastIndexOf("/") + 1));
  for (const path of order) {
    if (path === top) continue;
    const s = sheets.find((x) => x.path === path)!;
    folders.set(path, { id: `sheet:${path}`, label: s.name, kind: "sheet", saved: false, children: [...rowsOf.get(path)!] });
  }
  // Sub-sheets after their parent's rows, deepest first so a folder is complete when it is placed.
  for (const path of [...folders.keys()].sort((a, b) => b.split("/").length - a.split("/").length || byName(a, b))) {
    const f = folders.get(path)!;
    f.saved = f.children!.some((c) => c.saved);
    const parent = parentOf(path);
    const into = parent !== undefined ? folders.get(parent) : undefined;
    if (into) into.children!.push(f);
  }
  out.push(...globalRows, ...(top ? rowsOf.get(top)! : []));
  for (const path of order) {
    if (path === top) continue;
    const parent = parentOf(path);
    if (parent === undefined || !folders.has(parent)) out.push(folders.get(path)!);
  }
  // Not placed in the hierarchy (no design, a CSV, a deck's own elements): a design signal still reads by its flat name.
  // XSPICE digital nodes and buses (D0510): `D(…)` traces, in a group of their own.
  const digital = traces.filter((t) => !used.has(t.name) && /^D\(/.test(t.name) && !t.unit).map((t) => leaf(t.name));
  if (digital.length) out.push({ id: "group:digital", label: "Digital", kind: "group", saved: true, children: digital });
  const rest = traces.filter((t) => !used.has(t.name)).map((t) => leaf(t.name, flatOfTrace(t.name, ctx, t.unit)));
  if (rest.length) {
    // With no design at all there is nothing to set them apart from: rows at the top level.
    if (!sheets.length && !input.otherLabel) out.push(...rest);
    else out.push({ id: "group:other", label: input.otherLabel ?? "Other signals", kind: "group", saved: true, children: rest });
  }
  return out;
}

/** The tree cut down to what matches `query` (label or signal, any case), with the folders on the way kept. */
export function filterSignalTree(tree: SignalNode[], query: string): SignalNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return tree;
  const hit = (n: SignalNode) => n.label.toLowerCase().includes(q) || !!n.signal?.toLowerCase().includes(q);
  const walk = (ns: SignalNode[]): SignalNode[] =>
    ns.flatMap((n) => {
      if (hit(n)) return [n];
      const c = n.children ? walk(n.children) : [];
      return c.length ? [{ ...n, children: c }] : [];
    });
  return walk(tree);
}

/** Every plottable signal under a node (for "plot all in this sheet"). */
export const signalsUnder = (n: SignalNode): string[] => [...(n.signal ? [n.signal] : []), ...(n.children ?? []).flatMap(signalsUnder)];

/** How many leaves of a tree aren't saved. */
export const unsavedCount = (tree: SignalNode[]): number => tree.reduce((k, n) => k + (n.kind !== "group" && n.kind !== "sheet" && n.kind !== "part" && !n.saved && !n.children ? 1 : 0) + unsavedCount(n.children ?? []), 0);

/**
 * A cell's sheets and parts as the signal tree reads them (D0505, f5: a run's file is named against its own cell,
 * never the open one): sheets by the name path KiCad writes in net names ("/", "/amp/"), each with its parts and
 * their pins (number and name, from the netlist); SPICE element names from a run's models. The web's old
 * `designSheets` (plot-tree.ts), moved here so the session answers it for any cell (`plot.names`).
 */
export function cellSignalSheets(
  project: Project,
  netlist: Pick<NetlistResult, "nets">,
  models: { ref: string; name: string }[] = [],
): { sheets: SignalTreeSheet[]; nets: string[] } {
  if (tooManyPagesToWalk(project)) return { sheets: [], nets: netlist.nets.map((n) => n.name) };
  const instances = sheetInstances(project);
  if (!instances.length) return { sheets: [], nets: [] };
  const pinsOf = new Map<string, Map<string, string>>();
  for (const n of netlist.nets) {
    for (const node of n.nodes) {
      const m = pinsOf.get(node.ref) ?? new Map<string, string>();
      m.set(node.pin, node.pinName);
      pinsOf.set(node.ref, m);
    }
  }
  const spiceOf = new Map<string, string[]>();
  for (const m of models) {
    const ref = m.ref.replace(/[A-Z]$/, (u) => (pinsOf.has(m.ref) ? u : ""));
    spiceOf.set(ref, [...(spiceOf.get(ref) ?? []), m.name]);
  }
  const sheetName = (inst: SheetInstance): string => {
    if (!inst.parent) return project.name;
    const parentDoc = project.sheets[instances.find((i) => i.path === inst.parent!.path)!.file]!;
    return childSheets(parentDoc, project, inst.parent.path).find((s) => s.uuid === inst.parent!.sheetUuid)?.name ?? inst.file;
  };
  const namePath = new Map<string, string>();
  const pathOf = (inst: SheetInstance): string => {
    const known = namePath.get(inst.path);
    if (known) return known;
    const parent = inst.parent ? instances.find((i) => i.path === inst.parent!.path) : undefined;
    const p = parent ? `${pathOf(parent)}${sheetName(inst)}/` : "/";
    namePath.set(inst.path, p);
    return p;
  };
  const byNum = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const sheets = instances.map((inst) => {
    const doc = project.sheets[inst.file];
    const refs = new Set<string>();
    for (const s of doc?.symbols ?? []) {
      const ref = (s.annotations.find((a) => a.path === inst.path) ?? s.annotations[0])?.reference;
      if (ref && !ref.startsWith("#")) refs.add(ref);
    }
    return {
      path: pathOf(inst),
      name: sheetName(inst),
      parts: [...refs].map((ref) => ({
        ref,
        ...(spiceOf.get(ref) ? { spice: spiceOf.get(ref)! } : {}),
        pins: [...(pinsOf.get(ref) ?? new Map<string, string>())].sort(([a], [b]) => byNum(a, b)).map(([number, name]) => ({ number, ...(name ? { name } : {}) })),
      })),
    };
  });
  return { sheets, nets: netlist.nets.map((n) => n.name).filter((n) => !n.startsWith("unconnected-")) };
}
