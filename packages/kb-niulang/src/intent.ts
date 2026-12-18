/**
 * Design intent recorded in the knowledge base (Niulang D0099): `intent.add` writes a fact of kind "intent" or
 * "decision" into the cell's `knowledge/knowledge.jsonl` (Qixi Q0037; `intent.json` before), about the features, refs, sketches, bodies or items it
 * explains; `intent.about` answers what is known about one of them (its facts, a feature's reasons kept as
 * history (D0098), and other knowledge base nodes about it).
 *
 * The agent calls `intent.add` without being asked when the person states a purpose (the prompt, tools.ts):
 * the person's words quoted, origin human, unverified (Zhinü D0016: only a person verifies).
 *
 * One statement, one node (Qixi Q0013, batch 28 e1): a sentence about several subjects is one fact, `about` all of
 * them, `parts` what it says about each when that differs ("top cube red, then green, then blue, bottom white": one
 * fact, four parts). A later change to one part is a new fact that `amends` the old one (the person's words only).
 * No stored copies: no `title` (built from the aliases), no `at` (the provenance's date), no `schemaVersion` on
 * the line (the file's header line carries it).
 */
import { amendsOf, intentAt, intentLine, intentTitle, type IntentAbout, type IntentAdded, IntentFact, type IntentFactView, type Methods } from "@niulang/core";
import { localDay } from "@zhinu/core";
import { aboutGrouped, canonSubject, own, type KbIndex } from "@zhinu/kb";
import type { Writer } from "@zhinu/kb";
import type { OpenedKb } from "@zhinu/kb-host";
import { BodyNotFound } from "./body.ts";
import type { Located, NiulangData } from "./kb.ts";

/** Where an item's intent and decision facts go (see `intent.add`). */
export function intentFileOf(d: NiulangData, item: string, dir: string, cellKind: string): string {
  const kept = [...d.facts.values()].find((f) => f.item === item)?.file;
  if (kept) return kept;
  const d0 = dir ? `${dir}/` : "";
  // One knowledge home per cell (Qixi Q0037, kbSchemaVersion 19): the cell's knowledge.jsonl, whatever view the
  // intent is about (an old intent.json is written in place). `cellKind` no longer picks a view's folder.
  void cellKind;
  return `${d0}knowledge/knowledge.jsonl`;
}

type H<M extends "intent.add" | "intent.about"> = (p: Methods[M]["params"]) => Promise<Methods[M]["result"]>;

export interface IntentContext {
  open(): Promise<{ kb: OpenedKb; data: NiulangData }>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  writer(by: string): Writer;
  ensureCollection(path: string): void;
}

/** A subject found: its key, its readable name, and the item it belongs to (where its facts go). */
interface Found {
  key: string;
  name: string;
  kind: string;
  item?: string;
  /** For a feature: its id (reasons come from it). */
  feature?: string;
}

const KINDS = ["feature", "ref", "sketch", "body", "item", "mate", "interface"] as const;
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";

/** Find what a word names: `kind:id`, or an id, title, name or alias of a feature, ref, sketch, body or item. */
export function findSubject(d: NiulangData, x: string): Found {
  const s = x.trim();
  const low = s.toLowerCase();
  const featureItem = (id: string) => d.features.get(id)?.item ?? d.trees.get(d.features.get(id)?.value.body ?? "")?.item;
  const bodyItem = (id: string) => d.bodies.get(id)?.item ?? d.trees.get(id)?.item;
  const all: (Found & { names: string[] })[] = [];
  const put = (f: Found, names: string[]) => all.push({ ...f, names });
  const withItem = (item: string | undefined) => (item ? { item } : {});
  for (const f of d.features.values()) if (!f.value.deleted) put({ key: `feature:${f.value.id}`, name: f.value.title, kind: "feature", ...withItem(featureItem(f.value.id)), feature: f.value.id }, [f.value.id, f.value.title, ...(f.value.typeName ? [f.value.typeName] : [])]);
  for (const r of d.refs.values()) put({ key: `ref:${r.value.id}`, name: r.value.name, kind: "ref", ...withItem(bodyItem(r.value.body)) }, [r.value.id, r.value.name, ...r.value.aliases]);
  for (const k of d.sketches.values()) put({ key: `sketch:${k.value.id}`, name: k.value.title, kind: "sketch", ...withItem(k.item) }, [k.value.id, k.value.title]);
  for (const b of d.bodies.values()) put({ key: `body:${b.value.id}`, name: b.value.title, kind: "body", ...withItem(b.item) }, [b.value.id, b.value.title]);
  for (const t of d.trees.values()) if (!d.bodies.has(t.value.body)) put({ key: `body:${t.value.body}`, name: t.value.body, kind: "body", ...withItem(t.item) }, [t.value.body]);
  for (const i of d.items.values()) put({ key: `cell:${i.value.id}`, name: i.value.title, kind: "item", item: i.value.id }, [i.value.id, i.value.title]);
  for (const m of d.mates.values()) put({ key: `mate:${m.value.id}`, name: m.value.title, kind: "mate", ...withItem(m.item) }, [m.value.id, m.value.title]);
  const clean = ({ names: _n, ...f }: Found & { names: string[] }): Found => f;
  const byKey = all.find((f) => f.key === canonSubject(s)); // "item:<id>" names the cell too (D0467)
  if (byKey) return clean(byKey);
  const colon = s.indexOf(":");
  if (colon > 0 && (KINDS as readonly string[]).includes(s.slice(0, colon))) throw new BodyNotFound(`no ${s.slice(0, colon)} "${s.slice(colon + 1)}"`);
  const hits = all.filter((f) => f.names.some((a) => a.toLowerCase() === low));
  const keys = [...new Set(hits.map((h) => h.key))];
  if (keys.length === 1) return clean(hits[0]!);
  if (keys.length > 1) throw new Error(`"${s}" could mean ${hits.map((h) => `${h.name} (${h.key})`).join(", ")}: give the id`);
  throw new BodyNotFound(`nothing called "${s}" (features: ${[...d.features.values()].filter((f) => !f.value.deleted).map((f) => `${f.value.title} (${f.value.id})`).join(", ") || "none"})`);
}

function view(f: Located<IntentFact>, more: { subject?: string; amendedBy?: string[] } = {}): IntentFactView {
  const p = (f.value.provenance ?? {}) as { by?: string; verification?: { level?: string } };
  const level = p.verification?.level ?? "unverified";
  const at = intentAt(f.value);
  const part = more.subject ? f.value.parts?.find((x) => canonSubject(x.subject) === canonSubject(more.subject!))?.value : undefined;
  const amends = amendsOf(f.value);
  const extra = { ...(part !== undefined ? { part } : {}), ...(amends ? { amends } : {}), ...(more.amendedBy?.length ? { amendedBy: more.amendedBy } : {}) };
  return { ...f.value, title: intentTitle(f.value), at, file: f.file, ...(p.by ? { writtenBy: p.by } : {}), level, ...extra, line: intentLine({ ...f.value, at }, p.by, level, extra) };
}

function others(index: KbIndex, key: string, skip: Set<string>): IntentAbout["others"] {
  return Object.values(aboutGrouped(index, key)).flat().filter((n) => !skip.has(n.id)).map((n) => {
    const m = own(index.nodes, n.id) ?? n;
    return { id: m.id, title: m.title ?? m.path.split("/").pop()!, kind: m.kind, path: m.sidecar ?? m.path };
  });
}

export function intentHandlers(ctx: IntentContext) {
  const add: H<"intent.add"> = async ({ about, kind, text, words, saidBy, by, parts, amends }) => {
    if (!text.trim()) throw new Error("say the intent or decision in words (text)");
    if (!about.length && !parts?.length) throw new Error("say what it is about: features, refs, sketches, bodies or items (ids or names)");
    const { data: d } = await ctx.open();
    // One statement, one node (Q0013): the parts' subjects are in `about` too.
    const partsFound = (parts ?? []).map((x) => {
      if (!x.value?.trim()) throw new Error(`say what the statement says about ${x.about} (value), e.g. "red"`);
      return { found: findSubject(d, x.about), value: x.value.trim() };
    });
    const found = [...new Map([...about.map((x) => findSubject(d, x)), ...partsFound.map((x) => x.found)].map((f) => [f.key, f] as const)).values()];
    if (new Set(partsFound.map((x) => x.found.key)).size !== partsFound.length) throw new Error("one part per subject: each subject's value once");
    const itemId = found.find((f) => f.item)?.item;
    const it = itemId ? d.items.get(itemId) : undefined;
    if (!it) throw new Error(`${found.map((f) => f.name).join(", ")} ${found.length === 1 ? "isn't" : "aren't"} in an item's folder, so the fact would have nowhere to go`);
    const agent = ctx.writer(by).kind === "agent";
    const writer = ctx.writer(by);
    // The person's words make it theirs (origin human), whoever writes it down; an agent's own choice is proposed.
    const origin = !agent || words?.trim() ? "human" : "ai";
    if (kind === "intent" && origin === "ai") throw new Error("an intent is the person's: quote their words (`words`); a choice of your own is a decision");
    // Changing one part later (Q0013): a new fact that amends the old one, naming the changed part. People only.
    const old = amends ? d.facts.get(amends.trim()) : undefined;
    if (amends !== undefined) {
      if (!old) throw new Error(`no intent or decision "${amends}" to amend (niulang_why lists them with their ids)`);
      if (origin !== "human") throw new Error("only a person changes what was said: quote their words (`words`) to amend a fact");
      if (!partsFound.length) throw new Error("name the changed part: parts [{about, value}], e.g. the 20 mm cube is now yellow");
      const had = new Set(old.value.about.map((a) => canonSubject(a.subject)));
      const outside = partsFound.filter((x) => !had.has(canonSubject(x.found.key)));
      if (outside.length) throw new Error(`${old.value.id} isn't about ${outside.map((x) => x.found.name).join(", ")}: record a new fact instead of amending it`);
    }
    const person = saidBy?.trim() || (agent ? writer.onBehalfOf : by);
    // The lowest level that holds what it is about (e18, Niulang 0226): an assembly's decisions in its assembly view's
    // knowledge, a part's in its 3D view's; a file already kept elsewhere (the cell's, before kbSchemaVersion 7) is
    // written in place until the migration moves it. An amendment goes beside the fact it amends.
    const file = old?.file ?? intentFileOf(d, it.value.id, it.dir, it.value.cellKind);
    const n = [...d.facts.values()].filter((f) => f.file === file).length + 1;
    let id = `${kind}-${slug(it.value.id)}-${n}`;
    for (let k = n; d.facts.has(id); k++) id = `${kind}-${slug(it.value.id)}-${k + 1}`;
    const names = found.map((f) => f.name);
    const node = {
      id, kind,
      text: text.trim(), ...(words?.trim() ? { words: words.trim() } : {}),
      origin, ...(origin === "human" && person ? { saidBy: person } : {}),
      ...(origin === "ai" ? { status: "proposed" } : {}),
      about: found.map((f) => ({ subject: f.key, alias: f.name })),
      ...(partsFound.length ? { parts: partsFound.map((x) => ({ subject: x.found.key, value: x.value })) } : {}),
      ...(old ? { links: [{ rel: "amends", to: old.value.id }] } : {}),
    };
    IntentFact.parse(node); // readable errors before anything is written
    ctx.ensureCollection(file);
    await ctx.write(file, node, by);
    const after = (await ctx.open()).data.facts.get(id);
    const fact = view(after ?? { value: IntentFact.parse(node), file });
    const aboutNames = found.map((f) => `${f.name} (${f.kind})`);
    const partsSaid = partsFound.length ? ` (${partsFound.map((x) => `${x.found.name}: ${x.value}`).join("; ")})` : "";
    const head = old ? `${names.join(", ")}: ${text.trim()}${partsSaid}, amending ${old.value.id}` : `${names.join(", ")}: ${text.trim()}${partsSaid}`;
    const said = kind === "intent" ? head : `${origin === "ai" ? "your call to make: " : ""}${head}`;
    return { fact, aboutNames, text: `Noted in the knowledge base (${kind}, ${fact.level}): ${said} [${id}].` };
  };

  const about: H<"intent.about"> = async ({ about: x }) => {
    const { kb, data: d } = await ctx.open();
    const f = findSubject(d, x);
    const mine = [...d.facts.values()].filter((y) => y.value.about.some((a) => !!a.subject && canonSubject(a.subject) === canonSubject(f.key))).sort((a, b) => intentAt(a.value).localeCompare(intentAt(b.value)));
    // Amended for this subject (Q0013): a later fact amends it and names this subject in its parts.
    const amendedBy = (id: string) => mine.filter((y) => amendsOf(y.value) === id && (y.value.parts ?? []).some((x) => canonSubject(x.subject) === canonSubject(f.key))).map((y) => y.value.id);
    const facts = mine.map((y) => view(y, { subject: f.key, amendedBy: amendedBy(y.value.id) }));
    const feat = f.feature ? d.features.get(f.feature)?.value : undefined;
    const reasons = feat?.reasons ?? [];
    const rest = others(kb.index, f.key, new Set(facts.map((y) => y.id)));
    const lines = [
      `${f.name} (${f.key}${feat?.typeName && feat.typeName !== f.name ? `, ${feat.typeName}` : ""}):`,
      ...(facts.length ? facts.map((y) => `- ${y.line} [${y.id}]`) : ["- No intent or decision recorded in the knowledge base."]),
      ...(reasons.length ? [`Reasons given with its changes (oldest first): ${reasons.map((r) => `${r.text} (${r.by}, ${localDay(r.at)}, ${r.action}${r.proposed ? ", proposed" : ""})`).join("; ")}.`] : []),
      ...(rest.length ? [`Also about it: ${rest.map((o) => `${o.title} (${o.kind}, ${o.path})`).join("; ")}.`] : []),
    ];
    return { subject: f.key, title: f.name, facts, reasons, others: rest, text: lines.join("\n") };
  };

  return { "intent.add": add, "intent.about": about };
}
