/**
 * The 3D and assembly views' files (e18, Niulang 0226), on the shared `.jsonl` writer (Qixi Q0011). Portable (D0019):
 * text in, nodes out. Niulang keeps working with nodes as it did with its map files (`features.json`,
 * `sketches.json`, `refs.json`, `parameters.json`; `assembly.json`, `mates.json`, `drives.json`): this folds them into
 * one file per view and back.
 *
 *   views/3d/3d.jsonl
 *     line 1   {"kind":"3d","schemaVersion":2,"unit":"mm","parameters":{…},"bodies":{"<body>":{"id":"tree-…","features":[…],…}}}
 *              the part's parameters (the `parameters` node) and each body with its feature order (its `body-tree`
 *              node, without its last build's `result`: that is derived, `derived/builds.json`)
 *     then     one object per line, sorted by id: sketches, features, named faces (`named-ref`, with their fingerprints)
 *
 *   views/assembly/assembly.jsonl
 *     line 1   {"kind":"assembly","schemaVersion":4,"unit":"mm","assembly":"asm-…","prov":{…}}
 *     then     instances (`{"id":"<assembly>.<instance>","kind":"instance","cell":"<cell id>","name":"…","transform":{…}}`;
 *              v4, Niulang 0229: `"body":"<body id>"` for one of the assembly cell's own bodies, `"supplied":true`),
 *              mates, drive limits; an instance's `order` keeps its place in the assembly (the first stays put);
 *              cable routes (v3, Qixi Q0025: `{"id":"<assembly>.route-<slug>","kind":"route","cable":"<cell id>",…}`)
 *
 * Provenance is `prov` on the line (Q0011: by, for, at, why; then the rest of Zhinü D0016's fields); in memory it is
 * the nodes' `provenance` as before (`for` ↔ `on_behalf_of`, `at` ↔ `date`, an unverified `verification` left out).
 * A conflict record (`kind: "conflict"`, F0's merge driver) is returned on its own, never as a node.
 *
 * Instance lines carry the assembly's id in theirs (`asm-piston-assembly.piston-rod`) because every line is a node
 * of the knowledge base and an instance's own id is often its cell's (`piston-rod`).
 */
import { readJsonl, writeJsonl, type JsonlObject } from "./jsonl.ts";
import { ASSEMBLY_SPEC, THREE_D_SPEC } from "./view-3d-spec.ts";

export { ASSEMBLY_SPEC, THREE_D_SPEC };

export const THREE_D_FILE = "3d.jsonl";
export const ASSEMBLY_VIEW_FILE = "assembly.jsonl";
/**
 * The files' own versions (D0013): 2 = `.jsonl` (1 was the map files, Niulang format v1 / assembly.json v1). The
 * assembly view's 3 (Qixi Q0025, batch 33 n1) adds cable routes (`kind: "route"` lines); a v2 file reads as v3
 * unchanged, and `upgradeAssemblyText` bumps its header. 4 (Niulang 0229, batch 33 n4) lets an instance place one of
 * the assembly's **own cell's bodies** (`body`: the body's id; `cell` is then the assembly's own cell) and mark an
 * instance **supplied with** the cell (`supplied: true`: it comes inside the bought part, so it is no line of the parts
 * list); both optional, so a v2 / v3 file reads as v4 unchanged and the upgrade is again the header only.
 * 5 (Niulang 0243, batch 43 n1) has mates of format v2 (tangent, width, slot, gear, belt, rack, screw; second ends `a2`
 * and `b2`, `ratio`, `lead`, `phase`) and lets an instance keep `poses` (parts that move inside a sub-assembly). A v1
 * mate line is a v2 one but for its number, which the upgrade raises with the header's; reading does the same.
 */
export const THREE_D_VIEW_SCHEMA_VERSION = 2;
export const ASSEMBLY_VIEW_SCHEMA_VERSION = 5;
/** The mates' own version in an assembly view (Niulang's `MATE_SCHEMA_VERSION`). */
const MATE_NODE_SCHEMA_VERSION = 2;
const upgradeMateLine = <T extends JsonlObject>(o: T): T => (o.kind === "mate" && (o.schemaVersion ?? 1) === 1 ? { ...o, schemaVersion: MATE_NODE_SCHEMA_VERSION } : o);
/** The only unit these files are written in; a reader refuses another (like e17's layout). */
export const VIEW_3D_UNIT = "mm";
/** The old map files each view file replaces (Niulang's names; the migration and the readers use this table). */
export const THREE_D_SOURCES = ["features.json", "sketches.json", "refs.json", "parameters.json"] as const;
export const ASSEMBLY_SOURCES = ["assembly.json", "mates.json", "drives.json"] as const;
/** Each body's last build (the `result` a body tree had): derived, in the 3D view's `derived/`, rebuilt from the features. */
export const BUILDS_FILE = "builds.json";
/** The in-memory assembly node's version (Niulang's `Assembly`, NIULANG_SCHEMA_VERSION 1). */
const ASSEMBLY_NODE_SCHEMA_VERSION = 1;

export type ViewNode = { id: string } & Record<string, unknown>;
export interface DecodedView {
  /** Every node by id, as Niulang's map files held them. */
  nodes: Record<string, ViewNode>;
  /** Conflict records left by the merge driver (Q0011), to show as Before / After. */
  conflicts: JsonlObject[];
  /** Header fields this codec doesn't know (kept on the next write). */
  extra: Record<string, unknown>;
}

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Provenance as a node holds it (Zhinü D0016) → `prov` on the line (Q0011). */
export function provToLine(p: unknown): Record<string, unknown> | undefined {
  if (!isPlain(p)) return undefined;
  const { by, on_behalf_of, date, at, verification, ...rest } = p;
  const out: Record<string, unknown> = { ...(by !== undefined ? { by } : {}), ...(on_behalf_of !== undefined ? { for: on_behalf_of } : {}) };
  if (date !== undefined) {
    out.at = date;
    if (at !== undefined && at !== date) out.was = at; // both written once (rare): keep the second
  } else if (at !== undefined) out.at = at;
  if (verification !== undefined && !(isPlain(verification) && verification.level === "unverified" && Object.keys(verification).length === 1)) out.verification = verification;
  return { ...out, ...rest };
}

/** `prov` from a line → provenance as a node holds it. */
export function provFromLine(p: unknown): Record<string, unknown> | undefined {
  if (!isPlain(p)) return undefined;
  const { by, for: forWhom, at, was, verification, ...rest } = p;
  return {
    ...rest,
    ...(by !== undefined ? { by } : {}),
    ...(forWhom !== undefined ? { on_behalf_of: forWhom } : {}),
    ...(at !== undefined ? { date: at } : {}),
    ...(was !== undefined ? { at: was } : {}),
    verification: verification ?? { level: "unverified" },
  };
}

function toLine(n: Record<string, unknown>): Record<string, unknown> {
  const { provenance, ...rest } = n;
  const prov = provToLine(provenance);
  return prov ? { ...rest, prov } : rest;
}
function fromLine(o: Record<string, unknown>): Record<string, unknown> {
  const { prov, ...rest } = o;
  const provenance = provFromLine(prov);
  return provenance ? { ...rest, provenance } : rest;
}

function checkHeader(header: Record<string, unknown> | undefined, kind: string, version: number): Record<string, unknown> {
  const h = header ?? {};
  if (h.kind !== undefined && h.kind !== kind) throw new Error(`the header says kind "${String(h.kind)}", not "${kind}"`);
  if (typeof h.schemaVersion === "number" && h.schemaVersion > version) throw new Error(`${kind} file schemaVersion ${h.schemaVersion} is newer than this build reads (${version})`);
  if (h.unit !== undefined && h.unit !== VIEW_3D_UNIT) throw new Error(`unit "${String(h.unit)}" isn't one this build reads (only ${VIEW_3D_UNIT})`);
  return h;
}

// ---------------------------------------------------------------------------------------------------------------------
// Stable order keys: a list kept as lines or a keyed map (so two people's edits merge) still has an order. Each item
// keeps the `order` it had when it is still in its place; only an inserted or moved item gets a new one (between its
// neighbours, or after the last), so deleting or adding one never rewrites the others (review of e18, like F2's `ord`).

/** Orders for these keys in this order, keeping each key's `prev` order where it still fits. */
export function stableOrders(keys: readonly string[], prev: ReadonlyMap<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  let last = -Infinity, lastKey = "";
  keys.forEach((k, i) => {
    const o = prev.get(k);
    // Equal orders (two people each added one at the end) are kept when the keys already sort them this way.
    if (o !== undefined && (o > last || (o === last && lastKey < k))) {
      out.set(k, o);
      last = o;
      lastKey = k;
      return;
    }
    // The next key that keeps its order bounds this one from above.
    let next: number | undefined;
    for (let j = i + 1; j < keys.length; j++) {
      const q = prev.get(keys[j]!);
      if (q !== undefined && q > last) {
        next = q;
        break;
      }
    }
    const v = last === -Infinity ? (next === undefined ? 0 : next - 1) : next === undefined ? Math.floor(last) + 1 : (last + next) / 2;
    out.set(k, v);
    last = v;
    lastKey = k;
  });
  return out;
}

/** A list of objects with a unique string key → a map by that key, each with its `order`; undefined when keys aren't unique. */
function keyedList(list: unknown, key: string, prev: ReadonlyMap<string, number>): Record<string, unknown> | undefined {
  if (!Array.isArray(list)) return undefined;
  const keys = list.map((x) => (isPlain(x) && typeof x[key] === "string" ? (x[key] as string) : undefined));
  if (keys.some((k) => k === undefined) || new Set(keys).size !== keys.length) return undefined;
  const orders = stableOrders(keys as string[], prev);
  return Object.fromEntries(list.map((x) => {
    const { [key]: k, ...rest } = x as Record<string, unknown>;
    return [k as string, { ...rest, order: orders.get(k as string)! }];
  }));
}

/** A keyed map back to its list (by `order`, then key); a list stays as it is. */
function listOf(v: unknown, key: string): unknown {
  if (!isPlain(v)) return v;
  return Object.entries(v)
    .filter(([, x]) => isPlain(x))
    .sort(([ka, a], [kb, b]) => (Number((a as { order?: unknown }).order) || 0) - (Number((b as { order?: unknown }).order) || 0) || (ka < kb ? -1 : ka > kb ? 1 : 0))
    .map(([k, x]) => {
      const { order: _o, ...rest } = x as Record<string, unknown>;
      return { [key]: k, ...rest };
    });
}

/** The orders a keyed map had in the file before (`prev`), by key. */
function ordersIn(v: unknown): Map<string, number> {
  const m = new Map<string, number>();
  if (isPlain(v)) for (const [k, x] of Object.entries(v)) if (isPlain(x) && typeof x.order === "number") m.set(k, x.order);
  return m;
}

const prevHeader = (prev: string | undefined): Record<string, unknown> => {
  if (!prev) return {};
  try {
    return readJsonl(prev).header ?? {};
  } catch {
    return {};
  }
};

// ---------------------------------------------------------------------------------------------------------------------
// 3d.jsonl

/**
 * Nodes → `3d.jsonl`'s text. The `parameters` node and each `body-tree` node go into the header (the tree without
 * its `result`, returned in `results` by body for `derived/builds.json`); everything else is a line.
 */
export function encode3d(nodes: Iterable<Record<string, unknown>>, opts: { extra?: Record<string, unknown>; prev?: string } = {}): { text: string; results: Record<string, unknown> } {
  const before = prevHeader(opts.prev).parameters as Record<string, unknown> | undefined;
  const header: Record<string, unknown> = { ...(opts.extra ?? {}), kind: "3d", schemaVersion: THREE_D_VIEW_SCHEMA_VERSION, unit: VIEW_3D_UNIT };
  const bodies: Record<string, unknown> = {};
  const results: Record<string, unknown> = {};
  const objects: JsonlObject[] = [];
  for (const n of nodes) {
    if (n.kind === "parameters" && header.parameters === undefined) {
      const { kind: _k, ...p } = toLine(n);
      // The parameters and configurations by name, each with its order: two people changing different parameters
      // change different keys (an array would be one value, a conflict on any two edits).
      const params = keyedList(p.parameters, "name", ordersIn(before?.parameters));
      const configs = keyedList(p.configurations, "name", ordersIn(before?.configurations));
      header.parameters = { ...p, ...(params ? { parameters: params } : {}), ...(configs ? { configurations: configs } : {}) };
    } else if (n.kind === "body-tree" && typeof n.body === "string" && bodies[n.body] === undefined) {
      const { kind: _k, body, result, ...t } = toLine(n);
      bodies[body as string] = t;
      if (result !== undefined) results[body as string] = result;
    } else objects.push((n.kind === "conflict" ? n : toLine(n)) as JsonlObject);
  }
  if (Object.keys(bodies).length) header.bodies = bodies;
  return { text: writeJsonl({ header, objects }, THREE_D_SPEC), results };
}

/** `3d.jsonl`'s text → nodes (the header's parameters and body trees as nodes again; `results` by body put back). */
export function decode3d(text: string, results: Record<string, unknown> = {}): DecodedView {
  const doc = readJsonl(text, THREE_D_SPEC, { fill: true });
  const { kind: _k, schemaVersion: _v, unit: _u, parameters, bodies, ...extra } = checkHeader(doc.header, "3d", THREE_D_VIEW_SCHEMA_VERSION);
  const out: DecodedView = { nodes: {}, conflicts: [], extra };
  const add = (n: Record<string, unknown>) => {
    if (typeof n.id !== "string") return;
    out.nodes[n.id] = n as ViewNode;
  };
  if (isPlain(parameters)) {
    const p = fromLine(parameters);
    add({ ...p, ...(p.parameters !== undefined ? { parameters: listOf(p.parameters, "name") } : {}), ...(p.configurations !== undefined ? { configurations: listOf(p.configurations, "name") } : {}), kind: "parameters" });
  }
  if (isPlain(bodies)) {
    for (const [body, t] of Object.entries(bodies)) {
      if (!isPlain(t)) continue;
      add({ ...fromLine(t), kind: "body-tree", body, ...(results[body] !== undefined ? { result: results[body] } : {}) });
    }
  }
  for (const o of doc.objects) {
    if (o.kind === "conflict") out.conflicts.push(o);
    else add(fromLine(o));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// assembly.jsonl

const ORDER = "\u0000order";
/** An instance line's id: the assembly's id, `.`, the instance's own. */
export const instanceLineId = (assembly: string, instance: string) => `${assembly}.${instance}`;

/** Nodes → `assembly.jsonl`'s text: the `assembly` node becomes the header and one line per instance; the rest lines. */
export function encodeAssembly(nodes: Iterable<Record<string, unknown>>, opts: { extra?: Record<string, unknown>; prev?: string } = {}): string {
  // The instances' orders in the file before, by line id (kept where they still fit: stableOrders).
  const before = new Map<string, number>();
  if (opts.prev) {
    try {
      for (const o of readJsonl(opts.prev).objects) if (o.kind === "instance") before.set(o.id, typeof o.order === "number" ? o.order : 0);
    } catch {
      /* unreadable before: fresh orders */
    }
  }
  const header: Record<string, unknown> = { ...(opts.extra ?? {}), kind: "assembly", schemaVersion: ASSEMBLY_VIEW_SCHEMA_VERSION, unit: VIEW_3D_UNIT };
  const objects: JsonlObject[] = [];
  let seen = false;
  for (const n of nodes) {
    if (n.kind === "assembly" && !seen && typeof n.id === "string") {
      seen = true;
      const { id, kind: _k, schemaVersion: _v, instances, ...rest } = toLine(n);
      Object.assign(header, rest, { assembly: id });
      // `order`: the instance's place in the assembly (the first is the one that stays put when mates solve), since the
      // lines are sorted by id; stable (stableOrders), so taking one out or adding one changes only that line; 0 is left out.
      const list = (Array.isArray(instances) ? instances : []).filter((i): i is Record<string, unknown> & { id: string } => isPlain(i) && typeof i.id === "string");
      const orders = stableOrders(list.map((i) => instanceLineId(id as string, i.id)), before);
      for (const i of list) {
        const { id: iid, item, alias, cell, name, order: _o, ...ir } = i;
        const lid = instanceLineId(id as string, iid);
        objects.push({ ...ir, id: lid, kind: "instance", cell: cell ?? item, ...((name ?? alias) !== undefined ? { name: name ?? alias } : {}), order: orders.get(lid)! } as JsonlObject);
      }
    } else objects.push((n.kind === "conflict" ? n : toLine(n)) as JsonlObject);
  }
  return writeJsonl({ header, objects }, ASSEMBLY_SPEC);
}

/**
 * `assembly.jsonl`'s text → nodes: the assembly node (`instances` with `item` and `alias`, Niulang's in-memory words
 * until its code says `cell` and `name` too), mates, drive limits.
 */
export function decodeAssembly(text: string): DecodedView {
  const doc = readJsonl(text, ASSEMBLY_SPEC, { fill: true });
  const { kind: _k, schemaVersion: _v, unit: _u, assembly, prov, ...extra } = checkHeader(doc.header, "assembly", ASSEMBLY_VIEW_SCHEMA_VERSION);
  const out: DecodedView = { nodes: {}, conflicts: [], extra: {} };
  const asmId = typeof assembly === "string" ? assembly : undefined;
  const instances: Record<string, unknown>[] = [];
  for (const o of doc.objects) {
    if (o.kind === "conflict") out.conflicts.push(o);
    else if (o.kind === "instance" && asmId && o.id.startsWith(`${asmId}.`)) {
      const { id, kind: _ik, cell, name, order, ...rest } = o;
      instances.push({ id: id.slice(asmId.length + 1), item: cell, alias: name ?? "", ...rest, [ORDER]: typeof order === "number" ? order : 0 });
    } else out.nodes[o.id] = fromLine(upgradeMateLine(o)) as ViewNode;
  }
  instances.sort((a, b) => (a[ORDER] as number) - (b[ORDER] as number) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
  for (const i of instances) delete i[ORDER];
  if (asmId) {
    const provenance = provFromLine(prov);
    out.nodes[asmId] = { ...extra, id: asmId, kind: "assembly", schemaVersion: ASSEMBLY_NODE_SCHEMA_VERSION, instances, ...(provenance ? { provenance } : {}) };
  } else out.extra = extra;
  return out;
}

/**
 * An `assembly.jsonl` of an older version → the current one (v3 Q0025, v4 Niulang 0229): only the header's
 * `schemaVersion` changes (v2 had no routes, v3 no own-body or supplied-with instances, so nothing else does).
 * `changed: false` when it is current already (a second run does nothing). Throws on a file it can't
 * read, so a caller never overwrites one.
 */
export function upgradeAssemblyText(text: string): { text: string; changed: boolean; from: number } {
  const doc = readJsonl(text, ASSEMBLY_SPEC);
  const h = checkHeader(doc.header, "assembly", ASSEMBLY_VIEW_SCHEMA_VERSION);
  const from = typeof h.schemaVersion === "number" ? h.schemaVersion : 1;
  if (from >= ASSEMBLY_VIEW_SCHEMA_VERSION) return { text, changed: false, from };
  return { text: writeJsonl({ header: { ...h, schemaVersion: ASSEMBLY_VIEW_SCHEMA_VERSION }, objects: doc.objects.map(upgradeMateLine) }, ASSEMBLY_SPEC), changed: true, from };
}

// ---------------------------------------------------------------------------------------------------------------------
// Either file by name.

/** Whether a path is one of these view files. */
export function isView3dFile(path: string): boolean {
  const name = path.replace(/\\/g, "/").split("/").pop() ?? "";
  return name === THREE_D_FILE || name === ASSEMBLY_VIEW_FILE;
}

/** The view file an old map file's nodes go to (`features.json` → `3d.jsonl`), or undefined. */
export function view3dFileFor(oldName: string): string | undefined {
  if ((THREE_D_SOURCES as readonly string[]).includes(oldName)) return THREE_D_FILE;
  if ((ASSEMBLY_SOURCES as readonly string[]).includes(oldName)) return ASSEMBLY_VIEW_FILE;
  return undefined;
}

/** Decode a view file by its name. */
export function decodeView3d(path: string, text: string, results: Record<string, unknown> = {}): DecodedView {
  return path.endsWith(ASSEMBLY_VIEW_FILE) ? decodeAssembly(text) : decode3d(text, results);
}

/** Encode a view file by its name (`results`: 3d only, each body's last build for `derived/builds.json`). */
export function encodeView3d(path: string, nodes: Iterable<Record<string, unknown>>, extra?: Record<string, unknown>, prev?: string): { text: string; results: Record<string, unknown> } {
  const o = { ...(extra ? { extra } : {}), ...(prev !== undefined ? { prev } : {}) };
  return path.endsWith(ASSEMBLY_VIEW_FILE) ? { text: encodeAssembly(nodes, o), results: {} } : encode3d(nodes, o);
}
