/**
 * Several STEP files as one assembly (Q0593): each file's shape once, placed as often as it is used, each use with its own
 * name (a board's parts, by their reference designators). No CAD engine: a part's entities are copied as they are, with
 * new numbers, and hung under one product the way ISO 10303-44 and -43 say an assembly is written:
 * NEXT_ASSEMBLY_USAGE_OCCURRENCE (this product uses that one) with CONTEXT_DEPENDENT_SHAPE_REPRESENTATION →
 * REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION → ITEM_DEFINED_TRANSFORMATION (from the part's origin to where it sits).
 * So exact faces, colours and names stay what they were. Written from the standard's entity definitions. The same input
 * gives the same bytes: no clock. Given piece by piece, as a board's file can be hundreds of megabytes.
 *
 * Portable (D0019): strings in, strings out.
 */
import type { Mat4 } from "./model3d.ts";

export interface StepPart {
  /** What this use is called (a reference designator). */
  name: string;
  /** Which file: uses with the same key share one copy of it. */
  key: string;
  /** Where it sits: a turn and a move (column-major, mm); no scaling, which STEP hasn't. */
  matrix: Mat4;
}

const str = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "''").replace(/[^\x20-\x7e]/g, "?")}'`;
const real = (n: number) => {
  const s = Math.abs(n) < 1e-9 ? "0" : String(Number(n.toFixed(9)));
  return /e/.test(s) ? `${n.toFixed(9)}` : s.includes(".") ? s : `${s}.`;
};

/** A matrix that only turns and moves? */
export function isRigid(m: Mat4): boolean {
  const c = [[m[0]!, m[1]!, m[2]!], [m[4]!, m[5]!, m[6]!], [m[8]!, m[9]!, m[10]!]] as const;
  const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const det = dot(c[0], [c[1][1]! * c[2][2]! - c[1][2]! * c[2][1]!, c[1][2]! * c[2][0]! - c[1][0]! * c[2][2]!, c[1][0]! * c[2][1]! - c[1][1]! * c[2][0]!]);
  return Math.abs(det - 1) < 1e-6 && [0, 1, 2].every((i) => Math.abs(dot(c[i]!, c[i]!) - 1) < 1e-6) && Math.abs(dot(c[0], c[1])) < 1e-6 && Math.abs(dot(c[0], c[2])) < 1e-6 && Math.abs(dot(c[1], c[2])) < 1e-6;
}

interface Copied {
  /** Its entities, renumbered. */
  text: string;
  /** Every shape at the top of the file (usually one): its product definition and representation. */
  roots: { def: number; rep: number }[];
  /** Its highest number. */
  last: number;
}

/** A STEP file's data with its numbers moved up by `from`, and what stands at its top. */
function copied(step: string, from: number): Copied {
  // Outside text strings and comments: cut at the quotes (a doubled quote inside one only makes an empty piece).
  const pieces = (step.includes("/*") ? step.replace(/'[^']*'|\/\*[\s\S]*?\*\//g, (m) => (m[0] === "'" ? m : " ")) : step).split("'");
  let data = false, high = 0;
  const out: string[] = [], bare: string[] = []; // `bare`: the same without what the strings say
  for (let i = 0; i < pieces.length; i++) {
    if (i % 2) {
      if (data) out.push("'", pieces[i]!, "'"), bare.push("''");
      continue;
    }
    let p = pieces[i]!, kept = "";
    while (p) {
      if (!data) {
        const at = /(^|[;\s])DATA\s*(\([^;]*\))?\s*;/.exec(p);
        if (!at) break;
        p = p.slice(at.index + at[0].length);
        data = true;
      } else {
        const end = /(^|[;\s])ENDSEC\s*;/.exec(p);
        kept += end ? p.slice(0, end.index + end[1]!.length) : p;
        p = end ? p.slice(end.index + end[0].length) : "";
        if (end) data = false;
      }
    }
    if (!kept) continue;
    kept = kept.replace(/#\s*(\d+)/g, (_, n: string) => {
      const k = Number(n) + from;
      if (k > high) high = k;
      return `#${k}`;
    });
    out.push(kept), bare.push(kept);
  }
  if (!high) throw new Error("the STEP file has no data");
  const defs = new Set<number>(), shapeOf = new Map<number, number>(), reps: [number, number][] = [], used = new Set<number>();
  for (const m of bare.join("").matchAll(/#(\d+)\s*=\s*(PRODUCT_DEFINITION(?:_WITH_ASSOCIATED_DOCUMENTS)?|PRODUCT_DEFINITION_SHAPE|SHAPE_DEFINITION_REPRESENTATION|NEXT_ASSEMBLY_USAGE_OCCURRENCE)\s*\(([^;]*)\)\s*;/g)) {
    const id = Number(m[1]), refs = [...m[3]!.matchAll(/#(\d+)/g)].map((r) => Number(r[1]));
    if (m[2] === "PRODUCT_DEFINITION_SHAPE") shapeOf.set(id, refs[0]!);
    else if (m[2] === "SHAPE_DEFINITION_REPRESENTATION") reps.push([refs[0]!, refs[1]!]);
    else if (m[2] === "NEXT_ASSEMBLY_USAGE_OCCURRENCE") used.add(refs[1]!);
    else defs.add(id);
  }
  const roots = reps.flatMap(([shape, rep]) => {
    const def = shapeOf.get(shape);
    return def !== undefined && defs.has(def) && !used.has(def) ? [{ def, rep }] : [];
  });
  if (!roots.length) throw new Error("the STEP file names no product with a shape");
  return { text: out.join("").trim(), roots, last: high };
}

/**
 * The assembly `name`. `read` gives a part's STEP by its key, asked once each; what it throws, or a file that can't be
 * used, leaves those parts out and is told to `left`. `description`: into the header.
 */
export function* stepAssembly(name: string, parts: readonly StepPart[], read: (key: string) => string, opts: { description?: string; left?: (part: StepPart, why: string) => void } = {}): Generator<string, void> {
  let n = 0;
  const lines: string[] = [], add = (entity: string) => (lines.push(`#${++n}=${entity};`), `#${n}`);
  const app = add("APPLICATION_CONTEXT('automotive design')");
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${app})`);
  const product = add(`PRODUCT(${str(name)},${str(name)},'',(${add(`PRODUCT_CONTEXT('',${app},'mechanical')`)}))`);
  add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(${product}))`);
  const def = add(`PRODUCT_DEFINITION('design','',${add(`PRODUCT_DEFINITION_FORMATION('','',${product})`)},${add(`PRODUCT_DEFINITION_CONTEXT('part definition',${app},'design')`)})`);
  const shape = add(`PRODUCT_DEFINITION_SHAPE('','',${def})`);
  const mm = add("(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))"), rad = add("(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))"), sr = add("(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())");
  const unc = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),${mm},'distance_accuracy_value','confusion accuracy')`);
  const ctx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${unc})) GLOBAL_UNIT_ASSIGNED_CONTEXT((${mm},${rad},${sr})) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`);
  const axes = (o: readonly number[], z: readonly number[], x: readonly number[]) => {
    const three = (v: readonly number[]) => `('',(${v.map(real).join(",")}))`;
    return add(`AXIS2_PLACEMENT_3D('',${add(`CARTESIAN_POINT${three(o)}`)},${add(`DIRECTION${three(z)}`)},${add(`DIRECTION${three(x)}`)})`);
  };
  const origin = axes([0, 0, 0], [0, 0, 1], [1, 0, 0]);
  // The assembly's own representation names every place in it, so it is written last, with a number kept for it here.
  const rep = ++n, places: string[] = [];
  const flush = () => lines.length ? `${lines.splice(0).join("\n")}\n` : "";
  // AP214, as KiCad's, Niulang's and Qixi's own files say; a part's shape and colours are the same entities in AP203 and AP242.
  yield [
    "ISO-10303-21;", "HEADER;", `FILE_DESCRIPTION((${str(opts.description ?? "Qixi assembly")}),'2;1');`,
    `FILE_NAME(${str(`${name}.step`)},'1970-01-01T00:00:00',(''),(''),'Qixi','Qixi','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));", "ENDSEC;", "DATA;", "",
  ].join("\n");
  yield flush();
  const byKey = new Map<string, StepPart[]>();
  for (const p of parts) byKey.set(p.key, [...(byKey.get(p.key) ?? []), p]);
  let uses = 0;
  for (const [key, all] of byKey) {
    const fit = all.filter((p) => {
      const rigid = isRigid(p.matrix);
      if (!rigid) opts.left?.(p, "its 3D model is scaled, which a STEP assembly can't be");
      return rigid;
    });
    if (!fit.length) continue;
    let c: Copied;
    try {
      c = copied(read(key), n);
    } catch (e) {
      for (const p of fit) opts.left?.(p, (e as Error).message);
      continue;
    }
    n = c.last;
    yield `${c.text}\n`;
    for (const p of fit) for (const r of c.roots) {
      const m = p.matrix, to = axes([m[12]!, m[13]!, m[14]!], [m[8]!, m[9]!, m[10]!], [m[0]!, m[1]!, m[2]!]);
      places.push(to);
      const nauo = add(`NEXT_ASSEMBLY_USAGE_OCCURRENCE('${++uses}',${str(p.name)},${str(p.name)},${def},#${r.def},$)`);
      const rel = add(`(REPRESENTATION_RELATIONSHIP('','',#${r.rep},#${rep}) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(${add(`ITEM_DEFINED_TRANSFORMATION('','',${origin},${to})`)}) SHAPE_REPRESENTATION_RELATIONSHIP())`);
      add(`CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(${rel},${add(`PRODUCT_DEFINITION_SHAPE('Placement',${str(p.name)},${nauo})`)})`);
    }
    yield flush();
  }
  lines.push(`#${rep}=SHAPE_REPRESENTATION(${str(name)},(${[origin, ...places].join(",")}),${ctx});`);
  add(`SHAPE_DEFINITION_REPRESENTATION(${shape},#${rep})`);
  yield `${flush()}ENDSEC;\nEND-ISO-10303-21;\n`;
}
