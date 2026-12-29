/**
 * A technology's rules (a fab's minimums, D0248) as KiCad project rules, so `kicad-cli pcb drc` on an exported board
 * checks what Zhinü's DRC checked (batch 21 item H, D0408; dry run 2 compared the two):
 *
 * - `.kicad_pro` board.design_settings.rules: the board minimums. Zhinü's DRC (board rules.ts resolveRules) takes
 *   KiCad's defaults and the technology's records as implicit rules, the largest minimum winning, so each value
 *   written is that largest one (JLC's 0.2 mm copper-to-edge stays under KiCad's default 0.5 mm, as in Zhinü).
 * - `.kicad_dru`: the technology's records KiCad has no board minimum for, as custom rules
 *   (pcbnew/drc/drc_rule_parser.cpp parseDRC_RULE / parseConstraint; conditions in pcbnew/pcbexpr_evaluator.cpp,
 *   where a property's "_" stands for a space, pad.cpp's "Hole Shape" / "Oblong"):
 *   - NPTH hole size (`npth` drill) → `hole_size` when `!A.isPlated()` on a pad,
 *   - pad hole to pad hole (`pth` hole-to-hole) → `hole_to_hole` between two plated pads,
 *   - pad to silkscreen (`silk-clearance` on *.Mask) → `silk_clearance` on F.Mask and B.Mask (KiCad 9.0.8
 *     drc_test_provider_solder_mask.cpp testSilkToMaskClearance evaluates it on the mask layer),
 *   - plated slot width (`slot-width` pth) → `hole_size` on a plated pad whose hole is oblong.
 *   Left out, said in `notCarried`: what KiCad can't express (smallest SMD pad, silk line width) and what
 *   Zhinü's DRC doesn't check yet (silk text height, solder mask bridge), so both checks stay alike.
 *
 * Reimplemented from KiCad's source, not copied (D0023). Portable (D0019).
 */
import { KICAD_DEFAULTS, type Technology, type TechRule } from "@zhinu/board";

export const TECH_DRU_BEGIN = "# --- Zhinü technology rules (the board's fab minimums; replaced on every export) ---";
export const TECH_DRU_END = "# --- end of Zhinü technology rules ---";

const mm = (nm: number) => `${+(nm / 1e6).toFixed(6)}mm`;
const r6 = (nm: number) => +(nm / 1e6).toFixed(6);

export interface TechKicadRules {
  /** board.design_settings.rules values (mm). */
  setup: Record<string, number>;
  /** The custom rules block (between the markers), or "" when there are none. */
  dru: string;
  /** Technology rules not carried to KiCad, with why. */
  notCarried: string[];
}

const isCopper = (r: TechRule) => !r.layer || /\.Cu$|^\*\.Cu$/.test(r.layer);
const maxMin = (rules: TechRule[]) => (rules.length ? Math.max(...rules.map((r) => r.min ?? 0)) : undefined);

export function technologyKicadRules(t: Technology): TechKicadRules {
  const R = t.rules;
  const pick = (check: TechRule["check"], f: (r: TechRule) => boolean = () => true) => R.filter((r) => r.check === check && r.min !== undefined && f(r));
  const setup: Record<string, number> = {};
  const put = (key: keyof typeof KICAD_DEFAULTS, tech: number | undefined) => {
    const v = Math.max(KICAD_DEFAULTS[key], tech ?? 0);
    setup[key] = r6(v);
  };
  put("min_clearance", maxMin(pick("spacing", (r) => r.layer?.endsWith(".Cu") ?? false)));
  put("min_track_width", maxMin(pick("width", (r) => r.layer?.endsWith(".Cu") ?? false)));
  put("min_via_annular_width", maxMin(pick("annular")));
  put("min_via_diameter", maxMin(pick("via")));
  put("min_through_hole_diameter", maxMin(pick("drill", (r) => !r.layer && !r.hole)));
  put("min_hole_to_hole", maxMin(pick("hole-to-hole", (r) => !r.layer && !r.hole)));
  put("min_hole_clearance", maxMin(pick("hole-clearance", (r) => !r.layer && !r.hole)));
  put("min_copper_edge_clearance", maxMin(pick("edge", isCopper)));
  put("min_silk_clearance", undefined);

  const rules: string[] = [];
  const rule = (name: string, constraint: string, min: number, extra: string) => rules.push(`(rule "${name}"\n  (constraint ${constraint} (min ${mm(min)}))\n  ${extra})`);
  for (const r of pick("drill", (x) => x.layer === "npth")) rule(`${t.id} ${r.id}`, "hole_size", r.min!, `(condition "A.Type == 'Pad' && !A.isPlated()")`);
  for (const r of pick("hole-to-hole", (x) => x.layer === "pth")) rule(`${t.id} ${r.id}`, "hole_to_hole", r.min!, `(condition "A.Type == 'Pad' && B.Type == 'Pad' && A.isPlated() && B.isPlated()")`);
  for (const r of pick("silk-clearance", (x) => /Mask$/.test(x.layer ?? ""))) for (const layer of ["F.Mask", "B.Mask"]) rule(`${t.id} ${r.id} ${layer}`, "silk_clearance", r.min!, `(layer "${layer}")`);
  for (const r of pick("slot-width", (x) => x.layer !== "npth")) rule(`${t.id} ${r.id}`, "hole_size", r.min!, `(condition "A.Type == 'Pad' && A.isPlated() && A.Hole_Shape == 'Oblong'")`);

  // Rules for one kind of hole or one copper layer (D0414, D0415) and same-net spacing: Zhinü's DRC checks them; not written as KiCad rules yet.
  const restricted = (r: TechRule) => r.check === "same-net-spacing" || !!r.hole || (r.check === "hole-clearance" && !!r.layer);
  const notCarried = R.filter((r) => restricted(r) || ["pad-size", "text-height", "density", "area", "enclosure"].includes(r.check) || (r.check === "width" && !r.layer?.endsWith(".Cu")) || (r.check === "spacing" && !r.layer?.endsWith(".Cu")) || (r.check === "slot-width" && r.layer === "npth"))
    .map((r) => `${r.id} (${r.check}${r.layer ? ` on ${r.layer}` : ""}): ${r.check === "same-net-spacing" ? "KiCad's clearance check skips tracks of one net; Zhinü's DRC checks it" : restricted(r) ? "Zhinü's DRC checks it; not written as a KiCad rule yet" : r.check === "pad-size" || (r.check === "width" && /Silk/.test(r.layer ?? "")) ? "KiCad has no such constraint; Zhinü's DRC checks it" : "not checked by Zhinü's DRC yet, so not by KiCad's either"}`);
  return { setup, dru: rules.length ? [TECH_DRU_BEGIN, ...rules, TECH_DRU_END].join("\n") : "", notCarried };
}

/** A `.kicad_dru` with the technology's block replaced (anything else the file has stays). */
export function druWithTechnology(existing: string | undefined, block: string): string {
  const keep = (existing ?? "").replace(new RegExp(`${esc(TECH_DRU_BEGIN)}[\\s\\S]*?${esc(TECH_DRU_END)}\\n?`), "").trim();
  const body = keep.replace(/^\(version 1\)\s*/, "").trim();
  return ["(version 1)", body, block].filter(Boolean).join("\n") + "\n";
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
