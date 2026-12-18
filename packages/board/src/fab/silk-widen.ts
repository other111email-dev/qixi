/**
 * Silkscreen lines below the technology's minimum, widened for the fab (dry run 2's G48, D0409): KiCad's library
 * footprints draw silk 0.12 mm wide (KLC F5.1), JLC prints 0.15 mm at the least, so a thinner line prints faint or
 * not at all. On fab export each stroked silk drawing (path, arc, circle, outlined polygon) thinner than the
 * technology's silk-width rule is drawn at that width; filled shapes are left. Texts keep their geometry here: the
 * Gerber writer draws their strokes at least `min` wide (`silkMinPen`, D0417), and `texts` counts those whose own
 * pen (their thickness, else KiCad's default from the size) is thinner. The layout itself is not changed (the
 * person's board stays as drawn); the package notes say how many lines and texts were widened.
 *
 * Portable (D0019).
 */
import type { Geom, Layout, Technology } from "../layout/model.ts";
import { textPenWidth } from "../stroke-font.ts";

/** The technology's smallest silk line (a "width" rule on a silk layer), if it has one. */
export function silkMinWidth(t: Technology): number | undefined {
  const silk = new Set(t.layers.filter((l) => l.role === "silk").map((l) => l.id));
  const matches = (pat: string | undefined) => !!pat && [...silk].some((id) => pat === id || (pat.startsWith("*.") && id.endsWith(pat.slice(1))));
  const mins = t.rules.filter((r) => r.check === "width" && matches(r.layer) && r.min !== undefined).map((r) => r.min!);
  return mins.length ? Math.max(...mins) : undefined;
}

export interface SilkWidened {
  db: Layout;
  /** Lines widened, and from which owners (footprint cells by name, "board" for the top cell's own). */
  count: number;
  owners: string[];
  /** The width they were widened to (nm), when the technology has a silk-width rule. */
  min?: number;
  /** Silk texts whose strokes are plotted wider than their own pen, up to `min` (D0417). */
  texts: number;
}

/** A copy of the layout with silk strokes below the minimum widened to it. */
export function widenSilk(db: Layout): SilkWidened {
  const min = silkMinWidth(db.technology);
  if (min === undefined) return { db, count: 0, owners: [], texts: 0 };
  const silk = new Set(db.technology.layers.filter((l) => l.role === "silk").map((l) => l.id));
  let count = 0, texts = 0;
  const owners = new Set<string>();
  const nm = (v: number | undefined) => (v === undefined ? undefined : v / 1e6);
  const thinText = (g: Extract<Geom, { type: "text" }>) => {
    const pen = textPenWidth({ text: g.text, at: g.at, size: g.size / 1e6, ...(g.width !== undefined ? { width: nm(g.width)! } : {}), ...(g.thickness !== undefined ? { thickness: nm(g.thickness)! } : {}), ...(g.bold ? { bold: true } : {}) });
    return Math.round(pen * 1e6) < min;
  };
  const widen = (g: Geom): Geom => {
    if (g.type === "text" || !("width" in g) || !g.width || g.width >= min) return g;
    if (g.type === "circle" && g.filled) return g;
    count++;
    return { ...g, width: min };
  };
  const cells = db.cells.map((c) => {
    let changed = false;
    for (const s of [...c.shapes, ...c.instances.flatMap((i) => i.pcb?.labels ?? [])]) {
      if (silk.has(s.layer) && s.geom.type === "text" && s.geom.text.trim() && thinText(s.geom)) texts++;
    }
    const shapes = c.shapes.map((s) => {
      if (!silk.has(s.layer)) return s;
      const geom = widen(s.geom);
      if (geom === s.geom) return s;
      changed = true;
      owners.add(c.name === db.top ? "board" : c.name);
      return { ...s, geom };
    });
    return changed ? { ...c, shapes } : c;
  });
  return { db: count ? { ...db, cells } : db, count, owners: [...owners].sort(), min, texts };
}
