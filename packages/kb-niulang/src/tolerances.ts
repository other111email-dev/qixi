/**
 * Tolerances set once on the part (batch 43 n4, Niulang 0246): `tolerance.get` and `tolerance.set`. A face, a pair of
 * faces or a feature is turned into the size it stands for (`sizeOfRefs`, `sizesOfFeature`), kept with the feature that
 * makes it (features.ts `tolerances`, format v15), and a drawing's dimensions are turned into the same sizes
 * (`partTolerances`), so a tolerance shows on every one of them with nothing typed there. No rebuild: a tolerance isn't shape.
 *
 * An agent's is always a proposal, whatever its mode (Ben: "The agent sets it as a proposal, never by a guess"), and it
 * must say where the number comes from. A person keeps or drops it as any proposal (`feature.decide`, body.ts).
 */
import {
  type BodyAnswer, type BodyTreeView, deviationsOf, type DimTolerance, type DrawingDim, dot, type FaceFit, type Feature, FEATURE_SCHEMA_VERSION, type FeatureReason,
  featureOfRef, featureRefId, heldTolerances, holeSpec, limitWords, matchFaces, type Methods, type NamedRef, parseTolerance, type PartTolerances, seedRefOf, type SizeAnswer,
  type SizeSide, type SizeTolerance, sizeWords, sub, tolerancedWords, toleranceProblem, toleranceWords, type ToleranceValue, waitingTolerances,
} from "@niulang/core";
import { featureNamed, refNamed } from "./by-name.ts";
import type { NiulangData } from "./kb.ts";

type H<M extends keyof Methods> = (p: Methods[M]["params"]) => Promise<Methods[M]["result"]>;

export interface ToleranceContext {
  open(): Promise<{ data: NiulangData }>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  isAgent(by: string): boolean;
  /** The body's tree as `body.get` gives it. */
  view(body: string): Promise<BodyTreeView>;
  /** The body's faces as built now (its STEP), for which side of a round face the material is. */
  faces(body: string): Promise<readonly FaceFit[]>;
}

/** A size of the part: which feature keeps its tolerance, under which key. */
export interface Size { feature: Feature; key: string; nominal: number; round: boolean; what: string; side?: SizeSide; /** A round face whose side the shape has to say. */ face?: NamedRef }
type NoSize = { why: string };

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const lower = (s: string) => s.trim().toLowerCase();

/** A pad's or pocket's length between its ends (features.ts `extent`), or undefined when it has none (through all, up to a face). */
function lengthOf(f: Feature): number | undefined {
  if (f.feature !== "pad" && f.feature !== "pocket") return undefined;
  if (f.type !== "length") return undefined; // it ends where it meets the body (Niulang 0240)
  return r4(f.length + (f.sideType === "two-sides" ? (f.length2 ?? 0) : 0));
}

const liveRef = (d: NiulangData, id: string) => { const r = d.refs.get(id)?.value; return r && !r.lost ? r : undefined; };

/** The sizes a feature has of its own. */
export function sizesOfFeature(d: NiulangData, f: Feature): Size[] {
  if (f.feature === "hole") {
    const spec = holeSpec(f.size, f.hole, f.fit);
    const cb = f.counterbore?.diameter ?? spec.counterbore?.diameter;
    return [
      { feature: f, key: "diameter", nominal: r4(f.diameter ?? spec.diameter), round: true, what: f.title, side: "hole" },
      ...(cb !== undefined ? [{ feature: f, key: "counterbore", nominal: r4(cb), round: true, what: `${f.title} counterbore`, side: "hole" as const }] : []),
    ];
  }
  const L = lengthOf(f);
  if (L === undefined) return [];
  // A pad whose two ends are both faces of the part is a width; on a body, or a pocket, it is a step (a height, a depth).
  const whole = f.feature === "pad" && !!liveRef(d, featureRefId(f.id, "start")) && !!liveRef(d, featureRefId(f.id, "end"));
  return [{ feature: f, key: "length", nominal: L, round: false, what: `${f.title} ${f.feature === "pocket" ? "depth" : "length"}`, side: whole ? "shaft" : "step" }];
}

function findRef(d: NiulangData, x: string): NamedRef {
  const r = refNamed(d, x);
  if (!r) throw new Error(`no named ref "${x}" (niulang_body lists a body's refs)`);
  if (r.lost) throw new Error(`${r.name} is lost: its faces are gone from the part`);
  return r;
}

/** The feature a ref's tolerance is kept with: the one that made it, a pattern copy's original, or an imported body's first feature. */
function ownerOf(d: NiulangData, ref: NamedRef): { feature: Feature; ref: string } | undefined {
  let id = featureOfRef(ref as { about?: Record<string, unknown>[] }), at = ref.id;
  for (let i = 0; i < 10 && id; i++) {
    const f = d.features.get(id)?.value;
    if (!f || f.deleted) break;
    const seed = f.feature === "pattern" ? seedRefOf(at, f.id) : undefined;
    if (!seed) return { feature: f, ref: at };
    // The original may have been changed away since (its own wall lost): its feature still keeps the size.
    const maker = [...d.features.values()].map((x) => x.value).filter((x) => !x.deleted && x.body === ref.body && x.id !== f.id && seed.startsWith(`ref-${x.id}-`)).sort((a, b) => b.id.length - a.id.length)[0];
    if (!maker) return { feature: f, ref: at };
    id = maker.id;
    at = seed;
  }
  const first = d.trees.get(ref.body)?.value.features[0];
  const f = first ? d.features.get(first)?.value : undefined;
  return f && !f.deleted ? { feature: f, ref: ref.id } : undefined;
}

/** The size one round face, or two parallel flat ones, stand for; or why they stand for none. */
export function sizeOfRefs(d: NiulangData, refs: readonly string[]): Size | NoSize {
  const all = refs.map((r) => findRef(d, r));
  const [a, b] = all;
  if (!a || all.length > 2) return { why: "pick one round face, or two flat faces that are parallel" };
  if (!d.trees.has(a.body)) return { why: `${a.name}'s body has no feature tree to keep a tolerance in (a STEP brought in as it is): start one on it first (niulang_body … import)` };
  const noOwner = { why: `no feature to keep ${a.name}'s tolerance with` };
  if (!b) {
    const o = ownerOf(d, a);
    if (!o) return noOwner;
    if (a.geometry.type === "axis" && a.geometry.radius !== undefined) {
      if (o.feature.feature === "hole") {
        const s = sizesOfFeature(d, o.feature).find((x) => x.key === (/-cbore$/.test(o.ref) ? "counterbore" : "diameter"));
        if (s && /-(wall|cbore)$/.test(o.ref)) {
          // A later scale of the body or a direct edit of the wall (Niulang 0240, D0049): the feature's number isn't the hole's size.
          const now = r4(2 * a.geometry.radius);
          return Math.abs(now - s.nominal) > 1e-3 ? { why: `${a.name} is Ø${now} now, not ${o.feature.title}'s Ø${s.nominal}: a later edit changed it, so a tolerance on the feature would be on the wrong size` } : s;
        }
      }
      if (["fillet", "face-fillet"].includes(o.feature.feature)) return { why: `${a.name} is a fillet: a radius takes no tolerance yet` };
      // Copies share the original's: kept under its ref.
      const own = d.refs.get(o.ref)?.value ?? a;
      return { feature: o.feature, key: `ref:${o.ref}`, nominal: r4(2 * a.geometry.radius), round: true, what: own.name, face: a };
    }
    if (a.geometry.type === "plane" && [featureRefId(o.feature.id, "start"), featureRefId(o.feature.id, "end")].includes(o.ref)) {
      const s = sizesOfFeature(d, o.feature).find((x) => x.key === "length");
      const ends = (["start", "end"] as const).map((k) => liveRef(d, featureRefId(o.feature.id, k))?.geometry);
      const now = ends[0]?.type === "plane" && ends[1]?.type === "plane" ? Math.abs(dot(sub(ends[1].origin, ends[0].origin), ends[0].normal)) : undefined;
      if (s && (now === undefined || Math.abs(now - s.nominal) < 1e-3)) return s;
    }
    return { why: a.geometry.type === "plane" ? "one flat face has no size of its own: pick the face across from it too (Shift+click)" : `${a.name} isn't a round or a flat face: it has no size a tolerance can go on` };
  }
  if (a.body !== b.body) return { why: "those faces are on two bodies: a tolerance is on a size of one" };
  if (a.id === b.id) return sizeOfRefs(d, [a.id]);
  const A = a.geometry, B = b.geometry;
  if (A.type !== "plane" || B.type !== "plane") return { why: "between two faces: pick two flat ones that are parallel" };
  const c = dot(A.normal, B.normal), gap = dot(sub(B.origin, A.origin), A.normal), nominal = r4(Math.abs(gap));
  if (Math.abs(Math.abs(c) - 1) > 1e-6) return { why: `${a.name} and ${b.name} aren't parallel` };
  if (nominal < 1e-4) return { why: `${a.name} and ${b.name} are at the same height: there is no size between them` };
  const oa = ownerOf(d, a), ob = ownerOf(d, b);
  const [x, y] = [a, b].sort((p, q) => (p.id < q.id ? -1 : 1));
  const key = `between:${x!.id}|${y!.id}`;
  const between = (keeper: Feature): Size => ({ feature: keeper, key, nominal, round: false, what: `${x!.name} to ${y!.name}`, side: c > 0 ? "step" : gap < 0 ? "shaft" : "hole" });
  // One these two faces have already stays theirs, wherever the features were moved or their lengths changed to since.
  const has = [oa, ob].find((o) => o && (o.feature.tolerances?.[key] || heldTolerances(o.feature)[key]));
  if (has) return between(has.feature);
  // From a pad's or pocket's end face, exactly its length back the way it came: that is its length, whatever face is there.
  for (const [e, other] of [[a, b], [b, a]] as const) {
    const o = ownerOf(d, e);
    if (!o || featureRefId(o.feature.id, "end") !== o.ref) continue;
    const s = sizesOfFeature(d, o.feature).find((x) => x.key === "length");
    if (!s || Math.abs(s.nominal - nominal) > 1e-3 || e.geometry.type !== "plane" || other.geometry.type !== "plane") continue;
    // A pad's end looks away from its start; a pocket's floor looks back at where it was cut from.
    const back = dot(sub(other.geometry.origin, e.geometry.origin), e.geometry.normal) * (o.feature.feature === "pocket" ? 1 : -1);
    if (back > 0) return s;
  }
  // Else kept with the later of the two features: the size is there only once both are.
  const order = d.trees.get(a.body)!.value.features;
  if (!oa || !ob) return noOwner;
  return between(order.indexOf(oa.feature.id) > order.indexOf(ob.feature.id) ? oa.feature : ob.feature);
}

/** The size a stored key is now, for one whose faces may have gone (then in words). */
function sizeOfKey(d: NiulangData, f: Feature, key: string): Size | NoSize {
  const own = sizesOfFeature(d, f).find((s) => s.key === key);
  if (own) return own;
  const refs = key.startsWith("ref:") ? [key.slice(4)] : key.startsWith("between:") ? key.slice(8).split("|") : [];
  if (!refs.length) return { why: `${f.title} has no ${key} now` };
  try {
    const s = sizeOfRefs(d, refs);
    return "why" in s ? s : { ...s, feature: f, key };
  } catch (e) {
    return { why: (e as Error).message };
  }
}

/** A feature's tolerances in words for its row ("Ø8 H7 (8.000 to 8.015 mm)"), proposed ones said so. */
export function toleranceRow(d: NiulangData, f: Feature): string {
  return Object.entries(f.tolerances ?? {}).map(([key, t]) => {
    const s = sizeOfKey(d, f, key);
    if ("why" in s) return `tolerance ${toleranceWords(t)} (${s.why})`;
    const lim = limitWords(t, s.nominal), dev = deviationsOf(t, s.nominal);
    return `${key === "diameter" ? "" : `${s.what} `}${tolerancedWords(s.nominal, s.round, t)} (${lim ?? ("why" in dev ? dev.why : "")})${t.proposed ? " [proposed]" : ""}`;
  }).join(", ");
}

/** What a part's drawing shows: each dimension's tolerance (its two faces or its round one, as a size of the part) and the general one. */
export function partTolerances(d: NiulangData, item: string): PartTolerances {
  const general = d.params.get(item)?.value.generalTolerance;
  return {
    ...(general ? { general } : {}),
    of(dim: DrawingDim): DimTolerance | undefined {
      const anchors = dim.type === "linear" ? [dim.a, ...(dim.b ? [dim.b] : [])] : [dim.a];
      const refs = anchors.flatMap((x) => ("ref" in x ? [x.ref] : []));
      if (refs.length !== anchors.length || (dim.type === "linear" && refs.length !== 2) || dim.type === "radius") return undefined;
      let s: Size | NoSize;
      try { s = sizeOfRefs(d, refs); } catch { return undefined; }
      // A length between a round face's edges isn't its diameter, and the other way round.
      if ("why" in s || s.round !== (dim.type === "diameter")) return undefined;
      const f = s.feature, t = heldTolerances(f)[s.key], next = f.tolerances?.[s.key];
      const waiting = waitingTolerances(f).includes(s.key) ? `${next ? `${toleranceWords(next)} is proposed` : "taking its tolerance off is proposed"}: keep or drop it on the part` : undefined;
      return t || waiting ? { ...(t ? { value: t } : {}), ...(waiting ? { waiting } : {}) } : undefined;
    },
  };
}

/** A dropped tolerance proposal (`fields: ["tolerances"]`): each proposed one goes back to what it was; the rest of the feature stays. */
export function dropTolerances(f: Feature): Record<string, unknown> {
  const { proposal: _p, tolerances: _t, ...rest } = f;
  const held = heldTolerances(f);
  return { ...rest, reasons: f.reasons.filter((r) => !r.proposed), ...(Object.keys(held).length ? { tolerances: held } : {}) };
}
/** Kept: they are no longer proposals. */
export function keepTolerances(t: Record<string, SizeTolerance> | undefined): { tolerances?: Record<string, SizeTolerance> } {
  return t && Object.keys(t).length ? { tolerances: Object.fromEntries(Object.entries(t).map(([k, { proposed: _p, ...x }]) => [k, x as SizeTolerance])) } : {};
}

export function toleranceCommands(ctx: ToleranceContext) {
  async function sideOf(s: Size): Promise<SizeSide | undefined> {
    if (s.side || !s.face) return s.side;
    const fits = matchFaces(s.face.faces, await ctx.faces(s.face.body));
    const hollow = fits?.find((f) => f.surface === "cylinder")?.hollow;
    return hollow === undefined ? undefined : hollow ? "hole" : "shaft";
  }
  async function answer(s: Size): Promise<SizeAnswer> {
    const t = s.feature.tolerances?.[s.key], side = await sideOf(s);
    const dev = t && deviationsOf(t, s.nominal);
    return {
      feature: s.feature.id, title: s.feature.title, key: s.key, round: s.round, nominal: s.nominal, ...(side ? { side } : {}),
      words: `${s.what} ${sizeWords(s.nominal, s.round)}`,
      label: tolerancedWords(s.nominal, s.round, t),
      ...(t ? { tolerance: { text: toleranceWords(t), ...(limitWords(t, s.nominal) ? { limits: limitWords(t, s.nominal)! } : {}), ...(dev && "why" in dev ? { why: dev.why } : {}), by: t.by, at: t.at, ...(t.why ? { reason: t.why } : {}), ...(t.proposed ? { proposed: true } : {}) } } : {}),
    };
  }
  const inWords = (a: SizeAnswer) => (a.tolerance ? `${a.words}: ${a.tolerance.text}${a.tolerance.limits ? ` (${a.tolerance.limits})` : a.tolerance.why ? ` (${a.tolerance.why})` : ""}${a.tolerance.proposed ? `, proposed by ${a.tolerance.by}, waiting for the person` : ""}` : `${a.words}: no tolerance of its own`);

  function featureOf(d: NiulangData, x: string): Feature {
    const f = featureNamed(d, x)?.value;
    if (!f) throw new Error(`no feature "${x}"`);
    return f;
  }

  function sizeAsked(d: NiulangData, p: { refs?: string[]; feature?: string; size?: string }): Size {
    if (!p.refs?.length === !p.feature) throw new Error("say which size: refs (a round face, or two parallel flat ones) or a feature");
    if (p.refs?.length) {
      const s = sizeOfRefs(d, p.refs);
      if ("why" in s) throw new Error(s.why);
      return s;
    }
    const f = featureOf(d, p.feature!), sizes = sizesOfFeature(d, f);
    const s = p.size ? sizes.find((x) => x.key === p.size) : sizes[0];
    if (!s) throw new Error(`${f.title} has no ${p.size ? `size "${p.size}"` : "size a tolerance can go on by itself"}${sizes.length ? ` (it has: ${sizes.map((x) => x.key).join(", ")})` : ""}: pick a round face, or two flat ones that are parallel`);
    return s;
  }

  const get: H<"tolerance.get"> = async ({ refs, feature, item }) => {
    const { data: d } = await ctx.open();
    let sizes: Size[], part = item ? ([...d.items.values()].find((x) => x.value.id === item || lower(x.value.title) === lower(item))?.value.id ?? item) : undefined;
    if (refs?.length) sizes = [sizeAsked(d, { refs })];
    else if (feature) {
      const f = featureOf(d, feature), own = sizesOfFeature(d, f);
      sizes = [...own, ...Object.keys(f.tolerances ?? {}).filter((k) => !own.some((s) => s.key === k)).map((k) => sizeOfKey(d, f, k)).filter((s): s is Size => !("why" in s))];
    } else if (part) {
      if (!d.items.has(part)) throw new Error(`no part "${item}"`);
      sizes = [...d.features.values()].filter((f) => !f.value.deleted && f.value.tolerances && d.trees.get(f.value.body)?.item === part)
        .flatMap((f) => Object.keys(f.value.tolerances!).map((k) => sizeOfKey(d, f.value, k))).filter((s): s is Size => !("why" in s));
    } else throw new Error("say what to look at: refs, a feature or an item");
    part ??= sizes[0] ? d.trees.get(sizes[0].feature.body)?.item : undefined;
    const answers: SizeAnswer[] = [];
    for (const s of sizes) answers.push(await answer(s));
    const general = part ? d.params.get(part)?.value.generalTolerance : undefined;
    return { sizes: answers, ...(general ? { general } : {}), text: `${answers.map(inWords).join("; ") || "No sizes with a tolerance"}.${part ? ` Unless noted: ${general ?? "no general tolerance set"}.` : ""}` };
  };

  const set: H<"tolerance.set"> = async ({ refs, feature, size, tolerance, reason, by }) => {
    const agent = ctx.isAgent(by);
    if (agent && !reason?.trim()) throw new Error("say in `reason` where this tolerance comes from (the person's words, a datasheet or standard and its page, a calculation): it is never a guess. If nothing gives it, ask the person.");
    const { data: d } = await ctx.open();
    const s = sizeAsked(d, { ...(refs ? { refs } : {}), ...(feature ? { feature } : {}), ...(size ? { size } : {}) });
    const f = s.feature, file = d.features.get(f.id)!.file, at = new Date().toISOString();
    let value: ToleranceValue | undefined;
    if (tolerance !== null) {
      value = parseTolerance(tolerance);
      const bad = toleranceProblem(value, s.nominal, await sideOf(s));
      if (bad) throw new Error(bad);
    } else if (!f.tolerances?.[s.key] && !heldTolerances(f)[s.key]) throw new Error(`${s.what} has no tolerance to take off`);
    const why = reason?.trim();
    const { [s.key]: _old, ...others } = f.tolerances ?? {};
    const tolerances: Record<string, SizeTolerance> = { ...others, ...(value ? { [s.key]: { ...value, by, at, ...(why ? { why } : {}), ...(agent ? { proposed: true } : {}) } } : {}) };
    const added: FeatureReason | undefined = why ? { text: `${tolerance === null ? "tolerance off" : `tolerance ${tolerancedWords(s.nominal, s.round, value)}`}: ${why}`, by, at, action: "edit", ...(agent ? { proposed: true } : {}) } : undefined;
    let proposal = f.proposal;
    if (agent) {
      // Its own proposal, only about tolerances; on a feature already proposed, part of that one (its `before` has the old ones).
      const { proposal: _p, provenance: _v, ...plain } = f;
      proposal ??= { action: "edit", by, at, inferred: [], fields: ["tolerances"], before: plain as unknown as Record<string, unknown> };
      proposal = { ...proposal, by, at, ...(why ? { reason: why } : {}) };
    } else if (proposal?.before) {
      // A person's word settles this size: dropping what an agent proposed doesn't undo it.
      const { [s.key]: _o, ...was } = (proposal.before.tolerances ?? {}) as Record<string, SizeTolerance>;
      const now = { ...was, ...(tolerances[s.key] ? { [s.key]: tolerances[s.key]! } : {}) };
      const { tolerances: _t, ...rest } = proposal.before;
      proposal = { ...proposal, before: { ...rest, ...(Object.keys(now).length ? { tolerances: now } : {}) } };
    }
    const { tolerances: _t, proposal: _p, ...rest } = f;
    const next = { ...rest, schemaVersion: FEATURE_SCHEMA_VERSION, reasons: added ? [...f.reasons, added] : f.reasons, ...(Object.keys(tolerances).length ? { tolerances } : {}), ...(proposal ? { proposal } : {}) } as Feature;
    if (next.proposal?.fields && !waitingTolerances(next).length) delete next.proposal;
    await ctx.write(file, next as unknown as Record<string, unknown>, by);
    const { data: after } = await ctx.open();
    const one = await answer({ ...s, feature: after.features.get(f.id)!.value });
    const v = await ctx.view(f.body);
    const out: BodyAnswer = { ...v, refChanges: [], changed: [f.id], text: `${agent ? "Proposed: " : ""}${inWords(one)}.${agent ? " The drawing shows it once the person keeps it." : ""}` };
    return { ...out, size: one };
  };
  return { "tolerance.get": get, "tolerance.set": set } satisfies { [M in keyof Methods]?: H<M> };
}
