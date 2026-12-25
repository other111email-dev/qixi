/**
 * An assembly's walkthroughs (batch 46 item 12, Niulang 0260): `walkthrough.get`, `.set` and `.play`. Each is a knowledge
 * node of the assembly's cell (kind `assembly-walkthrough`, v1, `knowledge/answers.jsonl`), written with the caller's
 * provenance. What an agent writes, and a draft from the mates, is proposed until a person keeps it; whose words they are
 * is kept beside that (`madeBy`, `writers`, `keptBy`). Nothing here changes the assembly.
 */
import { statSync } from "node:fs";
import { join } from "node:path";
import {
  type AssemblyView, AssemblyWalkthrough, draftSteps, type Mate, type MateDraftWithId, type Methods, type PartMark, shapeMark, stepIssues, type Vec3, WALKTHROUGH_KIND, WALKTHROUGH_SCHEMA_VERSION, WalkStep, type WalkStepDraft,
  type WalkthroughAnswer, walkthroughText, type WalkthroughView, applyPoint, compose, inverse, topOf, type Who,
} from "@niulang/core";
import { clampStep, findWalkthroughs } from "@zhinu/core";
import { knowledgeWritePath, type Writer } from "@zhinu/kb";
import { recordWrite } from "@zhinu/kb-host";
import { readExploded } from "./explode.ts";
import { readKnowledgeKinds, writeKnowledgeKinds } from "./knowledge-file.ts";
import { readStep } from "./step.ts";

export interface WalkthroughContext {
  root: string;
  assemblyView(s: string): Promise<AssemblyView & { _dir: string }>;
  nested(view: AssemblyView): Promise<{ view: AssemblyView; problems?: string[] }>;
  mates(item: string): Promise<Mate[]>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  writer(by: string): Writer;
  touch(rel: string, created?: boolean): void;
}

type M = "walkthrough.get" | "walkthrough.set" | "walkthrough.play";
type H = { [K in M]: (p: Methods[K]["params"]) => Promise<Methods[K]["result"]> };
type View = AssemblyView & { _dir: string };

const fileIn = (dir: string) => knowledgeWritePath(`${dir ? `${dir}/` : ""}knowledge/knowledge.jsonl`, WALKTHROUGH_KIND);
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
const isDir = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x)) && Math.hypot(...(v as Vec3)) > 1e-9;

type Face = { area: number; centroid: Vec3 };
/**
 * The faces of each file read, in a few numbers each: the files themselves are kept for 32 parts only (step.ts), and a
 * large assembly has more. By where it is and when it was written; oldest out.
 */
const faceCache = new Map<string, { stamp: string; faces: Face[] }>();
const FACE_FILES = 3000;
export async function facesOf(path: string): Promise<Face[]> {
  const st = statSync(path, { bigint: true }), stamp = `${st.ino}/${st.size}/${st.mtimeNs}/${st.ctimeNs}`;
  const had = faceCache.get(path);
  if (had?.stamp === stamp) return had.faces;
  const read = await readStep(path);
  // A mesh has no faces: any other file is another shape, told by the file's own hash.
  const n = (k: number) => parseInt(read.hash.slice(k, k + 4), 16) / 100;
  const faces = read.faces.length ? read.faces.map((f) => ({ area: f.area, centroid: [...f.centroid] as Vec3 })) : [{ area: 1 + n(0), centroid: [n(4), n(8), n(12)] as Vec3 }];
  faceCache.delete(path);
  faceCache.set(path, { stamp, faces });
  for (const k of faceCache.keys()) { if (faceCache.size <= FACE_FILES) break; faceCache.delete(k); }
  return faces;
}

/** What a part is made of, in its own place: its bodies' faces; a board's edge, thickness and mounting holes. Undefined: not built, or not here. */
async function partFaces(root: string, view: AssemblyView["instances"][number]["view"]): Promise<Face[] | undefined> {
  const out: Face[] = [];
  try {
    for (const b of view.bodies) out.push(...await facesOf(join(root, b.step)));
  } catch { return undefined; }
  if (view.board && !view.bodies.length) {
    const t = view.board.thickness;
    for (const loop of view.board.outline) loop.forEach((p, k) => {
      const q = loop[(k + 1) % loop.length]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l > 1e-6) out.push({ area: l * t, centroid: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, t / 2] });
    });
    for (const h of view.board.holes) out.push({ area: Math.PI * h.diameter * t, centroid: [h.at[0], h.at[1], t / 2] });
  }
  return out;
}

/** Changes to walkthroughs of one knowledge base go one after another: each reads what is stored, then writes it whole. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(key: string, f: () => Promise<T>): Promise<T> {
  const mine = (turns.get(key) ?? Promise.resolve()).then(f, f);
  const kept = mine.catch(() => undefined).finally(() => { if (turns.get(key) === kept) turns.delete(key); });
  turns.set(key, kept);
  return mine;
}

const named = (list: readonly { id: string; title: string }[]) => list.map((w) => `"${w.title}" (${w.id})`).join(", ");

export function walkthroughHandlers(ctx: WalkthroughContext): H {
  /** What is stored for an assembly; ones a newer Qixi made, and lines that can't be read, apart. */
  function stored(dir: string): { mine: AssemblyWalkthrough[]; newer: { id: string; title: string }[]; broken: { id: string; title: string }[] } {
    const mine: AssemblyWalkthrough[] = [], newer: { id: string; title: string }[] = [], broken: { id: string; title: string }[] = [];
    for (const n of Object.values(readKnowledgeKinds(ctx.root, fileIn(dir), [WALKTHROUGH_KIND]))) {
      const r = AssemblyWalkthrough.safeParse(n);
      if (r.success) mine.push(r.data);
      else (Number(n.schemaVersion) > WALKTHROUGH_SCHEMA_VERSION ? newer : broken).push({ id: String(n.id), title: String(n.title ?? n.id) });
    }
    const by = (a: { title: string; id: string }, b: { title: string; id: string }) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
    return { mine: mine.sort(by), newer: newer.sort(by), broken: broken.sort(by) };
  }

  /** What the parts are now, with the shapes of `ids`. A shape that can't be read now is left out: then nothing is said about it. */
  async function marks(v: View, ids: ReadonlySet<string>): Promise<Record<string, PartMark>> {
    const out: Record<string, PartMark> = {};
    // A part that is an assembly itself: what is inside it, where it is in there (0243).
    const isAssembly = (i: View["instances"][number]) => i.view.item.cellKind === "assembly" && !i.body;
    const deep = v.instances.some((i) => ids.has(i.id) && isAssembly(i)) ? await ctx.nested(v).catch(() => undefined) : undefined;
    for (const i of v.instances) {
      const mark: PartMark = { alias: i.alias, item: i.view.item.id, title: i.view.item.title, place: { translate: [...i.transform.translate], rotate: [...i.transform.rotate] } };
      out[i.id] = mark;
      if (!ids.has(i.id)) continue;
      if (!isAssembly(i)) {
        const shape = shapeMark(await partFaces(ctx.root, i.view) ?? []);
        if (shape) mark.shape = shape;
        continue;
      }
      if (!deep || deep.problems?.length) continue;
      const back = inverse(i.transform), faces: Face[] = [], inside: string[] = [];
      let whole = true;
      for (const x of deep.view.instances) {
        if (topOf(deep.view.instances, x.id) !== i.id) continue;
        if (x.id !== i.id) inside.push(x.view.item.id);
        const own = await partFaces(ctx.root, x.view);
        if (!own) { whole = false; continue; }
        const at = compose(back, x.transform);
        for (const f of own) faces.push({ area: f.area, centroid: applyPoint(at, f.centroid) });
      }
      mark.inside = inside.sort();
      const shape = whole ? shapeMark(faces) : undefined;
      if (shape) mark.shape = shape;
    }
    return out;
  }

  async function answer(v: View): Promise<WalkthroughAnswer> {
    const { mine, newer, broken } = stored(v._dir);
    const about = new Set(mine.flatMap((w) => w.steps.flatMap((s) => Object.keys(s.was).filter((id) => s.was[id]!.shape || s.was[id]!.inside))));
    const now = await marks(v, about);
    const mates = await ctx.mates(v.item.id), exploded = readExploded(ctx.root, v._dir);
    const alias = (id: string) => v.instances.find((i) => i.id === id)?.alias ?? id;
    const walkthroughs = mine.map((w): WalkthroughView => {
      const used = new Set(w.steps.flatMap((s) => [...s.parts, ...(s.placed ?? [])]));
      return { walkthrough: w, issues: w.steps.map((s) => stepIssues(s, now, { mates, exploded })), unused: v.instances.filter((i) => !used.has(i.id)).map((i) => i.id) };
    });
    const text = [
      ...(walkthroughs.length ? walkthroughs.map((w) => walkthroughText(w, alias)) : [`${v.item.title} has no walkthrough yet.`]),
      ...newer.map((n) => `"${n.title}" (${n.id}) was made by a newer Qixi: update to see it. It is left as it is.`),
      ...broken.map((n) => `"${n.title}" (${n.id}) can't be read: its line in ${fileIn(v._dir)} is damaged. A person can remove it.`),
    ].join("\n\n");
    return { walkthroughs, ...(newer.length ? { newer } : {}), ...(broken.length ? { broken } : {}), text };
  }

  const assembly = (item: string) => ctx.assemblyView(item);

  return {
    async "walkthrough.get"({ item }) {
      return answer(await assembly(item));
    },

    "walkthrough.set": ({ item, walkthrough, title, draft, steps, add, edit, move, drop, keep, recheck, remove, by }) => inTurn(ctx.root, async () => {
      const v = await assembly(item);
      const { mine, newer, broken } = stored(v._dir);
      const w0 = ctx.writer(by), agent = w0.kind === "agent";
      if (agent && keep) throw new Error("only a person keeps a proposed walkthrough: ask them to look at it and press Keep");
      if (agent && recheck !== undefined) throw new Error("only a person says a step is still right after its parts changed: tell them what changed, or edit the step");
      const names = named(mine) || "none";
      const changes = !!add || !!edit || !!move || drop !== undefined || !!keep || recheck !== undefined || !!remove;
      if (!changes && !draft && !steps && title === undefined) throw new Error("say what to change: draft, steps, add, edit, move, drop, title, or remove");
      let old: AssemblyWalkthrough | undefined, damaged: { id: string; title: string } | undefined;
      if (walkthrough !== undefined) {
        // A change says which one exactly; a part of a title that fits is offered, never taken.
        const all = [...mine, ...newer, ...broken], fits = findWalkthroughs(all, (w) => w.id, walkthrough, true);
        if (fits.length > 1) throw new Error(`several walkthroughs are called "${walkthrough}": ${named(fits)}. Say which by its id`);
        if (!fits.length) {
          const near = findWalkthroughs(all, (w) => w.id, walkthrough);
          throw new Error(`no walkthrough "${walkthrough}" of ${v.item.title}. ${near.length ? `Did you mean ${named(near)}? A change needs the whole title or the id` : `There are: ${named(all) || "none"}`}`);
        }
        old = mine.find((w) => w.id === fits[0]!.id);
        if (!old && newer.some((w) => w.id === fits[0]!.id)) throw new Error(`"${fits[0]!.title}" was made by a newer Qixi: update to change it`);
        if (!old && (!remove || agent)) throw new Error(`"${fits[0]!.title}" can't be read: its line in ${fileIn(v._dir)} is damaged. A person can remove it`);
        if (!old) damaged = fits[0]!;
      } else if (changes && !draft && !steps) {
        if (mine.length > 1) throw new Error(`${v.item.title} has several walkthroughs (${names}): say which (walkthrough)`);
        old = mine[0];
        if (!old && !add) throw new Error(`${v.item.title} has no walkthrough yet`);
      }
      if (old && draft) throw new Error("a draft makes a new walkthrough: leave `walkthrough` out");
      if (draft && steps) throw new Error("give either draft or steps");
      const file = fileIn(v._dir);

      if (remove) {
        const gone = old ?? damaged;
        if (!gone) throw new Error(`say which walkthrough to remove (there are: ${names})`);
        // An agent takes away only its own: made by it, and no person wrote in it or kept it.
        if (agent && !(old?.madeBy?.kind === "agent" && old.madeBy.by === w0.id && !old.keptBy && old.writers.every((x) => x.kind === "agent" && x.by === w0.id))) throw new Error(`"${gone.title}" isn't yours to remove: the person can`);
        const t0 = Date.now(), all = readKnowledgeKinds(ctx.root, file, [WALKTHROUGH_KIND]);
        delete all[gone.id];
        ctx.touch(file);
        writeKnowledgeKinds(ctx.root, file, [WALKTHROUGH_KIND], all);
        recordWrite(ctx.root, { at: new Date().toISOString(), by: w0.id, ...(w0.model ? { model: w0.model } : {}), id: gone.id, path: file, mode: "warn", outcome: "written", codes: ["removed"], ms: Date.now() - t0, retry: false });
        const a = await answer(v);
        return { ...a, text: `Removed "${gone.title}" from ${v.item.title}. ${a.text}` };
      }

      const partOf = (x: string): string => {
        const low = x.trim().toLowerCase();
        const i = v.instances.find((y) => y.id === x) ?? v.instances.find((y) => y.alias.toLowerCase() === low);
        if (!i) throw new Error(`no part "${x}" in ${v.item.title} (its parts: ${v.instances.map((y) => y.alias).join(", ") || "none"})`);
        return i.id;
      };
      const exploded = readExploded(ctx.root, v._dir);
      const me: Who = { by: w0.id, kind: w0.kind, ...(w0.model ? { model: w0.model } : {}) };
      const next: AssemblyWalkthrough = structuredClone(old) ?? { id: "", kind: WALKTHROUGH_KIND, schemaVersion: WALKTHROUGH_SCHEMA_VERSION, title: "", assembly: v.item.id, steps: [], about: [{ subject: `cell:${v.item.id}` }], madeBy: me, writers: [] };
      const ids = new Set(next.steps.map((s) => s.id));
      const newId = () => { let k = next.steps.length + 1; while (ids.has(`s${k}`)) k++; ids.add(`s${k}`); return `s${k}`; };
      const stepAt = (x: string | number): number => {
        const k = typeof x === "number" || /^\d+$/.test(x) ? Number(x) - 1 : next.steps.findIndex((s) => s.id === x);
        if (!next.steps[k]) throw new Error(`no step ${x} in "${next.title}" (it has ${next.steps.length}: ${next.steps.map((s) => s.id).join(", ") || "none"})`);
        return k;
      };
      /** `d` over `was` (a new step: over nothing). Parts already in the step that are gone from the assembly may stay named by id. */
      const fresh = new Set<string>();
      const change = (was: WalkStep | undefined, d: WalkStepDraft): WalkStep => {
        const s: WalkStep = was ? structuredClone(was) : WalkStep.parse({ id: newId(), text: "" });
        const known = (x: string) => (was && [...was.parts, ...(was.placed ?? [])].includes(x) ? x : partOf(x));
        const set = <K extends keyof WalkStep>(k: K, x: WalkStep[K] | null | undefined, ok = true) => {
          if (x === undefined) return;
          if (x === null || !ok) delete s[k]; else s[k] = x;
        };
        set("title", typeof d.title === "string" ? d.title.trim() : d.title, d.title !== "" && !!d.title?.trim());
        if (d.text !== undefined) s.text = d.text.trim();
        set("bullets", d.bullets, !!d.bullets?.length);
        if (d.parts) s.parts = [...new Set(d.parts.map(known))];
        if (d.withParts) s.parts = [...new Set([...s.parts, ...d.withParts.map(known)])];
        if (d.withoutParts) {
          const out = new Set(d.withoutParts.map(known));
          s.parts = s.parts.filter((x) => !out.has(x));
          if (s.state === "apart" && !s.parts.length && !d.state) s.state = "together"; // nothing left to stand apart
        }
        set("placed", d.placed ? [...new Set(d.placed.map(known))] : d.placed);
        if (d.direction && !isDir(d.direction)) throw new Error("a step's direction is [x, y, z], e.g. [0, 0, 1] for up");
        if (d.look && !isDir(d.look)) throw new Error("look is a direction from the assembly to the eye, [x, y, z], e.g. [1, -1, 1]");
        if (typeof d.distance === "number" && !(d.distance > 0)) throw new Error("a step's distance is in mm, above 0");
        set("direction", d.direction);
        set("distance", d.distance);
        set("look", d.look);
        if (d.exploded) {
          const e = exploded.find((x) => x.id === d.exploded || x.title.toLowerCase() === d.exploded!.toLowerCase());
          if (!e) throw new Error(`no exploded view "${d.exploded}" (there are: ${exploded.map((x) => x.title).join(", ") || "none; niulang_explode makes one"})`);
          s.exploded = e.id;
        } else set("exploded", d.exploded);
        if (d.state) s.state = d.state;
        if (s.state === "exploded" && !s.exploded) {
          if (!exploded[0]) throw new Error(`${v.item.title} has no exploded view yet: make one first (Shift+E, or niulang_explode)`);
          s.exploded = exploded[0].id;
        }
        if (s.state === "apart" && !s.parts.length) throw new Error("say which parts are apart (parts)");
        // Its parts as they are now, for the ones new to it; the others keep what they were, so a change still shows.
        const about = new Set([...s.parts, ...(s.placed ?? [])]);
        for (const id of Object.keys(s.was)) if (!about.has(id)) delete s.was[id];
        for (const id of about) if (!s.was[id]) fresh.add(id);
        return s;
      };

      if (title !== undefined && !title.trim()) throw new Error("a walkthrough needs a title");
      next.title = title?.trim() || old?.title || (draft ? "Draft from the mates" : "Walkthrough");
      if (draft) {
        const d = draftSteps((await ctx.nested(v)).view, await ctx.mates(v.item.id) as unknown as MateDraftWithId[]);
        next.drafted = true;
        if (!d.length) throw new Error(`${v.item.title} has no parts yet: nothing to draft from`);
        for (const s of d) { const n = WalkStep.parse({ ...s, id: newId() }); for (const id of n.parts) fresh.add(id); next.steps.push(n); }
      }
      if (steps) {
        // A whole new list: the ids start over, so nothing of the old steps is taken for the new ones.
        next.steps = [];
        delete next.drafted;
        ids.clear();
        for (const d of steps) next.steps.push(change(undefined, d));
      }
      if (add) {
        const { at, ...d } = add;
        next.steps.splice(at === undefined ? next.steps.length : Math.max(0, Math.min(next.steps.length, Math.round(at) - 1)), 0, change(undefined, d));
      }
      if (edit) {
        const { step, ...d } = edit;
        const k = stepAt(step);
        next.steps[k] = change(next.steps[k]!, d);
      }
      if (move) {
        const [s] = next.steps.splice(stepAt(move.step), 1);
        next.steps.splice(Math.max(0, Math.min(next.steps.length, Math.round(move.to) - 1)), 0, s!);
      }
      if (drop !== undefined) next.steps.splice(stepAt(drop), 1);
      if (recheck !== undefined) {
        const mates = await ctx.mates(v.item.id);
        for (const k of recheck === true ? next.steps.map((_s, i) => i) : [stepAt(recheck)]) {
          const s = next.steps[k]!, here = (id: string) => v.instances.some((i) => i.id === id);
          s.parts = s.parts.filter(here);
          if (s.placed) s.placed = s.placed.filter(here);
          s.was = {};
          for (const id of [...s.parts, ...(s.placed ?? [])]) fresh.add(id);
          if (s.mates) { s.mates = s.mates.filter((m) => mates.some((x) => x.id === m.id && !x.suppressed)); if (!s.mates.length) delete s.mates; }
          if (s.state === "exploded" && !exploded.some((e) => e.id === s.exploded)) { s.state = "together"; delete s.exploded; }
          if (s.state === "apart" && !s.parts.length) s.state = "together";
        }
      }
      if (fresh.size) {
        const now = await marks(v, fresh);
        for (const s of next.steps) for (const id of [...s.parts, ...(s.placed ?? [])]) if (!s.was[id] && now[id]) s.was[id] = now[id]!;
      }
      // Proposed until a person keeps it: a draft from the mates, and whatever an agent writes (a person's too, once an agent changed it).
      // Once an agent changed a draft, its label is the agent's: "from the mates" is only for what the mates said.
      if (draft) next.proposed = { by: w0.id, from: "mates" };
      else if (agent) next.proposed = { by: w0.id, from: "agent" };
      else if (steps) delete next.proposed; // a person's own, whole
      if (!draft && (steps || add || edit || move || drop !== undefined || title !== undefined)) {
        if (steps && !agent) next.writers = []; // an agent never takes a person out of it
        if (!next.writers.some((x) => x.by === me.by && x.kind === me.kind)) next.writers.push(me);
      }
      if (keep) { delete next.proposed; next.keptBy = { by: w0.id, at: new Date().toISOString() }; }
      if (!next.id) {
        const taken = new Set([...mine, ...newer].map((w) => w.id)), base = `walk-${slug(v.item.id)}`;
        let k = 1;
        while (taken.has(`${base}-${k}`)) k++;
        next.id = `${base}-${k}`;
        // Two drafts, two titles.
        if (title === undefined) { const t = next.title; for (let n = 2; mine.some((w) => w.title === next.title); n++) next.title = `${t} ${n}`; }
      }
      const { provenance: _p, ...plain } = AssemblyWalkthrough.parse(next);
      await ctx.write(file, plain as Record<string, unknown>, by);
      const a = await answer(v), made = a.walkthroughs.find((w) => w.walkthrough.id === next.id)!;
      const alias = (id: string) => v.instances.find((i) => i.id === id)?.alias ?? id;
      return { ...a, walkthrough: made, text: `${old ? "Changed" : "Made"} ${walkthroughText(made, alias)}${made.walkthrough.proposed && agent ? " The person keeps it or not." : ""}` };
    }),

    async "walkthrough.play"({ item, walkthrough, step }) {
      const v = await assembly(item);
      const { mine } = stored(v._dir);
      const fits = walkthrough === undefined ? mine : findWalkthroughs(mine, (x) => x.id, walkthrough), w = fits[0];
      if (!mine.length) throw new Error(`${v.item.title} has no walkthrough yet`);
      if (!w) throw new Error(`no walkthrough "${walkthrough}" (there are: ${named(mine)})`);
      if (fits.length > 1) throw new Error(`${walkthrough === undefined ? "say which walkthrough" : `several fit "${walkthrough}": say which, by its id`} (${named(fits)})`);
      if (!w.steps.length) throw new Error(`"${w.title}" has no steps yet`);
      return { item: v.item.id, delivered: 0, walkthrough: w.id, step: clampStep(w.steps.length, step), text: `Nobody has ${v.item.title} open in Niulang, so it isn't playing. The person plays it from the assembly's card (Walkthroughs).` };
    },
  };
}
