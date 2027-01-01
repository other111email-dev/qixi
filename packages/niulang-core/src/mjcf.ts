/**
 * MJCF, MuJoCo's own XML, written from a scene and read into one (Niulang 0270, scene.ts). By its documentation
 * (mujoco.readthedocs.io, "XML reference" and "Modeling"): m, kg, rad in the file. Shapes to touch are group 3 and shapes
 * to look at group 2, as MuJoCo's own collection of models has them.
 *
 * Reading: a file may be a stranger's. Nothing is opened from here: every other file it names must be among those given,
 * by a name inside the same folder. What multiplies, loads code or isn't a shape is left out and named; the engine then
 * works out the file's own defaults, so nothing is guessed about them.
 */
import type { Transform, Vec3 } from "./format.ts";
import { applyPoint, compose, cross, dot, IDENTITY, inverse, norm, scale } from "./geom.ts";
import { MOST_FRICTION, MOTION_STEP } from "./motion.ts";
import { readStl } from "./outputs.ts";
import type { Scene, SceneBody, SceneForm, SceneShape } from "./scene.ts";

const DEG = Math.PI / 180;
const n = (x: number) => (Object.is(x, -0) || Math.abs(x) < 1e-15 ? "0" : String(x)), v = (x: readonly number[]) => x.map(n).join(" ");
// eslint-disable-next-line no-control-regex
const esc = (x: string) => x.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const wxyz = (q: Transform["rotate"]) => v([q[3], q[0], q[1], q[2]]);
const m = (p: Vec3) => v(scale(p, 1e-3));
const rgba = (c: string, o = 1) => v([1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).concat(o));

/** A choice: a motor told a speed gives all it has when it is this part of its speed off; told an angle, when it is 1° (1 mm) off. */
const SLIP = 0.01;
/** For a motor with no limit given: N·m per rad/s, N per m/s; as good as endless for things that fit on a table. */
const STRONG = 100;

export function writeMjcf(s: Scene, step = MOTION_STEP): string {
  const names = new Set<string>(), stiff = `solref="${n(4 * step)} 1" solimp="0.9999 0.9999 0.001"`, soft = `solreflimit="${n(4 * step)} 1" solimplimit="0.9999 0.9999 0.001"`, dry = `solreffriction="${n(4 * step)} 1" solimpfriction="0.9999 0.9999 0.001"`;
  /** Names are one of a kind among their own kind. */
  const name = (kind: string, x: string) => { let k = x; for (let i = 2; names.has(`${kind} ${k}`); i++) k = `${x}-${i}`; names.add(`${kind} ${k}`); return esc(k); };
  const meshes: string[] = [], geoms = new Map<string, string[]>(), joints = new Map(s.bodies.flatMap((b) => b.joints.map((j) => [j.id, j] as const)));
  const ALL = 0x7fffffff, STILL = 30, own = new Map<string, number>();
  // As Motion tells them apart (motion-world.ts `touchBits`): what stands still, what moves as one, and families of several bodies.
  const many = (f: string) => new Set(s.bodies.filter((b) => b.touch.some((x) => x.family === f)).map((b) => (b.held === "still" ? "" : b.id))).size > 1;
  const bits = (b: SceneBody, f: string | undefined): [number, number] => {
    if (f === undefined) return [0, 0];
    if (b.held === "still") return [1 << STILL, ALL & ~(1 << STILL)];
    if (!many(f)) return [1, ALL];
    if (!own.has(f)) own.set(f, own.size + 1);
    if (own.size >= 29) throw new Error("more than 28 things there have parts that move against each other: MuJoCo can't tell that many apart");
    return [1 << own.get(f)!, ALL & ~(1 << own.get(f)!)];
  };
  const rub = (f: number | undefined) => (f ? `condim="3" friction="${n(f)} 0.005 0.0001" priority="2"` : `condim="1" friction="0 0 0" priority="${f === undefined ? 1 : 2}"`);
  const form = (x: SceneShape, id: string): string => {
    const at = `${x.at.translate.some((y) => y) ? ` pos="${m(x.at.translate)}"` : ""}${x.at.rotate[3] === 1 ? "" : ` quat="${wxyz(x.at.rotate)}"`}`;
    if (x.type === "box") return `type="box" size="${m(scale(x.size, 0.5))}"${at}`;
    if (x.type === "sphere") return `type="sphere" size="${n(x.radius / 1e3)}"${at}`;
    if (x.type === "ellipsoid") return `type="ellipsoid" size="${m(x.radii)}"${at}`;
    if (x.type !== "mesh") return `type="${x.type}" size="${n(x.radius / 1e3)} ${n(x.height / 2e3)}"${at}`;
    // A skin that isn't closed weighs nothing here anyway: "shell" takes any.
    meshes.push(`<mesh name="${id}" vertex="${v(x.position.map((y) => y / 1e3))}"${x.index.length ? ` face="${x.index.join(" ")}" inertia="shell"` : ""}/>`);
    return `type="mesh" mesh="${id}"${at}`;
  };
  const geom = (b: SceneBody, x: SceneShape, look: boolean): string => {
    const id = name("geom", `${x.name ?? b.id}${look ? " look" : ""}`), [t, a] = bits(b, x.family);
    if (!look) geoms.set(b.id, [...(geoms.get(b.id) ?? []), id]);
    const paint = x.colour ? ` rgba="${rgba(x.colour, x.opacity)}"` : "";
    return `<geom name="${id}" class="${look ? "look" : "touch"}" ${form(x, id)}${look ? "" : ` contype="${t}" conaffinity="${a}" ${rub(x.friction)}`}${paint}/>${x.from ? `<!-- friction: ${esc(x.from).replace(/-/g, "‐")} -->` : ""}`;
  };
  const per = (k: string) => (k === "slide" ? 1e3 : 1e-3 / DEG), back = (k: string) => (k === "slide" ? 1e-3 : DEG);
  const place = (t: Transform) => `pos="${m(t.translate)}" quat="${wxyz(t.rotate)}"`;
  const body = (b: SceneBody, on?: SceneBody): string => {
    const js = b.joints.map((j) => (j.kind === "ball" ? `<joint name="${esc(j.id)}" type="ball" pos="${m(j.at)}"/>` : `<joint name="${esc(j.id)}" type="${j.kind === "slide" ? "slide" : "hinge"}" pos="${m(j.at)}" axis="${v(j.axis)}"${j.range ? ` limited="true" range="${v(j.range.map((x) => x * back(j.kind)))}" ${soft}` : ""}${j.spring ? ` stiffness="${n(j.spring.stiffness * per(j.kind))}" springref="${n(j.spring.rest * back(j.kind))}"` : ""}${j.damping ? ` damping="${n(j.damping * per(j.kind))}"` : ""}${j.friction ? ` frictionloss="${n(j.friction * (j.kind === "slide" ? 1 : 1e-3))}" ${dry}` : ""}/>`));
    const w = b.mass && b.held !== "still" ? `<inertial pos="${m(b.mass.centre)}" mass="${n(b.mass.grams / 1e3)}" fullinertia="${v(b.mass.inertia.map((x) => x * 1e-9))}"/>${b.massFrom ? `<!-- mass: ${esc(b.massFrom).replace(/-/g, "‐")} -->` : ""}` : "";
    const cams = s.cameras.filter((c) => c.body === b.id).map((c) => { const z = norm(scale(c.look, -1)), x = norm(cross(c.up, z)); return `<camera name="${name("camera", c.id)}" pos="${m(c.at)}" xyaxes="${v([...x, ...cross(z, x)])}"${c.angle !== undefined ? ` fovy="${n(c.angle)}"` : ""}/>`; });
    return `<body name="${esc(b.id)}" ${place(on ? compose(inverse(on.at), b.at) : b.at)}>${b.held === "loose" ? "<freejoint/>" : js.join("")}${w}${b.touch.map((x) => geom(b, x, false)).join("")}${b.look.filter((x) => x.type !== "mesh" || x.position.length >= 12).map((x) => geom(b, x, true)).join("")}${cams.join("")}${s.bodies.filter((x) => x.parent === b.id).map((x) => body(x, b)).join("")}</body>\n`;
  };
  const up = norm(s.up), tree = s.bodies.filter((b) => !b.parent).map((b) => body(b)).join("");
  const floor = s.floor ? `<geom name="${name("geom", "floor")}" type="plane" size="0 0 1" pos="${m(scale(up, s.floor.height))}" zaxis="${v(up)}" contype="${1 << STILL}" conaffinity="${ALL & ~(1 << STILL)}" ${rub(s.floor.friction)}/>` : "";
  const lights = s.lights.map((l) => `<light name="${name("light", l.id)}" directional="${l.at ? "false" : "true"}"${l.at ? ` pos="${m(l.at)}"` : ""} dir="${v(l.look)}"${l.colour ? ` diffuse="${rgba(l.colour).split(" ").slice(0, 3).join(" ")}"` : ""}/>`).join("");
  const motors = s.motors.flatMap((x) => {
    const j = joints.get(x.joint);
    if (!j) return [];
    const slide = j.kind === "slide", e = slide ? 1 : 1e-3, lim = x.limit !== undefined ? x.limit * e : undefined, cap = lim !== undefined ? ` forcelimited="true" forcerange="${n(-lim)} ${n(lim)}"` : "", id = `name="${name("motor", x.id)}" joint="${esc(x.joint)}"${cap}`;
    if (x.drive === "torque") return [{ xml: `<motor ${id}/>`, at: x.value * e }];
    if (x.drive === "speed") { const to = x.value * back(j.kind); return [{ xml: `<velocity ${id} kv="${n(lim !== undefined && to ? lim / (SLIP * Math.abs(to)) : STRONG)}"/>`, at: to }]; }
    return [{ xml: `<position ${id} kp="${n(lim !== undefined ? lim / back(j.kind) : 100 * STRONG)}" dampratio="1"/>`, at: x.value * back(j.kind) }];
  });
  const ties = s.ties.map((t, i) => { const f = t.terms.map((x) => x.factor * (joints.get(x.joint)!.kind === "slide" ? 1e3 : 1)), big = Math.max(...f.map(Math.abs)); return { tendon: `<fixed name="tie${i}">${t.terms.map((x, k) => `<joint joint="${esc(x.joint)}" coef="${n(f[k]! / big)}"/>`).join("")}</fixed>`, eq: `<tendon tendon1="tie${i}" polycoef="0 0 0 0 0" ${stiff}/>` }; });
  const eq = [
    ...s.pins.map((p) => { const a = s.bodies.find((b) => b.id === p.a)!; return `<connect body1="${esc(p.a)}" body2="${esc(p.b)}" anchor="${m(applyPoint(inverse(a.at), p.at))}" ${stiff}/>`; }),
    ...ties.map((t) => t.eq),
  ];
  const pairs = s.pairs.map((p) => `<pair geom1="${geoms.get(p.a[0])![p.a[1]]}" geom2="${geoms.get(p.b[0])![p.b[1]]}" condim="${p.friction ? 3 : 1}"${p.friction ? ` friction="${n(p.friction)} ${n(p.friction)} 0.005 0.0001 0.0001"` : ""} ${stiff}/>`);
  const blank = [...(s.floor && s.floor.friction === undefined ? ["the floor"] : []), ...s.bodies.filter((b) => b.touch.some((x) => x.family !== undefined && x.friction === undefined)).map((b) => b.title)];
  const notes = [
    "Written by Qixi: m, kg, N, rad", ...s.notes,
    ...(blank.length ? [`Nobody gave a friction for ${blank.join(", ")}: written as 0 with a lower priority, so what the other one has counts`] : []),
    ...(s.motors.some((x) => x.drive !== "torque") ? [`In Qixi a motor told a speed or an angle reaches it exactly, up to its limit. Here it is a stiff one, all it has at ${100 * SLIP} % of its speed or 1° off: a choice`] : []),
    ...(motors.length ? ["What the motors are told at the start is the keyframe \"start\""] : []),
  ];
  const some = (tag: string, x: readonly string[]) => (x.length ? `<${tag}>${x.join("\n")}</${tag}>\n` : "");
  return `<!--\n${notes.map((x) => `  ${x.replace(/-{2,}/g, "‐")}.`).join("\n")}\n-->\n<mujoco model="${esc(s.title)}">
<compiler angle="radian" autolimits="false"/>
<option timestep="${n(step)}" gravity="${v(scale(up, -s.gravity / 1e3))}" integrator="implicitfast" cone="elliptic" tolerance="1e-12" fricmix="min"><flag multiccd="enable"/></option>
<size memory="64M"/>
<default><geom ${stiff}/><default class="touch"><geom group="3" mass="0"/></default><default class="look"><geom group="2" contype="0" conaffinity="0" mass="0"/></default></default>
${some("asset", meshes)}<worldbody>${floor}${lights}\n${tree}</worldbody>
${some("tendon", ties.map((t) => t.tendon))}${some("equality", eq)}${some("contact", pairs)}${some("actuator", motors.map((x) => x.xml))}${motors.length ? `<keyframe><key name="start" ctrl="${v(motors.map((x) => x.at))}"/></keyframe>\n` : ""}</mujoco>\n`;
}

// ── Reading ────────────────────────────────────────────────────────────────────────────────────────

/** Choices, so that no file can keep the server busy: characters of XML, bytes of meshes, points, elements, things. */
export const MJCF_LIMITS = { text: 8e6, bytes: 64e6, points: 400_000, triangles: 1_000_000, elements: 20_000, shapes: 400, deep: 8 };
interface Tag { name: string; attrs: Record<string, string>; kids: Tag[] }

/** Only what MJCF uses of XML: elements and attributes. */
const SPACE = new Set([" ", "\t", "\n", "\r"]);
export function readTags(text: string): Tag {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("the file has a document type or entities of its own, which MJCF doesn't need: it isn't read");
  const root: Tag = { name: "", attrs: {}, kids: [] }, open = [root], un = (x: string) => x.replace(/&(lt|gt|quot|apos|amp);/g, (_, k: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[k]!);
  let count = 0;
  for (let i = 0; ; ) {
    const at = text.indexOf("<", i);
    if (at < 0) break;
    if (text.startsWith("<!--", at)) { const e = text.indexOf("-->", at); if (e < 0) throw new Error("the file isn't whole: a comment has no end"); i = e + 3; continue; }
    if (text.startsWith("<?", at)) { const e = text.indexOf("?>", at); if (e < 0) throw new Error("the file isn't whole"); i = e + 2; continue; }
    let e = at + 1, quote = "";
    for (; e < text.length; e++) { const c = text[e]!; if (quote) { if (c === quote) quote = ""; } else if (c === '"' || c === "'") quote = c; else if (c === ">") break; }
    if (e >= text.length) throw new Error("the file isn't whole: an element has no end");
    const inside = text.slice(at + 1, e);
    i = e + 1;
    if (inside[0] === "/") { if (open.length < 2 || open.pop()!.name !== inside.slice(1).trim()) throw new Error(`the file isn't XML as it should be: </${inside.slice(1, 40)}> closes nothing`); continue; }
    if (++count > MJCF_LIMITS.elements) throw new Error(`more than ${MJCF_LIMITS.elements} elements: too much for one world`);
    const name = /^[\w:.-]+/.exec(inside)?.[0];
    if (!name) throw new Error("the file isn't XML as it should be");
    const attrs: Record<string, string> = Object.create(null) as Record<string, string>;
    // From one = to the next, so that a long name is looked through once.
    for (let from = name.length; ;) {
      const eq = inside.indexOf("=", from);
      if (eq < 0) break;
      let q = eq + 1, k = eq;
      while (SPACE.has(inside[q]!)) q++;
      const c = inside[q], end = c === '"' || c === "'" ? inside.indexOf(c, q + 1) : -1;
      if (end < 0) throw new Error(`the file isn't XML as it should be: a value of <${name.slice(0, 40)}> has no quotes`);
      while (k > from && SPACE.has(inside[k - 1]!)) k--;
      let start = k;
      while (start > from && !SPACE.has(inside[start - 1]!)) start--;
      if (k - start > 100 || start === k) throw new Error(`the file isn't XML as it should be: a value of <${name.slice(0, 40)}> has no name that can be one`);
      attrs[inside.slice(start, k)] = un(inside.slice(q + 1, end));
      from = end + 1;
    }
    const tag = { name, attrs, kids: [] };
    open.at(-1)!.kids.push(tag);
    if (!inside.endsWith("/")) { open.push(tag); if (open.length > 200) throw new Error("elements inside elements more than 200 deep"); }
  }
  if (open.length > 1) throw new Error(`the file isn't whole: <${open.at(-1)!.name}> has no end`);
  return root;
}
const xml = (t: Tag): string => `<${t.name}${Object.entries(t.attrs).map(([k, x]) => ` ${k}="${esc(x)}"`).join("")}>${t.kids.map(xml).join("")}</${t.name}>`;

/** A name inside the folder the file came with; anything that leads out of it is refused. */
function within(...parts: string[]): string {
  const out: string[] = [], path = parts.filter(Boolean).join("/").replace(/\\/g, "/");
  if (parts.some((p) => /^([/\\]|[a-z][a-z0-9+.-]*:)/i.test(p))) throw new Error(`"${path}" is a place outside the folder this file came with: not opened`);
  for (const p of path.split("/")) { if (p === "" || p === ".") continue; if (p === "..") { if (!out.pop()) throw new Error(`"${path}" leads out of the folder this file came with: not opened`); } else out.push(p); }
  return out.join("/");
}
function readObj(text: string): { vertex: number[]; face: number[] } {
  const vertex: number[] = [], face: number[] = [];
  for (const line of text.split("\n")) {
    const w = line.trim().split(/\s+/);
    if (w[0] === "v") vertex.push(...w.slice(1, 4).map(Number));
    else if (w[0] === "f") { const f = w.slice(1).map((x) => { const k = parseInt(x, 10); return k < 0 ? vertex.length / 3 + k : k - 1; }); for (let i = 2; i < f.length; i++) face.push(f[0]!, f[i - 1]!, f[i]!); }
  }
  if (vertex.some((x) => !Number.isFinite(x)) || face.some((x) => !(x >= 0 && x < vertex.length / 3))) throw new Error("numbers in it don't fit together");
  return { vertex, face };
}

/** What of MuJoCo is needed to read a file (`@mujoco/mujoco`). */
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface MjcfEngine { MjModel: { from_xml_string(xml: string): any }; mj_id2name(m: any, type: number, id: number): string | null }
const BODY = 1, GEOM = 5, PLANE = 0, FORMS = ["plane", "hfield", "sphere", "capsule", "ellipsoid", "cylinder", "box", "mesh"];
/** Parts of the file that aren't shapes, and what they are in words. */
const OTHER: Record<string, string> = { actuator: "motors", sensor: "sensors", tendon: "tendons", equality: "constraints", contact: "rules for single pairs that touch", keyframe: "stored poses", deformable: "soft bodies", extension: "plug-ins", custom: "values of its own" };
/** Inside the tree: what isn't taken, since it multiplies, brings other files, or bends. */
const INSIDE: Record<string, string> = { replicate: "copies made by a rule (replicate)", composite: "composite bodies", flexcomp: "soft bodies (flexcomp)", attach: "other models put in (attach)", plugin: "plug-ins", site: "marks (sites)" };

/**
 * A world from MJCF. `main`: which of the files; each named from the folder's top. What stands on the world itself comes
 * as one body each; what has a free joint is loose with all it carries; other joints aren't taken, and that is said.
 */
export function readMjcf(mj: MjcfEngine, main: string, files: { get(path: string): Uint8Array | undefined }, say: (utf8: Uint8Array) => string): Scene {
  const notes: string[] = [], left = new Map<string, number>(), leave = (what: string, k = 1) => left.set(what, (left.get(what) ?? 0) + k), dir = main.includes("/") ? main.slice(0, main.lastIndexOf("/")) : "";
  let bytes = 0;
  const open = (path: string): Uint8Array => {
    const f = files.get(path);
    if (!f) throw new Error(`it needs "${path}", which isn't among the files given`);
    bytes += f.length;
    if (bytes > MJCF_LIMITS.bytes) throw new Error(`its files are more than ${MJCF_LIMITS.bytes / 1e6} MB together`);
    return f;
  };
  const tree = (path: string, deep: number): Tag => {
    const f = open(path);
    if (f.length > MJCF_LIMITS.text) throw new Error(`"${path}" has more than ${MJCF_LIMITS.text / 1e6} MB of text`);
    const root = readTags(say(f)).kids.find((k) => k.name === "mujoco" || k.name === "mujocoinclude");
    if (!root) throw new Error(`"${path}" isn't MJCF: it has no <mujoco>`);
    const into = (t: Tag): Tag => ({ ...t, kids: t.kids.flatMap((k) => {
      if (k.name !== "include") return [into(k)];
      if (deep >= MJCF_LIMITS.deep) throw new Error("files that include files more than 8 deep");
      return tree(within(dir, k.attrs.file ?? ""), deep + 1).kids;
    }) });
    return into(root);
  };
  const top = tree(within(main), 0), all = (t: Tag): Tag[] => t.kids.flatMap((k) => [k, ...all(k)]);
  if (all(top).length > MJCF_LIMITS.elements) throw new Error(`more than ${MJCF_LIMITS.elements} elements: too much for one world`);
  // Only what shapes need goes to the engine.
  const compiler = Object.assign({}, ...top.kids.filter((k) => k.name === "compiler").map((k) => k.attrs)) as Record<string, string>, meshdir = compiler.meshdir ?? compiler.assetdir ?? "";
  let points = 0;
  const keep: Tag[] = [];
  for (const k of top.kids) {
    if (OTHER[k.name]) { if (k.kids.length) leave(OTHER[k.name]!, k.kids.length); continue; }
    if (k.name === "compiler") { const { meshdir: _m, assetdir: _a, texturedir: _t, ...attrs } = k.attrs; keep.push({ ...k, attrs, kids: [] }); continue; }
    if (k.name === "option") { keep.push({ name: "option", attrs: k.attrs.gravity ? { gravity: k.attrs.gravity } : {}, kids: [] }); continue; }
    if (k.name === "asset") {
      keep.push({ ...k, kids: k.kids.flatMap((a): Tag[] => {
        if (a.name === "texture") { leave("pictures on surfaces (textures)"); return []; }
        if (a.name === "material") { const { texture: _x, ...attrs } = a.attrs; return [{ ...a, attrs, kids: [] }]; }
        if (a.name !== "mesh") { leave(a.name === "hfield" ? "height fields" : `<${a.name}> of its assets`); return []; }
        const { file, ...attrs } = a.attrs;
        if (!file) return [{ ...a, kids: [] }];
        const path = within(dir, meshdir, file), kind = /\.(\w+)$/.exec(file)?.[1]?.toLowerCase();
        if (kind !== "stl" && kind !== "obj") throw new Error(`the mesh "${path}" can't be read here: STL and OBJ can`);
        let mesh: { vertex: number[]; face: number[] };
        try {
          if (kind === "obj") mesh = readObj(say(open(path)));
          else { const t = readStl(open(path)); mesh = { vertex: t.flat(2), face: Array.from({ length: 3 * t.length }, (_, i) => i) }; }
        } catch (e) { throw new Error(`the mesh "${path}" can't be read: ${(e as Error).message}`, { cause: e }); }
        points += mesh.vertex.length / 3;
        if (points > MJCF_LIMITS.points) throw new Error(`its meshes have more than ${MJCF_LIMITS.points} points: make them coarser`);
        return [{ name: "mesh", attrs: { ...attrs, name: attrs.name ?? file.slice(file.lastIndexOf("/") + 1).replace(/\.\w+$/, ""), vertex: v(mesh.vertex), face: mesh.face.join(" "), ...(attrs.inertia ? {} : { inertia: "convex" }) }, kids: [] }];
      }) });
      continue;
    }
    if (k.name === "worldbody") {
      const strip = (t: Tag): Tag => ({ ...t, kids: t.kids.flatMap((x) => { if (INSIDE[x.name]) { if (x.name !== "site") leave(INSIDE[x.name]!); return []; } if (x.name === "geom" && x.attrs.type === "hfield") { leave("height fields"); return []; } return [strip(x)]; }) });
      keep.push(strip(k));
    } else if (k.name === "default") {
      const strip = (t: Tag): Tag => ({ ...t, kids: t.kids.filter((x) => ["default", "geom", "joint", "mesh", "material", "camera", "light"].includes(x.name)).map(strip) });
      keep.push(strip(k));
    }
  }
  let M: any;
  try { M = mj.MjModel.from_xml_string(xml({ name: "mujoco", attrs: { model: top.attrs.model ?? "world" }, kids: keep })); } catch (e) { throw new Error(`MuJoCo can't read it: ${((e as Error).message ?? String(e)).slice(0, 300)}`, { cause: e }); }
  try {
    if (M.ngeom > MJCF_LIMITS.shapes) throw new Error(`it has ${M.ngeom} shapes: at most ${MJCF_LIMITS.shapes} are taken`);
    const vec = (a: any, i: number): Vec3 => [a[3 * i], a[3 * i + 1], a[3 * i + 2]], quat = (a: any, i: number): Transform["rotate"] => [a[4 * i + 1], a[4 * i + 2], a[4 * i + 3], a[4 * i]];
    const mm = (p: any, q: any, i: number): Transform => ({ translate: scale(vec(p, i), 1e3), rotate: quat(q, i) }), names = M.names as Int8Array;
    // mj_id2name gives rubbish for what has no name: an empty one in the model's own list says so.
    const nameOf = (t: number, i: number): string => (names[(t === BODY ? M.name_bodyadr : M.name_geomadr)[i] as number] ? mj.mj_id2name(M, t, i) || "" : "");
    const g = vec(M.opt.gravity, 0), G = Math.hypot(...g), up: Vec3 = G ? scale(g, -1 / G) : [0, 0, 1];
    const places: Transform[] = [IDENTITY], root = [0], free = new Set<number>();
    for (let j = 0; j < M.njnt; j++) if (M.jnt_type[j] === 0) free.add(M.jnt_bodyid[j]);
    for (let b = 1; b < M.nbody; b++) {
      const on = M.body_parentid[b] as number;
      places[b] = compose(places[on]!, mm(M.body_pos, M.body_quat, b));
      // What moves on something else moves with it here; what stands on the world is one of its own.
      root[b] = free.has(b) || !root[on] ? b : root[on]!;
    }
    let joints = 0;
    for (let j = 0; j < M.njnt; j++) if (M.jnt_type[j] !== 0) joints++;
    if (joints) notes.push(`${joints} joint${joints > 1 ? "s aren't" : " isn't"} taken: what moves there on something else stands fixed to it here`);
    const bodies: SceneBody[] = [], made = new Map<number, SceneBody>(), used = new Set<string>();
    const capped = new Set<string>();
    let floor: Scene["floor"], planes = 0, looks = 0;
    // A mesh counts for every shape that uses it: each becomes points of its own here.
    let points3 = 0, tris = 0;
    for (let i = 0; i < M.ngeom; i++) if (FORMS[M.geom_type[i] as number] === "mesh") { points3 += M.mesh_vertnum[M.geom_dataid[i]] as number; tris += M.mesh_facenum[M.geom_dataid[i]] as number; }
    if (points3 > MJCF_LIMITS.points || tris > MJCF_LIMITS.triangles) throw new Error(`its shapes have ${points3} points and ${tris} triangles together, each mesh counted as often as it is used: at most ${MJCF_LIMITS.points} and ${MJCF_LIMITS.triangles} are taken. Make them coarser or fewer`);
    const bare = Array.from({ length: M.nbody as number }, () => true);
    for (let i = 0; i < M.ngeom; i++) if (M.geom_contype[i] || M.geom_conaffinity[i]) bare[root[M.geom_bodyid[i]]!] = false;
    for (let i = 0; i < M.ngeom; i++) {
      const b = M.geom_bodyid[i] as number, r = root[b]!, at = compose(places[b]!, mm(M.geom_pos, M.geom_quat, i)), size = scale(vec(M.geom_size, i), 1e3), type = M.geom_type[i] as number;
      if (!M.geom_contype[i] && !M.geom_conaffinity[i]) { looks++; continue; }
      const rub = Number((M.geom_friction[3 * i] as number).toPrecision(6)), friction = Math.min(MOST_FRICTION, Math.max(0, rub)), from = FROM_FILE;
      if (![...at.translate, ...at.rotate, ...size, rub].every(Number.isFinite)) throw new Error(`the shape ${nameOf(GEOM, i) || i + 1} has a place, a size or a friction that isn't a number`);
      if (friction !== rub) capped.add(`${rub} as ${friction}`);
      if (type === PLANE) {
        const z = applyPoint({ translate: [0, 0, 0], rotate: at.rotate }, [0, 0, 1]);
        if (r === 0 && dot(z, up) > 0.99999 && !floor) floor = { height: Number(dot(at.translate, up).toFixed(6)), friction, from }; else planes++;
        continue;
      }
      let form: SceneForm | undefined;
      if (FORMS[type] === "box") form = { type: "box", size: scale(size, 2) };
      else if (FORMS[type] === "sphere") form = { type: "sphere", radius: size[0] };
      else if (FORMS[type] === "ellipsoid") form = { type: "ellipsoid", radii: size };
      else if (FORMS[type] === "cylinder" || FORMS[type] === "capsule") form = { type: FORMS[type] as "cylinder", radius: size[0], height: 2 * size[1] };
      else if (FORMS[type] === "mesh") {
        const k = M.geom_dataid[i] as number, va = M.mesh_vertadr[k] as number, fa = M.mesh_faceadr[k] as number;
        form = { type: "mesh", position: Array.from(M.mesh_vert.subarray(3 * va, 3 * (va + M.mesh_vertnum[k])) as Float32Array, (x) => x * 1e3), index: Array.from(M.mesh_face.subarray(3 * fa, 3 * (fa + M.mesh_facenum[k])) as Int32Array) };
      }
      if (!form) { leave(`shapes of the kind ${FORMS[type] ?? type}`); continue; }
      const mat = M.geom_matid[i] as number, c = Array.from((mat >= 0 ? M.mat_rgba.subarray(4 * mat, 4 * mat + 4) : M.geom_rgba.subarray(4 * i, 4 * i + 4)) as Float32Array), colour = `#${c.slice(0, 3).map((x) => Math.round(255 * x).toString(16).padStart(2, "0")).join("")}`;
      let own = r ? made.get(r) : undefined;
      if (!own) {
        const place = r ? places[r]! : at;
        let title = (r ? nameOf(BODY, r) : nameOf(GEOM, i)) || form.type[0]!.toUpperCase() + form.type.slice(1);
        title = [...title].filter((x) => x >= " ").join("").slice(0, 80);
        let id = title;
        for (let k = 2; used.has(id); k++) id = `${title} ${k}`;
        used.add(id);
        own = { id, title: id, at: place, held: free.has(r) ? "loose" : "still", joints: [], touch: [], look: [] };
        bodies.push(own);
        if (r) made.set(r, own);
      }
      own.touch.push({ ...form, at: compose(inverse(own.at), at), family: own.id, friction, from, ...(colour === "#808080" ? {} : { colour }), ...(c[3]! < 1 ? { opacity: c[3]! } : {}) });
    }
    for (const [r, own] of made) {
      if (own.held !== "loose") continue;
      let kg = 0, c: Vec3 = [0, 0, 0];
      for (let b = 1; b < M.nbody; b++) if (root[b] === r) { const w = M.body_mass[b] as number; kg += w; c = [0, 1, 2].map((k) => c[k]! + w * applyPoint(places[b]!, scale(vec(M.body_ipos, b), 1e3))[k]!) as Vec3; }
      own.mass = { grams: Number((kg * 1e3).toPrecision(6)), centre: applyPoint(inverse(own.at), scale(c, 1 / kg)), inertia: [] };
      own.massFrom = MASS_FROM_FILE;
    }
    if (capped.size) notes.push(`Friction here is from 0 to ${MOST_FRICTION}, so it is taken otherwise than the file has it: ${[...capped].slice(0, 5).join(", ")}${capped.size > 5 ? " and more" : ""}`);
    if (planes) notes.push(`${planes} endless plane${planes > 1 ? "s that aren't" : " that isn't"} the level floor ${planes > 1 ? "are" : "is"} left out`);
    if (looks) notes.push(`${looks} shape${looks > 1 ? "s are" : " is"} only for looking at in the file and left out`);
    for (const [what, k] of left) notes.push(`Not taken: ${what} (${k})`);
    if (bare.some((x, b) => b > 0 && x && root[b] === b)) notes.push("Bodies with nothing that can be touched are left out");
    if (!bodies.length && !floor) throw new Error("it has nothing in it that can be touched");
    return { title: top.attrs.model?.slice(0, 80) || "World", up, gravity: G * 1e3, ...(floor ? { floor } : {}), bodies, pins: [], ties: [], pairs: [], motors: [], cameras: [], lights: [], sensors: [], notes };
  } finally { M.delete?.(); }
}
/** MuJoCo fills in what a file leaves blank ("XML reference", geom: friction 1, density 1000). */
export const FROM_FILE = "the MJCF file, as MuJoCo reads it (1 where it gives none)";
export const MASS_FROM_FILE = "the MJCF file, as MuJoCo works it out (as dense as water where it gives none)";
