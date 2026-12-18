/**
 * Design rules for a layout, resolved from where they come from (D0237 §2, D0248, D0266): one `RuleSet`
 * per check run, the same shape for a PCB and an IC cell. Every rule says **where it came from** (the
 * technology file, the KiCad project, a `.kicad_dru` rule, a knowledge fact, a default) and why, so a
 * finding can name its rule and source.
 *
 * Use it from other code (routing, pours, placement):
 *   const rules = resolveRules(db, { kicadPro, kicadDru, knowledge });
 *   const c = constraint(rules, "clearance", { net: "/VCC", layer: "F.Cu", kind: "track" }, { net: "GND", kind: "pad" });
 *   c?.min  // nm; c.rule.source says where it came from
 *
 * Sources and precedence, as KiCad 9.0.8 does it (pcbnew/drc/drc_engine.cpp):
 * 1. **Implicit rules** first (DRC_ENGINE::loadImplicitRules): the board setup minimums
 *    (`.kicad_pro` board.design_settings.rules: min_clearance, min_track_width, min_via_annular_width,
 *    min_via_diameter, min_through_hole_diameter, min_hole_to_hole, min_hole_clearance,
 *    min_copper_edge_clearance, min_silk_clearance), then one clearance rule per net class
 *    (net_settings.classes[].clearance). The technology's own rules (TechRule, D0248) are implicit
 *    too: a fab's or a PDK's limits.
 * 2. **Explicit rules** after, in file order (DRC_ENGINE::loadRules / compileRules): `.kicad_dru` custom
 *    rules, then rules from knowledge facts (layout-rules.ts in core, D0093, passed in as data).
 *    For each constraint the **last matching explicit rule wins** (DRC_ENGINE::EvalRules,
 *    processConstraint / applyConstraint overwrite min and max in order); implicit rules apply only
 *    when no explicit rule matched.
 * 3. **Clearance** between two items with no explicit rule is the **larger** of their net classes'
 *    clearances (EvalRules' fast path: max of m_netclassClearances for A and B), and never below the
 *    board minimum (EvalRules: "board minimum" floor, m_MinClearance).
 * Net classes: a net's class is the lowest-priority-number class that claims it through
 * `netclass_assignments` or `netclass_patterns` (common/project/net_settings.cpp, makeEffectiveNetclass),
 * else "Default". Patterns are KiCad wildcards (`*`, `?`).
 *
 * `.kicad_dru` (pcbnew/drc/drc_rule_parser.cpp, parseDRC_RULE / parseConstraint): `(version 1)` then
 * `(rule "name" (constraint <type> (min <v>) (max <v>)) (condition "<expr>") (layer outer|inner|<name>) (severity …))`.
 * Conditions understood here: `A.NetClass == 'x'`, `A.NetName == 'x'`, `A.Type == 'Pad'|'Via'|'Track'|'Zone'`,
 * `A.hasNetclass('x')`, `A.hasExactNetclass('x')`, `A.isPlated()`, with `A`/`B`/`AB`, `==`, `!=`, `&&`, `||`
 * and parentheses (KiCad's PCB_EXPR_EVALUATOR, pcbnew/pcb_expr_evaluator.cpp). A rule with anything else
 * is kept but **not applied**, with a warning naming it: never guessed.
 *
 * Portable (D0019).
 */
import type { Layout, TechRule } from "./model.ts";

/** Constraint names: KiCad's `.kicad_dru` names for PCB checks, plus the general geometric ones for any layer. */
export type ConstraintKind =
  | "clearance"
  | "track_width"
  | "annular_width"
  | "hole_size"
  | "hole_clearance"
  | "hole_to_hole"
  | "edge_clearance"
  | "courtyard_clearance"
  | "silk_clearance"
  | "via_diameter"
  | "length"
  // Zhinü's own (D0408): fab minimums KiCad has no constraint for
  | "pad_size"
  | "slot_width"
  // a fab's minimum gap between two tracks of the SAME net (JLC "Same-net track spacing", D0414)
  | "same_net_spacing"
  // where tracks meet copper of their net (joins.ts, D0312, D0313): PCB and package substrates
  | "acid_trap"
  | "acid_trap_depth"
  | "pad_overlap"
  | "copper_sliver"
  // general (any technology, any layer): DRC on IC cells and drawn layers
  | "width"
  | "spacing"
  | "enclosure"
  | "area";

export type Severity = "error" | "warning" | "ignore";

export interface RuleSource {
  kind: "technology" | "kicad_pro" | "kicad_dru" | "knowledge" | "default";
  /** File, fact id, technology id. */
  ref: string;
  /** In words: "ecc83-pp.kicad_pro: board.design_settings.rules.min_clearance". */
  text: string;
}

/** What a rule's condition can ask about one item. */
export interface ItemContext {
  net?: string | null;
  kind?: "track" | "pad" | "via" | "zone" | "shape" | "hole" | "text";
  layer?: string;
  /** PTH vs NPTH, for holes. */
  plated?: boolean;
  /** A pad hole of a pad whose property is "castellated" (a half-hole on the board edge, D0415). */
  castellated?: boolean;
  /** A via's hole (a plated hole that isn't a pad's): fab rules for pad holes (`pth`) don't apply to it. */
  via?: boolean;
}

export interface Rule {
  id: string;
  name: string;
  constraint: ConstraintKind;
  min?: number;
  max?: number;
  /** Layer ids or patterns ("*.Cu", "outer", "inner", "Metal1"); absent: every layer. */
  layers?: string[];
  /** Second layer (enclosure: `layers` encloses `other`). */
  other?: string;
  /**
   * Which holes a technology rule is for (TechRule layer "npth" / "pth"): `npth` unplated holes only, `pth`
   * plated pad holes only (not vias). Batch 14 item 14: JLC's 0.5 mm NPTH minimum was applied to every hole,
   * so the router raised its via drill to 0.5 mm in a 0.6 mm via (a 0.05 mm ring).
   */
  hole?: "npth" | "pth" | "via" | "castellated";
  /** Applies only to these nets (either item, for two-item constraints). Patterns allowed. */
  nets?: string[];
  /** A KiCad condition expression, as written. */
  condition?: string;
  severity: Severity;
  explicit: boolean;
  /** Not applied (a condition we can't read): kept so it's listed, with why. */
  notApplied?: string;
  why: string;
  source: RuleSource;
  /** Facts the rule came from (knowledge rules). */
  facts?: { uuid: string; text: string }[];
}

export interface NetClass {
  name: string;
  priority: number;
  clearance?: number;
  trackWidth?: number;
  viaDiameter?: number;
  viaDrill?: number;
}

export interface RuleSet {
  technology: string;
  kind: "pcb" | "ic" | "package";
  rules: Rule[];
  classes: NetClass[];
  /** Net → class name (explicit assignments and patterns, resolved). */
  netClassOf: (net: string | null | undefined) => string;
  /** Severity per KiCad violation type (`rule_severities`), when the project sets it. */
  severities: Record<string, Severity>;
  warnings: string[];
  /** What was read. */
  sources: RuleSource[];
  /** Largest arc-to-chord error the board allows (KiCad max_error, nm): zone fills are drawn to it. */
  maxError: number;
}

/** A rule derived from knowledge (core's layout-rules.ts), passed in as plain data (board can't import core). */
export interface KnowledgeRuleInput {
  id: string;
  summary: string;
  why: string;
  nets: string[];
  /** nm */
  trackWidth?: number;
  clearance?: number;
  maxLength?: number;
  facts: { uuid: string; text: string }[];
}

export interface RuleInputs {
  /** The `.kicad_pro` file's text (JSON) and name. */
  kicadPro?: { name: string; text: string };
  kicadDru?: { name: string; text: string };
  knowledge?: KnowledgeRuleInput[];
}

const mm = (v: number) => Math.round(v * 1e6);

/**
 * KiCad 9's board-setup defaults when a project gives none (pcbnew/board_design_settings.h DEFAULT_*;
 * FITTED: the numbers are what a new KiCad 9 project writes into .kicad_pro, checked on ecc83-pp's
 * project where it matches, since the header wasn't read).
 */
export const KICAD_DEFAULTS = {
  min_clearance: 0,
  min_track_width: 0,
  min_via_annular_width: mm(0.1),
  min_via_diameter: mm(0.5),
  min_through_hole_diameter: mm(0.3),
  min_hole_to_hole: mm(0.25),
  min_hole_clearance: mm(0.25),
  min_copper_edge_clearance: mm(0.5),
  min_silk_clearance: 0,
  default_clearance: mm(0.2),
};

/** KiCad's default severities that are not "error" (BOARD_DESIGN_SETTINGS constructor, board_design_settings.cpp). */
export const KICAD_WARNING_TYPES = new Set([
  "hole_to_hole", "holes_co_located", "track_dangling", "via_dangling", "copper_sliver", "isolated_copper", "padstack",
  "missing_footprint", "duplicate_footprints", "extra_footprint", "net_conflict", "footprint_symbol_mismatch",
  "silk_overlap", "silk_over_copper", "silk_edge_clearance", "text_height", "text_thickness", "lib_footprint_issues",
  "lib_footprint_mismatch", "connection_width",
]);
/** Zhinü's own checks that are warnings by default (D0312, D0313: fab-dependent, not KiCad types). */
export const ZHINU_WARNING_TYPES = new Set(["acid_trap", "track_end_off_pad", "same_net_spacing"]);
export const KICAD_IGNORED_TYPES = new Set(["missing_courtyard", "pth_inside_courtyard", "npth_inside_courtyard", "footprint_filters_mismatch", "footprint_type_mismatch"]);

/** KiCad-style wildcard match (`*`, `?`), case-sensitive as KiCad's WildCompareString with case. */
export function wildMatch(pattern: string, text: string): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
  return re.test(text);
}

/** Whether a layer id matches a rule's layer word: `outer` (F.Cu, B.Cu), `inner` (In*.Cu), `*.Cu`, or a name. */
export function layerMatches(word: string, layer: string | undefined): boolean {
  if (!layer) return true;
  if (word === "outer") return layer === "F.Cu" || layer === "B.Cu";
  if (word === "inner") return /^In\d+\.Cu$/.test(layer);
  return wildMatch(word, layer);
}

// ---------------------------------------------------------------------------------------- s-expressions

type SX = string | SX[];
function parseSexpr(text: string): SX[] {
  const out: SX[] = [];
  const stack: SX[][] = [out];
  const re = /\s*(?:(\()|(\))|"((?:[^"\\]|\\.)*)"|([^\s()"]+))/gy;
  let m: RegExpExecArray | null;
  re.lastIndex = 0;
  while ((m = re.exec(text))) {
    if (m[1]) {
      const l: SX[] = [];
      stack[stack.length - 1]!.push(l);
      stack.push(l);
    } else if (m[2]) {
      if (stack.length > 1) stack.pop();
    } else if (m[3] !== undefined) stack[stack.length - 1]!.push(m[3].replace(/\\(.)/g, "$1"));
    else if (m[4]) stack[stack.length - 1]!.push(m[4]);
    if (re.lastIndex >= text.length) break;
  }
  return out;
}

/** "0.2mm", "8mil", "0.2" (mm), "1.5um" → nm. */
export function parseLength(v: string): number | undefined {
  const m = /^(-?[\d.]+)\s*(mm|mil|in|um|µm|nm)?$/.exec(v.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = m[2] ?? "mm";
  const f = unit === "mm" ? 1e6 : unit === "mil" ? 25_400 : unit === "in" ? 25_400_000 : unit === "nm" ? 1 : 1e3;
  return Math.round(n * f);
}

const DRU_CONSTRAINTS: Record<string, ConstraintKind> = {
  clearance: "clearance", hole_clearance: "hole_clearance", edge_clearance: "edge_clearance", hole_size: "hole_size", hole: "hole_size",
  hole_to_hole: "hole_to_hole", courtyard_clearance: "courtyard_clearance", silk_clearance: "silk_clearance", track_width: "track_width",
  annular_width: "annular_width", via_diameter: "via_diameter", length: "length",
};

// ----------------------------------------------------------------------------------------- conditions

type Cond = (a: ItemContext, b: ItemContext | undefined, rs: RuleSet) => boolean;

/** Compile a KiCad condition; undefined (with the reason) when it uses anything we don't read. */
export function compileCondition(expr: string): { fn?: Cond; error?: string } {
  const toks = expr.match(/'[^']*'|&&|\|\||==|!=|[()!]|[A-Za-z_][\w.]*\([^)]*\)|[A-Za-z_][\w.]*/g) ?? [];
  let i = 0;
  const peek = () => toks[i];
  const fail = (why: string): never => {
    throw new Error(why);
  };
  const who = (s: string): "A" | "B" | "AB" => (s === "A" || s === "B" || s === "AB" ? s : fail(`unknown item "${s}"`));
  const kindName: Record<string, ItemContext["kind"]> = { pad: "pad", via: "via", track: "track", zone: "zone", text: "text", graphic: "shape", hole: "hole" };
  const atom = (): Cond => {
    const t = toks[i++];
    if (t === undefined) return fail("unexpected end");
    if (t === "(") {
      const e = or();
      if (toks[i++] !== ")") fail("missing )");
      return e;
    }
    if (t === "!") {
      const e = atom();
      return (a, b, rs) => !e(a, b, rs);
    }
    const call = /^(A|B|AB)\.(\w+)\(\s*(?:'([^']*)')?\s*\)$/.exec(t);
    if (call) {
      const [, w, fnName, arg = ""] = call;
      const on = who(w!);
      let test: (x: ItemContext, rs: RuleSet) => boolean;
      if (fnName === "hasNetclass" || fnName === "hasExactNetclass") test = (x, rs) => wildMatch(arg, rs.netClassOf(x.net));
      else if (fnName === "isPlated") test = (x) => x.plated === true;
      else return fail(`function ${fnName}() not read`);
      return pick(on, test);
    }
    const prop = /^(A|B|AB)\.(\w+)$/.exec(t);
    if (prop) {
      const op = toks[i++];
      const lit = toks[i++];
      if ((op !== "==" && op !== "!=") || !lit?.startsWith("'")) return fail(`comparison on ${t} not read`);
      const v = lit.slice(1, -1);
      const on = who(prop[1]!);
      const p = prop[2]!.toLowerCase();
      let test: (x: ItemContext, rs: RuleSet) => boolean;
      if (p === "netclass") test = (x, rs) => wildMatch(v, rs.netClassOf(x.net));
      else if (p === "netname") test = (x) => wildMatch(v, x.net ?? "");
      else if (p === "type") test = (x) => x.kind === kindName[v.toLowerCase()];
      else if (p === "layer") test = (x) => layerMatches(v, x.layer);
      else return fail(`property ${prop[2]} not read`);
      return op === "==" ? pick(on, test) : pick(on, (x, rs) => !test(x, rs));
    }
    return fail(`"${t}" not read`);
  };
  const pick = (on: "A" | "B" | "AB", test: (x: ItemContext, rs: RuleSet) => boolean): Cond => (a, b, rs) =>
    on === "A" ? test(a, rs) : on === "B" ? (b ? test(b, rs) : false) : test(a, rs) && (b ? test(b, rs) : true);
  const and = (): Cond => {
    let l = atom();
    while (peek() === "&&") {
      i++;
      const r = atom(), l0 = l;
      l = (a, b, rs) => l0(a, b, rs) && r(a, b, rs);
    }
    return l;
  };
  const or = (): Cond => {
    let l = and();
    while (peek() === "||") {
      i++;
      const r = and(), l0 = l;
      l = (a, b, rs) => l0(a, b, rs) || r(a, b, rs);
    }
    return l;
  };
  try {
    const fn = or();
    if (i < toks.length) return { error: `"${toks[i]}" not read` };
    return { fn };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// ----------------------------------------------------------------------------------------- resolution

const TECH_CHECK: Record<TechRule["check"], ConstraintKind | undefined> = {
  width: "width", spacing: "spacing", enclosure: "enclosure", area: "area", drill: "hole_size", annular: "annular_width", edge: "edge_clearance",
  via: "via_diameter", "hole-to-hole": "hole_to_hole", "hole-clearance": "hole_clearance", "text-height": undefined, density: undefined,
  "silk-clearance": "silk_clearance", "pad-size": "pad_size", "slot-width": "slot_width", "same-net-spacing": "same_net_spacing",
};

/**
 * Resolve the rules for a layout. With no inputs, a PCB gets KiCad's defaults and its technology's rules;
 * an IC cell gets its technology's rules.
 */
export function resolveRules(db: Layout, inputs: RuleInputs = {}): RuleSet {
  const tech = db.technology;
  const rules: Rule[] = [];
  const warnings: string[] = [];
  const sources: RuleSource[] = [];
  const classes: NetClass[] = [];
  const assignments = new Map<string, string[]>();
  const patterns: { pattern: string; netclass: string }[] = [];
  const severities: Record<string, Severity> = {};
  const conditions = new Map<string, Cond>();
  // KiCad's default max_error (ARC_HIGH_DEF, 0.005 mm), or the technology's arc tolerance.
  let maxError = tech.kind === "pcb" ? Math.max(tech.arcTolerance, mm(0.005)) : tech.arcTolerance;

  // Technology rules: a fab's or PDK's limits (implicit).
  const techSrc: RuleSource = { kind: "technology", ref: tech.id, text: `technology ${tech.name}` };
  sources.push(techSrc);
  for (const r of tech.rules) {
    const c = TECH_CHECK[r.check];
    if (!c) continue;
    // For PCB technologies, a "spacing" rule on copper is the clearance between nets.
    const constraint: ConstraintKind = tech.kind === "pcb" && c === "spacing" && r.layer?.endsWith(".Cu") ? "clearance" : tech.kind === "pcb" && c === "width" && r.layer?.endsWith(".Cu") ? "track_width" : c;
    rules.push({
      id: `tech:${r.id}`, name: r.id, constraint, ...(r.min !== undefined ? { min: r.min } : {}), ...(r.max !== undefined ? { max: r.max } : {}),
      ...(r.layer && !["npth", "pth"].includes(r.layer) ? { layers: [r.layer] } : {}), ...(r.layer === "npth" || r.layer === "pth" ? { hole: r.layer } : r.hole ? { hole: r.hole } : {}), ...(r.other ? { other: r.other } : {}),
      severity: "error", explicit: false, why: r.why, source: { ...techSrc, text: `${tech.name}: ${r.source}` },
    });
  }

  if (tech.kind === "pcb") {
    // Board setup (implicit), from the project or KiCad's defaults.
    let pro: Record<string, unknown> | undefined;
    if (inputs.kicadPro) {
      try {
        pro = JSON.parse(inputs.kicadPro.text) as Record<string, unknown>;
      } catch (e) {
        warnings.push(`${inputs.kicadPro.name}: not JSON (${(e as Error).message}); KiCad's defaults used`);
      }
    }
    const ds = ((pro?.board as Record<string, unknown> | undefined)?.design_settings ?? {}) as Record<string, unknown>;
    const setup = (ds.rules ?? {}) as Record<string, number>;
    if (typeof setup.max_error === "number") maxError = mm(setup.max_error);
    const proName = inputs.kicadPro?.name ?? "";
    const setupRule = (key: keyof typeof KICAD_DEFAULTS, constraint: ConstraintKind, why: string, layers?: string[]) => {
      const fromPro = typeof setup[key] === "number";
      const min = fromPro ? mm(setup[key]!) : KICAD_DEFAULTS[key];
      const source: RuleSource = fromPro
        ? { kind: "kicad_pro", ref: proName, text: `${proName}: board.design_settings.rules.${key} = ${setup[key]} mm` }
        : { kind: "default", ref: "kicad", text: `KiCad 9's default for ${key} (${min / 1e6} mm; no project value)` };
      rules.push({ id: `setup:${key}`, name: `board setup ${key}`, constraint, min, ...(layers ? { layers } : {}), severity: "error", explicit: false, why, source });
    };
    if (pro) sources.push({ kind: "kicad_pro", ref: proName, text: proName });
    setupRule("min_clearance", "clearance", "Board minimum clearance between copper of different nets (Board Setup → Constraints)");
    setupRule("min_track_width", "track_width", "Board minimum track width");
    setupRule("min_via_annular_width", "annular_width", "Board minimum via annular ring");
    setupRule("min_via_diameter", "via_diameter", "Board minimum via diameter");
    setupRule("min_through_hole_diameter", "hole_size", "Board minimum through-hole (drill) size");
    setupRule("min_hole_to_hole", "hole_to_hole", "Board minimum hole to hole (edge to edge)");
    setupRule("min_hole_clearance", "hole_clearance", "Board minimum hole to copper clearance");
    setupRule("min_copper_edge_clearance", "edge_clearance", "Board minimum copper to board edge clearance");
    setupRule("min_silk_clearance", "silk_clearance", "Board minimum silkscreen clearance");
    const sev = (ds.rule_severities ?? {}) as Record<string, string>;
    for (const [k, v] of Object.entries(sev)) if (v === "error" || v === "warning" || v === "ignore") severities[k] = v;

    // Net classes (implicit clearance per class).
    const ns = (pro?.net_settings ?? {}) as Record<string, unknown>;
    for (const c of (ns.classes as Record<string, unknown>[] | undefined) ?? []) {
      const name = String(c.name ?? "Default");
      classes.push({
        name, priority: typeof c.priority === "number" ? c.priority : name === "Default" ? 2147483647 : 0,
        ...(typeof c.clearance === "number" ? { clearance: mm(c.clearance) } : {}),
        ...(typeof c.track_width === "number" ? { trackWidth: mm(c.track_width) } : {}),
        ...(typeof c.via_diameter === "number" ? { viaDiameter: mm(c.via_diameter) } : {}),
        ...(typeof c.via_drill === "number" ? { viaDrill: mm(c.via_drill) } : {}),
      });
    }
    if (!classes.some((c) => c.name === "Default")) classes.push({ name: "Default", priority: 2147483647, clearance: KICAD_DEFAULTS.default_clearance });
    for (const [net, cls] of Object.entries((ns.netclass_assignments as Record<string, string[] | string> | null | undefined) ?? {})) assignments.set(net, Array.isArray(cls) ? cls : [cls]);
    for (const p of (ns.netclass_patterns as { pattern: string; netclass: string }[] | undefined) ?? []) if (p?.pattern && p.netclass) patterns.push(p);
    for (const c of classes) {
      if (c.clearance === undefined) continue;
      rules.push({
        id: `netclass:${c.name}`, name: `netclass '${c.name}'`, constraint: "clearance", min: c.clearance, condition: `A.NetClass == '${c.name}'`,
        severity: "error", explicit: false, why: `Net class "${c.name}" clearance`,
        source: pro ? { kind: "kicad_pro", ref: proName, text: `${proName}: net_settings.classes "${c.name}".clearance = ${c.clearance / 1e6} mm` } : { kind: "default", ref: "kicad", text: `KiCad's default net class clearance (0.2 mm)` },
      });
    }

    // .kicad_dru custom rules (explicit, file order).
    if (inputs.kicadDru) {
      const name = inputs.kicadDru.name;
      sources.push({ kind: "kicad_dru", ref: name, text: name });
      for (const top of parseSexpr(inputs.kicadDru.text)) {
        if (!Array.isArray(top) || top[0] !== "rule") continue;
        const rname = String(top[1] ?? "");
        let condition: string | undefined, layers: string[] | undefined, severity: Severity = "error";
        const cons: { kind: ConstraintKind; min?: number; max?: number }[] = [];
        for (const el of top.slice(2)) {
          if (!Array.isArray(el)) continue;
          if (el[0] === "condition") condition = String(el[1] ?? "");
          else if (el[0] === "layer") layers = [String(el[1] ?? "")];
          else if (el[0] === "severity") severity = (["error", "warning", "ignore"].includes(String(el[1])) ? el[1] : "error") as Severity;
          else if (el[0] === "constraint") {
            const kind = DRU_CONSTRAINTS[String(el[1])];
            if (!kind) {
              warnings.push(`${name}: rule "${rname}": constraint ${String(el[1])} not checked yet`);
              continue;
            }
            const c: { kind: ConstraintKind; min?: number; max?: number } = { kind };
            for (const v of el.slice(2)) {
              if (!Array.isArray(v)) continue;
              const n = parseLength(String(v[1] ?? ""));
              if (n === undefined) continue;
              if (v[0] === "min") c.min = n;
              if (v[0] === "max") c.max = n;
            }
            cons.push(c);
          }
        }
        cons.forEach((c, k) => {
          const rule: Rule = {
            id: `dru:${rname}${cons.length > 1 ? `#${k + 1}` : ""}`, name: rname, constraint: c.kind,
            ...(c.min !== undefined ? { min: c.min } : {}), ...(c.max !== undefined ? { max: c.max } : {}),
            ...(layers ? { layers } : {}), ...(condition ? { condition } : {}), severity, explicit: true,
            why: `Custom rule "${rname}"`, source: { kind: "kicad_dru", ref: name, text: `${name}: (rule "${rname}")` },
          };
          if (condition) {
            const cc = compileCondition(condition);
            if (cc.fn) conditions.set(rule.id, cc.fn);
            else {
              rule.notApplied = `condition "${condition}": ${cc.error}`;
              warnings.push(`${name}: rule "${rname}" not applied: its condition uses ${cc.error}`);
            }
          }
          rules.push(rule);
        });
      }
    }

    // Knowledge rules (explicit, after the project's): facts about nets (D0093).
    for (const k of inputs.knowledge ?? []) {
      const base = { nets: k.nets, severity: "error" as Severity, explicit: true, why: `${k.summary}. ${k.why}`, facts: k.facts, source: { kind: "knowledge" as const, ref: k.id, text: `knowledge rule ${k.id}: ${k.facts.map((f) => f.text).join("; ") || k.summary}` } };
      if (k.trackWidth) rules.push({ ...base, id: `knowledge:${k.id}:width`, name: k.summary, constraint: "track_width", min: k.trackWidth });
      if (k.clearance) rules.push({ ...base, id: `knowledge:${k.id}:clearance`, name: k.summary, constraint: "clearance", min: k.clearance });
      if (k.maxLength) rules.push({ ...base, id: `knowledge:${k.id}:length`, name: k.summary, constraint: "length", max: k.maxLength });
    }
  }

  if (tech.kind !== "ic") rules.push(...joinRules(tech, rules));

  const sortedClasses = [...classes].sort((a, b) => a.priority - b.priority);
  const classCache = new Map<string, string>();
  const netClassOf = (net: string | null | undefined): string => {
    if (!net) return "Default";
    const hit = classCache.get(net);
    if (hit) return hit;
    const claimed = new Set(assignments.get(net) ?? []);
    for (const p of patterns) if (wildMatch(p.pattern, net)) claimed.add(p.netclass);
    const best = sortedClasses.find((c) => claimed.has(c.name))?.name ?? "Default";
    classCache.set(net, best);
    return best;
  };
  const rs: RuleSet = { technology: tech.id, kind: tech.kind, rules, classes, netClassOf, severities, warnings, sources, maxError };
  conditionTable.set(rs, conditions);
  return rs;
}

/**
 * The join checks' thresholds as implicit rules (D0312, D0313). The acid-trap width is the technology's
 * smallest copper spacing (a gap the fab must etch like any other: JLC 0.1 mm), else 0.1 mm; the depth is
 * twice that and the minimum pad overlap half of it (FITTED: no fab we read publishes either, JLCPCB's
 * capabilities page read 2026-11-27). The sliver limits are KiCad's (common/advanced_config.cpp:
 * m_SliverWidthTolerance 0.08 mm; angle 20° is fixed in joins.ts as in KiCad's advanced config).
 */
function joinRules(tech: Layout["technology"], rules: Rule[]): Rule[] {
  const conductors = new Set(tech.layers.filter((l) => l.role === "conductor").map((l) => l.id));
  const spacing = rules.filter((r) => r.source.kind === "technology" && (r.constraint === "clearance" || r.constraint === "spacing") && r.min && (!r.layers || r.layers.some((w) => [...conductors].some((c) => layerMatches(w, c)))));
  const tightest = spacing.reduce<Rule | undefined>((m, r) => (!m || r.min! < m.min! ? r : m), undefined);
  const scale = tech.kind === "pcb" ? 1e6 : 1e6;
  const width = tightest?.min ?? Math.round(0.1 * scale);
  const from = tightest ? `${tech.name}: ${tightest.name} (${width / 1e6} mm), the narrowest gap the fab etches` : "0.1 mm (FITTED: no copper spacing rule in the technology)";
  const src = (text: string): RuleSource => ({ kind: tightest ? "technology" : "default", ref: tech.id, text });
  const base = { severity: "error" as Severity, explicit: false };
  return [
    { ...base, id: "join:acid_trap", name: "acid trap width", constraint: "acid_trap", min: width, why: "A gap between copper of one net narrower than this pools etchant (an acid trap) when it runs deep", source: src(from) },
    { ...base, id: "join:acid_trap_depth", name: "acid trap depth", constraint: "acid_trap_depth", min: width * 2, why: "How deep a narrow same-net gap may run before it is an acid trap", source: src(`twice the acid trap width (FITTED; ${from})`) },
    { ...base, id: "join:pad_overlap", name: "track end into pad", constraint: "pad_overlap", min: Math.round(width / 2), why: "A track end must reach this far into its pad, so the joint survives etching and registration", source: src(`half the acid trap width (FITTED; ${from})`) },
    { ...base, id: "join:copper_sliver", name: "copper sliver", constraint: "copper_sliver", min: 80_000, why: "A copper spike narrower than 20° with more than this between its neighbours can peel off (KiCad copper_sliver)", source: { kind: "default", ref: "kicad", text: "KiCad 9's ADVANCED_CFG m_SliverWidthTolerance (0.08 mm), common/advanced_config.cpp" } },
  ];
}

const conditionTable = new WeakMap<RuleSet, Map<string, Cond>>();

/** Whether a rule applies to one item (or a pair), on a layer. */
export function ruleApplies(rs: RuleSet, r: Rule, a: ItemContext, b?: ItemContext): boolean {
  if (r.notApplied) return false;
  const layer = a.layer ?? b?.layer;
  if (r.layers && !r.layers.some((w) => layerMatches(w, layer))) return false;
  if (r.nets && !r.nets.some((n) => wildMatch(n, a.net ?? "") || (b ? wildMatch(n, b.net ?? "") : false))) return false;
  // A hole-kind rule (npth / pth): every item it's checked on must be that kind of hole.
  // Only the holes among the items count (a hole-to-copper rule has copper as its other item, D0414); `via` is a
  // via's hole, `castellated` a castellated pad's (D0415).
  if (r.hole && ![a, ...(b ? [b] : [])].filter((x) => x.kind === "hole").every((x) => (r.hole === "npth" ? x.plated === false : r.hole === "via" ? x.via === true : r.hole === "castellated" ? x.castellated === true : x.plated === true && !x.via))) return false;
  if (r.condition) {
    const fn = conditionTable.get(rs)?.get(r.id);
    if (fn) {
      // KiCad evaluates a two-item rule both ways round (A,B) and (B,A).
      if (!(fn(a, b, rs) || (b ? fn(b, a, rs) : false))) return false;
    } else if (r.id.startsWith("netclass:")) {
      const cls = r.id.slice("netclass:".length);
      if (rs.netClassOf(a.net) !== cls && (!b || rs.netClassOf(b.net) !== cls)) return false;
    }
  }
  return true;
}

export interface Resolved {
  min?: number;
  max?: number;
  rule: Rule;
  /** Other rules that also matched and lost (for "why this number"). */
  overridden: Rule[];
  severity: Severity;
}

/**
 * The constraint for one item or a pair: the last matching explicit rule, else the implicit ones combined
 * (clearance: the largest matching, floored at the board minimum; other minimums: the largest).
 * Undefined when nothing applies.
 */
export function constraint(rs: RuleSet, kind: ConstraintKind, a: ItemContext, b?: ItemContext): Resolved | undefined {
  const matching = rs.rules.filter((r) => r.constraint === kind && ruleApplies(rs, r, a, b));
  if (!matching.length) return undefined;
  const explicit = matching.filter((r) => r.explicit);
  if (explicit.length) {
    let min: number | undefined, max: number | undefined, rule = explicit[0]!;
    for (const r of explicit) {
      if (r.min !== undefined) (min = r.min), (rule = r);
      if (r.max !== undefined) (max = r.max), (rule = r);
    }
    return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), rule, overridden: matching.filter((r) => r !== rule), severity: rule.severity };
  }
  // Implicit: the largest min wins (net classes sorted ascending, the last applied wins: EvalRules); the
  // smallest max.
  let best: Rule | undefined, min: number | undefined, max: number | undefined, maxRule: Rule | undefined;
  for (const r of matching) {
    if (r.min !== undefined && (min === undefined || r.min > min)) (min = r.min), (best = r);
    if (r.max !== undefined && (max === undefined || r.max < max)) (max = r.max), (maxRule = r);
  }
  const rule = best ?? maxRule ?? matching[0]!;
  return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), rule, overridden: matching.filter((r) => r !== rule), severity: rule.severity };
}

/** One line per rule, for agents and the CLI. */
export function describeRules(rs: RuleSet): string {
  const f = (v?: number) => (v === undefined ? "" : rs.kind === "ic" ? `${v / 1000} µm` : `${v / 1e6} mm`);
  const lines = [`Rules for ${rs.technology} (${rs.kind}), ${rs.rules.length} rules from ${rs.sources.map((s) => s.text).join(", ")}`];
  for (const r of rs.rules) {
    const v = [r.min !== undefined ? `min ${r.constraint === "area" ? `${r.min} nm²` : f(r.min)}` : "", r.max !== undefined ? `max ${f(r.max)}` : ""].filter(Boolean).join(", ");
    lines.push(`- ${r.id}: ${r.constraint} ${v}${r.layers ? ` on ${r.layers.join(", ")}` : ""}${r.nets ? ` for ${r.nets.join(", ")}` : ""}${r.condition ? ` when ${r.condition}` : ""}${r.notApplied ? ` (NOT APPLIED: ${r.notApplied})` : ""}. ${r.why} [${r.source.text}]`);
  }
  if (rs.classes.length) lines.push(`Net classes: ${rs.classes.map((c) => `${c.name}${c.clearance !== undefined ? ` (clearance ${f(c.clearance)})` : ""}`).join(", ")}`);
  for (const w of rs.warnings) lines.push(`warning: ${w}`);
  return lines.join("\n");
}
