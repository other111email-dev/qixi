/**
 * Draw to model on the server (batch 12 item 12, Niulang D0043–D0046): the bodies' meshes from their STEPs,
 * their named refs found on the faces, then @niulang/core's `readDrawing` (code, no model). Keeping a reading
 * is `feature.add` on the body drawn on (D0031), so a person's is kept and an agent's is a proposal (D0033).
 */
import { join } from "node:path";
import { existsSync } from "node:fs";
import { type BodyAnswer, checkCandidate, type DrawAnswer, type DrawAnswerView, type DrawBody, type DrawParams, type FeatureDraft, matchFaces, type Methods, readDrawing } from "@niulang/core";
import type { NiulangData } from "./kb.ts";
import { readStep } from "./step.ts";

export type DrawMethod = "draw.read" | "draw.keep" | "draw.check";
type DrawHandlers = { [M in DrawMethod]: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export interface DrawContext {
  root: string;
  open(): Promise<{ data: NiulangData }>;
  featureAdd(p: Methods["feature.add"]["params"]): Promise<BodyAnswer>;
  refName(p: Methods["ref.name"]["params"]): Promise<{ id: string }>;
}

/** The answer without the strokes' points. */
export function answerView(a: DrawAnswer): DrawAnswerView {
  return { ...a, shapes: a.shapes.map((s) => ({ kind: s.kind, words: s.words, stroke: s.stroke })) };
}

export function drawHandlers(ctx: DrawContext): DrawHandlers {
  /** The item's bodies as the reader needs them: meshes, faces, and which face each named ref is. */
  async function bodiesOf(item: string): Promise<{ bodies: DrawBody[]; data: NiulangData }> {
    const { data } = await ctx.open();
    if (!data.items.has(item)) throw new Error(`no item "${item}" (items: ${[...data.items.keys()].join(", ") || "none"})`);
    const bodies: DrawBody[] = [];
    for (const b of [...data.bodies.values()].filter((x) => x.item === item)) {
      const abs = join(ctx.root, b.step);
      if (!existsSync(abs)) continue;
      const st = await readStep(abs);
      const refOfFace = new Map<number, { id: string; name: string }>();
      for (const r of [...data.refs.values()].map((x) => x.value).filter((r) => r.body === b.value.id && !r.lost)) {
        const found = matchFaces(r.faces, st.faces);
        // One face per ref here (a ref of several faces names none of them alone).
        if (found?.length === 1 && !refOfFace.has(found[0]!.index)) refOfFace.set(found[0]!.index, { id: r.id, name: r.name });
      }
      bodies.push({ id: b.value.id, meshes: st.meshes, faces: st.faces, refOfFace });
    }
    if (!bodies.length) throw new Error(`${item} has no body with a STEP to draw on`);
    return { bodies, data };
  }

  const titleOf = (data: NiulangData) => (body: string, face: number) => `face ${face} of ${data.bodies.get(body)?.value.title ?? body}`;

  async function read(p: DrawParams) {
    if (!p.item?.trim()) throw new Error("say which item the drawing is on");
    if (!Array.isArray(p.strokes) || !p.strokes.length) throw new Error("no strokes: draw on the part first");
    if (!p.camera?.position || !p.camera?.target) throw new Error("the camera the drawing was made from is needed (position, target, up, fov)");
    if (!p.size?.[0] || !p.size?.[1]) throw new Error("the view's size when drawn is needed ([width, height] px)");
    const { bodies, data } = await bodiesOf(p.item);
    return { answer: readDrawing({ strokes: p.strokes, camera: p.camera, size: p.size, ...(p.words ? { words: p.words } : {}) }, bodies, { title: titleOf(data) }), data };
  }

  return {
    async "draw.read"(p) {
      return answerView((await read(p)).answer);
    },
    async "draw.keep"({ reading = 1, set, title, reason, by, ...p }) {
      const { answer } = await read(p);
      const r = answer.readings.find((x) => x.rank === reading);
      if (!r) throw new Error(answer.readings.length ? `there are ${answer.readings.length} readings; ${reading} isn't one` : `nothing to keep: ${answer.text.split("\n").filter((l) => l.startsWith("Note:")).join(" ") || "draw a shape and an arrow out of it or into it"}`);
      const face = answer.face!;
      let feature = JSON.parse(JSON.stringify(r.feature)) as FeatureDraft & Record<string, unknown>;
      const changed: string[] = [];
      if (set?.length !== undefined && (feature.feature === "pad" || feature.feature === "pocket")) { feature.length = set.length; if (feature.feature === "pocket") feature.type = "length"; changed.push("length"); }
      if (set?.type && feature.feature === "pocket") { feature.type = set.type; changed.push("type"); }
      if (set?.distance !== undefined && feature.feature === "direct") { feature.params = { ...(feature.params as object), distance: set.distance }; changed.push("distance"); }
      if (title?.trim()) feature.title = title.trim();
      if (feature.feature === "direct" && !(feature.faces as string[]).length) {
        const ref = await ctx.refName({ body: face.body, name: face.ref?.name ?? (face.name.startsWith("face ") ? `Drawn-on face ${face.index}` : face.name), faces: [face.index], by });
        feature = { ...feature, faces: [ref.id] };
      }
      const inferred = r.inferred.filter((x) => !changed.includes(x));
      let out: BodyAnswer;
      try {
        out = await ctx.featureAdd({ item: p.item, body: face.body, feature: feature as FeatureDraft, reason: reason ?? r.reason, inferred, by });
      } catch (e) {
        const m = (e as Error).message;
        if (/no body .* with features/.test(m)) throw new Error(`${face.body} is an imported STEP with no feature tree yet: drawing onto it starts one, which comes with direct editing (batch 12 item 15). Draw on a part made in Niulang meanwhile. (${m})`);
        throw e;
      }
      return { ...out, reading: r };
    },
    async "draw.check"({ candidates, ...p }) {
      const { answer } = await read(p);
      if (!Array.isArray(candidates) || !candidates.length) throw new Error("give candidates: feature drafts as feature.add takes them (pad / pocket with an inline sketch, or direct push-pull)");
      const results = candidates.map((c, i) => ({ candidate: i + 1, ...checkCandidate(answer, c) })).sort((a, b) => Number(b.ok) - Number(a.ok) || b.score - a.score);
      const text = [
        answer.text.split("\n")[0]!,
        ...results.map((x) => `Candidate ${x.candidate}: ${x.ok ? "passes" : "fails"} (score ${x.score.toFixed(2)}): ${x.checks.map((c) => `${c.ok ? "✓" : "✗"} ${c.name}: ${c.text}`).join("; ")}`),
      ].join("\n");
      return { results, answer: answerView(answer), text };
    },
  };
}
