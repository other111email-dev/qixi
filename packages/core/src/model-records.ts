/**
 * 3D model records (D0425–D0428, batch 22 H1): every 3D model a footprint may use carries where it came from
 * (source kind, URL, fetch date, file hash, licence), what was checked by code (box and pins against the
 * footprint's pads and the datasheet's dimensions) and how far a person has verified it (D0016). The agent
 * picks the model per footprint (or per part) and records why, against the workspace parts policy's order
 * (`model3d` in `_kb/parts-policy.json`, D0243).
 *
 * Stored per footprint in the workspace: `common/models3d/<Library>/<Footprint>.models.json`; the model files
 * under `common/models3d/files/` (KiCad's at `files/kicad/<tag>/<Lib>.3dshapes/<name>.step`, mirroring KiCad's
 * layout so `${KICAD9_3DMODEL_DIR}` paths resolve to them when KiCad isn't installed, D0426).
 *
 * Source kinds: `manufacturer` (the maker's STEP), `kicad` (KiCad's 3D library, CC-BY-SA 4.0 with its design
 * exception), `zhinu-generator` (Zhinü's generators, batch 22 H2), `easyeda` (EasyEDA / LCSC, licence unclear),
 * `niulang-from-datasheet` (later: an agent builds it in Niulang from the drawing).
 *
 * Portable (D0019): schemas, the KiCad URL, and the checks on mesh points the host reads from the STEP.
 */
import { z } from "zod";
import type { Footprint, FootprintModel } from "./footprints.ts";
import { applyMat4, footprintModelMatrix, type Mat4 } from "./model3d.ts";

export const MODEL_RECORDS_SCHEMA_VERSION = 1;
export const MODELS3D_DIR = "common/models3d";

export const MODEL3D_SOURCE_KINDS = ["manufacturer", "kicad", "zhinu-generator", "easyeda", "niulang-from-datasheet"] as const;
export type Model3dSourceKind = (typeof MODEL3D_SOURCE_KINDS)[number];

/** KiCad's 3D model library (kicad-packages3D) at the KiCad version Zhinü follows (AGENTS.md rule 7). */
export const KICAD_MODELS = {
  repo: "https://gitlab.com/kicad/libraries/kicad-packages3D",
  tag: "9.0.8",
  licence: "CC-BY-SA-4.0 with KiCad's design exception",
  licenceUrl: "https://gitlab.com/kicad/libraries/kicad-packages3D/-/raw/master/LICENSE.md",
  /** In our words: designs and generated files (a board, its STEP, Gerbers) need no attribution; the library itself, passed on, stays CC-BY-SA with its attribution. */
  licenceNote: "Fetched on demand into this workspace, not bundled with Zhinü. KiCad's design exception waives attribution (CC-BY-SA article 3) for designs and generated files that use the models; passing the model files themselves on keeps CC-BY-SA 4.0 and its attribution.",
} as const;

/** `Library:Name` → the KiCad model's library and name (KiCad's convention: `<Lib>.3dshapes/<Name>.step`). */
export function kicadModelRef(input: { footprint?: string; path?: string }): { library: string; name: string } {
  if (input.path) {
    const m = input.path.replace(/\\/g, "/").match(/(?:^|\/)([^/]+)\.3dshapes\/([^/]+?)(?:\.(?:wrl|wrz|vrml|step|stp))?$/i);
    if (!m) throw new Error(`${input.path} isn't a KiCad library model path (…/<Lib>.3dshapes/<name>.step)`);
    return { library: m[1]!, name: m[2]! };
  }
  const f = input.footprint?.match(/^([^:]+):(.+)$/);
  if (!f) throw new Error("Say which model: a footprint as Library:Name, or the model path the footprint names");
  return { library: f[1]!, name: f[2]! };
}

const SAFE = /^[A-Za-z0-9][A-Za-z0-9 _.,+\-()]{0,160}$/;
/** A library or model name that can be a file name (no slashes, no dot-dot). */
export function safeModelName(s: string): string {
  if (!SAFE.test(s) || s.includes("..")) throw new Error(`"${s}" can't be used as a model or library name here`);
  return s;
}

/** The raw file URL of one KiCad model at a tag. */
export function kicadModelUrl(library: string, name: string, tag: string = KICAD_MODELS.tag, base: string = `${KICAD_MODELS.repo}/-/raw`): string {
  const enc = (s: string) => encodeURIComponent(s);
  return `${base.replace(/\/$/, "")}/${enc(tag)}/${enc(`${safeModelName(library)}.3dshapes`)}/${enc(`${safeModelName(name)}.step`)}`;
}

/** Where a fetched KiCad model sits in the workspace, relative to it. */
export const kicadModelFile = (library: string, name: string, tag: string = KICAD_MODELS.tag) => `${MODELS3D_DIR}/files/kicad/${safeModelName(tag)}/${safeModelName(library)}.3dshapes/${safeModelName(name)}.step`;

/** The records file of a footprint, relative to the workspace. */
export function modelRecordsFile(footprint: string): string {
  const { library, name } = kicadModelRef({ footprint });
  return `${MODELS3D_DIR}/${safeModelName(library)}/${safeModelName(name)}.models.json`;
}

// ---------- The format ----------

const Verification = z.object({
  level: z.enum(["unverified", "acknowledged", "verified", "disputed"]),
  by: z.string().nullable().default(null),
  date: z.string().nullable().default(null),
  note: z.string().optional(),
});

/** Where the model came from. */
export const Model3dSource = z.object({
  kind: z.enum(MODEL3D_SOURCE_KINDS),
  /** The page or file it was fetched from (a manufacturer's product page, KiCad's raw file URL). */
  url: z.string().optional(),
  /** A version of the source: KiCad's tag, a manufacturer's revision. */
  ref: z.string().optional(),
  licence: z.string().optional(),
  licenceUrl: z.string().optional(),
  /** For `zhinu-generator` (batch 22 H2): which generator, its version and the hash of its inputs. */
  generator: z.object({ id: z.string(), version: z.number(), inputsHash: z.string(), inputs: z.record(z.string(), z.unknown()).optional() }).optional(),
  /** Anything else about the source in words (a file brought by a person, "from the maker's support page"). */
  note: z.string().optional(),
});
export type Model3dSource = z.infer<typeof Model3dSource>;

/** A dimension quoted from the datasheet, to check the model against (and, for built models, what it was built from). */
export const Model3dDimension = z.object({
  /** Along the footprint's x or y (y down, as the footprint), or z: height above the board. */
  along: z.enum(["x", "y", "z"]),
  /** The datasheet's name for it ("L", "E1, body width", "A, seated height"). */
  what: z.string(),
  min: z.number(),
  max: z.number(),
  page: z.number().int().positive().optional(),
  figure: z.string().optional(),
});
export type Model3dDimension = z.infer<typeof Model3dDimension>;

export const Model3dDatasheet = z.object({
  mpn: z.string().optional(),
  url: z.string().optional(),
  /** Pages and figures used (for built models: what it was built from). */
  pages: z.array(z.number().int().positive()).default([]),
  figures: z.array(z.string()).default([]),
  dimensions: z.array(Model3dDimension).default([]),
});
export type Model3dDatasheet = z.infer<typeof Model3dDatasheet>;

/** One check and how it came out (computed by code, never by a model). */
export const Model3dCheckItem = z.object({
  id: z.string(),
  ok: z.boolean(),
  /** In words, with the numbers. */
  detail: z.string(),
});
export type Model3dCheckItem = z.infer<typeof Model3dCheckItem>;

export const Model3dCheck = z.object({
  at: z.string(),
  ok: z.boolean(),
  /** The model's box in the footprint frame (y down), mm; z from the board's top. */
  box: z.object({ min: z.tuple([z.number(), z.number(), z.number()]), max: z.tuple([z.number(), z.number(), z.number()]) }),
  items: z.array(Model3dCheckItem),
  /** Which footprint it was checked against (and its model placement). */
  footprint: z.string(),
  placement: z.enum(["footprint", "record", "none"]),
});
export type Model3dCheck = z.infer<typeof Model3dCheck>;

const Placement = z.object({
  offset: z.object({ x: z.number(), y: z.number(), z: z.number() }),
  rotate: z.object({ x: z.number(), y: z.number(), z: z.number() }),
  scale: z.object({ x: z.number(), y: z.number(), z: z.number() }),
});

export const Model3dRecord = z.object({
  id: z.string(),
  /** File name as shown (R_0603_1608Metric.step). */
  name: z.string(),
  /** Relative to the workspace (`common/models3d/files/…`). */
  file: z.string(),
  sha256: z.string(),
  bytes: z.number(),
  format: z.literal("step"),
  source: Model3dSource,
  /** When it was fetched or brought in, and by whom (a person's handle or a model id). */
  fetchedAt: z.string(),
  fetchedBy: z.string(),
  /** The model's own placement on the footprint, when the footprint's (model …) line doesn't apply (a manufacturer's STEP). */
  placement: Placement.optional(),
  datasheet: Model3dDatasheet.optional(),
  /** The last check (none until checked). */
  check: Model3dCheck.optional(),
  /** candidate: may be used; rejected: the checks or a person said no (see note). */
  status: z.enum(["candidate", "rejected"]),
  note: z.string().optional(),
  provenance: z.object({ origin: z.enum(["human", "ai", "joint"]), verification: Verification }),
});
export type Model3dRecord = z.infer<typeof Model3dRecord>;

/** Which model a footprint (or one part on it) uses, who picked it and why. */
export const Model3dChoice = z.object({
  model: z.string(),
  /** A part number when the choice is for one part only (an LED's colour), else the footprint's default. */
  mpn: z.string().optional(),
  by: z.string(),
  at: z.string(),
  origin: z.enum(["human", "ai", "joint"]),
  reason: z.string(),
  /** The policy's order when it was picked, and why the choice differs from it (when it does). */
  policyOrder: z.array(z.string()),
  differsBecause: z.string().optional(),
});
export type Model3dChoice = z.infer<typeof Model3dChoice>;

export const FootprintModels = z.object({
  modelRecordsSchemaVersion: z.literal(MODEL_RECORDS_SCHEMA_VERSION),
  footprint: z.string(),
  models: z.array(Model3dRecord).default([]),
  /** The footprint's choice first-class (no mpn), then per-part choices; the latest per key counts, earlier ones stay as history. */
  choices: z.array(Model3dChoice).default([]),
});
export type FootprintModels = z.infer<typeof FootprintModels>;

export function parseFootprintModels(raw: unknown, where = "models file"): FootprintModels {
  const v = Number((raw as Record<string, unknown>)?.["modelRecordsSchemaVersion"] ?? NaN);
  if (v > MODEL_RECORDS_SCHEMA_VERSION) throw new Error(`${where} is schema ${v}, newer than this Zhinü (${MODEL_RECORDS_SCHEMA_VERSION})`);
  return FootprintModels.parse(raw);
}

/** The choice in force for a footprint, or for one part on it (its own, else the footprint's). */
export function currentChoice(f: FootprintModels, mpn?: string): Model3dChoice | undefined {
  const last = (pick: (c: Model3dChoice) => boolean) => [...f.choices].reverse().find(pick);
  return (mpn ? last((c) => c.mpn?.toLowerCase() === mpn.toLowerCase()) : undefined) ?? last((c) => !c.mpn);
}

// ---------- Choosing against the policy ----------

/**
 * Check a choice against the policy's order (D0427): the chosen model must not be rejected, and when a usable
 * model from a source earlier in the order exists, the choice must say why it differs.
 */
export function checkChoice(f: FootprintModels, modelId: string, order: readonly string[], differsBecause?: string): { record: Model3dRecord; differs?: { preferred: Model3dRecord } } {
  const record = f.models.find((m) => m.id === modelId);
  if (!record) throw new Error(`No model ${modelId} for ${f.footprint} (models: ${f.models.map((m) => m.id).join(", ") || "none"})`);
  if (record.status === "rejected") throw new Error(`${record.name} (${record.id}) was rejected: ${record.note ?? "see its checks"}. Bring or fetch another model.`);
  if (!record.check) throw new Error(`${record.name} (${record.id}) hasn't been checked against the footprint yet: check it first (models3d.check)`);
  const rank = (k: string) => {
    const i = order.indexOf(k);
    return i < 0 ? order.length : i;
  };
  const preferred = f.models.filter((m) => m.status === "candidate" && m.check?.ok && rank(m.source.kind) < rank(record.source.kind)).sort((a, b) => rank(a.source.kind) - rank(b.source.kind))[0];
  if (preferred && !differsBecause?.trim()) throw new Error(`The parts policy puts ${preferred.source.kind} before ${record.source.kind}, and ${preferred.name} (${preferred.id}) passes its checks: say why you differ (differsBecause), or choose it`);
  return { record, ...(preferred ? { differs: { preferred } } : {}) };
}

// ---------- The checks (code computes them, D0428) ----------

export interface Model3dMesh {
  /** x, y, z triples in the model's own frame (mm). */
  positions: ArrayLike<number>;
  /** Triangle vertex indices (optional: centroids are sampled too when given). */
  index?: ArrayLike<number>;
}

export interface Model3dCheckOptions {
  /** How far the model may stick out of the courtyard (mm). Default 0.25. */
  courtyardTolerance?: number;
  dimensions?: Model3dDimension[];
  /** Placement to use instead of the footprint's own (model …) line. */
  placement?: Pick<FootprintModel, "offset" | "rotate" | "scale">;
  at?: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100 + 0;

/**
 * Check a model against its footprint: where the model sits on the footprint (KiCad's placement, D0303), its box
 * against the courtyard, model geometry near the board over every copper pad (so a model turned the wrong way, or
 * for another package, fails; pin 1 by its own line), and each datasheet dimension. FITTED (ours): the tolerances
 * and the "near the board" band (lowest 0.05 mm or 3 % of the height: leads and terminals touch the seating plane,
 * bodies stand off it, e.g. KiCad's SOT-23 body at 0.1 mm over pads 1 and 2's inner ends).
 */
export function checkModelGeometry(meshes: Model3dMesh[], fp: Footprint, footprintId: string, opts: Model3dCheckOptions = {}): Model3dCheck {
  const own = fp.models?.[0];
  const placement = opts.placement ?? own;
  const m: Mat4 = placement ? footprintModelMatrix(placement) : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  // Points in the footprint frame: x right, y down (the 3D frame's y negated), z up from the board.
  const pts: number[] = [];
  const push = (x: number, y: number, z: number) => {
    const p = applyMat4(m, { x, y, z });
    pts.push(p.x, -p.y, p.z);
  };
  for (const mesh of meshes) {
    const a = mesh.positions;
    for (let k = 0; k + 2 < a.length; k += 3) push(a[k]!, a[k + 1]!, a[k + 2]!);
    const ix = mesh.index;
    if (ix) for (let t = 0; t + 2 < ix.length; t += 3) {
      const [i, j, l] = [ix[t]! * 3, ix[t + 1]! * 3, ix[t + 2]! * 3];
      push((a[i]! + a[j]! + a[l]!) / 3, (a[i + 1]! + a[j + 1]! + a[l + 1]!) / 3, (a[i + 2]! + a[j + 2]! + a[l + 2]!) / 3);
    }
  }
  const items: Model3dCheckItem[] = [];
  if (!pts.length) {
    return { at: opts.at ?? new Date().toISOString(), ok: false, box: { min: [0, 0, 0], max: [0, 0, 0] }, items: [{ id: "geometry", ok: false, detail: "The model has no geometry" }], footprint: footprintId, placement: opts.placement ? "record" : own ? "footprint" : "none" };
  }
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < pts.length; k += 3) for (let d = 0; d < 3; d++) {
    const v = pts[k + d]!;
    if (v < min[d]!) min[d] = v;
    if (v > max[d]!) max[d] = v;
  }
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];

  // 1. The box against the courtyard (footprint bounds: the courtyard, else every graphic and pad).
  const tol = opts.courtyardTolerance ?? 0.25, b = fp.bounds;
  const out = Math.max(b.x0 - min[0], b.y0 - min[1], max[0] - b.x1, max[1] - b.y1, 0);
  items.push({
    id: "box",
    ok: out <= tol,
    detail: `Model ${r2(size[0]!)} × ${r2(size[1]!)} mm, ${r2(max[2])} mm high; courtyard ${r2(b.x1 - b.x0)} × ${r2(b.y1 - b.y0)} mm${out > tol ? `: sticks out by ${r2(out)} mm (more than ${tol})` : ""}`,
  });

  // 2. Model geometry near the board over each copper pad (pad shrunk by 10 % of its smaller side so a body that
  //    only touches a pad's edge doesn't count).
  const floor = Math.max(min[2], 0), band = floor + Math.max(0.05, 0.03 * (max[2] - floor));
  const pads = fp.pads.filter((p) => p.copper && p.number !== "");
  const hit = (p: Footprint["pads"][number]) => {
    const a = (p.angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    const inset = 0.1 * Math.min(p.w, p.h);
    const hw = p.w / 2 - inset, hh = p.h / 2 - inset;
    for (let k = 0; k < pts.length; k += 3) {
      if (pts[k + 2]! > band) continue;
      const dx = pts[k]! - p.x, dy = pts[k + 1]! - p.y;
      // Into the pad's own frame (KiCad pad angles turn counter-clockwise on screen, y down).
      const u = dx * c - dy * s, v = dx * s + dy * c;
      if (Math.abs(u) <= hw && Math.abs(v) <= hh) return true;
    }
    return false;
  };
  const missing = pads.filter((p) => !hit(p));
  const numbers = [...new Set(missing.map((p) => p.number))];
  items.push({
    id: "pads",
    ok: !missing.length,
    detail: missing.length ? `No model geometry near the board over pad${numbers.length > 1 ? "s" : ""} ${numbers.join(", ")} (of ${pads.length}): turned, mirrored or another package` : `Model geometry over all ${pads.length} copper pads`,
  });
  const one = pads.find((p) => p.number === "1" || p.number === "A1");
  if (one) items.push({ id: "pin1", ok: hit(one), detail: `Pin 1 (pad ${one.number} at ${r2(one.x)}, ${r2(one.y)}): ${hit(one) ? "the model has a lead or terminal there" : "nothing of the model there"}` });

  // 3. Datasheet dimensions: the model's extent along each axis (z: its top above the board).
  for (const d of opts.dimensions ?? []) {
    const got = d.along === "x" ? size[0]! : d.along === "y" ? size[1]! : max[2];
    const ok = got >= d.min - 0.005 && got <= d.max + 0.005;
    items.push({ id: `dim:${d.what}`, ok, detail: `${d.what} (${d.along}${d.page ? `, datasheet p${d.page}` : ""}${d.figure ? ` ${d.figure}` : ""}): model ${r2(got)} mm, datasheet ${d.min === d.max ? d.min : `${d.min}–${d.max}`} mm${ok ? "" : ": out of range"}` });
  }
  return { at: opts.at ?? new Date().toISOString(), ok: items.every((i) => i.ok), box: { min: min.map(r2) as [number, number, number], max: max.map(r2) as [number, number, number] }, items, footprint: footprintId, placement: opts.placement ? "record" : own ? "footprint" : "none" };
}

/** One line about a record: source, when, checks, verification. */
export function modelRecordLine(r: Model3dRecord): string {
  const src = r.source.kind === "kicad" ? `KiCad ${r.source.ref ?? ""} library`.replace("  ", " ") : r.source.kind;
  const checks = !r.check ? "not checked" : r.check.ok ? "checks pass" : `checks fail (${r.check.items.filter((i) => !i.ok).map((i) => i.id).join(", ")})`;
  return `${r.name}: ${src}, ${r.fetchedAt.slice(0, 10)} by ${r.fetchedBy}; ${checks}; ${r.status}${r.status === "rejected" && r.note ? ` (${r.note})` : ""}; ${r.provenance.verification.level}`;
}
