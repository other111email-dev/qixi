/**
 * Notes on the sheet as knowledge (Qixi Q0026, batch 33 m3), spread into engine.ts `commands`. A note is a knowledge
 * node with a place (sheet-notes.ts): adding one on the sheet adds a node, moving it moves the node's place, editing it
 * edits the node. Each export's pick of notes is remembered as an `export-notes` node. A person's edit, move, removal,
 * back to ink and restore are on the design's undo stack (Qixi Q0032, batch 35 r1; like D0170's note card); an agent's,
 * and adding one, stay off it like the rest of the knowledge. Nothing here deletes a note: Remove and Back to ink retire
 * the node (hidden from the sheet and every export, kept in the knowledge with its history, `note.restore` brings it back).
 *
 * Note on imports: engine.ts imports this file, so CommandError is only used inside functions here (ES module cycle).
 */
import { z } from "zod";
import { CommandError, type CommandDef, mayChangeOverlay } from "./engine.ts";
import type { Actor } from "./provenance.ts";
import { sheetInstances } from "./connectivity.ts";
import { Member } from "./knowledge.ts";
import { aboutOfTarget } from "./knowledge-jsonl.ts";
import type { Project } from "./model.ts";
import { EXPORT_NOTES_KIND, ExportTarget, exportNotesId, NOTE_KIND, NOTE_STYLE, NoteAudience, NotePlace } from "./sheet-notes.ts";

type Draftish = Project;

/** The node or fact holding a note, by id. */
function holderOf(d: Draftish, id: string): Record<string, unknown> {
  const f = d.knowledge?.[id] as unknown as Record<string, unknown> | undefined;
  if (f) return f;
  const n = d.knowledgeNodes?.[id] as Record<string, unknown> | undefined;
  if (n && n.kind !== EXPORT_NOTES_KIND) return n;
  throw new CommandError(`No knowledge node ${id}`);
}

/** A note's audience as stored (none: everyone). */
function holderAudience(d: Draftish, id: string): unknown {
  const f = d.knowledge?.[id] as unknown as Record<string, unknown> | undefined;
  return (f ?? (d.knowledgeNodes?.[id] as Record<string, unknown> | undefined))?.audience;
}

function checkPage(d: Draftish, place: NotePlace): void {
  if (!d.sheets[place.page]) throw new CommandError(`No page ${place.page} in this cell`);
}

/**
 * A new note starts ticked for KiCad (Qixi Q0028, batch 34 c1): a round trip keeps the sheet's text; PDF and the fab
 * package stay unticked until someone picks it for them. An `internal` note isn't ticked anywhere.
 */
function tickNewForKicad(d: Draftish, id: string, audience: NoteAudience | undefined, ctx: { created(id: string): void; touched(id: string): void }): void {
  if (audience === "internal") return;
  d.knowledgeNodes ??= {};
  const pid = exportNotesId("kicad");
  const was = d.knowledgeNodes[pid] as Record<string, unknown> | undefined;
  if (was && was.kind === EXPORT_NOTES_KIND) {
    const notes = Array.isArray(was.notes) ? (was.notes as string[]) : [];
    if (!notes.includes(id)) was.notes = [...notes, id].sort();
    ctx.touched(pid);
  } else if (!was) {
    d.knowledgeNodes[pid] = { id: pid, kind: EXPORT_NOTES_KIND, target: "kicad", notes: [id] } as never;
    ctx.created(pid);
  }
}

/** Take a note out of every remembered export pick (it was removed or went back to ink); the targets it left. */
function unpick(d: Draftish, id: string, ctx: { touched(id: string): void }): string[] {
  const left: string[] = [];
  for (const n of Object.values(d.knowledgeNodes ?? {}) as Record<string, unknown>[]) {
    if (n.kind !== EXPORT_NOTES_KIND || !Array.isArray(n.notes) || !n.notes.includes(id)) continue;
    n.notes = (n.notes as unknown[]).filter((x) => x !== id);
    left.push(String(n.target ?? n.id));
    ctx.touched(String(n.id));
  }
  return left.sort();
}

/** Who a status event names: a person's handle, an agent's model (its id when it reports none). */
const whoOf = (a: Actor): string => (a.kind === "human" ? a.id : ((a as { model?: string }).model ?? a.id));

/** A person's change goes on the undo stack (D0170, Q0032); an agent's stays off it like the rest of the knowledge. */
const personUndoes = (_a: unknown, actor: Actor) => actor.kind !== "human";

/**
 * Retire a note written on the sheet (Qixi Q0032, amends Q0028): it is hidden from the sheet and every export (shownNotes
 * leaves retired nodes out), kept in the knowledge, its status event saying who, when, why and which export picks it
 * left, so `note.restore` can tick it there again.
 */
function retire(d: Draftish, n: Record<string, unknown>, why: string, ctx: { actor: Actor; now: string; touched(id: string): void }): void {
  const id = String(n.id);
  const unpicked = unpick(d, id, ctx);
  n.statusHistory = [...((n.statusHistory as unknown[]) ?? []), { status: "retired", by: whoOf(ctx.actor), at: ctx.now, why, ...(unpicked.length ? { unpicked } : {}) }];
  n.status = "retired";
  ctx.touched(id);
}

/** A note written on the sheet (`kind: note`, a node) that this actor may turn back into ink or remove: an agent only its own (its chat's). */
function ownNoteNode(d: Draftish, id: string, ctx: { actor: Actor; sameChat?: ((other: Actor) => boolean) | undefined }): Record<string, unknown> {
  const n = d.knowledgeNodes?.[id] as Record<string, unknown> | undefined;
  if (!n || n.kind !== NOTE_KIND) throw new CommandError(`${id} isn't a note written on the sheet (only those go back to ink or are removed here)`);
  if (!mayChangeOverlay(d.provenance[id]?.createdBy as Actor | undefined, ctx.actor, ctx.sameChat)) throw new CommandError("Agents can only change notes they or their chat's agents wrote");
  return n;
}

const PlaceArgs = NotePlace;

export const noteCommands = {
  /**
   * A note written on the sheet: a knowledge node of kind `note` (or another word) with a place on a page, about the
   * parts, pins or nets given (none: about the cell). It shows on the Notes layer and is picked per export.
   */
  "note.add": {
    args: z.object({
      text: z.string().min(1),
      place: PlaceArgs,
      kind: z.string().regex(/^[a-z][a-z0-9-]*$/).default(NOTE_KIND),
      about: z.array(Member).default([]),
      audience: NoteAudience.optional(),
    }),
    annotation: true,
    apply(d, a, ctx) {
      checkPage(d as Draftish, a.place);
      if (a.kind === EXPORT_NOTES_KIND) throw new CommandError("export-notes isn't a note");
      const id = ctx.newId();
      d.knowledgeNodes ??= {};
      const about = a.about.map((m) => aboutOfTarget(d as Draftish, m));
      d.knowledgeNodes[id] = { id, kind: a.kind, ...(about.length ? { about } : {}), text: a.text, place: a.place, ...(a.audience && a.audience !== "everyone" ? { audience: a.audience } : {}) } as never;
      ctx.created(id);
      tickNewForKicad(d as Draftish, id, a.audience, ctx);
    },
  } satisfies CommandDef<{ text: string; place: NotePlace; kind: string; about: Member[]; audience?: NoteAudience | undefined }>,

  /** Edit a note's words or who it is for (the node itself: a fact's text or a node's). */
  "note.edit": {
    args: z.object({ id: z.string().min(1), text: z.string().min(1).optional(), audience: NoteAudience.optional() }),
    annotation: personUndoes,
    apply(d, a, ctx) {
      const h = holderOf(d as Draftish, a.id);
      if (a.text !== undefined) h.text = a.text;
      if (a.audience !== undefined) {
        if (a.audience === "everyone") delete h.audience;
        else h.audience = a.audience;
      }
      ctx.touched(a.id);
      // Marked internal (M review fix 2): it leaves every remembered export pick, so the next export doesn't carry it;
      // a person may tick it again in the dialog.
      if (a.audience === "internal")
        for (const n of Object.values(d.knowledgeNodes ?? {}) as Record<string, unknown>[]) {
          if (n.kind !== EXPORT_NOTES_KIND || !Array.isArray(n.notes) || !n.notes.includes(a.id)) continue;
          n.notes = (n.notes as unknown[]).filter((x) => x !== a.id);
          ctx.touched(String(n.id));
        }
    },
  } satisfies CommandDef<{ id: string; text?: string | undefined; audience?: NoteAudience | undefined }>,

  /** Show a node on a page, move it there, or (`place: null`) stop showing it: the node stays knowledge. */
  "note.place": {
    args: z.object({ id: z.string().min(1), place: PlaceArgs.nullable() }),
    annotation: personUndoes,
    apply(d, a, ctx) {
      const h = holderOf(d as Draftish, a.id);
      if (a.place) {
        checkPage(d as Draftish, a.place);
        const was = h.place as NotePlace | undefined;
        // A move keeps the note's look and box unless the new place says otherwise.
        h.place = { ...(was ?? {}), ...a.place, ...(a.place.style || !was?.style ? {} : { style: was.style }), ...(a.place.box || !was?.box ? {} : { box: was.box }) };
      } else delete h.place;
      ctx.touched(a.id);
    },
  } satisfies CommandDef<{ id: string; place: NotePlace | null }>,

  /**
   * Remember which notes an export target writes (KiCad, PDF, fab package), with the filters the list was shown with
   * and, when an agent proposed it, the purpose. Nothing goes out unless picked.
   */
  "note.pick": {
    args: z.object({
      target: ExportTarget,
      notes: z.array(z.string()),
      kinds: z.array(z.string()).optional(),
      audiences: z.array(NoteAudience).optional(),
      purpose: z.string().optional(),
    }),
    annotation: true,
    capability: "annotate",
    apply(d, a, ctx) {
      d.knowledgeNodes ??= {};
      const id = exportNotesId(a.target);
      const was = d.knowledgeNodes[id];
      // Only a person picks an internal note for an export (M review fix 2): an agent's pick leaves them out.
      const internal = (n: string) => (holderAudience(d as Draftish, n) === "internal");
      const notes = ctx.actor.kind === "human" ? a.notes : a.notes.filter((n) => !internal(n));
      d.knowledgeNodes[id] = { id, kind: EXPORT_NOTES_KIND, target: a.target, notes: [...new Set(notes)].sort(), ...(a.kinds ? { kinds: a.kinds } : {}), ...(a.audiences ? { audiences: a.audiences } : {}), ...(a.purpose ? { purpose: a.purpose } : {}) } as never;
      if (was) ctx.touched(id);
      else ctx.created(id);
    },
  } satisfies CommandDef<{ target: ExportTarget; notes: string[]; kinds?: string[] | undefined; audiences?: NoteAudience[] | undefined; purpose?: string | undefined }>,

  /**
   * Make it knowledge (b12): Draw ink's words on a sheet become a `note` node shown where they were written, and the
   * ink goes. `strokes`: which of the ink's strokes (default: every text stroke); `text`: the words when they aren't a
   * text stroke (handwriting the person reads out). The node is unverified until someone verifies it.
   */
  "note.fromInk": {
    args: z.object({ overlay: z.string().min(1), strokes: z.array(z.string()).optional(), text: z.string().min(1).optional(), about: z.array(Member).default([]), audience: NoteAudience.optional() }),
    annotation: true,
    apply(d, a, ctx) {
      const o = d.overlays[a.overlay];
      if (!o || o.kind !== "ink" || !o.ink) throw new CommandError(`No ink ${a.overlay}`);
      const space = o.ink.space;
      if (space.type !== "sheet") throw new CommandError("Only ink on a schematic page can become a note on it");
      const inst = sheetInstances(d as Draftish).find((i) => i.path === space.path);
      if (!inst) throw new CommandError(`No page at ${space.path}`);
      const chosen = o.ink.strokes.filter((s) => (a.strokes ? a.strokes.includes(s.id) : s.shape === "text"));
      if (!chosen.length) throw new CommandError(a.strokes ? "None of those strokes is in this ink" : "This ink has no written words: give the text");
      const words = a.text ?? chosen.map((s) => s.text ?? "").filter(Boolean).join("\n");
      if (!words.trim()) throw new CommandError("No words to keep: give the text");
      const first = chosen[0]!;
      const at = { x: first.points[0]!.x, y: first.points[0]!.y };
      const size = first.size ?? 1.27;
      const id = ctx.newId();
      d.knowledgeNodes ??= {};
      const about = a.about.map((m) => aboutOfTarget(d as Draftish, m));
      d.knowledgeNodes[id] = { id, kind: NOTE_KIND, ...(about.length ? { about } : {}), text: words, place: { page: inst.file, at, style: { size, h: "left", v: "top" } }, from: "ink", ...(a.audience && a.audience !== "everyone" ? { audience: a.audience } : {}) } as never;
      ctx.created(id);
      tickNewForKicad(d as Draftish, id, a.audience, ctx);
      const left = o.ink.strokes.filter((s) => !chosen.includes(s));
      if (left.length) o.ink.strokes = left;
      else delete d.overlays[a.overlay];
      ctx.touched(a.overlay);
    },
  } satisfies CommandDef<{ overlay: string; strokes?: string[] | undefined; text?: string | undefined; about: Member[]; audience?: NoteAudience | undefined }>,

  /**
   * Back to ink (Qixi Q0028, batch 34 c1): a note written on the sheet becomes Draw text again, with the same words in
   * the same place, in the actor's ink (kept with its author, never exported, Q0024). The node is retired (Q0032: hidden
   * from the sheet and every export pick, kept in the knowledge, restorable), not deleted. Only `note` nodes (not facts,
   * decisions or roles shown on the sheet). A person's is on Undo.
   */
  "note.toInk": {
    args: z.object({ id: z.string().min(1), color: z.string().default("ink") }),
    annotation: personUndoes,
    apply(d, a, ctx) {
      const n = ownNoteNode(d as Draftish, a.id, ctx);
      if (n.status === "retired") throw new CommandError("That note was already removed from the sheet (note.restore brings it back)");
      const place = NotePlace.safeParse(n.place);
      if (!place.success) throw new CommandError("That note isn't on a page: show it on the sheet first");
      const inst = sheetInstances(d as Draftish).find((i) => i.file === place.data.page);
      if (!inst) throw new CommandError(`No page ${place.data.page} in this cell`);
      const style = { ...NOTE_STYLE, ...(place.data.style ?? {}) };
      const text = String(n.text ?? "");
      // Draw text stands at its top-left (note.fromInk writes `v: top`); a note standing on its baseline moves up by its height.
      const lines = text.split("\n").length;
      const at = { x: place.data.at.x, y: place.data.box || style.v === "top" ? place.data.at.y : style.v === "center" ? place.data.at.y - (style.size * 1.6 * lines) / 2 : place.data.at.y - style.size * 1.6 * lines };
      const uuid = ctx.newId();
      const strokeId = ctx.newId();
      const stroke = { id: strokeId, points: [at], width: 0.3, color: a.color, tool: "pen", shape: "text", text, size: style.size };
      d.overlays[uuid] = { uuid, kind: "ink", anchor: { type: "point", at, path: inst.path }, color: "auto", lifetime: "persisted", ink: { space: { type: "sheet", path: inst.path }, strokes: [{ ...stroke, by: ctx.actor.kind === "human" ? { kind: "human", id: ctx.actor.id } : { kind: "agent", id: ctx.actor.id, model: ctx.actor.model } }] } } as never;
      ctx.created(uuid);
      retire(d as Draftish, n, `back to ink (${uuid})`, ctx);
    },
  } satisfies CommandDef<{ id: string; color: string }>,

  /**
   * Remove a note written on the sheet (a `note` node): retired (Qixi Q0032, amends Q0028), not deleted. It leaves the
   * sheet and every export pick, stays in the knowledge with its history; `note.restore` brings it back. A person's is on Undo.
   */
  "note.remove": {
    args: z.object({ id: z.string().min(1), why: z.string().min(1).optional() }),
    annotation: personUndoes,
    apply(d, a, ctx) {
      const n = ownNoteNode(d as Draftish, a.id, ctx);
      if (n.status === "retired") throw new CommandError("That note was already removed from the sheet (note.restore brings it back)");
      retire(d as Draftish, n, a.why ?? "removed from the sheet", ctx);
    },
  } satisfies CommandDef<{ id: string; why?: string | undefined }>,

  /**
   * Bring a removed note back (Qixi Q0032): status current again, a status event saying so, and ticked again for the
   * exports it left when it was removed (an `internal` note isn't ticked again). The ink Back to ink made stays.
   */
  "note.restore": {
    args: z.object({ id: z.string().min(1) }),
    annotation: personUndoes,
    apply(d, a, ctx) {
      const n = ownNoteNode(d as Draftish, a.id, ctx);
      if (n.status !== "retired") throw new CommandError("That note isn't removed: nothing to restore");
      const history = (n.statusHistory as Record<string, unknown>[] | undefined) ?? [];
      const last = [...history].reverse().find((e) => e.status === "retired");
      n.statusHistory = [...history, { status: "current", by: whoOf(ctx.actor), at: ctx.now, why: "restored to the sheet" }];
      n.status = "current";
      ctx.touched(a.id);
      if (n.audience === "internal") return;
      for (const target of Array.isArray(last?.unpicked) ? (last.unpicked as string[]) : []) {
        const pid = exportNotesId(target as ExportTarget);
        const pick = d.knowledgeNodes?.[pid] as Record<string, unknown> | undefined;
        if (!pick || pick.kind !== EXPORT_NOTES_KIND) continue;
        const notes = Array.isArray(pick.notes) ? (pick.notes as string[]) : [];
        if (!notes.includes(a.id)) pick.notes = [...notes, a.id].sort();
        ctx.touched(pid);
      }
    },
  } satisfies CommandDef<{ id: string }>,
};
