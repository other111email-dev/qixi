/**
 * Sketch dimensions bound to the part's parameters (Niulang D0196): a dimensional constraint's value written as an
 * expression ("plate_w", "wall * 3"), kept in the constraint's `expr` beside its number (sketch format v6), as a
 * feature keeps its expressions beside its numbers (D0164). One parameter change then resizes the sketch, and
 * the pads and pockets on it, in one go.
 *
 * FreeCAD 1.1.4 does the same through the sketch's ExpressionEngine: an expression bound to the path
 * `.Constraints.<name>` sets that constraint's value on recompute (checked headless: kb-niulang
 * sketch-params.test.ts binds a sketch's width to a spreadsheet alias in FreeCAD, changes the alias, and compares
 * the padded volume with Niulang's). Reimplemented, not copied. Portable (Zhinü D0019).
 */
import { asKind, evaluate, ExprError, namesIn, parseExpr, type Quantity, type ValueKind } from "./expr.ts";
import { DIMENSIONAL, type ConstraintType, type Sketch } from "./sketch.ts";

/** What a dimension's value is: an angle in degrees, else a length in mm. */
export const dimensionKind = (type: ConstraintType): ValueKind => (type === "angle" ? "angle" : "length");

/** Why a value can't be a dimension of this type, or undefined: radii and diameters must be more than 0. */
function badValue(type: ConstraintType, v: number): string | undefined {
  if (!Number.isFinite(v)) return "it isn't a number";
  if ((type === "radius" || type === "diameter") && !(v > 0)) return `a ${type} must be more than 0 mm, and this is ${+v.toFixed(6)} mm`;
  return undefined;
}

/**
 * A dimension's value from an expression: `{ value, expr }`, or an error in words naming the dimension
 * (`what`). A plain number bound to a length is mm (as FreeCAD's PropertyLength reads one, and D0164).
 */
export function bindValue(type: ConstraintType, src: string, params: ReadonlyMap<string, Quantity>, what: string): { value: number; expr: string } {
  const expr = src.trim();
  if (!DIMENSIONAL.includes(type)) throw new Error(`${what} (${type}) has no value to write as an expression`);
  if (!expr) throw new Error(`${what}: an empty expression; give a number or a parameter's name`);
  try {
    const value = asKind(evaluate(expr, params), dimensionKind(type), what);
    const bad = badValue(type, value);
    if (bad) throw new ExprError(bad);
    return { value, expr };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const hint = !params.size && /isn't a parameter/.test(msg) ? " (the part has no parameters yet: add them with niulang_params, or the = table)" : "";
    throw new Error(`${what} = ${expr}: ${msg}${hint}`);
  }
}

/**
 * A sketch with its bound dimensions worked out against the parameters' values: the numbers set, the
 * constraints whose number moved (`changed`), and the errors in words. A constraint whose expression fails keeps
 * the number it had (as FreeCAD keeps a property's last value and marks the object in error).
 */
export function applySketchExprs(sk: Sketch, values: ReadonlyMap<string, Quantity>): { sketch: Sketch; errors: string[]; changed: string[] } {
  const errors: string[] = [];
  const changed: string[] = [];
  const constraints = sk.constraints.map((c) => {
    if (!c.expr) return c;
    try {
      const b = bindValue(c.type, c.expr, values, c.name ?? c.id);
      if (c.value !== undefined && Math.abs(c.value - b.value) <= 1e-12) return c;
      changed.push(c.id);
      return { ...c, value: b.value };
    } catch (e) {
      errors.push(`${sk.title} (${sk.id}): ${e instanceof Error ? e.message : String(e)}`);
      return c;
    }
  });
  return { sketch: changed.length ? { ...sk, constraints } : sk, errors, changed };
}

/** The parameter names a sketch's bound dimensions use. */
export function sketchExprNames(sk: Pick<Sketch, "constraints">): Set<string> {
  const out = new Set<string>();
  for (const c of sk.constraints) {
    if (!c.expr) continue;
    try { namesIn(parseExpr(c.expr), out); } catch { /* a bad expression is reported where it is worked out */ }
  }
  return out;
}

/** Whether any dimension of the sketch is bound. */
export const hasSketchExprs = (sk: Pick<Sketch, "constraints">) => sk.constraints.some((c) => !!c.expr);

/** A sketch with a parameter renamed in its bound dimensions (a whole-word replace, as params.set renames features'). */
export function renameInSketch(sk: Sketch, renames: [string, string][]): Sketch {
  if (!renames.length || !hasSketchExprs(sk)) return sk;
  const re = (s: string, a: string, b: string) => s.replace(new RegExp(`(?<![A-Za-z0-9_])${a}(?![A-Za-z0-9_])`, "g"), b);
  let changed = false;
  const constraints = sk.constraints.map((c) => {
    if (!c.expr) return c;
    const expr = renames.reduce((s, [a, b]) => re(s, a, b), c.expr);
    if (expr === c.expr) return c;
    changed = true;
    return { ...c, expr };
  });
  // A rename the sketch doesn't use leaves it as it is (the same object), so it isn't written again (review b22).
  return changed ? { ...sk, constraints } : sk;
}

/** "Width = plate_w (40 mm)" for each bound dimension, for answers and the parameters table. */
export function sketchExprWords(sk: Pick<Sketch, "constraints">): string {
  return sk.constraints.filter((c) => c.expr).map((c) => `${c.name ?? c.id} = ${c.expr} (${c.value !== undefined ? +c.value.toFixed(6) : "?"}${c.type === "angle" ? "°" : " mm"})`).join(", ");
}
