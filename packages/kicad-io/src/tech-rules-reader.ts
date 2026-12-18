/**
 * KiCad project rules → a technology (D0411): the reverse of tech-rules-writer.ts (batch 21 item H, D0408). Many fabs
 * and communities publish their limits as a KiCad `.kicad_dru` (and a `.kicad_pro` board setup); this reads them into
 * the technology records Zhinü's DRC uses, each with the rule's text quoted as its cite.
 *
 * - `.kicad_pro` board.design_settings.rules: the board minimums (BOARD_DESIGN_SETTINGS, board_design_settings.cpp:
 *   min_clearance, min_track_width, min_via_annular_width, min_via_diameter, min_through_hole_diameter,
 *   min_hole_to_hole, min_hole_clearance, min_copper_edge_clearance), each a rule.
 * - `.kicad_dru` custom rules (pcbnew/drc/drc_rule_parser.cpp parseDRC_RULE / parseConstraint): a rule whose
 *   constraint has a technology kind and whose condition is one Zhinü's writer writes (or none) becomes a record:
 *   clearance / track_width on copper; hole_size (any hole, a via, `!A.isPlated()` = NPTH, a plated oblong hole =
 *   plated slot); hole_to_hole (plated pads = `pth`); silk_clearance on F.Mask / B.Mask (pad to silkscreen, one
 *   `*.Mask` rule); edge_clearance, hole_clearance, annular_width, via_diameter.
 *   Anything else (a net class's rule, lengths, diff pairs, disallow, a condition we don't read) is listed in
 *   `notCarried`: it stays a KiCad rule, which Zhinü's DRC still reads from the project's `.kicad_dru` (rules.ts).
 *
 * Reimplemented from KiCad's source, not copied (D0023). Portable (D0019).
 */
import { KICAD_DEFAULTS, parseLength, Technology, type TechRule, type TechSource } from "@zhinu/board";
import { atom, child, head, isList, parseSExpr, type SList } from "./sexpr.ts";
import { TECH_DRU_BEGIN, TECH_DRU_END } from "./tech-rules-writer.ts";

export interface TechFromKicadInput {
  /** The technology's id and name. */
  id: string;
  name: string;
  /** Layers, thickness, stackup etc. from this technology (its rules and sources are replaced). */
  base: Technology;
  dru?: { name: string; text: string };
  pro?: { name: string; text: string };
  /** Where the files came from (a fab's download page, a repository), for the sources. */
  url?: string;
  /** Date read, YYYY-MM-DD. */
  read: string;
}

export interface TechFromKicad {
  technology: Technology;
  /** KiCad rules not made into records, with why (they stay KiCad rules). */
  notCarried: string[];
}

const PRO_RULES: { key: keyof typeof KICAD_DEFAULTS; id: string; check: TechRule["check"]; layer?: string; why: string }[] = [
  { key: "min_clearance", id: "min-clearance", check: "spacing", layer: "*.Cu", why: "Smallest copper clearance (board setup)" },
  { key: "min_track_width", id: "min-track-width", check: "width", layer: "*.Cu", why: "Smallest track width (board setup)" },
  { key: "min_via_annular_width", id: "min-via-annular-width", check: "annular", why: "Smallest annular ring (board setup)" },
  { key: "min_via_diameter", id: "min-via-diameter", check: "via", why: "Smallest via diameter (board setup)" },
  { key: "min_through_hole_diameter", id: "min-through-hole-diameter", check: "drill", why: "Smallest drilled hole (board setup)" },
  { key: "min_hole_to_hole", id: "min-hole-to-hole", check: "hole-to-hole", why: "Smallest hole to hole (board setup)" },
  { key: "min_hole_clearance", id: "min-hole-clearance", check: "hole-clearance", why: "Smallest hole to copper (board setup)" },
  { key: "min_copper_edge_clearance", id: "min-copper-edge-clearance", check: "edge", layer: "*.Cu", why: "Smallest copper to board edge (board setup)" },
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-|-$/g, "") || "rule";
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** A constraint + condition + layer → the record's kind and layer, or why not. */
function kindOf(constraint: string, cond: string, layer: string | undefined): { check: TechRule["check"]; layer?: string } | string {
  const c = cond.replace(/\s+/g, "");
  const plain = c === "";
  const npth = /!A\.isPlated\(\)|A\.Pad_Type=='NPTH/.test(c);
  const viaOnly = /^A\.Type=='Via'$/.test(c);
  const platedPads = /A\.Type=='Pad'&&B\.Type=='Pad'&&A\.isPlated\(\)&&B\.isPlated\(\)/.test(c);
  const platedSlot = /A\.isPlated\(\)/.test(c) && !npth && /Hole_Shape=='Oblong'/.test(c);
  if (layer && !/^[FB]\.Mask$/.test(layer) && constraint !== "silk_clearance") return `a rule on layer ${layer} only`;
  switch (constraint) {
    case "clearance":
      return plain ? { check: "spacing", layer: "*.Cu" } : "a clearance with a condition (net class, area, …)";
    case "track_width":
      return plain ? { check: "width", layer: "*.Cu" } : "a track width with a condition";
    case "hole_size":
    case "hole":
      if (plain || viaOnly) return { check: "drill" };
      if (npth && /A\.Type=='Pad'/.test(c)) return { check: "drill", layer: "npth" };
      if (platedSlot) return { check: "slot-width", layer: "pth" };
      return "a hole size with a condition Zhinü's records don't have";
    case "hole_to_hole":
      if (plain) return { check: "hole-to-hole" };
      if (platedPads) return { check: "hole-to-hole", layer: "pth" };
      return "a hole-to-hole rule with a condition";
    case "silk_clearance":
      if (plain && !layer) return "silk clearance on every layer (silk to silk and to copper): no technology kind for it yet";
      if (plain && layer && /^[FB]\.Mask$/.test(layer)) return { check: "silk-clearance", layer: "*.Mask" };
      return "a silk clearance with a condition or on another layer";
    case "edge_clearance":
      return plain ? { check: "edge", layer: "*.Cu" } : "an edge clearance with a condition";
    case "hole_clearance":
      return plain ? { check: "hole-clearance" } : "a hole clearance with a condition";
    case "annular_width":
      return plain ? { check: "annular" } : "an annular ring with a condition";
    case "via_diameter":
      return plain ? { check: "via" } : "a via diameter with a condition";
    default:
      return `constraint ${constraint}: not a technology minimum`;
  }
}

/** The technology a KiCad project's rules describe (D0411). */
export function technologyFromKicadRules(input: TechFromKicadInput): TechFromKicad {
  const rules: TechRule[] = [];
  const notCarried: string[] = [];
  const sources: TechSource[] = [];
  const ids = new Set<string>();
  const uniq = (id: string) => {
    let k = id, n = 2;
    while (ids.has(k)) k = `${id}-${n++}`;
    ids.add(k);
    return k;
  };

  if (input.pro) {
    sources.push({ id: "kicad-pro", title: input.pro.name, file: input.pro.name, ...(input.url ? { url: input.url } : {}), checked: input.read, note: "KiCad board setup minimums (board.design_settings.rules)" });
    let pro: Record<string, unknown>;
    try {
      pro = JSON.parse(input.pro.text) as Record<string, unknown>;
    } catch (e) {
      throw new Error(`${input.pro.name}: not JSON (${(e as Error).message})`);
    }
    const setup = (((pro.board as Record<string, unknown> | undefined)?.design_settings as Record<string, unknown> | undefined)?.rules ?? {}) as Record<string, unknown>;
    for (const p of PRO_RULES) {
      const v = setup[p.key];
      if (typeof v !== "number" || v <= 0) continue;
      const quote = `"${p.key}": ${v}`;
      rules.push({ id: uniq(p.id), check: p.check, ...(p.layer ? { layer: p.layer } : {}), min: Math.round(v * 1e6), why: p.why, source: `${input.pro.name} board.design_settings.rules.${p.key}`, cite: { source: "kicad-pro", quote, label: `"${p.key}":`, pick: 0, read: input.read } });
    }
  }

  if (input.dru) {
    const name = input.dru.name;
    sources.push({ id: "kicad-dru", title: name, file: name, ...(input.url ? { url: input.url } : {}), checked: input.read, note: "KiCad custom design rules" });
    const text = input.dru.text;
    const ours = (at: number) => {
      const b = text.lastIndexOf(TECH_DRU_BEGIN, at);
      return b >= 0 && text.indexOf(TECH_DRU_END, b) > at;
    };
    // `#` comment lines (KiCad's DRC_RULES_PARSER skips them) blanked, so offsets still match the text.
    const top = parseSExpr(`(dru ${text.replace(/^[ \t]*#.*$/gm, (m) => " ".repeat(m.length))})`);
    const mask = new Map<string, TechRule>();
    for (const e of top.items.slice(1)) {
      if (!isList(e) || head(e) !== "rule") continue;
      const rname = atom(e) ?? "rule";
      const raw = e.start !== undefined && e.end !== undefined ? text.slice(e.start - 5, e.end - 5) : rname;
      const cond = atom(child(e, "condition")) ?? "";
      const layer = atom(child(e, "layer"));
      const cons = e.items.filter((x): x is SList => isList(x) && head(x) === "constraint");
      for (const c of cons) {
        const kind = atom(c) ?? "?";
        const k = kindOf(kind, cond, layer);
        const min = c.items.filter(isList).find((x) => head(x) === "min");
        const max = c.items.filter(isList).find((x) => head(x) === "max");
        const minNm = min ? parseLength(atom(min) ?? "") : undefined;
        const maxNm = max ? parseLength(atom(max) ?? "") : undefined;
        if (typeof k === "string") {
          notCarried.push(`rule "${rname}" (${kind}): ${k}; it stays a KiCad rule`);
          continue;
        }
        if (minNm === undefined) {
          notCarried.push(`rule "${rname}" (${kind}): no min${maxNm !== undefined ? " (only a max)" : ""}; it stays a KiCad rule`);
          continue;
        }
        // A rule Zhinü's writer made ("<tech id> <rule id>[ F.Mask]") gets its rule id back.
        const words = rname.split(" ");
        const id = ours((e.start ?? 0) - 5) && words.length >= 2 ? words.slice(1).filter((w) => !/^[FB]\.Mask$/.test(w)).join(" ") : slug(rname);
        const rec: TechRule = { id, check: k.check, ...(k.layer ? { layer: k.layer } : {}), min: minNm, why: `KiCad rule "${rname}"`, source: `${name}: (rule "${rname}")`, cite: { source: "kicad-dru", quote: squash(raw).slice(0, 300), read: input.read } };
        if (k.check === "silk-clearance") {
          // F.Mask and B.Mask rules are one *.Mask record (the writer writes one per side).
          const was = mask.get(id);
          if (was) {
            if (was.min !== minNm) notCarried.push(`rule "${rname}": ${layer} differs from the other side (${(was.min ?? 0) / 1e6} mm kept)`);
            continue;
          }
          mask.set(id, rec);
        }
        rules.push({ ...rec, id: uniq(id) });
      }
    }
  }
  if (!input.dru && !input.pro) throw new Error("Give a .kicad_dru, a .kicad_pro, or both");
  const { sources: _s, ...base } = input.base;
  const technology = Technology.parse({
    ...base,
    id: input.id,
    name: input.name,
    rules,
    sources,
    source: `KiCad rules ${[input.pro?.name, input.dru?.name].filter(Boolean).join(" + ")}${input.url ? ` from ${input.url}` : ""}, read ${input.read}; layers from ${input.base.name}`,
  });
  return { technology, notCarried };
}

