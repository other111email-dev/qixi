/**
 * Generators: views as functions of a cell's inputs (D0347 points 4, 7, 8; D0369).
 *
 * A generator is a pure function, inputs → output, with an id and a version. The same inputs and the same
 * version give the same output, so outputs are cached per input set (Virtuoso's submaster) under
 * `<id>@<version>:<hash of the inputs>`, and every output carries provenance naming the generator, its
 * version and the inputs' hash. A generator edit that changes its output must raise its version.
 *
 * Kinds:
 *  - **built-in** (`builtin`): code shipped with Zhinü, registered here (the IPC-7351B footprint, the
 *    n-port block, the 1×N connector);
 *  - **external** (`external`): a program run as a sandboxed job, only for libraries the person trusted in
 *    the workspace (a PDK's pcells, someone's own). Only the interface exists so far (D0347 step 8): such a
 *    generator is described and refused with a reason, and its cells keep their last cached output.
 *
 * Niulang feature trees will be generators of the 3D view (D0347 step 5); not here yet.
 *
 * Portable (D0019): the cache is an interface; hosts keep it on disk (server generator-cache.ts).
 */

export type GeneratorView = "symbol" | "footprint" | "layout" | "model3d" | "drawing" | "spice";

export interface GeneratorInfo {
  id: string;
  version: number;
  kind: "builtin" | "external";
  view: GeneratorView;
  title: string;
  description: string;
}

export interface BuiltinGenerator<I = unknown, O = unknown> extends GeneratorInfo {
  kind: "builtin";
  run(inputs: I): O;
}

/**
 * A generator outside Zhinü (D0347 point 8): what it is and how it'd run. `hash` is the code's hash, so a
 * changed program is a new generator even under the same version.
 */
export interface ExternalGenerator extends GeneratorInfo {
  kind: "external";
  /** The library it comes with (a PDK, a person's own). Trust is per library and workspace. */
  library: string;
  /** How it runs: "klayout-python", "magic-tcl", "command". */
  runtime: string;
  entry: string;
  hash: string;
}

export type Generator = BuiltinGenerator | ExternalGenerator;

/** Who trusted an external library in a workspace, and when (D0347 point 8). */
export interface GeneratorTrust {
  library: string;
  by: string;
  at: string;
}

/** Where an output came from (D0347 point 7). */
export interface GeneratedProvenance {
  generator: string;
  version: number;
  kind: "builtin" | "external";
  /** Hash of the inputs (stable JSON). */
  inputs: string;
  /** The external program's hash. */
  codeHash?: string;
  at: string;
  /** Served from the cache, not run. */
  cached: boolean;
}

export interface Generated<O> {
  output: O;
  provenance: GeneratedProvenance;
}

export interface CacheEntry {
  output: unknown;
  provenance: Omit<GeneratedProvenance, "cached">;
}

/** An output cache. Keys are `<id>@<version>:<inputs hash>`; entries hold JSON-safe outputs. */
export interface GeneratorCache {
  get(key: string): CacheEntry | undefined;
  set(key: string, entry: CacheEntry): void;
}

/** A cache in memory, at most `max` entries (oldest first out). */
export class MemoryGeneratorCache implements GeneratorCache {
  private readonly m = new Map<string, CacheEntry>();
  private readonly max: number;
  constructor(max = 500) {
    this.max = max;
  }
  get(key: string) {
    const e = this.m.get(key);
    if (e) {
      this.m.delete(key);
      this.m.set(key, e);
    }
    return e;
  }
  set(key: string, entry: CacheEntry) {
    this.m.set(key, entry);
    while (this.m.size > this.max) this.m.delete(this.m.keys().next().value!);
  }
  get size() {
    return this.m.size;
  }
}

// ---------- Hashing ----------

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}
export const stableJson = (v: unknown) => JSON.stringify(sortKeys(v));

/** A 64-bit FNV-1a hash of a text, as 16 hex digits (portable; not for security). */
export function hash64(s: string): string {
  let h = 0xcbf29ce484222325n;
  const p = 0x100000001b3n, mask = 0xffffffffffffffffn;
  for (let i = 0; i < s.length; i++) h = ((h ^ BigInt(s.charCodeAt(i))) * p) & mask;
  return h.toString(16).padStart(16, "0");
}

export const inputsHash = (inputs: unknown) => hash64(stableJson(inputs));
export const cacheKey = (g: Pick<GeneratorInfo, "id" | "version">, inputs: unknown) => `${g.id}@${g.version}:${inputsHash(inputs)}`;

// ---------- Registry ----------

const builtins = new Map<string, BuiltinGenerator>();

/** Register a built-in generator (each module that has one does this when loaded). */
export function registerGenerator<I, O>(g: BuiltinGenerator<I, O>): BuiltinGenerator<I, O> {
  const had = builtins.get(g.id);
  if (had && had !== (g as BuiltinGenerator)) throw new Error(`Two generators named ${g.id}`);
  builtins.set(g.id, g as BuiltinGenerator);
  return g;
}

export const builtinGenerator = (id: string) => builtins.get(id);
export const builtinGenerators = (): GeneratorInfo[] => [...builtins.values()].map(({ id, version, kind, view, title, description }) => ({ id, version, kind, view, title, description }));

export class GeneratorUnavailable extends Error {}

/** The default cache, for callers that don't bring one (in memory, per process). */
export const sharedGeneratorCache = new MemoryGeneratorCache();

export interface RunOptions {
  cache?: GeneratorCache;
  /** Trusted libraries in this workspace (external generators run only for these). */
  trust?: readonly GeneratorTrust[];
  /** Runs an external generator as a job (none yet: D0347 step 8). */
  runExternal?: (g: ExternalGenerator, inputs: unknown) => unknown;
  now?: () => string;
}

/**
 * Run a generator on inputs through the cache: a hit returns the cached output (`cached: true`); a miss
 * runs it and stores the output. Outputs are JSON (cloned out of the cache, so callers can't change it).
 */
export function runGenerator<I, O>(g: BuiltinGenerator<I, O> | ExternalGenerator, inputs: I, opts: RunOptions = {}): Generated<O> {
  const cache = opts.cache ?? sharedGeneratorCache;
  const key = cacheKey(g, inputs);
  const hit = cache.get(key);
  if (hit) return { output: JSON.parse(JSON.stringify(hit.output)) as O, provenance: { ...hit.provenance, cached: true } };
  let output: unknown;
  if (g.kind === "builtin") output = g.run(inputs);
  else {
    if (!opts.trust?.some((t) => t.library === g.library)) throw new GeneratorUnavailable(`${g.title} (${g.id}) is code from the library ${g.library}, which isn't trusted in this workspace; its cells keep their last generated views`);
    if (!opts.runExternal) throw new GeneratorUnavailable(`${g.title} (${g.id}) runs as a ${g.runtime} job, and external generators can't run yet (D0347 step 8); its cells keep their last generated views`);
    output = opts.runExternal(g, inputs);
  }
  const provenance: Omit<GeneratedProvenance, "cached"> = {
    generator: g.id, version: g.version, kind: g.kind, inputs: inputsHash(inputs), ...(g.kind === "external" ? { codeHash: g.hash } : {}), at: (opts.now ?? (() => new Date().toISOString()))(),
  };
  const json = JSON.parse(JSON.stringify(output)) as O;
  cache.set(key, { output: json, provenance });
  return { output: JSON.parse(JSON.stringify(json)) as O, provenance: { ...provenance, cached: false } };
}
