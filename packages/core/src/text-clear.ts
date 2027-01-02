/**
 * Where a schematic's texts really are, what covers them, and a power symbol's net name kept clear (D0584).
 * The readability check (D0512) uses the same boxes, so it finds nothing that the placing takes for clear.
 *
 * KiCad's own collision avoidance (autoplace_fields.cpp, AUTOPLACE_MANUAL) looks at parts only; that the net name
 * steps clear of wires and texts as well, by itself, is Zhinü's own.
 *
 * Portable (D0019).
 */
import { autoplaceFields, FIELD_SIDES } from "./autoplace.ts";
import { type Box, libSymbolBox, overlaps } from "./bounds.ts";
import { symbolTransform } from "./geometry.ts";
import type { Point, SheetDoc, SymbolInstance } from "./model.ts";
import { isPowerFlag } from "./power-nets.ts";
import { shownText } from "./shown-texts.ts";
import { BoxGrid } from "./spatial.ts";

export const shrink = (b: Box, d: number): Box => ({ min: { x: b.min.x + d, y: b.min.y + d }, max: { x: b.max.x - d, y: b.max.y - d } });

/** A part's text as it shows on the sheet: its anchor, justification and angle, turned with the part (render's fieldPrim). */
export function fieldBox(s: Pick<SymbolInstance, "rotation" | "mirror">, fs: SymbolInstance["fieldStyles"][string], text: string): Box {
  const { size, angle, h, v } = fs.style;
  const w = text.length * size * 0.8;
  const x0 = h === "left" ? 0 : h === "right" ? -w : -w / 2, y0 = v === "top" ? 0 : v === "bottom" ? -size : -size / 2;
  const t = symbolTransform(s.rotation, s.mirror);
  const vertical = Math.round(angle) % 180 !== 0;
  const [a, b] = [{ x: x0, y: y0 }, { x: x0 + w, y: y0 + size }]
    .map((c) => (vertical ? { x: c.y, y: -c.x } : c))
    .map((c) => ({ x: fs.at.x + t.x1 * c.x - t.y1 * c.y, y: fs.at.y + t.x2 * c.x - t.y2 * c.y })) as [Point, Point];
  return { min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) } };
}

/** A label's text box: it runs from its anchor in its angle's direction. */
export function labelBox(l: SheetDoc["labels"][number]): Box {
  const w = (l.text.length + 1) * l.size * 0.8, h = l.size;
  const a = ((Math.round(l.angle) % 360) + 360) % 360;
  if (a === 0) return { min: { x: l.at.x, y: l.at.y - h }, max: { x: l.at.x + w, y: l.at.y + h / 4 } };
  if (a === 180) return { min: { x: l.at.x - w, y: l.at.y - h }, max: { x: l.at.x, y: l.at.y + h / 4 } };
  if (a === 90) return { min: { x: l.at.x - h, y: l.at.y - w }, max: { x: l.at.x + h / 4, y: l.at.y } };
  return { min: { x: l.at.x - h, y: l.at.y }, max: { x: l.at.x + h / 4, y: l.at.y + w } };
}

/** Does segment a–b cross the inside of box b (Liang–Barsky)? */
export function segmentCrosses(a: Point, z: Point, b: Box): boolean {
  let t0 = 0, t1 = 1;
  const dx = z.x - a.x, dy = z.y - a.y;
  const clip = (p: number, q: number) => {
    if (p === 0) return q > 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return clip(-dx, a.x - b.min.x) && clip(dx, b.max.x - a.x) && clip(-dy, a.y - b.min.y) && clip(dy, b.max.y - a.y) && t1 - t0 > 1e-9;
}

type Seg = { a: Point; b: Point };
/** What something on the sheet covers: `box` holds all of it. */
type Shape = { box: Box; covers: (text: Box) => boolean };

const around = (bs: readonly Box[]): Box => ({
  min: { x: Math.min(...bs.map((b) => b.min.x)), y: Math.min(...bs.map((b) => b.min.y)) },
  max: { x: Math.max(...bs.map((b) => b.max.x)), y: Math.max(...bs.map((b) => b.max.y)) },
});
/** A line that only touches a name is in its way too: stricter than the check, which finds one that runs through it. */
const lineShape = (w: Seg): Shape => ({ box: around([{ min: w.a, max: w.a }, { min: w.b, max: w.b }]), covers: (t) => segmentCrosses(w.a, w.b, shrink(t, -0.1)) });
const boxShape = (b: Box, by: number): Shape => ({ box: b, covers: (t) => overlaps(shrink(b, by), shrink(t, 0.15)) });
const textBoxes = (s: SymbolInstance, styles = s.fieldStyles): Box[] => Object.entries(styles).flatMap(([n, f]) => (!f.style.hidden && s.fields[n] ? [fieldBox(s, f, shownText(n, s.fields[n]!))] : []));
/** A part covers a text with its drawing and with its own visible texts. */
function symbolShape(doc: SheetDoc, s: SymbolInstance): Shape {
  const lib = doc.libSymbols[s.libId];
  if (!lib || isPowerFlag(lib)) return { box: { min: s.at, max: s.at }, covers: () => false };
  const parts = [boxShape(libSymbolBox(lib, s.at, s.rotation, s.mirror, s.unit), 0.4), ...textBoxes(s).map((b) => boxShape(b, 0.15))];
  return { box: around(parts.map((c) => c.box)), covers: (t) => parts.some((c) => c.covers(t)) };
}

/** Something on a sheet that can cover a text, with the object it comes from (to tell old from new); its shape is made when asked. */
interface Thing { of: object; uuid: string | undefined; shape(): Shape }
function things(doc: SheetDoc): Thing[] {
  const thing = (of: { uuid?: string | undefined }, make: () => Shape): Thing => {
    let made: Shape | undefined;
    return { of, uuid: of.uuid, shape: () => (made ??= make()) };
  };
  return [
    ...doc.symbols.map((s) => thing(s, () => symbolShape(doc, s))),
    ...[...doc.wires, ...doc.buses].map((w) => thing(w, () => lineShape(w))),
    ...doc.labels.map((l) => thing(l, () => boxShape(labelBox(l), 0.15))),
    ...doc.sheets.map((s) => thing(s, () => boxShape({ min: s.at, max: { x: s.at.x + s.size.x, y: s.at.y + s.size.y } }, 0))),
  ];
}

const sameStyles = (a: SymbolInstance["fieldStyles"], b: SymbolInstance["fieldStyles"]) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** So many new things are looked through one by one; more, and the sheet is indexed first. */
const FEW = 30;

/**
 * The power symbols whose net name has to step aside after a change, with its new place: those placed, moved, turned or
 * put back automatically (`again`), and those that something new or moved now covers. The default place (above a supply,
 * below a ground) is tried first, then right, left and the other end, never the wire's side; when all are covered it
 * stays at the default. What covered a name before the change as well isn't news, and a name placed by hand always stays.
 * One that stands clear isn't touched, so a name that stepped aside keeps its side until it is turned or placed again (O).
 * `index`: the symbol's place in `doc.symbols`.
 */
export function powerNamesToMove(before: SheetDoc | undefined, doc: SheetDoc, again: ReadonlySet<string> = new Set()): { index: number; fieldStyles: SymbolInstance["fieldStyles"] }[] {
  const names = doc.symbols.flatMap((s, index) => {
    const lib = doc.libSymbols[s.libId];
    return s.fieldsAutoplaced && lib && lib.power !== "none" && Object.entries(s.fieldStyles).some(([n, f]) => !f.style.hidden && s.fields[n]) ? [{ s, lib, index }] : [];
  });
  if (!names.length) return [];
  const all = things(doc), old = new Map((before ? things(before) : []).map((c) => [c.of, c]));
  const fresh = new Set(all.filter((c) => !old.has(c.of)));
  const was = new Map((before?.symbols ?? []).map((s) => [s.uuid, s]));
  let byId: Map<string, Thing> | undefined, grid: BoxGrid<Thing> | undefined;
  const oldOf = (c: Thing) => old.get(c.of) ?? (c.uuid ? (byId ??= new Map([...old.values()].flatMap((o) => (o.uuid ? [[o.uuid, o] as const] : [])))).get(c.uuid) : undefined);
  const near = (b: Box): Thing[] => {
    if (!grid) {
      grid = new BoxGrid<Thing>(10);
      for (const c of all) grid.add(c.shape().box, c);
    }
    return grid.query(b);
  };
  /** Names that stepped aside in this change, where they are now. */
  const stepped = new BoxGrid<Thing>(10), left = new Set<string>();
  const out: { index: number; fieldStyles: SymbolInstance["fieldStyles"] }[] = [];
  for (const { s, lib, index } of names) {
    const o = was.get(s.uuid);
    const turned = !o || again.has(s.uuid) || o.rotation !== s.rotation || o.mirror !== s.mirror;
    const redo = turned || o.at.x !== s.at.x || o.at.y !== s.at.y || !sameStyles(o.fieldStyles, s.fieldStyles);
    const before = turned ? [] : textBoxes(o);
    const news = (c: Thing) => !before.some((b) => oldOf(c)?.shape().covers(b));
    const covered = (boxes: readonly Box[], only?: (c: Thing) => boolean) => boxes.some((b) => {
      const hit = (c: Thing) => c.uuid !== s.uuid && c.shape().covers(b) && (!only || only(c));
      const list = only && !redo && fresh.size <= FEW ? [...fresh] : near(b).filter((c) => !only || redo || fresh.has(c));
      return list.some((c) => !(c.uuid && left.has(c.uuid)) && hit(c)) || stepped.query(b).some(hit);
    });
    if (!covered(textBoxes(s), news)) continue;
    const tries: SymbolInstance["fieldStyles"][] = [undefined, ...FIELD_SIDES].flatMap((side) => { const fs = autoplaceFields(lib, s, side); return fs ? [fs] : []; });
    const next = tries.find((fs) => !covered(textBoxes(s, fs))) ?? tries[0]!;
    if (sameStyles(next, s.fieldStyles)) continue;
    out.push({ index, fieldStyles: next });
    const shape = symbolShape(doc, { ...s, fieldStyles: next });
    left.add(s.uuid);
    stepped.add(shape.box, { of: s, uuid: s.uuid, shape: () => shape });
  }
  return out;
}
