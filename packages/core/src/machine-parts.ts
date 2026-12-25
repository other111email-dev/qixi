/**
 * Generated machine parts in the standard hardware (batch 43 n2, Niulang 0244): the `qixi.machine-parts` generator and
 * its cells, beside the fasteners and the connector housings: spur gear, gear rack, timing pulley and compression spring.
 * The output is the same **solid recipe**, with outlines (`path`, gear-teeth.ts) and a helix sweep added, so Niulang
 * builds it as an ordinary feature tree and the Library window previews it the same way.
 *
 * **Where the numbers come from.** Everything a standard gives is taken from it and named here; everything it doesn't
 * give is an input the person sets, said so in its description (its default only makes a first shape to look at).
 *  - Tooth form of gears and racks: ISO 53:1998, basic rack type A. Modules: ISO 54:1996 (series I and II), read 2026-12-23
 *    in IS 2535-2:2004, "identical" (https://archive.org/stream/gov.in.is.2535.2.2004/is.2535.2.2004_djvu.txt); under 1 mm,
 *    which ISO 54 doesn't cover, DIN 780 series I (https://de.wikipedia.org/wiki/Modul_(Zahnrad), read the same day).
 *    Width, bore, a rack's height and the backlash: inputs.
 *  - Fewest teeth: 9. With fewer, an ISO 53 gear is undercut so far that less than one pair of teeth is always in touch,
 *    even on a rack (contact ratio, worked out in gear-teeth.ts: 9 teeth 1.00, 8 under 1), so it can't run evenly.
 *  - Pulleys: ISO 5294:1989 pitches MXL, XL, L, H (gear-teeth.ts cites the copy read): groove and the distance `a` from the
 *    belt's pitch line to the outside. The groove width is between the bottom's sharp corners (figure 2), the bottom radius
 *    its largest and the tip radius its nominal, as in the clear prints of the 1979, 1989 and 2012 editions (batch 43 rnum;
 *    iTeh's previews, cdn.standards.iteh.ai/samples/11296, 11297 and 56003). Tooth counts are those
 *    pulleys are offered in to ISO 5294 (TraceParts' catalogue pages, read the same day). No flanges. GT2, HTD and T profiles
 *    aren't here: no public source of their numbers was found.
 *  - Springs: EN 13906-1:2013's range for cold coiled springs (wire to 20 mm, at least 2 active coils, coil ratio D / d from
 *    4 to 20: its table 1, read in iTeh's preview of SIST EN 13906-1:2014; DIN's English web page says 4 to 12, its German
 *    one 4 to 20), one closed coil at each end. The free length is L = p·n + 2d with ground ends and p·n + 3d without
 *    (Shigley's Mechanical Engineering Design, table 10-1), which gives the pitch p. The rate needs the wire's material: not worked out here.
 *
 * Pure and versioned (D0369): raise MACHINE_PART_GENERATOR_VERSION whenever a change here changes any recipe.
 * Portable (D0019).
 */
import { FRAME_PROFILES, frameProfile, sectionBox, sectionOutline, sizeWords } from "./frame-profiles.ts";
import type { KeyDim, Profile, RecipeRef, RecipeStep, SolidRecipe } from "./fasteners.ts";
import { registerGenerator, type BuiltinGenerator } from "./generators.ts";
import { BASIC_RACK, contactRatio, gearOutline, gearSpace, type Groove, pulleyOutline, rackOutline, tipWidth } from "./gear-teeth.ts";
import { LibraryCell, type LibraryCellInput } from "./library.ts";
import type { Provenance } from "./provenance.ts";

export const MACHINE_PART_GENERATOR_ID = "qixi.machine-parts";
export const MACHINE_PART_GENERATOR_VERSION = 1;

/** ISO 54:1996, table 1. */
export const MODULES_I = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 25, 32, 40, 50];
export const MODULES_II = [1.125, 1.375, 1.75, 2.25, 2.75, 3.5, 4.5, 5.5, 6.5, 7, 9, 11, 14, 18, 22, 28, 36, 45];
/** DIN 780 series I, under 1 mm. */
export const MODULES_SMALL = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
export const MIN_TEETH = 9;
/** What the drawing and the engine still do quickly; not a limit of any standard. */
export const MAX_TEETH = 200;

/** ISO 5294:1989, table 2, mm and degrees; `a2` is twice the distance from the belt's pitch line to the pulley's outside. */
export const PULLEYS: Record<string, { pitch: number; groove: Groove; a2: number; teeth: [number, number] }> = {
  MXL: { pitch: 2.032, groove: { width: 0.84, depth: 0.69, angle: 20, bottomRadius: 0.25, tipRadius: 0.13 }, a2: 0.508, teeth: [10, 72] },
  XL: { pitch: 5.08, groove: { width: 1.32, depth: 1.65, angle: 25, bottomRadius: 0.41, tipRadius: 0.64 }, a2: 0.508, teeth: [10, 72] },
  L: { pitch: 9.525, groove: { width: 3.05, depth: 2.67, angle: 20, bottomRadius: 1.19, tipRadius: 1.17 }, a2: 0.762, teeth: [10, 84] },
  H: { pitch: 12.7, groove: { width: 4.19, depth: 3.05, angle: 20, bottomRadius: 1.6, tipRadius: 1.6 }, a2: 1.372, teeth: [14, 120] },
};

export type MachineKind = "gear" | "rack" | "pulley" | "spring" | "bar";
export type MachineInputs = { kind: MachineKind } & Record<string, string>;

/** What a mate needs to mesh a part with teeth; a gear's and a pulley's tooth 1 points along the part's +x, a rack's spaces are at whole pitches from x = 0. */
export type Wheel =
  | { kind: "gear"; module: number; teeth: number; pitchDiameter: number; backlash: number }
  | { kind: "rack"; module: number; teeth: number; pitch: number; height: number; backlash: number }
  | { kind: "pulley"; belt: string; pitch: number; teeth: number; pitchDiameter: number };

const r4 = (v: number) => +v.toFixed(4);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** An input as a number, in words when it isn't one. */
function num(v: MachineInputs, name: string, words: string, o: { whole?: boolean; from?: number; over?: number } = {}): number {
  const raw = v[name] ?? "", x = Number(raw.replace(/\s*mm$/, ""));
  if (!raw.trim() || !Number.isFinite(x)) throw new Error(`${words} must be a number, not "${raw}"`);
  if (o.whole && !Number.isInteger(x)) throw new Error(`${words} must be a whole number, not ${raw}`);
  if (o.from !== undefined && x < o.from) throw new Error(`${words} must be at least ${o.from}, not ${raw}`);
  if (o.over !== undefined && !(x > o.over)) throw new Error(`${words} must be more than ${o.over}, not ${raw}`);
  return x;
}
const moduleOf = (v: MachineInputs) => {
  const m = num(v, "module", "The module", { over: 0 });
  if (![...MODULES_SMALL, ...MODULES_I, ...MODULES_II].includes(m)) throw new Error(`Module ${m} isn't one of ISO 54's (or DIN 780's, under 1)`);
  return m;
};
const teethOf = (v: MachineInputs, lo: number, hi: number) => {
  const z = num(v, "teeth", "The number of teeth", { whole: true });
  if (z < lo || z > hi) throw new Error(`The number of teeth must be ${lo} to ${hi}, not ${z}`);
  return z;
};
/**
 * The refs every wheel has: its two flat sides, its axis and its bore if there is one. The axis is always the z axis itself,
 * pointing up: a bore's own points into the hole, so a mate on it would turn the wheel over when the bore goes to 0.
 */
const wheelRefs = (bore: number): RecipeRef[] => [
  { name: "bottom face", step: 0, face: "start", role: "plane" }, { name: "top face", step: 0, face: "end", role: "plane" },
  { name: "axis", step: 0, face: "z-axis", role: "axis" }, ...(bore ? [{ name: "bore", step: 0, face: { side: "bore" }, role: "axis" } as const] : []),
];
const boreProfile = (bore: number) => (bore ? [{ id: "bore", circle: bore }] : []);

function gear(v: MachineInputs): SolidRecipe {
  const m = moduleOf(v), z = teethOf(v, MIN_TEETH, MAX_TEETH);
  const width = num(v, "width", "The width", { over: 0 }), bore = num(v, "bore", "The bore", { from: 0 }), backlash = num(v, "backlash", "The backlash", { from: 0 });
  const g = gearSpace(m, z, backlash);
  if (tipWidth(g, z) <= 0) throw new Error(`With ${backlash} mm backlash the teeth of a module ${m} gear come to a point: take less`);
  if (bore >= 2 * g.rf) throw new Error(`The bore (${bore} mm) must be smaller than the root diameter (${r4(2 * g.rf)} mm)`);
  const d = r4(2 * g.r);
  return {
    id: slug(`gear-m${m}-z${z}-w${width}-b${bore}${backlash ? `-j${backlash}` : ""}`), title: `Spur gear module ${m}, ${z} teeth, ${width} wide${bore ? `, bore ${bore}` : ""}`, family: "machine-gear",
    steps: [{ op: "pad", title: "Gear", at: 0, dir: 1, length: width, profiles: [{ id: "tooth", path: gearOutline(g, z) }, ...boreProfile(bore)] }],
    refs: wheelRefs(bore), threads: [],
    dims: { module: m, teeth: z, width, bore, backlash, pitchDiameter: d, tipDiameter: r4(2 * g.ra), rootDiameter: r4(2 * g.rf), baseDiameter: r4(2 * g.rb) },
    zMin: 0, zMax: width, wheel: { kind: "gear", module: m, teeth: z, pitchDiameter: d, backlash },
    about: `Pitch Ø ${d} mm, outside Ø ${r4(2 * g.ra)} mm. It runs with any module ${m} gear or rack from here: a gear with z teeth ${r4(m / 2)} × (${z} + z) mm between the axes, a rack with its pitch line ${r4(g.r)} mm from the axis${backlash ? "" : ". The teeth fit with no play: give a backlash for a gear you'll make"}.`,
  };
}

function rack(v: MachineInputs): SolidRecipe {
  const m = moduleOf(v), z = teethOf(v, 1, MAX_TEETH);
  const width = num(v, "width", "The width", { over: 0 }), height = num(v, "height", "The height"), backlash = num(v, "backlash", "The backlash", { from: 0 });
  if (height <= BASIC_RACK.dedendum * m) throw new Error(`The height (${height} mm, back to pitch line) must be more than the teeth go below the pitch line (${r4(BASIC_RACK.dedendum * m)} mm)`);
  const p = Math.PI * m, L = r4(z * p);
  if (p / 2 - backlash - 2 * m * Math.tan((BASIC_RACK.angle * Math.PI) / 180) <= 0) throw new Error(`With ${backlash} mm backlash the teeth of a module ${m} rack come to a point: take less`);
  return {
    id: slug(`rack-m${m}-z${z}-w${width}-h${height}${backlash ? `-j${backlash}` : ""}`), title: `Gear rack module ${m}, ${z} teeth, ${width} wide, ${height} high`, family: "machine-rack",
    steps: [{ op: "pad", title: "Rack", at: 0, dir: 1, length: width, profiles: [{ id: "tooth", path: rackOutline(m, z, height, backlash) }] }],
    refs: [
      { name: "bottom face", step: 0, face: "start", role: "plane" }, { name: "top face", step: 0, face: "end", role: "plane" },
      { name: "back face", step: 0, face: { side: "tooth-back" }, role: "plane" },
      { name: "end 1", step: 0, face: { side: "tooth-end1" }, role: "plane" }, { name: "end 2", step: 0, face: { side: "tooth-end2" }, role: "plane" },
    ],
    threads: [], dims: { module: m, teeth: z, width, height, backlash, length: L, pitch: r4(p) },
    zMin: 0, zMax: width, wheel: { kind: "rack", module: m, teeth: z, pitch: p, height, backlash },
    about: `${L} mm long (${z} × ${r4(p)} mm). It runs with any module ${m} gear from here: the back face half the gear's pitch Ø + ${height} mm from its axis. Its ends are in the middle of a space, so two racks end to end carry on.`,
  };
}

function pulley(v: MachineInputs): SolidRecipe {
  const belt = String(v["pitch"] ?? "").toUpperCase(), s = Object.hasOwn(PULLEYS, belt) ? PULLEYS[belt]! : undefined;
  if (!s) throw new Error(`No belt pitch ${v["pitch"]}: ${Object.keys(PULLEYS).join(", ")}`);
  const z = teethOf(v, ...s.teeth);
  const width = num(v, "width", "The width", { over: 0 }), bore = num(v, "bore", "The bore", { from: 0 });
  const d = (z * s.pitch) / Math.PI, out = d - s.a2, root = out - 2 * s.groove.depth;
  if (bore >= root) throw new Error(`The bore (${bore} mm) must be smaller than the diameter under the grooves (${r4(root)} mm)`);
  return {
    id: slug(`pulley-${belt}-z${z}-w${width}-b${bore}`), title: `Timing pulley ${belt}, ${z} teeth, ${width} wide${bore ? `, bore ${bore}` : ""}`, family: "machine-pulley",
    steps: [{ op: "pad", title: "Pulley", at: 0, dir: 1, length: width, profiles: [{ id: "tooth", path: pulleyOutline(s.groove, z, out / 2) }, ...boreProfile(bore)] }],
    refs: wheelRefs(bore), threads: [],
    dims: { pitch: s.pitch, teeth: z, width, bore, pitchDiameter: r4(d), outsideDiameter: r4(out), rootDiameter: r4(root) },
    zMin: 0, zMax: width, wheel: { kind: "pulley", belt, pitch: s.pitch, teeth: z, pitchDiameter: r4(d) },
    about: `For ${belt} belts (${s.pitch} mm pitch): pitch Ø ${r4(d)} mm, outside Ø ${r4(out)} mm, no flanges. It runs with any ${belt} pulley.`,
  };
}

function spring(v: MachineInputs): SolidRecipe {
  const wire = num(v, "wire", "The wire diameter", { over: 0 }), outside = num(v, "outside", "The outside diameter", { over: 0 });
  const length = num(v, "length", "The free length", { over: 0 }), coils = num(v, "coils", "The number of active coils", { from: 2 });
  const ground = v["ends"] !== "closed", left = v["hand"] === "left";
  const D = r4(outside - wire), c = D / wire;
  if (wire > 20) throw new Error(`EN 13906-1 covers cold coiled springs of wire up to 20 mm, not ${wire}`);
  if (c < 4 || c > 20) throw new Error(`The coil ratio (mean diameter ${D} / wire ${wire}) is ${r4(c)}: EN 13906-1 covers 4 to 20`);
  const p = (length - (ground ? 2 : 3) * wire) / coils;
  const solid = r4((coils + (ground ? 2 : 3)) * wire);
  if (p <= wire) throw new Error(`${coils} active coils of ${wire} mm wire don't fit in ${length} mm: the coils touch at ${solid} mm (solid length)`);
  // The wire's centre: one closed coil (each turn on the next), the active coils, one closed coil. Ground ends are cut
  // through the middle of the wire, so half of it is left at the tip.
  const z0 = ground ? 0 : wire / 2, way = left ? -1 : 1, R = D / 2;
  const coil = (title: string, at: number, turnsBefore: number, pitch: number, turns: number): RecipeStep => ({
    op: "sweep", title, at: r4(at), dir: 1, length: r4(pitch * turns), profiles: [{ id: "wire", circle: wire }],
    helix: { pitch: r4(pitch), radius: R, start: r4((((way * turnsBefore * 360) % 360) + 360) % 360), leftHanded: left },
  });
  const steps: RecipeStep[] = [coil("First coil", z0, 0, wire, 1), coil("Active coils", z0 + wire, 1, p, coils), coil("Last coil", z0 + wire + p * coils, 1 + coils, wire, 1)];
  const refs: RecipeRef[] = [{ name: "axis", step: 0, face: "z-axis", role: "axis" }];
  if (ground) {
    const all = r4(outside + 2 * wire);
    steps.push({ op: "pocket", title: "Ground bottom", at: -wire, dir: 1, length: wire, profiles: [{ id: "wheel", circle: all }] });
    steps.push({ op: "pocket", title: "Ground top", at: r4(length + wire), dir: -1, length: wire, profiles: [{ id: "wheel", circle: all }] });
    refs.push({ name: "bottom face", step: 3, face: "end", role: "plane" }, { name: "top face", step: 4, face: "end", role: "plane" });
  }
  return {
    id: slug(`spring-d${wire}-od${outside}-l${length}-n${coils}${ground ? "" : "-closed"}${left ? "-left" : ""}`),
    title: `Compression spring ${wire} × ${outside} × ${length}, ${coils} active coils${ground ? "" : ", ends not ground"}${left ? ", left hand" : ""}`, family: "machine-spring",
    steps, refs, threads: [], dims: { wire, outside, mean: D, inside: r4(outside - 2 * wire), length, coils, totalCoils: coils + 2, pitch: r4(p), solidLength: solid },
    zMin: 0, zMax: length,
    about: `Inside Ø ${r4(outside - 2 * wire)} mm, pitch ${r4(p)} mm, ${coils + 2} coils in all, solid at ${solid} mm. Drawn at its free length; its rate needs the wire's material and isn't worked out.`,
  };
}

/** One straight bar of a frame profile (Niulang 0254, frame-profiles.ts), its section on z = 0 as a frame's member has it. */
function bar(v: MachineInputs): SolidRecipe {
  const k = frameProfile(v["cell"] ?? "", v["size"]), length = num(v, "length", "The length", { over: 0 }), s = k.row.section;
  const o = sectionOutline(s), [w, h] = sectionBox(s);
  // A sketch's elements each have their own id: edges of one face are numbered.
  const outline = (p: ReturnType<typeof sectionOutline>["outer"], id: string): Profile => {
    const seen = new Map<string, number>();
    return { id, path: { from: p.from, segs: p.segs.map((q) => { const n = (seen.get(q.id) ?? 0) + 1; seen.set(q.id, n); return { ...q, id: n > 1 ? `${q.id}-${n}` : q.id }; }) } };
  };
  const profiles: Profile[] = s.kind === "round-tube" ? [{ id: "outside", circle: s.d }, { id: "inside", circle: s.d - 2 * s.t }]
    : [outline(o.outer, "bar"), ...o.holes.map((p, i): Profile => (s.kind === "t-slot" ? { id: "bore", circle: s.bore } : outline(p, `hole${i + 1}`)))];
  return {
    id: slug(`${k.cell}-${k.row.size}-l${length}`), title: `${k.title} ${sizeWords(k.row.size)}, ${length} long`, family: "machine-bar",
    steps: [{ op: "pad", title: "Bar", at: 0, dir: 1, length, profiles }],
    refs: [{ name: "end 1", step: 0, face: "start", role: "plane" }, { name: "end 2", step: 0, face: "end", role: "plane" }, { name: "axis", step: 0, face: "z-axis", role: "axis" }],
    threads: [], dims: { length, width: w, height: h }, zMin: 0, zMax: length,
    about: `${k.title} to ${k.standard}${k.row.area ? `, cross-section ${k.row.area} cm² as published` : ""}.${s.kind === "t-slot" ? ` Its webs and corners are drawn simplified; ${k.row.area ? "its mass comes from the published cross-section" : "no cross-section is published, so its mass isn't given"}.` : ""}${k.row.note ? ` ${k.row.note}.` : ""} For several bars that meet at corners, with a cut list, use a frame (niulang_feature_add).`,
  };
}

const KINDS: Record<MachineKind, (v: MachineInputs) => SolidRecipe> = { gear, rack, pulley, spring, bar };
/** The recipe for one machine part (throws, in words, for inputs it can't be made with). */
export function machineRecipe(v: MachineInputs): SolidRecipe {
  const f = Object.hasOwn(KINDS, v.kind) ? KINDS[v.kind] : undefined;
  if (!f) throw new Error(`No machine part ${String(v.kind)}: ${Object.keys(KINDS).join(", ")}`);
  return f(v);
}

export const MACHINE_PART_GENERATOR: BuiltinGenerator<MachineInputs, SolidRecipe> = registerGenerator({
  id: MACHINE_PART_GENERATOR_ID, version: MACHINE_PART_GENERATOR_VERSION, kind: "builtin", view: "model3d",
  title: "Machine parts", description: "Spur gears and racks (ISO 53, ISO 54), timing pulleys (ISO 5294) and compression springs (EN 13906-1) as a solid recipe with named references",
  run: machineRecipe,
});

// ---------- Teeth together ----------

/**
 * What two parts with teeth are to each other: the distance their axes (or a gear's axis and a rack's pitch line) run at,
 * and what keeps them from running, in words. Undefined for two parts that never mesh (a gear and a pulley, two racks).
 */
export function meshOf(a: Wheel, b: Wheel): { kind: "gear" | "rack" | "belt"; distance?: number; problem?: string } | undefined {
  if (a.kind === "pulley" && b.kind === "pulley") return { kind: "belt", ...(a.belt !== b.belt ? { problem: `one is for ${a.belt} belts, the other for ${b.belt}: no belt runs on both` } : {}) };
  if (a.kind === "rack" && b.kind === "gear") return meshOf(b, a);
  if (a.kind !== "gear" || b.kind === "pulley") return undefined;
  const kind = b.kind;
  if (a.module !== b.module) return { kind, problem: `their teeth don't fit: module ${a.module} and module ${b.module}` };
  const g = gearSpace(a.module, a.teeth, a.backlash);
  const distance = r4(b.kind === "rack" ? g.r : (a.module * (a.teeth + b.teeth)) / 2);
  const contact = contactRatio(a.module, g, b.kind === "rack" ? "rack" : gearSpace(b.module, b.teeth, b.backlash));
  return { kind, distance, ...(contact < 1 ? { problem: `with ${a.teeth}${b.kind === "gear" ? ` and ${b.teeth}` : ""} teeth they lose touch between one tooth and the next (contact ratio ${contact.toFixed(2)}): use more teeth` } : {}) };
}

// ---------- The card ----------

/** A part's key dimensions on its model (Niulang D0141). */
export function machineKeyDims(r: SolidRecipe): KeyDim[] {
  const D = r.dims, z = r.zMax;
  const across = (name: string, d: number, at = z): KeyDim => ({ name, value: d, from: [-d / 2, 0, at], to: [d / 2, 0, at] });
  const up = (name: string, value: number, x: number, y: number): KeyDim => ({ name, value, from: [x, y, 0], to: [x, y, value] });
  // The bore at the bottom: at the top its label would lie on the outside diameter's. The pitch diameter is in the words.
  switch (r.family) {
    case "machine-gear": return [across("outside diameter", D["tipDiameter"]!), up("width", D["width"]!, D["tipDiameter"]! / 2, 0), ...(D["bore"] ? [across("bore", D["bore"], 0)] : [])];
    case "machine-pulley": return [across("outside diameter", D["outsideDiameter"]!), up("width", D["width"]!, D["outsideDiameter"]! / 2, 0), ...(D["bore"] ? [across("bore", D["bore"], 0)] : [])];
    case "machine-rack": return [
      { name: "length", value: D["length"]!, from: [0, -D["height"]!, z], to: [D["length"]!, -D["height"]!, z] },
      { name: "back to pitch line", value: D["height"]!, from: [0, -D["height"]!, z], to: [0, 0, z] },
      up("width", D["width"]!, 0, -D["height"]!),
    ];
    case "machine-bar": return [up("length", D["length"]!, D["width"]! / 2, 0), across("width", D["width"]!)];
    case "machine-spring": return [up("free length", D["length"]!, D["outside"]! / 2, 0), across("outside diameter", D["outside"]!), across("inside diameter", D["inside"]!, 0)];
  }
  return [];
}

// ---------- The cells ----------

/** Made by an agent from the sources named above; nobody has checked a part against a real one (D0016). */
const PROV: Provenance = {
  origin: "joint",
  createdBy: { kind: "agent", id: "batch-43-n2", model: "claude-opus-5-6", provider: "anthropic (cloud)", onBehalfOf: "Ben" },
  createdAt: "2026-12-23T08:00:00.000Z",
  verification: { level: "unverified", stale: false, history: [] },
};

type Params = NonNullable<LibraryCellInput["parameters"]>;
type Rules = NonNullable<LibraryCellInput["constraints"]>;
/** Said on every input no standard gives (its default only makes a first shape to look at). */
const OWN = "your choice";
const mm = (dflt: string, description: string, min = "0"): Params[string] => ({ type: "range", default: dflt, min, unit: "mm", description });
const MODULE_PARAM: Params[string] = {
  type: "choice", choices: [...MODULES_SMALL, ...MODULES_I, ...MODULES_II].sort((a, b) => a - b).map(String), default: "1", unit: "mm",
  labels: Object.fromEntries([...MODULES_II.map((m) => [String(m), m === 6.5 ? "6.5 (series II, avoid)" : `${m} (series II)`]), ...MODULES_SMALL.map((m) => [String(m), `${m} (DIN 780)`])]),
  description: "Module (ISO 54)",
};
const BACKLASH = mm("0", `Backlash, off each tooth (${OWN})`);

function machineCell(name: string, kind: MachineKind, standard: string, category: string, description: string, keywords: string[], parameters: Params, constraints: Rules): LibraryCell {
  return LibraryCell.parse({
    name, kind: "other", role: "family", source: { kind: "standard", ref: standard }, description, keywords: [...keywords, "mechanical", "machine part", `category:${category}`],
    symbol: { libId: `Standard_Hardware:${name}`, fields: { Reference: "H", Value: name }, power: "none", unitCount: 1, pins: [], graphics: [], pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true },
    parameters, constraints,
    views: { model3d: { generator: { id: MACHINE_PART_GENERATOR_ID, version: MACHINE_PART_GENERATOR_VERSION, settings: { kind } } } },
    revision: 1,
    revisions: [{ revision: 1, at: "2026-12-23T08:00:00.000Z", by: "claude-opus-5-6", note: "machine part generator (batch 43 n2, Niulang 0244)" }],
    provenance: PROV,
  } satisfies LibraryCellInput);
}

/** The machine part cells of the standard hardware library. */
export function machineCells(): LibraryCell[] {
  return [
    machineCell("SpurGear", "gear", "ISO 53, ISO 54", "Gears", "Spur gear, involute teeth with 20° pressure angle (ISO 53), modules from ISO 54; undercut as a cut gear is when it has few teeth", ["gear", "gearwheel", "pinion", "spur", "involute", "teeth"], {
      module: MODULE_PARAM,
      teeth: { type: "range", default: "20", min: String(MIN_TEETH), max: String(MAX_TEETH), description: "Teeth" },
      width: mm("10", `Width (${OWN})`), bore: mm("5", `Bore, 0 for none (${OWN})`), backlash: BACKLASH,
    }, [
      { expr: "width > 0", message: "the width must be more than 0" },
      { expr: `bore < module * (teeth - ${2 * BASIC_RACK.dedendum})`, message: `the bore must be smaller than the root diameter, module × (teeth − ${2 * BASIC_RACK.dedendum})` },
    ]),
    machineCell("GearRack", "rack", "ISO 53, ISO 54", "Gears", "Gear rack for spur gears, 20° (ISO 53), modules from ISO 54; its length is whole teeth, so racks carry on end to end", ["rack", "gear", "pinion", "linear", "teeth"], {
      module: MODULE_PARAM,
      teeth: { type: "range", default: "20", min: "1", max: String(MAX_TEETH), description: "Teeth (length = π × module × teeth)" },
      width: mm("10", `Width (${OWN})`), height: mm("10", `Height, back to pitch line (${OWN})`), backlash: BACKLASH,
    }, [
      { expr: "width > 0", message: "the width must be more than 0" },
      { expr: `height > ${BASIC_RACK.dedendum} * module`, message: `the height must be more than the teeth go below the pitch line, ${BASIC_RACK.dedendum} × module` },
    ]),
    machineCell("TimingPulley", "pulley", "ISO 5294", "Pulleys", "Timing pulley for synchronous belts MXL, XL, L and H (ISO 5294, straight-sided grooves); no flanges", ["pulley", "belt", "timing", "synchronous", "toothed", "teeth"], {
      pitch: { type: "choice", choices: Object.keys(PULLEYS), default: "XL", labels: Object.fromEntries(Object.entries(PULLEYS).map(([k, s]) => [k, `${k} (${s.pitch} mm)`])), description: "Belt pitch" },
      teeth: { type: "range", default: "20", min: "10", max: "120", description: "Teeth" },
      width: mm("10", `Width (${OWN})`), bore: mm("5", `Bore, 0 for none (${OWN})`),
    }, [
      { expr: "width > 0", message: "the width must be more than 0" },
      ...Object.entries(PULLEYS).map(([k, s]) => ({ expr: `pitch != "${k}" or (teeth >= ${s.teeth[0]} and teeth <= ${s.teeth[1]})`, message: `${k} pulleys have ${s.teeth[0]} to ${s.teeth[1]} teeth` })),
    ]),
    machineCell("CompressionSpring", "spring", "EN 13906-1", "Springs", "Cylindrical compression spring of round wire, one closed coil at each end (EN 13906-1), drawn at its free length", ["spring", "compression", "coil", "helical", "wire"], {
      wire: mm("1", "Wire diameter"), outside: mm("10", "Outside diameter"), length: mm("30", "Free length"),
      coils: { type: "range", default: "6", min: "2", description: "Active coils (2 closed ones are added)" },
      ends: { type: "choice", choices: ["ground", "closed"], default: "ground", labels: { ground: "closed and ground flat", closed: "closed, not ground" }, description: "Ends" },
      hand: { type: "choice", choices: ["right", "left"], default: "right", description: "Coiled" },
    }, [
      { expr: "wire > 0 and wire <= 20", message: "EN 13906-1 covers wire up to 20 mm" },
      { expr: "outside - wire >= 4 * wire and outside - wire <= 20 * wire", message: "the mean diameter (outside − wire) must be 4 to 20 times the wire (EN 13906-1)" },
      { expr: `(ends == "ground" and length > (coils + 2) * wire) or (ends == "closed" and length > (coils + 3) * wire)`, message: "the coils touch: a longer spring, fewer coils or thinner wire" },
    ]),
  ];
}

/** The frame profile cells (Niulang 0254): a kind of bar each, its sizes the cell's table (frame-profiles.ts, which says where each comes from). */
export function frameCells(): LibraryCell[] {
  return FRAME_PROFILES.map((k) => {
    const c = machineCell(k.cell, "bar", k.standard, "Frame profiles", k.description, [...k.keywords, "frame", "profile", "bar"], {
      size: { type: "table", default: k.dflt, description: "Size" }, length: mm("500", `Length (${OWN})`),
    }, [{ expr: "length > 0", message: "the length must be more than 0" }]);
    return LibraryCell.parse({
      ...c,
      table: { columns: ["size", "area"], rows: k.sizes.map((s) => ({ values: { size: s.size, ...(s.area ? { area: String(s.area) } : {}) } })) },
      data: { columns: [{ name: "area", label: "Cross-section, published", unit: "cm²" }], rows: k.sizes.filter((s) => s.area).map((s) => ({ when: { size: s.size }, values: { area: String(s.area) } })) },
      views: { model3d: { generator: { id: MACHINE_PART_GENERATOR_ID, version: MACHINE_PART_GENERATOR_VERSION, settings: { kind: "bar" satisfies MachineKind, cell: k.cell } } } },
      revisions: [{ revision: 1, at: "2026-12-24T08:00:00.000Z", by: "claude-opus-5-6", note: "frame profile (batch 44 n4, Niulang 0254)" }],
      provenance: { ...PROV, createdBy: { ...PROV.createdBy, id: "batch-44-n4" }, createdAt: "2026-12-24T08:00:00.000Z" },
    } satisfies LibraryCellInput);
  });
}

/** The generator's inputs for a machine part cell and its input values (undefined: not one). */
export function machineInputs(cell: Pick<LibraryCell, "views">, values: Record<string, string>): MachineInputs | undefined {
  const g = cell.views.model3d?.generator;
  if (!g || g.id !== MACHINE_PART_GENERATOR_ID) return undefined;
  const { kind, cell: bar } = (g.settings as { kind?: MachineKind; cell?: string } | undefined) ?? {};
  return kind ? { ...values, kind, ...(bar ? { cell: bar } : {}) } : undefined;
}
