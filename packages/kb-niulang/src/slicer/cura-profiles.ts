/**
 * Cura's own printers, materials and qualities, and the value of every setting for a choice of them (Qixi Q0094). Cura's
 * window works most settings out itself and hands its engine the result; the engine alone would take the bare defaults.
 * So the same is done here, from the person's own files, read and never written:
 *
 *   the person's settings folder  machine_instances, extruders, user, definition_changes, quality_changes, …
 *   the program's resources       definitions, extruders, quality, intent, variants, materials
 *
 * How Cura does it (read in the .py files Cura 5.8.1 carries; nothing copied): a printer and its extruder are each a
 * stack of containers, the first that has a setting wins (UM/Settings/ContainerStack.py getRawProperty); an extruder
 * goes on to the printer's stack, which takes raft, brim and support from the extruder that prints them; and asks it alone for what isn't settable per extruder (cura/Settings/ExtruderStack.py
 * getProperty); a printer's `resolve` comes before its value unless the person set it (GlobalStack.py _shouldResolve);
 * values are expressions over other settings (CuraFormulaFunctions.py). What is sent to the engine:
 * plugins/CuraEngineBackend/StartSliceJob.py. Materials: plugins/XmlMaterialProfile/XmlMaterialProfile.py.
 *
 * Printers with one extruder in use only: with several, Cura spreads settings between them, which isn't done here.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { CantWorkOut, evaluate, type PyValue, pyText } from "./python-expr.ts";

// ── Files ──────────────────────────────────────────────────────────────────────────────────────────────────

export type Ini = Record<string, Record<string, string>>;
/** Cura's .cfg files: sections of `key = value`; a value goes on in the indented lines after it. */
export function readIni(text: string): Ini {
  const out: Ini = {};
  let section: Record<string, string> = {}, key: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    const s = /^\[(.+)\]\s*$/.exec(line);
    if (s) { section = out[s[1]!] ??= {}; key = undefined; continue; }
    if (/^\s/.test(line) && key !== undefined) { if (line.trim()) section[key] += `\n${line.trim()}`; continue; }
    const m = /^([^=:\s][^=:]*?)\s*[=:]\s?(.*)$/.exec(line);
    if (m && !/^[#;]/.test(line)) section[(key = m[1]!)] = m[2]!.trim();
  }
  return out;
}

/** A file's id: its name without the endings, as Cura writes it (quote_plus). */
export function idOfFile(file: string): string {
  const b = basename(file).replace(/\.(inst\.cfg|global\.cfg|extruder\.cfg|stack\.cfg|def\.json|xml\.fdm_material)$/, "");
  try { return decodeURIComponent(b.replace(/\+/g, " ")); } catch { return b; }
}

function filesUnder(dir: string, ending: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith(ending)).map((e) => join(e.parentPath, e.name)).sort();
}

interface Definition { value?: unknown; default_value?: unknown; resolve?: unknown; type?: string; settable_per_extruder?: unknown; limit_to_extruder?: unknown; label?: string; unit?: string }
interface Container { id: string; name: string; meta: Record<string, string>; values: Record<string, string> }
export interface Material { id: string; name: string; guid: string; /** PLA, PETG, … */ type: string; brand: string; density?: number; diameter?: number; common: Record<string, string>; machines: { products: string[]; values: Record<string, string>; hotends: { id: string; values: Record<string, string> }[] }[] }

const container = (file: string, ini = readIni(readFileSync(file, "utf8"))): Container => ({ id: idOfFile(file), name: ini["general"]?.["name"] ?? idOfFile(file), meta: { definition: ini["general"]?.["definition"] ?? "", ...ini["metadata"] }, values: ini["values"] ?? {} });

/** The names a material file gives settings, and Cura's (XmlMaterialProfile.py, __material_settings_setting_map; facts of the file format). */
const MATERIAL_SETTINGS: Record<string, string> = {
  "print temperature": "default_material_print_temperature", "heated bed temperature": "default_material_bed_temperature", "standby temperature": "material_standby_temperature",
  "processing temperature graph": "material_flow_temp_graph", "print cooling": "cool_fan_speed", "retraction amount": "retraction_amount", "retraction speed": "retraction_speed",
  "adhesion tendency": "material_adhesion_tendency", "surface energy": "material_surface_energy", "build volume temperature": "build_volume_temperature",
  "anti ooze retract position": "material_anti_ooze_retracted_position", "anti ooze retract speed": "material_anti_ooze_retraction_speed",
  "break preparation position": "material_break_preparation_retracted_position", "break preparation speed": "material_break_preparation_speed", "break preparation temperature": "material_break_preparation_temperature",
  "break position": "material_break_retracted_position", "break speed": "material_break_speed", "break temperature": "material_break_temperature",
  "flush purge speed": "material_flush_purge_speed", "flush purge length": "material_flush_purge_length", "end of filament purge speed": "material_end_of_filament_purge_speed", "end of filament purge length": "material_end_of_filament_purge_length",
  "maximum park duration": "material_maximum_park_duration", "no load move factor": "material_no_load_move_factor",
};

interface Xml { tag: string; at: Record<string, string>; kids: Xml[]; text: string }
const unXml = (s: string) => s.replace(/&(lt|gt|quot|apos|amp);/g, (_, e: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[e]!);
function readXml(src: string): Xml {
  const root: Xml = { tag: "", at: {}, kids: [], text: "" }, open = [root];
  for (const m of src.matchAll(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g)) {
    const top = open.at(-1)!;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[6] !== undefined) top.text += unXml(m[6]);
    else if (m[3]) {
      if (m[2]) { if (open.length > 1) open.pop(); continue; }
      const x: Xml = { tag: m[3], at: Object.fromEntries([...m[4]!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) => [a[1]!, unXml(a[2] ?? a[3]!)])), kids: [], text: "" };
      top.kids.push(x);
      if (!m[5]) open.push(x);
    }
  }
  return root;
}
const kid = (x: Xml | undefined, tag: string) => x?.kids.find((k) => k.tag === tag);
const kids = (x: Xml | undefined, tag: string) => x?.kids.filter((k) => k.tag === tag) ?? [];
const xmlValue = (s: Xml) => { const t = s.text.trim(); return /^yes$/i.test(t) ? "True" : /^no$/i.test(t) ? "False" : t; };
function materialValues(at: Xml | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of kids(at, "setting")) {
    const key = MATERIAL_SETTINGS[s.at["key"] ?? ""];
    if (key) out[key] = s.at["key"] === "processing temperature graph" ? `[${kids(s, "point").map((p) => `[${Number(p.at["flow"])}, ${Number(p.at["temperature"])}]`).join(", ")}]` : s.text.trim();
  }
  for (const s of kids(at, "cura:setting")) if (s.at["key"]) out[s.at["key"]] = xmlValue(s);
  return out;
}
export function readMaterial(file: string, text = readFileSync(file, "utf8")): Material {
  const root = kid(readXml(text), "fdmmaterial"), md = kid(root, "metadata"), name = kid(md, "name"), props = kid(root, "properties"), settings = kid(root, "settings");
  if (!root) throw new Error(`${basename(file)} isn't a material of Cura's`);
  const t = (x: Xml | undefined) => x?.text.trim() ?? "";
  const words = t(kid(name, "label")) || [t(kid(name, "color")), t(kid(name, "material"))].filter((w) => w && w !== "Generic").join(" ");
  const n = (x: Xml | undefined) => { const v = Number(t(x)); return t(x) && v > 0 ? v : undefined; };
  const density = n(kid(props, "density")), diameter = n(kid(props, "diameter"));
  return {
    id: idOfFile(file), name: `${t(kid(name, "brand"))} ${words}`.trim(), guid: t(kid(md, "GUID")), type: t(kid(name, "material")), brand: t(kid(name, "brand")), ...(density ? { density } : {}), ...(diameter ? { diameter } : {}),
    common: { ...(diameter ? { material_diameter: String(diameter) } : {}), ...materialValues(settings) },
    machines: kids(settings, "machine").map((m) => ({ products: kids(m, "machine_identifier").map((i) => i.at["product"] ?? ""), values: materialValues(m), hotends: kids(m, "hotend").map((h) => ({ id: h.at["id"] ?? "", values: materialValues(h) })) })),
  };
}

// ── The person's printers and what each may print with ─────────────────────────────────────────────────────

export interface CuraPrinter {
  name: string;
  /** Cura's id of the machine, such as elegoo_neptune_3pro. */
  definition: string;
  nozzle?: string;
  extruders: number;
  /** What is chosen in Cura now; blank where nothing is. */
  now: { material?: string; quality?: string; intent?: string; /** A quality profile of the person's own, on top of `quality`. */ profile?: string };
  /** Each with the qualities the slicer has for it. */
  materials: { name: string; qualities: string[] }[];
  /** The last one used in Cura. */
  active: boolean;
  bed?: Bed;
}
export interface CuraChoice { printer?: string; material?: string; quality?: string }

/** A choice the person has to make: which, from what. */
export class Which extends Error {
  readonly options: string[];
  /** `whole`: the message has its options in it already. */
  constructor(message: string, options: string[], whole = false) { super(`${message}${options.length && !whole ? ` Cura has: ${options.join("; ")}.` : ""}`); this.options = options; }
}
function pick<T>(all: T[], name: (x: T) => string, want: string, what: string): T {
  const w = want.trim().toLowerCase(), exact = all.filter((x) => name(x).toLowerCase() === w);
  if (exact.length === 1) return exact[0]!;
  const near = all.filter((x) => name(x).toLowerCase().includes(w));
  if (near.length === 1) return near[0]!;
  throw new Which(near.length ? `"${want}" could be more than one ${what}.` : `No ${what} called "${want}".`, (near.length ? near : all).map(name));
}

/** What Cura shows where a printer, nozzle and material have no quality profile: the definitions' own values count (cura_empty_instance_containers.py). */
const NO_QUALITY: Container = { id: "empty_quality", name: "Not supported", meta: {}, values: {} };
/** A printer that has no materials (`has_materials`). */
const NO_MATERIAL: Material = { id: "empty_material", name: "No material", guid: "", type: "", brand: "", common: {}, machines: [] };

interface Stacks { id: string; name: string; global: string[]; extruder: string[]; count: number; /** The extruder in use: 0 is the first. */ position: number; ini: Ini }

export interface Resolved {
  printer: string; material: string; quality: string; intent?: string; nozzle?: string;
  /** The person's own: the quality profile they made on top of `quality`, and each setting they changed since, with its value. */
  profile?: string; changed: string[];
  /** Another material or quality than Cura has now was asked for; `changed` was kept all the same, as Cura offers to. */
  other: boolean;
  /** What the engine is given: for the whole print, and for the extruder. As Cura writes them. */
  global: Record<string, string>; extruder: Record<string, string>;
  /** g/cm³ and mm, from the material's own file. */
  density?: number; diameter?: number;
  bed: Bed;
}
/** The space a printer prints in, mm. `middle`: its zero is in the bed's middle, not in a corner (`machine_center_is_zero`). */
export interface Bed { x: number; y: number; z: number; round: boolean; middle: boolean }

export class CuraProfiles {
  readonly resources: string;
  readonly settings: string;
  private cache = new Map<string, unknown>();
  constructor(resources: string, settings: string) { this.resources = resources; this.settings = settings; }

  private once<T>(key: string, make: () => T): T {
    if (!this.cache.has(key)) this.cache.set(key, make());
    return this.cache.get(key) as T;
  }
  /** A kind of file by id, the person's own before the program's. */
  private index(kind: string, ending: string): Map<string, string> {
    return this.once(`index ${kind} ${ending}`, () => new Map([...filesUnder(join(this.resources, kind), ending), ...filesUnder(join(this.settings, kind), ending)].map((f) => [idOfFile(f), f])));
  }
  private containers(kind: string): Container[] {
    return this.once(`all ${kind}`, () => [...this.index(kind, ".inst.cfg").values()].map((f) => container(f)));
  }
  private byId(kind: string, id: string): Container | undefined {
    const f = this.index(kind, ".inst.cfg").get(id);
    return f ? this.once(`one ${f}`, () => container(f)) : undefined;
  }
  private materials(): Material[] {
    return this.once("materials", () => [...this.index("materials", ".xml.fdm_material").values()].flatMap((f) => { try { return [readMaterial(f)]; } catch { return []; } }));
  }
  /**
   * A stack names a material by its file, with the printer's definition and the nozzle behind it where the file has values
   * for them (generic_pla_175_creality_ender3_0.4 mm; XmlMaterialProfile.py). Anything else behind it is another material.
   */
  private materialOf(id: string, def: string): Material | undefined {
    return this.materials().filter((m) => id === m.id || id === `${m.id}_${def}` || id.startsWith(`${m.id}_${def}_`)).sort((a, b) => b.id.length - a.id.length)[0];
  }

  /** A machine or extruder definition with what it inherits folded in. */
  private definition(id: string): { meta: Record<string, unknown>; settings: Map<string, Definition>; name: string } {
    return this.once(`def ${id}`, () => {
      const file = this.index("definitions", ".def.json").get(id) ?? this.index("extruders", ".def.json").get(id);
      if (!file) throw new CantWorkOut(`Cura has no definition "${id}"`);
      const raw = JSON.parse(readFileSync(file, "utf8")) as { name: string; inherits?: string; metadata?: Record<string, unknown>; settings?: Record<string, unknown>; overrides?: Record<string, Definition> };
      const base = raw.inherits ? this.definition(raw.inherits) : undefined;
      const settings = new Map<string, Definition>(base?.settings);
      const walk = (o: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(o)) {
          const d = v as Definition & { children?: Record<string, unknown> };
          if (d.type !== "category") { const { children: _c, ...own } = d; settings.set(k, { ...settings.get(k), ...own }); }
          if (d.children) walk(d.children);
        }
      };
      walk(raw.settings ?? {});
      for (const [k, v] of Object.entries(raw.overrides ?? {})) settings.set(k, { ...settings.get(k), ...v });
      return { meta: { ...base?.meta, ...raw.metadata }, settings, name: raw.name };
    });
  }

  private stacks(): Stacks[] {
    return this.once("stacks", () => {
      const inOrder = (i: Ini) => Object.entries(i["containers"] ?? {}).sort((a, b) => Number(a[0]) - Number(b[0])).map((x) => x[1]);
      const ext = [...this.index("extruders", ".extruder.cfg").values()].map((f) => readIni(readFileSync(f, "utf8")));
      return [...this.index("machine_instances", ".global.cfg").values()].map((f) => {
        const ini = readIni(readFileSync(f, "utf8")), name = ini["general"]?.["name"] ?? idOfFile(f), id = ini["general"]?.["id"] ?? idOfFile(f);
        const own = ext.filter((e) => e["metadata"]?.["machine"] === id && e["metadata"]?.["enabled"] !== "False").sort((a, b) => Number(a["metadata"]?.["position"]) - Number(b["metadata"]?.["position"]));
        return { id, name, global: inOrder(ini), extruder: own[0] ? inOrder(own[0]) : [], count: own.length, position: Number(own[0]?.["metadata"]?.["position"] ?? 0), ini };
      });
    });
  }
  /** The id of the printer last used in Cura, which a new name doesn't change (cura/Settings/MachineManager.py sets it to the stack's getId()). */
  private activeId(prefs: string | undefined): string | undefined {
    return prefs ? readIni(prefs)["cura"]?.["active_machine"] : undefined;
  }

  /** Qualities of a printer with its nozzle, and the materials that have any (cura/Machines/MachineNode.py, MaterialNode.py). */
  private choices(s: Stacks) {
    const def = s.global.at(-1)!, d = this.definition(def), has = (k: string, or: boolean) => (d.meta[k] === undefined ? or : /^true$/i.test(String(d.meta[k])));
    // Without qualities of its own a printer takes Cura's general ones.
    const ownQualities = has("has_machine_quality", false), qdef = ownQualities ? String(d.meta["quality_definition"] ?? def) : "fdmprinter";
    const nozzle = this.byId("variants", s.extruder[5] ?? "");
    const all = this.containers("quality").filter((q) => q.meta["definition"] === qdef && q.meta["type"] === "quality");
    const general = (l: Container[]) => l.filter((q) => q.meta["global_quality"] === "True"), these = general(all);
    const globals = these.length ? these : general(this.containers("quality").filter((q) => q.meta["definition"] === "fdmprinter" && q.meta["type"] === "quality"));
    const own = all.filter((q) => q.meta["global_quality"] !== "True" && (!q.meta["variant"] || q.meta["variant"] === nozzle?.name));
    const materials = has("has_materials", true), now = s.extruder[4] ?? "";
    return { def, d, nozzle, globals, own, materials, nowMat: !materials && now.startsWith("empty") ? NO_MATERIAL : this.materialOf(now, def),
      /** Where a material without a profile takes the general quality. */ generalToo: !ownQualities || !materials || !has("has_variants", false) };
  }
  /**
   * The profiles a material takes: made for it, else for the plain one it is a kind of (generic_pla for generic_pla_175),
   * else for one of the same type, of its brand first, else the general ones where the printer goes by those. Where
   * several materials of the type have their own, Cura takes whichever it read last: none here.
   */
  private forMaterial(c: ReturnType<CuraProfiles["choices"]>, m: Material): Container[] {
    const ids = [...new Set(c.own.map((q) => q.meta["material"]).filter((x): x is string => !!x))], of = (id: string) => c.own.filter((q) => q.meta["material"] === id);
    const named = ids.filter((x) => m.id === x || m.id.startsWith(`${x}_`)).sort((a, b) => b.length - a.length)[0];
    if (named) return of(named);
    const alike = this.materials().filter((x) => m.type && x.type === m.type && ids.includes(x.id)), brand = alike.filter((x) => x.brand === m.brand), kin = brand.length ? brand : alike;
    if (kin.length) return kin.length === 1 ? of(kin[0]!.id) : [];
    return c.generalToo ? [...c.own.filter((q) => !q.meta["material"]), ...c.globals] : [];
  }
  /** The materials to choose from: Cura's with a profile made for them, the person's own with any, and always the one chosen now. */
  private usable(c: ReturnType<CuraProfiles["choices"]>): Material[] {
    if (c.nowMat === NO_MATERIAL) return [NO_MATERIAL];
    const out = c.d.meta["exclude_materials"] as string[] | undefined, width = c.nowMat?.diameter, mine = this.index("materials", ".xml.fdm_material");
    const made = c.own.some((q) => q.meta["material"]);
    return this.materials().filter((m) => m === c.nowMat || ((!width || m.diameter === width) && !out?.includes(m.id)
      && (!made || mine.get(m.id)!.startsWith(this.settings) || c.own.some((q) => q.meta["material"] && (m.id === q.meta["material"] || m.id.startsWith(`${q.meta["material"]}_`)))) && this.forMaterial(c, m).length > 0));
  }

  /** A material's name to choose it by: with its file's behind it where two have the same. */
  private nameIn(all: Material[]): (m: Material) => string {
    return (m) => (all.some((x) => x !== m && x.name.toLowerCase() === m.name.toLowerCase()) ? `${m.name} (${m.id})` : m.name);
  }

  printers(prefs?: string): CuraPrinter[] {
    const active = this.activeId(prefs);
    return this.stacks().map((s) => {
      const c = this.choices(s), mat = c.nowMat, now = this.qualityNow(s), bed = this.bedNow(s, c.d.settings), intent = this.byId("intent", s.extruder[2] ?? ""), profile = this.profileOf(s), materials = this.usable(c), called = this.nameIn(materials);
      const qualities = (m: Material) => {
        const types = new Set(this.forMaterial(c, m).map((q) => q.meta["quality_type"])), names = c.globals.filter((q) => types.has(q.meta["quality_type"])).map((q) => q.name);
        return m === mat && now && !names.includes(now.name) ? [now.name, ...names] : names;
      };
      return {
        name: s.name, definition: c.def, ...(c.nozzle ? { nozzle: c.nozzle.name } : {}), extruders: s.count,
        now: { ...(mat ? { material: called(mat) } : {}), ...(now ? { quality: now.name } : {}), ...(intent ? { intent: intent.name } : {}), ...(profile ? { profile } : {}) },
        materials: materials.map((m) => ({ name: called(m), qualities: qualities(m) })), active: s.id === active, ...(bed ? { bed } : {}),
      };
    });
  }

  /** The bed of a printer as it is set up now; none when that can't be worked out. */
  private bedNow(s: Stacks, def: Map<string, Definition>): Bed | undefined {
    const from = (kind: string, id: string | undefined) => (id ? this.byId(kind, id)?.values ?? {} : {});
    const g: Layers = { over: [from("user", s.global[0]), from("quality_changes", s.global[1]), from("definition_changes", s.global[6])], def }, v = new Values(g, g, {});
    try { return bedOf((k) => (BED_KEYS.includes(k) && def.has(k) ? pyText(v.global(k)) : undefined)); } catch { return undefined; }
  }
  /** The quality chosen in Cura now, also when that is none. */
  private qualityNow(s: Stacks): Container | undefined {
    const id = s.global[3] ?? "";
    return id.startsWith("empty") ? NO_QUALITY : this.byId("quality", id);
  }
  /** The name of the person's own quality profile in use, if one is. */
  private profileOf(s: Stacks): string | undefined {
    const id = [s.global[1], s.extruder[1]].find((x) => x && !x.startsWith("empty"));
    return id && (this.byId("quality_changes", id)?.name ?? id);
  }

  /** Every setting's value for a choice; what isn't named is what is chosen in Cura now. */
  resolve(choice: CuraChoice = {}, prefs?: string): Resolved {
    const all = this.stacks(), active = this.activeId(prefs);
    if (!all.length) throw new Which("Cura has no printer set up yet: open Cura once and add yours.", []);
    const s = choice.printer ? pick(all, (x) => x.name, choice.printer, "printer") : (all.length === 1 ? all[0]! : all.find((x) => x.id === active));
    if (!s) throw new Which("Which printer?", all.map((x) => x.name));
    if (s.count !== 1) throw new CantWorkOut(`${s.name} has ${s.count} extruders in use in Cura; Qixi can slice only for one so far. Slice it in Cura`);
    // The engine is told of one extruder, the first: another one's nozzle offset and start code would be lost.
    if (s.position !== 0) throw new CantWorkOut(`${s.name} prints with extruder ${s.position + 1} in Cura; Qixi can slice only for the first one so far. Slice it in Cura`);
    if (s.global.length !== 8 || s.extruder.length !== 8) throw new CantWorkOut(`${s.name} is kept in a way this Qixi doesn't know (Cura 5.8.1 was looked at)`);
    const c = this.choices(s);
    // The material.
    const { nowMat } = c, usable = this.usable(c), called = this.nameIn(usable), is = (name: string | undefined, want: string) => name?.toLowerCase() === want.trim().toLowerCase();
    const mat = choice.material && !is(nowMat && called(nowMat), choice.material) ? pick(usable, called, choice.material, "material") : nowMat;
    if (!mat) throw new Which(`Which material? ${s.extruder[4]!.startsWith("empty") ? `None is chosen in Cura for ${s.name}.` : `The one chosen in Cura for ${s.name} ("${s.extruder[4]}") isn't there any more.`}`, usable.map(called));
    // The quality: the printer's part and the extruder's.
    const profiles = this.forMaterial(c, mat), nowG = this.qualityNow(s);
    const offered = c.globals.filter((q) => profiles.some((p) => p.meta["quality_type"] === q.meta["quality_type"]));
    const globalQ = choice.quality && !(mat === nowMat && is(nowG?.name, choice.quality)) ? pick(offered, (q) => q.name, choice.quality, "quality") : nowG;
    if (!globalQ) throw new Which(`Which quality? None is chosen in Cura for ${s.name}.`, offered.map((q) => q.name));
    const asInCura = mat === nowMat && globalQ.id === nowG?.id;
    if (!asInCura) {
      for (const id of [s.global[1]!, s.extruder[1]!]) if (!id.startsWith("empty")) throw new CantWorkOut(`${s.name} uses a profile of your own in Cura ("${this.profileOf(s)}"); it goes with one material and quality, so choose others in Cura, or slice with what is chosen there`);
    }
    const extruderQ = asInCura ? this.byId("quality", s.extruder[3]!) : profiles.find((p) => p.meta["quality_type"] === globalQ.meta["quality_type"]);
    if (!extruderQ && !(asInCura && s.extruder[3]!.startsWith("empty"))) throw new Which(`Cura has no "${globalQ.name}" for ${mat.name}.`, offered.map((q) => q.name));
    const intent = asInCura ? this.byId("intent", s.extruder[2]!) : undefined;

    const need = (kind: string, id: string): Record<string, string> => {
      if (id.startsWith("empty")) return {};
      const x = this.byId(kind, id);
      if (!x) throw new CantWorkOut(`Cura's "${id}" (${kind.replace("_", " ")}) isn't where it was looked for`);
      return x.values;
    };
    const machine = mat.machines.find((m) => m.products.some((p) => p === c.def || p === c.d.name)), hotend = machine?.hotends.find((h) => h.id === c.nozzle?.name);
    const material = { ...mat.common, ...machine?.values, ...hotend?.values };
    const extruderDef = this.definition(s.extruder[7]!);
    const g: Layers = { over: [need("user", s.global[0]!), need("quality_changes", s.global[1]!), asInCura ? need("intent", s.global[2]!) : {}, globalQ.values, {}, need("variants", s.global[5]!), need("definition_changes", s.global[6]!)], def: c.d.settings };
    const e: Layers = { over: [need("user", s.extruder[0]!), need("quality_changes", s.extruder[1]!), intent?.values ?? {}, extruderQ?.values ?? {}, material, need("variants", s.extruder[5]!), need("definition_changes", s.extruder[6]!)], def: extruderDef.settings, next: g };
    const v = new Values(g, e, material);

    const global: Record<string, string> = {}, extruder: Record<string, string> = {}, failed: string[] = [];
    const take = (into: Record<string, string>, key: string, get: () => PyValue) => { try { into[key] = pyText(get()); } catch (err) { failed.push(`${key} (${(err as Error).message})`); } };
    for (const k of c.d.settings.keys()) take(global, k, () => v.global(k));
    for (const k of new Set([...c.d.settings.keys(), ...extruderDef.settings.keys()])) {
      if (perExtruder(c.d.settings.get(k) ?? extruderDef.settings.get(k))) take(extruder, k, () => v.extruder(k));
    }
    if (failed.length) throw new CantWorkOut(`Cura's value of ${failed.length === 1 ? "one setting" : `${failed.length} settings`} couldn't be worked out, so nothing was sliced: ${failed.slice(0, 4).join("; ")}`);
    if (mat.guid) extruder["material_guid"] = mat.guid;

    // Start and end G-code: {setting} becomes its value; the bed and nozzle are heated first unless the start code does it.
    const tokens: Record<string, string> = { ...global, ...extruder, material_name: mat.name, quality_name: globalQ.name, print_bed_temperature: extruder["material_bed_temperature"] ?? global["material_bed_temperature"]!, print_temperature: extruder["material_print_temperature"]!, travel_speed: extruder["speed_travel"]!, initial_extruder_nr: "0" };
    const start = global["machine_start_gcode"]!.replace(/;.+?(\n|$)/g, "\n");
    const names = (l: string) => new RegExp(`\\{(${l})(,\\s?\\w+)?\\}`);
    if (names("material_bed_temperature|material_bed_temperature_layer_0").test(start)) global["material_bed_temp_prepend"] = "False";
    if (names("material_print_temperature|material_print_temperature_layer_0|default_material_print_temperature|material_initial_print_temperature|material_final_print_temperature|material_standby_temperature|print_temperature").test(start)) global["material_print_temp_prepend"] = "False";
    const fill = (code: string) => code.replace(/\{([^{}]*)\}/g, (whole, inner: string) => {
      const key = /^\s*(\w+)\s*(?:,\s*0\s*)?$/.exec(inner)?.[1];
      if (!key || !Object.hasOwn(tokens, key)) throw new CantWorkOut(`the printer's start or end G-code in Cura has ${whole}, which isn't known here`);
      return tokens[key]!;
    });
    for (const [o, k] of [[global, "machine_start_gcode"], [global, "machine_end_gcode"], [extruder, "machine_extruder_start_code"], [extruder, "machine_extruder_end_code"]] as const) if (o[k]) o[k] = fill(o[k]);

    // Named as Cura's window names them.
    const changed = ([[s.global[0]!, global], [s.extruder[0]!, extruder]] as const).flatMap(([id, at]) => Object.keys(need("user", id)).filter((k) => at[k] !== undefined).map((k) => {
      const d = c.d.settings.get(k) ?? extruderDef.settings.get(k), v = at[k]!;
      return `${d?.label ?? k} ${v.length > 60 ? `${v.slice(0, 60)}…` : v}${d?.unit ? ` ${d.unit}` : ""}`;
    }));
    const profile = this.profileOf(s);

    return {
      printer: s.name, material: called(mat), quality: globalQ.name, ...(intent ? { intent: intent.name } : {}), ...(c.nozzle ? { nozzle: c.nozzle.name } : {}), ...(profile ? { profile } : {}), changed: [...new Set(changed)], other: !asInCura, global, extruder,
      ...(mat.density ? { density: mat.density } : {}), ...(mat.diameter ? { diameter: mat.diameter } : {}),
      bed: bedOf((k) => global[k]),
    };
  }
}

const BED_KEYS = ["machine_width", "machine_depth", "machine_height", "machine_shape", "machine_center_is_zero"];
function bedOf(get: (key: string) => string | undefined): Bed {
  const size = (k: string) => { const n = Number(get(k)); if (!(n > 0)) throw new CantWorkOut(`Cura gives no ${k.replace("_", " ")}`); return n; };
  return { x: size("machine_width"), y: size("machine_depth"), z: size("machine_height"), round: get("machine_shape") === "elliptic", middle: get("machine_center_is_zero") === "True" };
}

/** A setting that doesn't say may be set per extruder (cura/CuraApplication.py: settable_per_extruder is true by default). */
const perExtruder = (d: Definition | undefined) => !(d?.settable_per_extruder === false || (typeof d?.settable_per_extruder === "string" && /^false$/i.test(d.settable_per_extruder)));

interface Layers { over: Record<string, string>[]; def: Map<string, Definition>; next?: Layers }

/** The values of one printer with one extruder. */
class Values {
  private done = new Map<string, PyValue>();
  private busy = new Set<string>();
  private g: Layers;
  private e: Layers;
  private material: Record<string, string>;
  constructor(g: Layers, e: Layers, material: Record<string, string>) { this.g = g; this.e = e; this.material = material; }

  global(key: string): PyValue {
    // `resolve` first, unless the person set it (their own value, or a profile of theirs) or it is being worked out.
    const r = this.g.def.get(key)?.resolve;
    if (r !== undefined && r !== null && r !== "" && !(key in this.g.over[0]!) && !(key in this.g.over[1]!) && !this.busy.has(`r ${key}`)) {
      return this.keep(`r ${key}`, () => { const v = this.text(r, key, "g"); return v === null ? this.plain(key) : v; });
    }
    return this.keep(`g ${key}`, () => this.plain(key));
  }
  /** Raft, brim, support and the like belong to the extruder that prints them (`limit_to_extruder`): its value counts for the whole print (GlobalStack.py getProperty). */
  private plain(key: string): PyValue {
    const d = this.g.def.get(key), limit = d?.limit_to_extruder;
    if (limit !== undefined && perExtruder(d)) {
      const n = Number(typeof limit === "string" ? this.text(limit, key, "g") : limit);
      if (Number.isNaN(n)) throw new CantWorkOut(`which extruder ${key} belongs to isn't known`);
      if (n >= 0) return this.extruder(key);
    }
    return this.raw(this.g, key, "g");
  }
  extruder(key: string): PyValue {
    if (!perExtruder(this.g.def.get(key) ?? this.e.def.get(key))) return this.global(key);
    return this.keep(`e ${key}`, () => this.raw(this.e, key, "e"));
  }
  private keep(id: string, make: () => PyValue): PyValue {
    if (this.done.has(id)) return this.done.get(id)!;
    if (this.busy.has(id)) throw new CantWorkOut(`${id.slice(2)} depends on itself`);
    this.busy.add(id);
    try {
      const v = make();
      // While a `resolve` is being worked out the same key gives its plain value: kept only when nothing is.
      if (![...this.busy].some((b) => b !== id && b.startsWith("r "))) this.done.set(id, v);
      return v;
    } finally { this.busy.delete(id); }
  }
  /** The first container that has it, then the definition, then the next stack. */
  private raw(l: Layers, key: string, as: "g" | "e"): PyValue {
    for (const o of l.over) if (Object.hasOwn(o, key)) return this.fromFile(o[key]!, key, as);
    const d = l.def.get(key);
    if (d && (d.value !== undefined || d.default_value !== undefined)) return d.value !== undefined ? this.text(d.value, key, as) : (d.default_value as PyValue);
    if (l.next) return this.raw(l.next, key, as);
    throw new CantWorkOut(`Cura has no setting "${key}"`);
  }
  private fromFile(s: string, key: string, as: "g" | "e"): PyValue {
    if (s.startsWith("=")) return this.text(s.slice(1), key, as);
    const type = (this.g.def.get(key) ?? this.e.def.get(key))?.type;
    if (type === "bool") return /^true$/i.test(s);
    if (type === "float" || type === "int") { const n = Number(s); if (s === "" || Number.isNaN(n)) throw new CantWorkOut(`"${s}" isn't a number`); return n; }
    if (type === "polygon" || type === "polygons" || type === "[int]") return evaluate(s, { value: (n) => { throw new CantWorkOut(`${n} in a list`); } });
    return s;
  }
  /** A definition's `value` or `resolve`: text is an expression, anything else is itself. */
  private text(v: unknown, _key: string, as: "g" | "e"): PyValue {
    if (typeof v !== "string") return v as PyValue;
    const get = (k: string) => (as === "g" ? this.global(k) : this.extruder(k));
    const inExtruder = (k: PyValue): PyValue => this.keep(`x ${String(k)}`, () => this.raw(this.e, String(k), "e"));
    return evaluate(v, {
      value: get,
      functions: {
        resolveOrValue: (k) => this.global(String(k)),
        extruderValue: (_i, k) => { const x = inExtruder(k!); return typeof x === "string" ? x.toLowerCase() : x; },
        extruderValues: (k) => [inExtruder(k!)],
        defaultExtruderPosition: () => "0",
        anyExtruderNrWithOrDefault: () => "0",
        anyExtruderWithMaterial: () => "0",
      },
    });
  }
}
