/**
 * Colours of parts and how they travel in exports (Niulang D0212–D0214, batch 22 item M). Portable: text in, text out.
 *
 * A part has a colour if the person set one (`colour` in its parameter table, a name or #rrggbb) or else the usual
 * colour of its material (MATERIAL_COLOURS, FITTED to what the stock looks like; FreeCAD's material cards carry no
 * display colour for most of these). No material and no colour: no colour is written and the reader's default shows.
 *
 * STEP: ISO 10303-214 presentation, the chain Zhinü's model writer uses (packages/core/src/model-gen-step.ts):
 * STYLED_ITEM → PRESENTATION_STYLE_ASSIGNMENT → SURFACE_STYLE_USAGE → SURFACE_SIDE_STYLE → SURFACE_STYLE_FILL_AREA →
 * FILL_AREA_STYLE → FILL_AREA_STYLE_COLOUR → COLOUR_RGB, collected in a
 * MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION in the part's own geometric context. OCCT's own writer
 * (what the engine gives) writes no colours, so each part's STEP text is post-processed and the parts are merged
 * into one file: one PRODUCT per placed copy, named, each solid styled with its part's colour.
 *
 * 3MF: the core spec's <basematerials> (displaycolor) with pid / pindex on each <object> (write3mf in outputs.ts).
 *
 * Colours on bodies, features and faces (batch 28 e13, Niulang D0227): which colour a face gets is its own (a named
 * ref's, the body tree's `faceColours`), else its feature's (the feature that made it; a pattern's copy without one
 * takes its seed's), else its body's, else the part's (set, else its material's), else none (the default). That is
 * how SolidWorks and Onshape order appearances. `bodyColours` resolves a body's refs once; `colourOfFace` applies the
 * order to one face. A STEP brought in keeps its own face colours under anything set in Niulang, and over the
 * material's usual colour. STEP gets a STYLED_ITEM per ADVANCED_FACE (`StepPart.faces`), 3MF a colour per triangle.
 */
import type { FaceFingerprint } from "./format.ts";
import { fitFaces, matchFaces, type StepMesh } from "./faces.ts";

export type Rgb = readonly [number, number, number];

const NAMED: Record<string, string> = {
  black: "#1a1a1a", white: "#f2f2f2", grey: "#8c8c8c", gray: "#8c8c8c", red: "#d62d20", green: "#2e9e44", blue: "#2a5bd7",
  yellow: "#f2c500", orange: "#f08a00", purple: "#7a3fb0", pink: "#e87ca8", brown: "#7a4e2d", natural: "#e8dfc8",
  silver: "#c0c4c8", gold: "#d4af37", clear: "#dbe9ee", transparent: "#dbe9ee",
};

/** Usual look of the stock, by MATERIALS key (FITTED). */
export const MATERIAL_COLOURS: Record<string, string> = {
  pla: "#e8e8e8", abs: "#f2efe6", petg: "#dbe9ee", pet: "#dbe9ee", pa6: "#ece6d6", pc: "#dbe9ee", pmma: "#dbe9ee", pom: "#f4f4f0",
  pp: "#ece9e0", ptfe: "#fafafa", peek: "#b59a6a", tpu: "#e0e0e0", aluminium: "#c0c4c8", "aluminium-7075": "#bcc0c4", steel: "#8a8d91",
  stainless: "#b4b7ba", brass: "#c9a24a", copper: "#b87333", titanium: "#9a9da3", wood: "#b98a55", glass: "#cfe7ee", fr4: "#2f6b3a",
};

/** A colour given as "#rrggbb", "#rgb" or a name in NAMED: its "#rrggbb"; undefined when it isn't one. */
export function parseColour(s: string): string | undefined {
  const t = s.trim().toLowerCase();
  if (NAMED[t]) return NAMED[t];
  const m = /^#?([0-9a-f]{6})$/.exec(t) ?? /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(t);
  if (!m) return undefined;
  return `#${m.length === 2 ? m[1] : `${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`}`;
}

export const colourNames = (): string[] => Object.keys(NAMED);

/** A part's colour: its own, else its material's usual one. */
export function colourOf(t: { colour?: string | undefined; material?: string | undefined }): string | undefined {
  if (t.colour) return parseColour(t.colour);
  return t.material ? MATERIAL_COLOURS[t.material] : undefined;
}

/**
 * A body's colours, resolved (Niulang D0227): named refs that have a colour of their own or their feature's,
 * strongest first (a face's own, then later features before earlier ones, so a face two features name takes the
 * later one's), and the body's, the part's and the material's colours under them. All "#rrggbb".
 */
export interface BodyColours {
  refs: [ref: string, hex: string, from: "face" | "feature"][];
  body?: string;
  /** The part's colour as set (its parameter table's `colour`). */
  part?: string;
  /** The part's material's usual colour: under a STEP's own face colours. */
  material?: string;
}

export interface ColourInputs {
  /** The body tree: its feature order, its colour and its faces' own colours. */
  tree: { features: readonly string[]; colour?: string | undefined; faceColours?: Readonly<Record<string, string>> | undefined };
  /** The body's features by id (a pattern needs `features`, its seeds). */
  features: ReadonlyMap<string, { id: string; feature: string; colour?: string | undefined; features?: readonly string[] }>;
  /** The body's refs, each with the feature that made it (its `feature:` link). */
  refs: readonly { id: string; feature?: string | undefined; lost?: boolean | undefined }[];
  /** The part's parameter table (`colour`, `material`). */
  table?: { colour?: string | undefined; material?: string | undefined };
}

/** The feature a ref's `about` links (`feature:<id>`), as builds write it. */
export function featureOfRef(r: { about?: readonly Record<string, unknown>[] | undefined }): string | undefined {
  for (const a of r.about ?? []) if (typeof a.subject === "string" && a.subject.startsWith("feature:")) return a.subject.slice(8);
  return undefined;
}

/**
 * A pattern copy's seed ref: copies are named `ref-<pattern>-<n>-<the original ref without "ref-">` (the engine's
 * pattern step, D0146). Undefined when `ref` isn't a copy of `pattern`.
 */
export function seedRefOf(ref: string, pattern: string): string | undefined {
  const m = new RegExp(`^ref-${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d+)-(.+)$`).exec(ref);
  return m ? `ref-${m[2]}` : undefined;
}

/** Resolve a body's colours (the order is at the top of this file). Colours not given as a colour are ignored. */
export function bodyColours(x: ColourInputs): BodyColours {
  const pos = new Map(x.tree.features.map((id, i) => [id, i] as const));
  const featureOf = new Map(x.refs.map((r) => [r.id, r.feature] as const));
  const hex = (c: string | undefined) => (c ? parseColour(c) : undefined);
  // A feature's colour for one of its refs: its own, else (a pattern's copy) its seed's, followed back.
  const ofFeature = (fid: string | undefined, ref: string, depth = 0): string | undefined => {
    const f = fid ? x.features.get(fid) : undefined;
    if (!f || depth > 8) return undefined;
    const own = hex(f.colour);
    if (own) return own;
    if (f.feature !== "pattern") return undefined;
    const seed = seedRefOf(ref, f.id);
    if (!seed) return undefined;
    const sf = featureOf.get(seed) ?? f.features?.find((s) => seed.startsWith(`ref-${s}-`));
    return ofFeature(sf, seed, depth + 1);
  };
  const face: [string, string, "face", number][] = [];
  const feat: [string, string, "feature", number][] = [];
  for (const r of x.refs) {
    if (r.lost) continue;
    const at = pos.get(r.feature ?? "") ?? -1;
    const own = hex(x.tree.faceColours?.[r.id]);
    if (own) { face.push([r.id, own, "face", at]); continue; }
    const c = ofFeature(r.feature, r.id);
    if (c) feat.push([r.id, c, "feature", at]);
  }
  const later = (a: { 3: number; 0: string }, b: { 3: number; 0: string }) => b[3] - a[3] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const body = hex(x.tree.colour), part = hex(x.table?.colour), material = x.table?.material ? MATERIAL_COLOURS[x.table.material] : undefined;
  return {
    refs: [...face.sort(later), ...feat.sort(later)].map(([r, h, f]) => [r, h, f]),
    ...(body ? { body } : {}), ...(part ? { part } : {}), ...(material ? { material } : {}),
  };
}

/**
 * One face's colour: the first of `c.refs` that names it, else the body's, else the part's, else `own` (a STEP's own
 * colour of that face), else the material's; undefined: the default.
 */
export function colourOfFace(refsOnFace: ReadonlySet<string> | readonly string[], c: BodyColours, own?: string): string | undefined {
  const on = refsOnFace instanceof Set ? refsOnFace : new Set(refsOnFace as readonly string[]);
  for (const [ref, hex] of c.refs) if (on.has(ref)) return hex;
  return c.body ?? c.part ?? own ?? c.material;
}

/** Whether any colour is set in Niulang (a face's, feature's, body's or the part's; not only the material's). */
export const hasOwnColours = (c: BodyColours | undefined): boolean => !!c && (c.refs.length > 0 || !!c.body || !!c.part);

/** A worker mesh (engine.ts `Mesh`): positions, indices and each B-rep face's triangles, in the order the engine explores faces. */
export interface FaceMesh { position: ArrayLike<number>; index: ArrayLike<number>; faces: readonly { first: number; last: number }[] }

/**
 * Which refs name each face of a mesh, by fingerprint (the same matching as re-reading a STEP, faces.ts
 * `matchFaces`): per face, the ids of the refs on it.
 */
export function refsOnFaces(mesh: FaceMesh, refs: readonly { id: string; faces: readonly FaceFingerprint[]; lost?: boolean | undefined }[]): string[][] {
  const m: StepMesh = { attributes: { position: { array: mesh.position } }, index: { array: mesh.index }, brep_faces: [...mesh.faces] };
  const fits = fitFaces([m]);
  const out: string[][] = fits.map(() => []);
  for (const r of refs) {
    if (r.lost || !r.faces.length) continue;
    for (const f of matchFaces(r.faces, fits) ?? []) out[f.index]!.push(r.id);
  }
  return out;
}

/** Each face's colour of a mesh (undefined: none set), in the engine's face order: for STEP (`StepPart.faces`) and 3MF. */
export function faceColoursOf(mesh: FaceMesh, refs: Parameters<typeof refsOnFaces>[1], c: BodyColours): (string | undefined)[] {
  return refsOnFaces(mesh, refs).map((on) => colourOfFace(on, c));
}

export const hexToRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as unknown as Rgb;

// ── STEP ──

/** The ';'-separated entity records of a STEP DATA section (a ';' inside a string doesn't end one). */
function records(data: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (const ch of data) {
    if (ch === "'") q = !q;
    if (ch === ";" && !q) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

/** Apply `f` to the parts of a record outside quoted strings. */
function outsideStrings(s: string, f: (x: string) => string): string {
  return s.split(/('(?:[^']|'')*')/).map((x, i) => (i % 2 ? x : f(x))).join("");
}

/**
 * A STEP string (ISO 10303-21 §6.4.3): ' doubled, a backslash doubled, other characters as \X2\ (4 hex digits
 * each) or \X4\ (8 hex digits) runs closed by \X0\, which OCCT and FreeCAD read back (review b22: was "?").
 */
const q = (s: string) => {
  const hex = (n: number, w: number) => n.toString(16).toUpperCase().padStart(w, "0");
  const enc = s.replace(/\\/g, "\\\\").replace(/'/g, "''").replace(/[^\x20-\x7e]+/gu, (run) => {
    const cps = [...run].map((c) => c.codePointAt(0)!);
    return cps.some((c) => c > 0xffff) ? `\\X4\\${cps.map((c) => hex(c, 8)).join("")}\\X0\\` : `\\X2\\${cps.map((c) => hex(c, 4)).join("")}\\X0\\`;
  });
  return `'${enc}'`;
};
/** A STEP string's text back: '', doubled backslashes, \X2\ / \X4\ runs. */
const unq = (s: string) => s.replace(/''/g, "'").replace(/\\X([24])\\([0-9A-Fa-f]*)\\X0\\/g, (_, w: string, h: string) => {
  const n = w === "2" ? 4 : 8;
  let out = "";
  for (let i = 0; i + n <= h.length; i += n) out += String.fromCodePoint(parseInt(h.slice(i, i + n), 16));
  return out;
}).replace(/\\\\/g, "\\");
const real = (n: number) => { const s = Number(n.toFixed(6)).toString(); return s.includes(".") ? s : `${s}.`; };

export interface StepPart {
  /** The product's name (what a CAD reader lists). */
  name: string;
  /** OCCT's STEP text for this part, already where it's placed. */
  step: string;
  /** "#rrggbb"; none: the part is left uncoloured. */
  colour?: string | undefined;
  /**
   * Each face's colour (Niulang D0227), in the order the engine explores the shape's faces (its mesh's `faces`): a
   * STYLED_ITEM on each ADVANCED_FACE whose colour differs from `colour`. OCCT's writer lists a shell's faces in that
   * order (TopoDSToStep_Builder walks the shell with TopExp_Explorer; FITTED and checked by the round-trip test); when
   * the file's face count differs, the faces are left unstyled and the part keeps its one colour.
   */
  faces?: readonly (string | undefined)[] | undefined;
}

/** What `mergeColouredSteps` styled, per part (by name): faces styled one by one, or why not. */
export interface StepFaceStyling { name: string; faces: number; skipped?: string }

/**
 * One STEP file of several parts: each part's records renumbered after the last, its PRODUCT and shape representation
 * named, its solids styled with its colour. Parts keep their own products (as FreeCAD and KiCad write loose parts);
 * the same colour shares one style chain.
 */
export function mergeColouredSteps(parts: readonly StepPart[], title = "Niulang", report?: StepFaceStyling[]): string {
  const lines: string[] = [];
  let offset = 0;
  const styled: { item: string; ctx: string; hex: string }[] = [];
  for (const part of parts) {
    const data = /DATA;([\s\S]*?)ENDSEC;/.exec(part.step)?.[1];
    if (!data) throw new Error(`${part.name}: not a STEP file (no DATA section)`);
    const recs = records(data);
    let max = 0;
    const solids: string[] = [];
    // Faces in the engine's order (D0227): each solid's shells (outer, then voids), each shell's faces as listed.
    const shells = new Map<string, string[]>();
    const solidShells: string[][] = [];
    const shellOrder: string[] = [];
    let ctx: string | undefined;
    for (const r of recs) {
      const m = /^#(\d+)\s*=\s*([\s\S]*)$/.exec(r);
      if (!m) continue;
      const id = Number(m[1]);
      max = Math.max(max, id);
      let body = m[2]!.replace(/\s*\n\s*/g, " ");
      body = outsideStrings(body, (x) => x.replace(/#(\d+)/g, (_, n) => `#${Number(n) + offset}`));
      if (/^PRODUCT\(/.test(body)) body = body.replace(/^PRODUCT\('(?:[^']|'')*',\s*'(?:[^']|'')*'/, () => `PRODUCT(${q(part.name)},${q(part.name)}`); // a function: no $ patterns in names
      const rep = /^(ADVANCED_BREP_SHAPE_REPRESENTATION|MANIFOLD_SURFACE_SHAPE_REPRESENTATION|SHAPE_REPRESENTATION)\('(?:[^']|'')*',\(([^)]*)\),(#\d+)\)$/.exec(body);
      if (rep) {
        body = `${rep[1]}(${q(part.name)},(${rep[2]}),${rep[3]})`;
        ctx = rep[3];
      }
      const solid = /^MANIFOLD_SOLID_BREP\(/.exec(body);
      if (solid) solids.push(`#${id + offset}`);
      const sh = /^(?:CLOSED_SHELL|OPEN_SHELL)\('(?:[^']|'')*',\(([^)]*)\)\)$/.exec(body);
      if (sh) { shells.set(`#${id + offset}`, sh[1]!.split(",").map((x) => x.trim())); shellOrder.push(`#${id + offset}`); }
      const ms = /^MANIFOLD_SOLID_BREP\('(?:[^']|'')*',(#\d+)\)$/.exec(body);
      if (ms) solidShells.push([ms[1]!]);
      const bv = /^BREP_WITH_VOIDS\('(?:[^']|'')*',(#\d+),\(([^)]*)\)\)$/.exec(body);
      if (bv) solidShells.push([bv[1]!, ...bv[2]!.split(",").map((x) => x.trim())]);
      lines.push(`#${id + offset}=${body};`);
    }
    offset += max;
    if (part.colour && ctx) for (const item of solids) styled.push({ item, ctx, hex: part.colour });
    if (part.faces?.some((c) => c && c !== part.colour)) {
      const order = (solidShells.length ? solidShells.flat() : shellOrder).flatMap((s) => shells.get(s) ?? []);
      if (!ctx) report?.push({ name: part.name, faces: 0, skipped: "no shape representation" });
      else if (order.length !== part.faces.length) report?.push({ name: part.name, faces: 0, skipped: `${order.length} faces in the file, ${part.faces.length} coloured` });
      else {
        let n = 0;
        order.forEach((face, i) => { const hex = part.faces![i]; if (hex && hex !== part.colour) { styled.push({ item: face, ctx: ctx!, hex }); n++; } });
        report?.push({ name: part.name, faces: n });
      }
    }
  }
  // Colours: one style chain per distinct colour, one STYLED_ITEM per solid, one presentation representation per context.
  const next = () => ++offset;
  const add = (e: string) => { const n = next(); lines.push(`#${n}=${e};`); return `#${n}`; };
  const chain = new Map<string, string>();
  const chainOf = (hex: string) => {
    let c = chain.get(hex);
    if (!c) {
      const rgb = add(`COLOUR_RGB('',${hexToRgb(hex).map(real).join(",")})`);
      const fill = add(`FILL_AREA_STYLE('',(${add(`FILL_AREA_STYLE_COLOUR('',${rgb})`)}))`);
      const side = add(`SURFACE_SIDE_STYLE('',(${add(`SURFACE_STYLE_FILL_AREA(${fill})`)}))`);
      c = add(`PRESENTATION_STYLE_ASSIGNMENT((${add(`SURFACE_STYLE_USAGE(.BOTH.,${side})`)}))`);
      chain.set(hex, c);
    }
    return c;
  };
  // Each part's styled items, gathered per geometric context.
  const byCtx = new Map<string, string[]>();
  for (const { item, ctx, hex } of styled) {
    const si = add(`STYLED_ITEM('color',(${chainOf(hex)}),${item})`);
    byCtx.set(ctx, [...(byCtx.get(ctx) ?? []), si]);
  }
  for (const [ctx, items] of byCtx) add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${items.join(",")}),${ctx})`);
  return [
    "ISO-10303-21;",
    "HEADER;",
    `FILE_DESCRIPTION((${q(title)}),'2;1');`,
    `FILE_NAME(${q(`${title}.step`)},'1970-01-01T00:00:00',(''),(''),'Niulang (D0212)','','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    "ENDSEC;",
    "DATA;",
    ...lines,
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
}

/** Read the colours back out of a STEP's text (for tests and checks): per solid's product name, "#rrggbb" of its style. */
export function readStepColours(text: string): { name: string; colour: string }[] {
  const data = /DATA;([\s\S]*?)ENDSEC;/.exec(text)?.[1] ?? "";
  const ent = new Map<string, string>();
  for (const r of records(data)) {
    const m = /^#(\d+)\s*=\s*([\s\S]*)$/.exec(r);
    if (m) ent.set(`#${m[1]}`, m[2]!.replace(/\s*\n\s*/g, " "));
  }
  const solidRep = new Map<string, string>();
  for (const [, b] of ent) {
    const m = /^ADVANCED_BREP_SHAPE_REPRESENTATION\('((?:[^']|'')*)',\(([^)]*)\)/.exec(b);
    if (m) for (const id of m[2]!.split(",")) solidRep.set(id.trim(), unq(m[1]!));
  }
  const out: { name: string; colour: string }[] = [];
  const hex = (v: string) => `#${v.split(",").map((x) => Math.round(Number(x) * 255).toString(16).padStart(2, "0")).join("")}`;
  for (const [, b] of ent) {
    const m = /^STYLED_ITEM\('[^']*',\((#\d+)\),(#\d+)\)$/.exec(b);
    if (!m) continue;
    let cur: string | undefined = m[1];
    let rgb: string | undefined;
    for (let i = 0; i < 8 && cur; i++) {
      const e = ent.get(cur);
      if (!e) break;
      const c = /^COLOUR_RGB\('[^']*',([^)]*)\)/.exec(e);
      if (c) { rgb = c[1]; break; }
      cur = /#\d+/.exec(e)?.[0]; // each link of the style chain holds exactly one reference
    }
    if (rgb) out.push({ name: solidRep.get(m[2]!) ?? "", colour: hex(rgb) });
  }
  return out;
}
