/**
 * Colours on faces, features, bodies and parts (batch 28 e13, Niulang D0227): `colour.set` stores them (a feature's
 * `colour`, a body tree's `colour` and `faceColours`, the part's parameter table `colour`, format v13) and
 * `bodyColoursOf` resolves a body's for the views and the exports (the order is in @niulang/core colour.ts). No
 * rebuild: colours aren't geometry. Writes go through the session's `write`, so undo, history and provenance follow
 * like any edit (one command API).
 */
import { type BodyColours, bodyColours, FEATURE_SCHEMA_VERSION, featureOfRef, type Methods, parseColour, colourNames } from "@niulang/core";
import type { NiulangData } from "./kb.ts";

type H<M extends keyof Methods> = (p: Methods[M]["params"]) => Promise<Methods[M]["result"]>;

export interface ColourContext {
  open(): Promise<{ data: NiulangData }>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  /** The part's colour, through `params.set` (Niulang D0212). */
  setPartColour(item: string, colour: string | null, by: string): Promise<unknown>;
}

const node = (x: unknown) => x as Record<string, unknown>;
const now = () => new Date().toISOString();

/** A body's colours, resolved (none set anywhere: only what its material gives). */
export function bodyColoursOf(d: NiulangData, bodyId: string): BodyColours {
  const t = d.trees.get(bodyId)?.value;
  const item = d.bodies.get(bodyId)?.item ?? d.trees.get(bodyId)?.item;
  const features = new Map([...d.features.values()].filter((f) => f.value.body === bodyId && !f.value.deleted).map((f) => [f.value.id, f.value as { id: string; feature: string; colour?: string; features?: string[] }] as const));
  const refs = [...d.refs.values()].filter((r) => r.value.body === bodyId).map((r) => ({ id: r.value.id, feature: featureOfRef(node(r.value) as { about?: Record<string, unknown>[] }), lost: r.value.lost }));
  const table = item ? d.params.get(item)?.value : undefined;
  return bodyColours({ tree: { features: t?.features ?? [], colour: t?.colour, faceColours: t?.faceColours }, features, refs, ...(table ? { table } : {}) });
}

export function colourCommands(ctx: ColourContext) {
  const colourSet: H<"colour.set"> = async ({ ref, feature, body, item, colour, reason, by }) => {
    const given = [ref, feature, body, item].filter((x) => x !== undefined && x !== "");
    if (given.length !== 1) throw new Error("say exactly one of ref (a face), feature, body or item (the part)");
    let hex: string | undefined;
    if (colour !== null) {
      hex = parseColour(String(colour));
      if (!hex) throw new Error(`"${colour}" isn't a colour: give #rrggbb or one of ${colourNames().join(", ")}`);
    }
    const { data: d } = await ctx.open();
    const lower = (s: string) => s.trim().toLowerCase();
    let target: Methods["colour.set"]["result"]["target"];
    let bodies: string[];
    const treeFor = (b: string, what: string) => {
      const t = d.trees.get(b);
      if (!t || !t.stored) throw new Error(`${what} has no feature tree to keep a colour in (a STEP brought in as it is): colour the part instead (item), or start a tree on it first (niulang_body … import)`);
      return t;
    };
    if (ref) {
      const r = d.refs.get(ref) ?? [...d.refs.values()].find((x) => lower(x.value.name) === lower(ref) || x.value.aliases.some((a) => lower(a) === lower(ref)));
      if (!r) throw new Error(`no named ref "${ref}" (niulang_body lists a body's refs)`);
      const t = treeFor(r.value.body, r.value.name);
      const faceColours = { ...(t.value.faceColours ?? {}) };
      if (hex) faceColours[r.value.id] = hex;
      else delete faceColours[r.value.id];
      const { faceColours: _f, ...rest } = t.value; // its last build result stays (derived/builds.json), as a rollback keeps it
      await ctx.write(t.file, { ...node(rest), schemaVersion: FEATURE_SCHEMA_VERSION, ...(Object.keys(faceColours).length ? { faceColours } : {}) }, by);
      target = { kind: "face", id: r.value.id, title: r.value.name };
      bodies = [r.value.body];
    } else if (feature) {
      const f = d.features.get(feature) ?? [...d.features.values()].find((x) => !x.value.deleted && (lower(x.value.title) === lower(feature) || lower(x.value.typeName ?? "") === lower(feature)));
      if (!f || f.value.deleted) throw new Error(`no feature "${feature}"`);
      const { colour: _c, ...rest } = f.value;
      const reasons = reason?.trim() ? [...f.value.reasons, { text: reason.trim(), by, at: now(), action: "edit" as const }] : f.value.reasons;
      await ctx.write(f.file, { ...node(rest), schemaVersion: FEATURE_SCHEMA_VERSION, reasons, ...(hex ? { colour: hex } : {}) }, by);
      target = { kind: "feature", id: f.value.id, title: f.value.title };
      bodies = [f.value.body];
    } else if (body) {
      const b = d.bodies.get(body) ?? [...d.bodies.values()].find((x) => lower(x.value.title) === lower(body));
      const id = b?.value.id ?? (d.trees.has(body) ? body : undefined);
      if (!id) throw new Error(`no body "${body}"`);
      const t = treeFor(id, b?.value.title ?? id);
      const { colour: _c, ...rest } = t.value;
      await ctx.write(t.file, { ...node(rest), schemaVersion: FEATURE_SCHEMA_VERSION, ...(hex ? { colour: hex } : {}) }, by);
      target = { kind: "body", id, title: b?.value.title ?? t.value.bodyTitle ?? id };
      bodies = [id];
    } else {
      const it = d.items.get(item!) ?? [...d.items.values()].find((x) => lower(x.value.title) === lower(item!));
      if (!it) throw new Error(`no part "${item}"`);
      await ctx.setPartColour(it.value.id, hex ?? null, by);
      target = { kind: "part", id: it.value.id, title: it.value.title };
      bodies = [...d.bodies.values()].filter((x) => x.item === it.value.id).map((x) => x.value.id);
    }
    const { data: after } = await ctx.open();
    const kind = { face: "face", feature: "feature", body: "body", part: "part" }[target.kind];
    const text = hex
      ? `Coloured ${kind} ${target.title} ${hex}.${target.kind === "part" ? "" : " A face's own colour wins over its feature's, then the body's, then the part's."}`
      : `Cleared the colour of ${kind} ${target.title}; it shows the colour under it again (feature, body, part or material).`;
    return { target, ...(hex ? { colour: hex } : {}), bodies: bodies.map((b) => ({ body: b, colours: bodyColoursOf(after, b) })), text };
  };
  return { "colour.set": colourSet } satisfies { [M in keyof Methods]?: H<M> };
}
