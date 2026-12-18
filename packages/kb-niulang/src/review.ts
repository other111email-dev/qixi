/**
 * The review lens (Niulang D0192–D0194, batch 22 item B): what an agent just did to an item, for a person who
 * mostly reviews. Read from the server's undo journal (Niulang D0107), which already keeps every file a change
 * wrote with its bytes before and after: so nothing new is stored, and a server restart forgets it (as undo).
 *
 * "Just did" is the agent's **run**: its changes to the item's files (an assembly: its own and its parts'),
 * newest back to the last change a person made there; `count` keeps only the newest few. From the run's first
 * bytes and the files now: the features added, changed or deleted, the refs those features made (the faces to
 * tint), the bodies whose shape changed (their STEP before, for Before), and an assembly's parts added or moved.
 *
 * Clash memory (D0193): an agent's last clash check (of the parts where they stand) or sweep on an assembly is
 * kept with a signature of the assembly (its parts, their places and their bodies' shapes); when the assembly
 * opens, the lens lights the clashing parts while the signature still holds, and forgets it once it doesn't.
 */
import { decodeView3d } from "@zhinu/core";
import { isView3dFile } from "./view-store.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AssemblyView, BodyTreeView, ClashMemory, ReviewAnswer, ReviewChange, Transform } from "@niulang/core";
import type { NiulangData } from "./kb.ts";
import type { JournalChange, UndoJournal } from "./undo.ts";

export interface ReviewContext {
  root: string;
  journal: UndoJournal;
  open(): Promise<{ data: NiulangData }>;
  bodyGet(body: string): Promise<BodyTreeView>;
  assemblyView(item: string): Promise<AssemblyView>;
}

/** What an assembly is now, for the clash memory: its parts, their places, their bodies' shapes. */
export function assemblySignature(v: AssemblyView): string {
  return JSON.stringify(v.instances.map((i) => [i.id, i.view.item.id, i.transform.translate.map((x) => +x.toFixed(6)), i.transform.rotate.map((x) => +x.toFixed(9)), i.view.bodies.map((b) => b.body.stepHash ?? b.step)]));
}

const clashMemories = new Map<string, Map<string, { sig: string; mem: ClashMemory }>>();
const memoriesOf = (root: string) => {
  let m = clashMemories.get(root);
  if (!m) clashMemories.set(root, (m = new Map()));
  return m;
};

/** Keep an agent's clash answer for an assembly as it is now (D0193); the newest replaces the last. */
export function rememberClash(root: string, assembly: string, view: AssemblyView, mem: ClashMemory): void {
  memoriesOf(root).set(assembly, { sig: assemblySignature(view), mem });
}

/** The kept clash answer while the assembly is still as it was; else none (and it is forgotten). */
export function clashMemory(root: string, assembly: string, view: AssemblyView): ClashMemory | undefined {
  const m = memoriesOf(root), k = m.get(assembly);
  if (!k) return undefined;
  if (k.sig !== assemblySignature(view)) {
    m.delete(assembly);
    return undefined;
  }
  return k.mem;
}

/** For tests: forget every kept clash answer. */
export function forgetClashMemories(): void {
  clashMemories.clear();
}

type Bytes = Buffer | null;

/** The agent's run on these folders: its changes, newest first, back to a person's change (or `count` of them). */
function runOf(journal: UndoJournal, dirs: string[], count?: number): JournalChange[] {
  const under = (rel: string) => dirs.some((d) => (d ? rel.startsWith(`${d}/`) : true));
  const out: JournalChange[] = [];
  for (const c of journal.changes()) {
    if (![...c.files.keys()].some(under)) continue;
    if (!c.agent) break;
    out.push(c);
    if (count !== undefined && out.length >= count) break;
  }
  return out;
}

/** Each file the run wrote: its bytes before the run's first change to it, and now. */
function filesOf(root: string, run: JournalChange[]): Map<string, { before: Bytes; after: Bytes }> {
  const files = new Map<string, { before: Bytes; after: Bytes }>();
  // Oldest first: the first change to touch a file has its bytes before the run.
  for (const c of [...run].reverse()) for (const [rel, f] of c.files) if (!files.has(rel)) files.set(rel, { before: f.before, after: null });
  for (const [rel, f] of files) {
    const abs = join(root, rel);
    f.after = existsSync(abs) ? readFileSync(abs) : null;
  }
  return files;
}

const parse = (b: Bytes, rel = ""): Record<string, unknown> | undefined => {
  if (!b) return undefined;
  try {
    // A view file (3d.jsonl / assembly.jsonl, e18): its nodes by id, as the old map files held them.
    if (isView3dFile(rel)) return decodeView3d(rel, b.toString("utf8")).nodes;
    const v = JSON.parse(b.toString("utf8")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The item, by id or title, with the folders its review covers (an assembly's parts too). */
function itemAndDirs(d: NiulangData, item: string): { id: string; title: string; dirs: string[]; assembly: boolean } {
  const it = d.items.get(item) ?? [...d.items.values()].find((x) => x.value.title.toLowerCase() === item.toLowerCase());
  if (!it) throw new Error(`no cell "${item}" (niulang_cells lists them)`);
  const asm = d.assemblies.get(it.value.id);
  const dirs = [it.dir];
  if (asm) for (const inst of asm.value.instances) {
    const part = d.items.get(inst.item);
    if (part && !dirs.includes(part.dir)) dirs.push(part.dir);
  }
  return { id: it.value.id, title: it.value.title, dirs, assembly: !!asm };
}

const short = (by: string) => (/^claude/i.test(by) ? "Claude" : by);

export function reviewHandlers(ctx: ReviewContext) {
  async function review(item: string, count?: number) {
    const { data: d } = await ctx.open();
    const it = itemAndDirs(d, item);
    const run = runOf(ctx.journal, it.dirs, count);
    const files = filesOf(ctx.root, run);
    return { d, it, run, files };
  }

  return {
    async "review.last"({ item, count }: { item: string; count?: number }): Promise<ReviewAnswer> {
      const { d, it, run, files } = await review(item, count);
      const changes: ReviewChange[] = [...run].reverse().map((c) => ({ seq: c.seq, by: c.by, label: c.kind === "do" ? c.label : `${c.kind === "undo" ? "undid" : "redid"} ${c.label}`, at: c.at }));
      const features: ReviewAnswer["features"] = [];
      const bodies: ReviewAnswer["bodies"] = [];
      const instances: ReviewAnswer["instances"] = [];
      for (const [rel, f] of files) {
        if (rel.endsWith("/features.json") || rel.endsWith("/3d.jsonl")) {
          const b = parse(f.before, rel) ?? {}, a = parse(f.after, rel) ?? {};
          for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
            const nb = b[k] as Record<string, unknown> | undefined, na = a[k] as Record<string, unknown> | undefined;
            const node = na ?? nb;
            if (!node || typeof node.feature !== "string" || typeof node.body !== "string" || same(nb, na)) continue;
            const action = !na || (na.deleted && !nb?.deleted) ? "deleted" : !nb || nb.deleted ? "added" : "changed";
            features.push({ id: k, title: String(node.title ?? k), body: node.body, action });
          }
        } else if (rel.endsWith(".step")) {
          const body = [...d.bodies.values()].find((x) => x.step === rel);
          if (body && !same(f.before, f.after)) bodies.push({ body: body.value.id, title: body.value.title ?? body.value.id, before: f.before ? "kept" : "new" });
        }
        if (rel.endsWith("/assembly.json") || rel.endsWith("/assembly.jsonl")) {
          const nodeOf = (o: Record<string, unknown> | undefined) => (o && o.kind === "assembly" ? o : o ? (Object.values(o).find((x) => (x as { kind?: string })?.kind === "assembly") as Record<string, unknown> | undefined) : undefined);
          const b = nodeOf(parse(f.before, rel)), a = nodeOf(parse(f.after, rel));
          type Inst = { id: string; alias: string; transform: Transform };
          const bi = new Map(((b?.instances as Inst[] | undefined) ?? []).map((x) => [x.id, x])), ai = new Map(((a?.instances as Inst[] | undefined) ?? []).map((x) => [x.id, x]));
          for (const [id, x] of ai) {
            const was = bi.get(id);
            if (!was) instances.push({ instance: id, alias: x.alias, action: "added" });
            else if (!same(was.transform, x.transform)) instances.push({ instance: id, alias: x.alias, action: "moved", before: was.transform });
          }
          for (const [id, x] of bi) if (!ai.has(id)) instances.push({ instance: id, alias: x.alias, action: "removed" });
        }
      }
      // The faces to tint: what the added and changed features made, as their bodies are now.
      const refs = new Set<string>();
      for (const body of new Set(features.filter((f) => f.action !== "deleted").map((f) => f.body))) {
        try {
          const tree = await ctx.bodyGet(body);
          for (const fv of tree.features) if (features.some((f) => f.id === fv.feature.id && f.action !== "deleted")) for (const r of fv.refs) refs.add(r);
        } catch {
          // A body that's gone since (its item deleted): nothing to tint.
        }
      }
      let clash: ClashMemory | undefined;
      if (it.assembly) {
        try {
          clash = clashMemory(ctx.root, it.id, await ctx.assemblyView(it.id));
        } catch {
          clash = undefined;
        }
      }
      const who = [...new Set(changes.map((c) => short(c.by)))].join(" and ");
      const lines: string[] = [];
      if (!changes.length) lines.push(`Nothing an agent did to ${it.title} since a person last changed it (or since the server started).`);
      else {
        const n = changes.length;
        lines.push(`${who} ${n === 1 ? "made one change" : `made ${n} changes`} to ${it.title}: ${changes.map((c) => c.label).join("; ")}.`);
        const by = (a: string) => features.filter((f) => f.action === a).map((f) => f.title);
        const parts = [["added", by("added")], ["changed", by("changed")], ["deleted", by("deleted")]].filter(([, l]) => l!.length).map(([w, l]) => `${w} ${(l as string[]).join(", ")}`);
        if (parts.length) lines.push(`Features: ${parts.join("; ")}.`);
        if (refs.size) lines.push(`${refs.size} named face${refs.size === 1 ? "" : "s"} made by them ${refs.size === 1 ? "is" : "are"} tinted.`);
        if (bodies.length) lines.push(`Shape changed: ${bodies.map((b) => `${b.title}${b.before === "new" ? " (new)" : ""}`).join(", ")}.`);
        if (instances.length) lines.push(`Parts: ${instances.map((x) => `${x.alias} ${x.action}`).join(", ")}.`);
      }
      if (clash) lines.push(clash.clashes.length ? `${short(clash.by)}'s last clash ${clash.kind}: ${clash.clashes.map((c) => `${c.aAlias} and ${c.bAlias}`).join("; ")} clash${clash.kind === "sweep" ? " somewhere in the motion" : ""}.` : `${short(clash.by)}'s last clash ${clash.kind}: no clashes.`);
      return { item: it.id, changes, features, refs: [...refs], bodies, instances, ...(clash ? { clash } : {}), text: lines.join(" ") };
    },

    async "review.before"({ item, body, count }: { item: string; body: string; count?: number }): Promise<{ body: string; step?: string; none?: string }> {
      const { d, files } = await review(item, count);
      const b = d.bodies.get(body);
      if (!b) return { body, none: `no body "${body}"` };
      const f = files.get(b.step);
      if (!f) return { body, none: "The agent's changes didn't change this body's shape." };
      if (!f.before) return { body, none: "New: the agent made this body." };
      return { body, step: f.before.toString("base64") };
    },
  };
}
