/**
 * Layout rules (D0093) into a KiCad project: net classes and their net
 * patterns in `<name>.kicad_pro`, custom rules in `<name>.kicad_dru`.
 * Whatever the person had there stays: only Zhinü's own entries (net classes
 * named "Zhinu-…", the marked block of the rules file) are replaced.
 *
 * KiCad behaviour this relies on, read from KiCad 9.0.8 (D0023), not copied:
 * - common/project/net_settings.cpp, NET_SETTINGS::NET_SETTINGS: the
 *   `net_settings` object (schema version 4) has `classes` (name, priority,
 *   and only the values the class sets: clearance, track_width,
 *   diff_pair_width, diff_pair_gap, … in mm), `netclass_patterns`
 *   ({pattern, netclass}) and `netclass_assignments`. The class named
 *   "Default" is the default class.
 * - NET_SETTINGS::makeEffectiveNetclass: a net matching several classes gets
 *   each value from the matching class with the lowest priority number that
 *   sets it, then Default.
 * - common/eda_pattern_match.cpp, EDA_COMBINED_MATCHER (CTX_NETCLASS): a
 *   pattern matches as an anchored regex OR an anchored wildcard, so a net
 *   name with regex characters ("USB_D+") would also match other names. We
 *   write "^<escaped name>$": exact as a regex, and the wildcard reading of
 *   that text matches nothing else.
 * - pcbnew/drc/drc_engine.cpp, DRC_ENGINE::loadImplicitRules: a class's
 *   track_width (and diff_pair_width) is only the *preferred* width (opt);
 *   the DRC minimum is the board's. So the minimum width for a current goes
 *   into the rules file as `(constraint track_width (min …))`. A class's
 *   clearance is a real minimum.
 * - pcbnew/drc/drc_rule_parser.cpp, DRC_RULES_PARSER::Parse /
 *   parseDRC_RULE / parseConstraint: `(version 1)` first, then
 *   `(rule "name" (condition "expr") (layer outer|inner) (constraint type
 *   (min v) (opt v) (max v)))`, values with units ("0.8mm"); common/
 *   drc_rules.keywords. The DSN lexer skips `#` comment lines. A file that
 *   doesn't parse makes DRC run with the implicit rules only (DRC_ENGINE::
 *   InitEngine) and kicad-cli doesn't fail, so tests/kicad-oracle checks
 *   that every kind of rule fires.
 * - pcbnew/pcbexpr_functions.cpp: hasNetclass('x'), inDiffPair('x'),
 *   A.NetName.
 *
 * Portable (D0019): text in, text out.
 */
import { deriveLayoutRules, type LayoutRule, type LayoutRuleSet, type Project } from "@zhinu/core";

const OURS = /^Zhinu-/;
export const DRU_BEGIN = "# --- Zhinü layout rules (from the design's knowledge; replaced on every export) ---";
export const DRU_END = "# --- end of Zhinü layout rules ---";

/** KiCad 9's Default net class, as pcbnew writes a new project (board_design_settings.h defaults). */
const DEFAULT_CLASS = {
  name: "Default", priority: 2147483647, clearance: 0.2, track_width: 0.2, via_diameter: 0.6, via_drill: 0.3, microvia_diameter: 0.3, microvia_drill: 0.1,
  diff_pair_width: 0.2, diff_pair_gap: 0.25, diff_pair_via_gap: 0.25, wire_width: 6, bus_width: 12, line_style: 0,
  pcb_color: "rgba(0, 0, 0, 0.000)", schematic_color: "rgba(0, 0, 0, 0.000)",
};

/** An exact-match net class pattern for a net name (see the header). */
export function exactNetPattern(net: string): string {
  return `^${net.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

type ProJson = Record<string, unknown> & { net_settings?: Record<string, unknown> };

/** The project file with Zhinü's net classes put in (existing text or a new project). */
export function kicadProWithRules(existing: string | undefined, set: LayoutRuleSet, filename: string): string {
  let pro: ProJson;
  try {
    pro = existing ? (JSON.parse(existing) as ProJson) : {};
  } catch {
    pro = {};
  }
  pro.meta ??= { filename, version: 1 };
  const ns = (pro.net_settings ?? {}) as { classes?: Record<string, unknown>[]; netclass_patterns?: { pattern: string; netclass: string }[] | null; meta?: { version: number } } & Record<string, unknown>;
  const classes = (Array.isArray(ns.classes) ? ns.classes : []).filter((c) => !OURS.test(String(c.name)));
  if (!classes.some((c) => c.name === "Default")) classes.unshift({ ...DEFAULT_CLASS, track_width: set.settings.minTrack, clearance: set.settings.minClearance });
  const patterns = (Array.isArray(ns.netclass_patterns) ? ns.netclass_patterns : []).filter((p) => !OURS.test(p.netclass));
  const ours = netClasses(set);
  ours.forEach((c, i) => {
    classes.push({ name: c.name, priority: i, ...c.values });
    for (const net of c.nets) patterns.push({ pattern: exactNetPattern(net), netclass: c.name });
  });
  pro.net_settings = { ...ns, meta: { version: Math.max(4, ns.meta?.version ?? 0) }, classes, netclass_patterns: patterns };
  return `${JSON.stringify(pro, null, 2)}\n`;
}

/** The net classes the rules need: each active rule with a class (rules sharing a name merge). */
export function netClasses(set: LayoutRuleSet): { name: string; nets: string[]; values: Record<string, number>; rules: LayoutRule[] }[] {
  const out = new Map<string, { name: string; nets: string[]; values: Record<string, number>; rules: LayoutRule[] }>();
  for (const r of set.rules) {
    if (!r.active || !r.netclass) continue;
    const c = out.get(r.netclass) ?? { name: r.netclass, nets: [], values: {}, rules: [] };
    for (const n of r.nets) if (!c.nets.includes(n)) c.nets.push(n);
    const v = r.values;
    if (v.trackWidth !== undefined) c.values.track_width = r4(v.trackWidth);
    if (v.clearance !== undefined) c.values.clearance = r4(v.clearance);
    if (v.pairWidth !== undefined) (c.values.diff_pair_width = r4(v.pairWidth)), (c.values.track_width = r4(v.pairWidth));
    if (v.pairGap !== undefined) c.values.diff_pair_gap = r4(v.pairGap);
    c.rules.push(r);
    out.set(r.netclass, c);
  }
  return [...out.values()];
}

/** A quoted DRU string: rule names and conditions use double quotes; net names go in single quotes inside conditions. */
const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const lit = (s: string) => `'${s}'`;
/** Net names that can't go into a rule condition as written (KiCad's expression strings have no escapes we rely on). */
const unquotable = (s: string) => /['"\\]/.test(s);
const mmv = (v: number) => `${r4(v)}mm`;

/** The DRU rules (as text) for a rule set: what net classes can't say. */
export function druRules(set: LayoutRuleSet): string[] {
  const out: string[] = [];
  const name = (r: LayoutRule, what: string) => q(`Zhinu: ${what} (${r.id})`);
  for (const r of set.rules) {
    if (!r.active) continue;
    const v = r.values;
    if (r.nets.some(unquotable) && (r.kind === "spacing" || r.kind === "length")) {
      out.push(`# skipped ${r.id}: a net name has a quote or backslash, which a rule condition can't hold; set it by hand`);
      continue;
    }
    if (r.kind === "current" && r.netclass && v.trackWidth !== undefined) {
      const cond = `A.hasNetclass(${lit(r.netclass)})`;
      if (set.settings.layers > 2 && v.innerTrackWidth !== undefined) {
        out.push(`(rule ${name(r, `${r.summary}, outer`)}\n  (layer outer)\n  (condition ${q(cond)})\n  (constraint track_width (min ${mmv(v.trackWidth)}) (opt ${mmv(v.trackWidth)})))`);
        out.push(`(rule ${name(r, `${r.summary}, inner`)}\n  (layer inner)\n  (condition ${q(cond)})\n  (constraint track_width (min ${mmv(v.innerTrackWidth)}) (opt ${mmv(v.innerTrackWidth)})))`);
      } else out.push(`(rule ${name(r, r.summary)}\n  (condition ${q(cond)})\n  (constraint track_width (min ${mmv(v.trackWidth)}) (opt ${mmv(v.trackWidth)})))`);
    } else if (r.kind === "spacing" && v.clearance !== undefined) {
      const [a, b] = r.nets as [string, string];
      out.push(`(rule ${name(r, r.summary)}\n  (condition ${q(`(A.NetName == ${lit(a)} && B.NetName == ${lit(b)}) || (A.NetName == ${lit(b)} && B.NetName == ${lit(a)})`)})\n  (constraint clearance (min ${mmv(v.clearance)})))`);
    } else if (r.kind === "length" && v.maxLength !== undefined) {
      out.push(`(rule ${name(r, r.summary)}\n  (condition ${q(`A.NetName == ${lit(r.nets[0]!)}`)})\n  (constraint length (max ${mmv(v.maxLength)})))`);
    } else if (r.kind === "pair" && r.netclass && (v.pairWidth !== undefined || v.pairGap !== undefined)) {
      // ±10 % (FITTED tolerance, D0093) around the solved geometry.
      const parts = [
        v.pairWidth !== undefined ? `  (constraint track_width (min ${mmv(v.pairWidth * 0.9)}) (opt ${mmv(v.pairWidth)}) (max ${mmv(v.pairWidth * 1.1)}))` : undefined,
        v.pairGap !== undefined ? `  (constraint diff_pair_gap (min ${mmv(v.pairGap * 0.9)}) (opt ${mmv(v.pairGap)}) (max ${mmv(v.pairGap * 1.1)}))` : undefined,
      ].filter(Boolean);
      out.push(`(rule ${name(r, r.summary)}\n  (condition ${q(`A.hasNetclass(${lit(r.netclass)}) && A.inDiffPair('*')`)})\n${parts.join("\n")})`);
    } else if (r.kind === "impedance" && r.netclass && v.trackWidth !== undefined) {
      out.push(`(rule ${name(r, r.summary)}\n  (condition ${q(`A.hasNetclass(${lit(r.netclass)})`)})\n  (constraint track_width (min ${mmv(v.trackWidth * 0.9)}) (opt ${mmv(v.trackWidth)}) (max ${mmv(v.trackWidth * 1.1)})))`);
    }
  }
  return out;
}

/** The rules file with Zhinü's block put in (existing text kept outside the block); undefined when there's nothing to write and no file. */
export function kicadDruWithRules(existing: string | undefined, set: LayoutRuleSet): string | undefined {
  const rules = druRules(set);
  let rest = existing ?? "";
  const b = rest.indexOf(DRU_BEGIN), e = rest.indexOf(DRU_END);
  if (b >= 0 && e > b) rest = rest.slice(0, b) + rest.slice(e + DRU_END.length);
  rest = rest.replace(/\n{3,}/g, "\n\n").trim();
  if (!rules.length) return existing === undefined ? undefined : `${rest}\n`;
  if (!/^\s*\(version\s+\d+\)/.test(rest)) rest = `(version 1)${rest ? `\n${rest}` : ""}`;
  return `${rest}\n\n${DRU_BEGIN}\n${rules.join("\n\n")}\n${DRU_END}\n`;
}

/**
 * The KiCad project files with the design's layout rules (D0093): the
 * `.kicad_pro` (always) and the `.kicad_dru` (when there are rules for it or
 * one was there). Every export host (server, CLI, offline page) uses this.
 */
export function layoutRuleFiles(project: Project, existing: { pro?: string; dru?: string } = {}): { pro: string; dru?: string; set: LayoutRuleSet; files: { pro: string; dru: string } } {
  const base = project.rootFile.replace(/\.kicad_sch$/, "");
  const names = { pro: `${base}.kicad_pro`, dru: `${base}.kicad_dru` };
  const set = deriveLayoutRules(project);
  const dru = kicadDruWithRules(existing.dru, set);
  return { pro: kicadProWithRules(existing.pro, set, names.pro), ...(dru !== undefined ? { dru } : {}), set, files: names };
}
