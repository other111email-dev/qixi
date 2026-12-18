/**
 * Sheet metal technologies (Qixi Q0010, batch 27 e14; Niulang D0225): a shop's sheet metal process as data, the first
 * mechanical technology kind. The file is a Zhinü technology file (format "zhinu-technology", schemaVersion 3, Q0010)
 * whose `kind` is "sheet-metal" and whose own section, `sheetMetal`, holds what that kind needs: materials with the
 * thicknesses offered, the bend radius table by thickness, tolerances, rules (each citing its source), processes,
 * finishes, and the `gaps` (what the shop's pages don't say: never guessed). Zhinü's layout reads only its own kinds
 * (pcb, ic, package); this is read here, by the tool that knows sheet metal.
 *
 * Shipped with Zhinü's technologies (`packages/board/src/layout/technologies/jlccnc-sheet-metal/`: README.md +
 * technology.json), JLCCNC's pages as read 2026-12-05, unverified. A knowledge base keeps its copy in `technologies/<id>/` (seeded like the PCB ones, D0449).
 *
 * The base flange (features.ts, Niulang D0225) may name a technology and a material: then its thickness should be one
 * the shop offers, its bend radius comes from the table (inner = outer − thickness) unless the feature gives its own,
 * and `sheetMetalDfm` checks the part against the rules, as Zhinü's DRC reads a PCB technology. Portable (D0019).
 */
import { z } from "zod";
import { type Edge2, type FlatEdge, flatPieces, type SheetModel, type SheetPanel } from "./sheet-metal.ts";
import { SHIPPED_OTHER_TECHNOLOGY_FILES } from "@zhinu/board";

export const SHEET_METAL_KIND = "sheet-metal";
/** The technology file format version this reads (Q0010: 3 = the folder layout and open kinds). */
export const SHEET_METAL_TECH_SCHEMA_VERSION = 3;

/** Where a value comes from: a source id (in the file's `sources`), the page's section, and a quote or note. */
export const SmCite = z.object({ source: z.string(), section: z.string().optional(), quote: z.string().optional(), note: z.string().optional(), read: z.string().optional() });
export type SmCite = z.infer<typeof SmCite>;

export const SmSource = z.object({ id: z.string(), title: z.string(), url: z.string().optional(), checked: z.string().optional(), note: z.string().optional() });

export const SmMaterial = z.object({ id: z.string(), name: z.string(), thicknesses: z.array(z.number().positive()).min(1), finishes: z.array(z.string()).default([]), cite: SmCite.optional() });
export type SmMaterial = z.infer<typeof SmMaterial>;

export const SmRule = z.discriminatedUnion("check", [
  z.object({ id: z.string(), check: z.literal("thickness"), why: z.string(), cite: SmCite.optional() }),
  /** A hole's diameter: at least `min` mm and at least `minOfThickness` × the thickness. */
  z.object({ id: z.string(), check: z.literal("hole-diameter"), min: z.number().optional(), minOfThickness: z.number().optional(), why: z.string(), cite: SmCite.optional() }),
  /** Two holes, edge to edge, at least `min` mm apart. */
  z.object({ id: z.string(), check: z.literal("hole-spacing"), min: z.number(), why: z.string(), cite: SmCite.optional() }),
  /** A U (two bends the same way on opposite edges of one panel): centre width at least the row for the thickness. */
  z.object({ id: z.string(), check: z.literal("u-width"), rows: z.array(z.tuple([z.number(), z.number()])).min(1), why: z.string(), cite: SmCite.optional() }),
  /** The part's longest side (flat, as it is cut) at most `max` mm. */
  z.object({ id: z.string(), check: z.literal("max-length"), max: z.number(), why: z.string(), cite: SmCite.optional() }),
]);
export type SmRule = z.infer<typeof SmRule>;

export const SheetMetalSection = z.object({
  unit: z.literal("mm"),
  materials: z.array(SmMaterial).min(1),
  thicknessCite: SmCite.optional(),
  /** Bend radius by thickness: rows of [thickness, radius]; `measured` says which radius the shop gives. */
  bendRadius: z.object({ measured: z.enum(["inner", "outer"]), rows: z.array(z.tuple([z.number(), z.number()])).min(1), cite: SmCite.optional() }).optional(),
  /** A K-factor the shop gives (ANSI), when it gives one. */
  kFactor: z.object({ value: z.number(), cite: SmCite.optional() }).optional(),
  tolerances: z.array(z.object({ id: z.string(), what: z.string(), plus: z.number(), minus: z.number(), unit: z.string(), cite: SmCite.optional() })).default([]),
  rules: z.array(SmRule).default([]),
  processes: z.array(z.object({ id: z.string(), name: z.string(), note: z.string().optional(), cite: SmCite.optional() })).default([]),
  finishes: z.array(z.object({ id: z.string(), name: z.string(), colours: z.number().int().optional(), materials: z.array(z.string()).optional(), cite: SmCite.optional() })).default([]),
  files: z.record(z.string(), z.unknown()).optional(),
  leadTime: z.object({ text: z.string(), cite: SmCite.optional() }).optional(),
  /** What the shop's pages don't say: listed, never guessed. */
  gaps: z.array(z.object({ id: z.string(), what: z.string(), note: z.string().optional() })).default([]),
});
export type SheetMetalSection = z.infer<typeof SheetMetalSection>;

export const SheetMetalTechnology = z.object({
  format: z.literal("zhinu-technology"),
  schemaVersion: z.literal(SHEET_METAL_TECH_SCHEMA_VERSION),
  id: z.string().min(1),
  name: z.string(),
  kind: z.literal(SHEET_METAL_KIND),
  version: z.number().int().min(1).optional(),
  source: z.string(),
  provenance: z.object({ by: z.string(), origin: z.enum(["human", "ai", "joint"]), at: z.string(), why: z.string().optional() }).optional(),
  shipped: z.object({ id: z.string(), version: z.number().int(), sha256: z.string(), copied: z.string() }).optional(),
  sources: z.array(SmSource).default([]),
  sheetMetal: SheetMetalSection,
  proposals: z.array(z.unknown()).default([]),
});
export type SheetMetalTechnology = z.infer<typeof SheetMetalTechnology>;

/** Read a sheet metal technology file (its JSON text or parsed object); every cite must name a listed source. */
export function readSheetMetalTechnology(input: string | unknown, name = "technology.json"): SheetMetalTechnology {
  let raw = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (e) {
      throw new Error(`${name}: not JSON (${(e as Error).message})`);
    }
  }
  const kind = (raw as { kind?: unknown } | null)?.kind;
  if (kind !== SHEET_METAL_KIND) throw new Error(`${name}: a ${String(kind)} technology, not sheet metal`);
  const r = SheetMetalTechnology.safeParse(raw);
  if (!r.success) throw new Error(`${name}: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const ids = new Set(r.data.sources.map((s) => s.id));
  const cites: (SmCite | undefined)[] = [r.data.sheetMetal.thicknessCite, r.data.sheetMetal.bendRadius?.cite, r.data.sheetMetal.kFactor?.cite, r.data.sheetMetal.leadTime?.cite, ...r.data.sheetMetal.materials.map((m) => m.cite), ...r.data.sheetMetal.tolerances.map((t) => t.cite), ...r.data.sheetMetal.rules.map((x) => x.cite), ...r.data.sheetMetal.processes.map((x) => x.cite), ...r.data.sheetMetal.finishes.map((x) => x.cite)];
  for (const c of cites) if (c && !ids.has(c.source)) throw new Error(`${name}: a value cites source "${c.source}", which the file's sources don't list`);
  return r.data;
}

/** Sheet metal technologies shipped with Niulang (Q0010). */
/** Sheet metal technologies shipped (Zhinü's shipped technologies, packages/board/src/layout/technologies/, Q0010). */
export const SHIPPED_SHEET_METAL: readonly SheetMetalTechnology[] = SHIPPED_OTHER_TECHNOLOGY_FILES.filter((raw) => raw.kind === SHEET_METAL_KIND).map((raw) => readSheetMetalTechnology(raw, `technologies/${String(raw.id)}/technology.json`));
export const JLCCNC_SHEET_METAL: SheetMetalTechnology = SHIPPED_SHEET_METAL.find((t) => t.id === "jlccnc-sheet-metal")!;

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const cited = (c: SmCite | undefined) => (c ? `${c.source}${c.section ? ` §${c.section}` : ""}` : "");

/** A material by id or name (any case); undefined when the technology has none such. */
export function sheetMaterial(t: SheetMetalTechnology, material: string | undefined): SmMaterial | undefined {
  if (!material) return undefined;
  const m = material.toLowerCase();
  return t.sheetMetal.materials.find((x) => x.id.toLowerCase() === m || x.name.toLowerCase() === m);
}

/** The thicknesses offered (for a material, or every material's). */
export function sheetThicknesses(t: SheetMetalTechnology, material?: string): number[] {
  const mat = sheetMaterial(t, material);
  const all = mat ? mat.thicknesses : t.sheetMetal.materials.flatMap((m) => m.thicknesses);
  return [...new Set(all)].sort((a, b) => a - b);
}

/**
 * The bend radius the technology gives for a thickness (Niulang D0225): its table's row for exactly that thickness; an
 * outer radius becomes the inner one (outer − thickness, derived). No row: undefined (never interpolated).
 */
export function techBendRadius(t: SheetMetalTechnology, thickness: number): { inner: number; outer?: number; cite: string } | undefined {
  const br = t.sheetMetal.bendRadius;
  const row = br?.rows.find(([th]) => near(th, thickness));
  if (!br || !row) return undefined;
  const cite = `${t.id}: ${cited(br.cite)}`;
  if (br.measured === "inner") return { inner: row[1], cite };
  return { inner: Math.round((row[1] - thickness) * 1e6) / 1e6, outer: row[1], cite: `${cite} (outer ${row[1]} mm − ${thickness} mm sheet)` };
}

/** What a base flange gets from its technology (D0225): the radius used and where it came from, the K-factor's word. */
export interface SheetFromTech {
  radius: number;
  radiusFrom: "feature" | "technology" | "default";
  /** Why: the table's cite, or why the default was used. */
  radiusWhy: string;
  kFactorWhy?: string;
}

/** Niulang's bend radius when neither the feature nor a technology gives one (FreeCAD SheetMetal's Base Bend: 1 mm). */
export const DEFAULT_BEND_RADIUS = 1;

/** The inner bend radius a base flange builds with: its own, else its technology's for the thickness, else 1 mm. */
export function baseFlangeRadius(f: { radius?: number | undefined; thickness: number; technology?: string | undefined }, tech: SheetMetalTechnology | undefined): SheetFromTech {
  const kWhy = tech ? (tech.sheetMetal.kFactor ? undefined : `${tech.id} gives no K-factor: Niulang's own is used`) : undefined;
  if (f.radius !== undefined) return { radius: f.radius, radiusFrom: "feature", radiusWhy: tech ? `the feature's own (overrides ${tech.id})` : "the feature's own", ...(kWhy ? { kFactorWhy: kWhy } : {}) };
  if (tech) {
    const r = techBendRadius(tech, f.thickness);
    if (r) return { radius: r.inner, radiusFrom: "technology", radiusWhy: r.cite, ...(kWhy ? { kFactorWhy: kWhy } : {}) };
    return { radius: DEFAULT_BEND_RADIUS, radiusFrom: "default", radiusWhy: `${tech.id} has no bend radius for ${f.thickness} mm: ${DEFAULT_BEND_RADIUS} mm used`, ...(kWhy ? { kFactorWhy: kWhy } : {}) };
  }
  if (f.technology) return { radius: DEFAULT_BEND_RADIUS, radiusFrom: "default", radiusWhy: `technology ${f.technology} not found: ${DEFAULT_BEND_RADIUS} mm used` };
  return { radius: DEFAULT_BEND_RADIUS, radiusFrom: "default", radiusWhy: "Niulang's default" };
}

/** One DFM finding (as a DRC finding: the rule, its source, where). */
export interface SheetDfmFinding {
  rule: string;
  severity: "error" | "warning";
  message: string;
  /** The rule's source: technology id and cite. */
  source: string;
  at?: [number, number];
}

/** What the DFM check reads from a part: plain numbers, so it runs on the sheet's description or a flat pattern alike. */
export interface SheetDfmInput {
  thickness: number;
  material?: string | undefined;
  /** Round holes on the flat pattern (mm). */
  holes?: { center: [number, number]; diameter: number }[];
  /** The flat pattern's size (mm). */
  flatSize?: [number, number];
  /** U shapes: the centre width between two bends the same way on opposite edges of one panel. */
  us?: { width: number; panel: string }[];
}

/**
 * The first DFM check (Qixi Q0010, e14): the part against the technology's rules, as Zhinü's DRC reads a PCB technology.
 * A thickness or material the shop doesn't offer, a hole smaller than its rule, holes closer than the spacing rule,
 * a U narrower than its row (thicknesses without a row aren't checked), a part longer than the maximum.
 */
export function sheetMetalDfm(t: SheetMetalTechnology, p: SheetDfmInput): SheetDfmFinding[] {
  const out: SheetDfmFinding[] = [];
  const src = (r: { cite?: SmCite | undefined }) => `${t.id}${r.cite ? `: ${cited(r.cite)}` : ""}`;
  const r2 = (x: number) => Math.round(x * 1000) / 1000;
  for (const rule of t.sheetMetal.rules) {
    switch (rule.check) {
      case "thickness": {
        const mat = sheetMaterial(t, p.material);
        if (p.material && !mat) out.push({ rule: rule.id, severity: "error", message: `material "${p.material}" isn't offered (${t.sheetMetal.materials.map((m) => m.id).join(", ")})`, source: src(rule) });
        const offered = sheetThicknesses(t, mat?.id);
        if (!offered.some((x) => near(x, p.thickness))) out.push({ rule: rule.id, severity: "error", message: `${p.thickness} mm sheet isn't offered${mat ? ` in ${mat.name}` : ""} (${offered.join(", ")} mm)`, source: src(rule) });
        break;
      }
      case "hole-diameter": {
        const min = Math.max(rule.min ?? 0, (rule.minOfThickness ?? 0) * p.thickness);
        for (const h of p.holes ?? []) if (h.diameter < min - 1e-9) out.push({ rule: rule.id, severity: "error", message: `a ${r2(h.diameter)} mm hole is smaller than ${r2(min)} mm (${rule.why.toLowerCase()})`, source: src(rule), at: h.center });
        break;
      }
      case "hole-spacing": {
        const hs = p.holes ?? [];
        for (let i = 0; i < hs.length; i++) {
          for (let j = i + 1; j < hs.length; j++) {
            const a = hs[i]!, b = hs[j]!;
            const gap = Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1]) - a.diameter / 2 - b.diameter / 2;
            if (gap < rule.min - 1e-9) out.push({ rule: rule.id, severity: "error", message: `two holes ${r2(Math.max(gap, 0))} mm apart (edge to edge), under ${rule.min} mm`, source: src(rule), at: [(a.center[0] + b.center[0]) / 2, (a.center[1] + b.center[1]) / 2] });
          }
        }
        break;
      }
      case "u-width": {
        const row = rule.rows.find(([th]) => near(th, p.thickness));
        if (!row) break;
        for (const u of p.us ?? []) if (u.width < row[1] - 1e-9) out.push({ rule: rule.id, severity: "error", message: `a U ${r2(u.width)} mm wide in ${p.thickness} mm sheet, under ${row[1]} mm`, source: src(rule) });
        break;
      }
      case "max-length": {
        if (!p.flatSize) break;
        const longest = Math.max(p.flatSize[0], p.flatSize[1]);
        if (longest > rule.max + 1e-9) out.push({ rule: rule.id, severity: "error", message: `the part is ${r2(longest)} mm long (flat), over ${rule.max} mm`, source: src(rule) });
        break;
      }
    }
  }
  return out;
}

/** A finding in words (one line). */
export const dfmWords = (f: SheetDfmFinding) => `${f.rule}: ${f.message} [${f.source}]`;

/** The technology in short, for the agent tools and the CLI: kind, materials, thicknesses, the gaps. */
export function sheetTechWords(t: SheetMetalTechnology): string {
  const sm = t.sheetMetal;
  return `${t.name} (${t.id}, sheet metal${t.version ? ` v${t.version}` : ""}): ${sm.materials.map((m) => m.name).join(", ")}; ${sheetThicknesses(t).join(", ")} mm${sm.bendRadius ? `; bend radius table (${sm.bendRadius.measured}) for ${sm.bendRadius.rows.map(([x]) => x).join(", ")} mm` : ""}; rules: ${sm.rules.map((r) => r.id).join(", ")}${sm.gaps.length ? `; not given by the shop: ${sm.gaps.map((g) => g.what).join("; ")}` : ""}.`;
}

/**
 * The U shapes of a sheet (for the `u-width` rule): a panel X with two walls joined to it by bends of about 90°
 * (X the bends' parent, as a plate with two flanges, or one wall X's parent and the other its child, as an open
 * three-line base flange chains them), the two walls parallel and both going the same way from X (a Z goes opposite
 * ways). Its centre width is the gap between the walls' facing faces (FITTED: C 2.6's picture isn't read, so whether
 * the shop measures inside or outside is a guess; inside is the tighter reading).
 */
export function sheetUs(m: Pick<SheetModel, "bends" | "panels" | "thickness">): { width: number; panel: string }[] {
  const T = m.thickness;
  const panel = new Map(m.panels.map((p) => [p.key, p] as const));
  const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const in3 = (p: SheetPanel, v: readonly number[]) => [p.x[0] * v[0]! + p.y[0] * v[1]!, p.x[1] * v[0]! + p.y[1] * v[1]!, p.x[2] * v[0]! + p.y[2] * v[1]!];
  /** The walls joined to X by a ~90° bend, with the direction each goes away from X. */
  const walls = (x: string) => {
    const out: { key: string; away: number[] }[] = [];
    for (const b of m.bends) {
      if (Math.abs(b.angle - 90) > 1) continue;
      if (b.parent === x) {
        const c = panel.get(b.child);
        if (c) out.push({ key: c.key, away: [...c.y] }); // a child runs from its root (y = 0) out along its y
      } else if (b.child === x) {
        const p = panel.get(b.parent);
        if (p) out.push({ key: p.key, away: in3(p, b.out).map((v) => -v) }); // the parent lies behind the edge it bends from
      }
    }
    return out;
  };
  const found: { width: number; panel: string }[] = [];
  for (const x of m.panels) {
    const ws = walls(x.key);
    for (let i = 0; i < ws.length; i++) {
      for (let j = i + 1; j < ws.length; j++) {
        const A = panel.get(ws[i]!.key)!, B = panel.get(ws[j]!.key)!;
        const sign = dot(A.n, B.n);
        if (Math.abs(Math.abs(sign) - 1) > 1e-3) continue; // not parallel
        if (dot(ws[i]!.away, ws[j]!.away) < 0.5) continue; // a Z, not a U
        const d = dot([B.origin[0] - A.origin[0], B.origin[1] - A.origin[1], B.origin[2] - A.origin[2]], A.n);
        const bFaces = [d, d + T * Math.sign(sign)];
        const gap = d > 0 ? Math.min(...bFaces) - T : -Math.max(...bFaces);
        if (gap > 0) found.push({ width: gap, panel: x.key });
      }
    }
  }
  return found;
}

/**
 * The DFM check's input from the sheet's own description (no engine): its flat pieces' extent, the round holes of its
 * panels (sketch circles), its U shapes. Holes cut later by pockets and hole features are only on the built flat
 * pattern (`sheet.flat` checks those).
 */
export function sheetDfmInput(m: SheetModel): SheetDfmInput {
  const fp = flatPieces(m);
  let lo: [number, number] = [Infinity, Infinity], hi: [number, number] = [-Infinity, -Infinity];
  const grow = (p: readonly number[], r = 0) => {
    lo = [Math.min(lo[0], p[0]! - r), Math.min(lo[1], p[1]! - r)];
    hi = [Math.max(hi[0], p[0]! + r), Math.max(hi[1], p[1]! + r)];
  };
  for (const loop of fp.add) for (const e of loop) e.t === "circle" ? grow(e.c, e.r) : e.t === "arc" ? (grow(e.a), grow(e.m), grow(e.b)) : (grow(e.a), grow(e.b));
  const holes = fp.cut.filter((l) => l.length === 1 && l[0]!.t === "circle").map((l) => {
    const c = l[0] as Extract<Edge2, { t: "circle" }>;
    return { center: [c.c[0], c.c[1]] as [number, number], diameter: 2 * c.r };
  });
  return { thickness: m.thickness, ...(m.material ? { material: m.material } : {}), holes, ...(Number.isFinite(lo[0]) ? { flatSize: [hi[0] - lo[0], hi[1] - lo[1]] as [number, number] } : {}), us: sheetUs(m) };
}

/** Round holes on a built flat pattern (the engine's wires): full circles only. */
export function flatHoles(wires: readonly (readonly FlatEdge[])[]): { center: [number, number]; diameter: number }[] {
  const out: { center: [number, number]; diameter: number }[] = [];
  for (const w of wires) for (const e of w) if (e.type === "circle" && !e.from) out.push({ center: [e.center[0], e.center[1]], diameter: 2 * e.radius });
  return out;
}
