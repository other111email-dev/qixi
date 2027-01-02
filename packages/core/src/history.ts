/**
 * Saved history (D0022): the detailed transaction log (with undo patches)
 * lives only in memory while editing. On save, unsaved transactions are
 * condensed into one batch per actor: who, when, why, and readable change
 * descriptions. Undo data is dropped; git keeps the before/after of each saved version.
 */
import { z } from "zod";
import type { Transaction } from "./engine.ts";
import type { Project } from "./model.ts";
import { memberText } from "./enrich.ts";
import type { FactTarget, Member } from "./knowledge.ts";
import type { Anchor } from "./overlays.ts";
import { Actor, actorLabel } from "./provenance.ts";
import { MPN_FIELDS, type PartProviderId, sourceLabel } from "./parts.ts";

export const HistoryBatch = z.object({
  /** Its line id in `history/YYYY-MM.jsonl` (v25, Q0011: time + hash, no counter); made on the first save. */
  id: z.string().optional(),
  /** Its number for display (#3): the order read, never written since v25. */
  batch: z.number().int(),
  from: z.string(),
  to: z.string(),
  actor: Actor,
  changes: z.array(z.object({ text: z.string(), why: z.string().optional() })),
  /** Layout changes (D0318) come from the design's `layout/history.jsonl`, numbered on their own ("#L3"); absent: the schematic's. "files": texts of the cell changed by hand and its programs (D0534), numbered on their own ("#F3"). */
  area: z.enum(["layout", "files"]).optional(),
});
export type HistoryBatch = z.infer<typeof HistoryBatch>;

const fmt = (n: number) => String(Math.round(n * 100) / 100);

function refOf(state: Project, uuid: string): string {
  const f = state.knowledge?.[uuid];
  if (f) return `the ${f.kind} fact about ${factTargetText(state, f.target)}`;
  const g = state.groups?.[uuid];
  if (g) return `group "${g.name}"`;
  for (const sheet of Object.values(state.sheets)) {
    const s = sheet.symbols.find((x) => x.uuid === uuid);
    if (s) return s.annotations[0]?.reference ?? s.fields["Reference"] ?? "symbol";
    if (sheet.wires.some((w) => w.uuid === uuid)) return "wire";
    if (sheet.buses.some((w) => w.uuid === uuid)) return "bus wire";
    if (sheet.busEntries.some((w) => w.uuid === uuid)) return "bus entry";
    const l = sheet.labels.find((x) => x.uuid === uuid);
    if (l) return `label ${l.text}`;
    const box = sheet.sheets.find((x) => x.uuid === uuid);
    if (box) return `sheet box ${box.name}`;
  }
  return uuid.slice(0, 8);
}

function anchorText(state: Project, a: Anchor): string {
  switch (a.type) {
    case "net": return `net ${a.name}`;
    case "pin": return `${refOf(state, a.id)}.${a.pin}`;
    case "symbol": case "wire": case "label": return refOf(state, a.id);
    case "pad": return `pad ${a.key}`;
    default: return a.type;
  }
}

/** Old value of a path, read from the transaction's undo patches. */
function oldValue(t: Transaction, tail: (string | number)[]): unknown {
  const p = t.inversePatches.find((x) => tail.every((v, i) => x.path[x.path.length - tail.length + i] === v));
  return p && "value" in p ? p.value : undefined;
}

const factTargetText = (state: Project, t: FactTarget) => (t.type === "group" ? `group "${state.groups?.[t.id]?.name ?? t.id.slice(0, 8)}"` : anchorText(state, t));

/** Readable descriptions of one transaction. `state` resolves ids to designators. */
export function describe(t: Transaction, state: Project, log: readonly Transaction[] = []): string[] {
  if (t.kind === "import") return [`imported ${(t.commands[0]?.args as { ref?: string })?.ref ?? "design"}`];
  if (t.kind === "undo" || t.kind === "redo") {
    const target = log.find((x) => x.seq === t.target);
    const what = target ? `${actorLabel(target.actor)}: ${describe(target, state).join("; ")}` : `#${t.target}`;
    // "Undo anyway" (D0362): the later changes by others it took with it.
    const also = (t.also ?? []).map((k) => {
      let x = log.find((y) => y.seq === k);
      if (x && x.kind !== "do" && x.target !== undefined) x = log.find((y) => y.seq === x!.target);
      return x ? `${actorLabel(x.actor)}: ${describe(x, state).join("; ")}` : `#${k}`;
    });
    return [`${t.kind === "undo" ? "undid" : "redid"} ${what}${also.length ? `, and with it ${also.join(", ")}` : ""}`];
  }
  // Many facts in one go (enriching a netlist): one line, not one per fact.
  const facts = t.commands.filter((c) => c.type === "knowledge.add");
  if (facts.length > 3) {
    const on = [...new Set(facts.map((c) => factTargetText(state, (c.args as { target: FactTarget }).target)))];
    const rest = t.commands.filter((c) => c.type !== "knowledge.add");
    return [
      `recorded ${facts.length} facts about ${on.slice(0, 6).join(", ")}${on.length > 6 ? ` and ${on.length - 6} more` : ""}`,
      ...(rest.length ? describe({ ...t, commands: rest }, state, log) : []),
    ];
  }
  // A whiteboard or a board sketch made by the first stroke on it: the stroke is what was done.
  const drawn = t.commands.some((c) => c.type === "sketch.strokes.add");
  const boardName = (k: unknown) => {
    const made = t.commands.find((c) => c.type === "sketch.create" && (c.args as { id?: string }).id === k)?.args as { name?: string } | undefined;
    return made?.name ?? state.sketches?.[String(k)]?.name ?? "a whiteboard";
  };
  return t.commands.filter((c) => !drawn || (c.type !== "sketch.create" && c.type !== "sketch.shapes.put")).map((c) => {
    const a = c.args as Record<string, unknown>;
    const id = typeof a.uuid === "string" ? a.uuid : typeof a.target === "string" ? a.target : "";
    switch (c.type) {
      case "symbol.place":
      case "libraries.place": {
        const lib = a.libSymbol as { libId: string };
        return `placed ${String(a.reference ?? "")}${a.reference ? " " : ""}${lib.libId}${a.fields && (a.fields as Record<string, string>)["Value"] ? ` ${(a.fields as Record<string, string>)["Value"]}` : ""}`;
      }
      case "symbol.move": {
        const at = a.at as { x: number; y: number };
        return `moved ${refOf(state, id)} to (${fmt(at.x)}, ${fmt(at.y)})`;
      }
      case "symbol.moveField": {
        const at = a.at as { x: number; y: number };
        return `moved ${refOf(state, id)}'s ${a.name === "Reference" ? "reference" : a.name === "Value" ? "value" : String(a.name)} to (${fmt(at.x)}, ${fmt(at.y)})`;
      }
      case "symbol.showTexts": {
        const show = Object.entries((a.show as Record<string, boolean>) ?? {}), ids = (a.uuids as string[]) ?? [];
        const names = (on: boolean) => show.filter(([, v]) => v === on).map(([n]) => n.toLowerCase() === n || n === n.toUpperCase() ? n : n.toLowerCase()).join(", ");
        return `${[names(true) && `showed ${names(true)}`, names(false) && `hid ${names(false)}`].filter(Boolean).join(", ") || "changed texts"} on ${ids.slice(0, 6).map((u) => refOf(state, u)).join(", ")}${ids.length > 6 ? ` and ${ids.length - 6} more` : ""}`;
      }
      case "symbol.autoplaceFields":
        return `placed ${refOf(state, id)}'s texts beside it`;
      case "symbol.rotate":
        return `rotated ${refOf(state, id)} to ${String(a.rotation)}°`;
      case "symbol.setExpanded":
        return `${a.expanded ? "showed the contacts of" : "collapsed the contacts of"} ${((a.uuids as string[]) ?? []).map((u) => refOf(state, u)).join(", ")}`;
      case "symbol.mirror":
        return a.mirror ? `mirrored ${refOf(state, id)} (${String(a.mirror)})` : `unmirrored ${refOf(state, id)}`;
      case "symbol.setField": {
        const old = oldValue(t, ["fields", a.name as string]);
        return `${refOf(state, id)} ${String(a.name)} ${old === undefined ? "" : `${String(old)}→`}${String(a.value)}`;
      }
      case "symbol.usePart": {
        const f = a.fields as Record<string, string>;
        const src = a.source as { providers: string[]; fetchedAt: string };
        const mpn = Object.entries(f).find(([k]) => MPN_FIELDS.includes(k))?.[1] ?? Object.values(f)[0] ?? "";
        return `${refOf(state, id)} uses ${mpn} (${Object.keys(f).join(", ")}) from ${src.providers.map((p) => sourceLabel(p as PartProviderId)).join(", ")}, fetched ${src.fetchedAt.slice(0, 16).replace("T", " ")} UTC`;
      }
      case "wire.add": {
        const p = a.a as { x: number; y: number }, q = a.b as { x: number; y: number };
        return `added wire (${fmt(p.x)}, ${fmt(p.y)})→(${fmt(q.x)}, ${fmt(q.y)})`;
      }
      case "bus.add": {
        const p = a.a as { x: number; y: number }, q = a.b as { x: number; y: number };
        return `added bus (${fmt(p.x)}, ${fmt(p.y)})→(${fmt(q.x)}, ${fmt(q.y)})`;
      }
      case "busEntry.add": {
        const p = a.at as { x: number; y: number };
        return `added bus entry at (${fmt(p.x)}, ${fmt(p.y)})`;
      }
      case "bus.unfold":
        return `broke ${String(a.member)} out of the bus`;
      case "label.add":
        return `added ${String(a.kind)} label ${String(a.text)}`;
      case "symbol.transform":
      case "label.transform":
        return `${String(a.op).startsWith("rotate") ? "rotated" : "mirrored"} ${refOf(state, id)}`;
      case "label.move": {
        const at = a.at as { x: number; y: number };
        return `moved ${refOf(state, id)} to (${fmt(at.x)}, ${fmt(at.y)})`;
      }
      case "objects.drag":
        return `dragged ${(a.uuids as string[]).map((u) => refOf(state, u)).join(", ")} (wires attached)`;
      case "noconnect.toggle":
        return "toggled a no-connect flag";
      case "objects.move":
        return `moved ${(a.uuids as string[]).map((u) => refOf(state, u)).join(", ")}`;
      case "objects.rotate":
        return `rotated ${(a.uuids as string[]).map((u) => refOf(state, u)).join(", ")}`;
      case "sheet.add":
        return `added sheet "${String(a.name)}" (${String(a.file)})`;
      case "sheetPin.add":
        return `added sheet pin ${String(a.name)}`;
      case "page.add":
        return `added a page${a.name ? ` "${String(a.name)}"` : ""} to ${String(a.cell)}`;
      case "page.paper":
        return `set ${String(a.file)}'s paper to ${String(a.x)} × ${String(a.y)} mm`;
      case "page.remove":
        return `removed the empty page ${String(a.file)}`;
      case "junction.add":
        return "added a junction";
      case "object.delete":
        return `deleted ${refOf(state, id)}`;
      case "overlay.add": {
        const what = `${String(a.kind)}${a.label ? ` ${String(a.label)}` : ""}`;
        return `drew ${what} on ${anchorText(state, a.anchor as Anchor)}${a.text ? `: "${String(a.text)}"` : ""}`;
      }
      case "overlay.update":
        return `changed overlay ${id.slice(0, 8)}`;
      case "overlay.remove":
        return `removed overlay ${id.slice(0, 8)}`;
      case "ink.stroke.edit":
        return a.remove || (typeof a.text === "string" && !a.text.trim()) ? `erased a stroke of ink ${id.slice(0, 8)}` : `changed ink text to "${String(a.text).slice(0, 80)}"`;
      case "sketch.create":
        return `added whiteboard ${String(a.name)}`;
      case "sketch.rename":
        return `renamed a whiteboard to ${String(a.name)}`;
      case "sketch.remove":
        return `deleted ${boardName(a.sketch)}`;
      case "sketch.strokes.add":
        return `drew on ${boardName(a.sketch)}`;
      case "sketch.strokes.remove":
        return `erased on ${boardName(a.sketch)}`;
      case "sketch.shapes.put":
        return `changed shapes on ${boardName(a.sketch)}`;
      case "sketch.shapes.remove":
        return `deleted shapes on ${boardName(a.sketch)}`;
      case "sketch.shapes.move":
        return `moved shapes on ${boardName(a.sketch)}`;
      case "step.show":
        return `showed step ${String(a.n)} (${(a.marks as unknown[]).length} marks)`;
      case "step.clear":
        return "cleared step marks";
      case "probe.show": {
        const end = (e: unknown) => (e ? anchorText(state, (e as { anchor: Anchor }).anchor) : "?");
        return `showed probes ${String(a.instrument)}: red on ${end(a.red)}${a.black ? `, black on ${end(a.black)}` : ""}`;
      }
      case "probe.clear":
        return a.pairId ? `cleared probe pair ${String(a.pairId).slice(0, 8)}` : "cleared probes";
      case "overlay.clear":
        return `cleared overlays${a.group ? ` in ${String(a.group)}` : ""}${a.mine ? " (own)" : ""}`;
      case "walkthrough.create":
        return `created walkthrough "${String(a.title)}" (${(a.steps as unknown[]).length} steps)`;
      case "knowledge.add":
        return `recorded a ${String(a.kind)} fact about ${factTargetText(state, a.target as FactTarget)}: "${String(a.text).slice(0, 80)}${String(a.text).length > 80 ? "…" : ""}"`;
      case "knowledge.node.add":
        return `recorded ${/^[aeiou]/.test(String(a.kind)) ? "an" : "a"} ${String(a.kind)}: "${String(a.text).slice(0, 80)}${String(a.text).length > 80 ? "…" : ""}"`;
      case "knowledge.node.restore":
        return `restored ${String((a.node as { kind?: unknown })?.kind ?? "record")} ${String((a.node as { id?: unknown })?.id ?? "").slice(0, 8)} to an earlier version`;
      case "chain.write":
        return `${a.id ? "rewrote" : "wrote"} ${String(a.chain)} chain "${String(a.title)}" (${(a.stages as unknown[]).length} stages)`;
      case "chain.remove":
        return `removed chain ${String(a.id).slice(0, 8)}`;
      case "chain.walkthrough":
        return `made a walkthrough playing chain ${String(a.chain).slice(0, 8)} forward`;
      case "fmea.sync": {
        const n = (a.rows as unknown[]).length;
        return `synced ${n} FMEA row${n === 1 ? "" : "s"} with the fault library`;
      }
      case "fmea.write":
        return `wrote FMEA row ${String(a.row)}${a.severity !== undefined && a.severity !== null ? `: severity ${String(a.severity)}` : ""}`;
      case "answer.template.write":
        return a.lang && !a.question && !a.title ? `wrote the ${String(a.lang)} words of answer template ${String(a.id ?? "")}` : `${a.id ? "changed" : "wrote"} answer template "${String(a.title ?? a.id)}"${a.lang ? ` (${String(a.lang)})` : ""}`;
      case "answer.override":
        return a.text ? `corrected the answer of ${String(a.template)} at stage ${String(a.stage).slice(0, 8)} (${String(a.lang ?? "en")}): ${String(a.reason).slice(0, 60)}` : `retired a corrected answer of ${String(a.template)}`;
      case "knowledge.faultNote":
        return `noted FMEA row ${String(a.row)}${a.severity !== undefined ? `: severity ${String(a.severity)}` : a.check ? ": checked" : a.reasoned ? ": a reasoned row" : ""}`;
      case "knowledge.node.status":
        return `marked knowledge ${String(a.id).slice(0, 8)} ${String(a.status)}: ${String(a.why).slice(0, 80)}`;
      case "knowledge.group.create": {
        const ms = (a.members as Member[] | undefined) ?? [];
        const inside = a.parent ? ` inside "${state.groups?.[String(a.parent)]?.name ?? String(a.parent).slice(0, 8)}"` : "";
        return `${ms.length ? `grouped ${ms.map((m) => memberText(state, m)).join(", ")} as` : "created group"} "${String(a.name)}" (${String(a.kind)})${inside}`;
      }
      case "knowledge.group.setParent": {
        const name = state.groups?.[id]?.name ?? id.slice(0, 8);
        return a.parent ? `put group "${name}" inside "${state.groups?.[String(a.parent)]?.name ?? String(a.parent).slice(0, 8)}"` : `took group "${name}" out of its group`;
      }
      case "knowledge.group.remove":
        return `removed knowledge group ${state.groups?.[id]?.name ?? id.slice(0, 8)}`;
      case "proposal.record":
        return `proposed: ${((a.change as { summary: string[] }).summary ?? []).join("; ")}`;
      case "proposal.decide": {
        const p = state.proposals?.[String(a.proposal)];
        const which = a.changes === "all" ? "all changes" : `change${(a.changes as number[]).length > 1 ? "s" : ""} ${(a.changes as number[]).map((i) => `#${i + 1}`).join(", ")}`;
        return `${a.decision === "accepted" ? "kept" : "dropped"} ${which} of proposal "${p?.title ?? ""}"${a.quote ? ` ("${String(a.quote)}")` : ""}`;
      }
      case "provenance.recordVerdict":
        return `recorded that ${t.actor.kind === "agent" ? (t.actor.onBehalfOf ?? "?") : "?"} ${a.level === "verified" ? "verified" : "disputed"} ${refOf(state, id)}: "${String(a.quote)}"`;
      case "knowledge.remove":
        return `removed fact ${id.slice(0, 8)}`;
      case "walkthrough.remove":
        return `removed walkthrough ${id.slice(0, 8)}`;
      case "provenance.verify":
      case "provenance.acknowledge":
      case "provenance.dispute": {
        const verb = c.type === "provenance.verify" ? "verified" : c.type === "provenance.acknowledge" ? "acknowledged" : "disputed";
        return `${verb} ${refOf(state, id)}${a.note ? ` ("${String(a.note)}")` : ""}`;
      }
      default:
        return c.type;
    }
  });
}

/** Condense transactions into one batch per actor (in order of first appearance). */
export function batchTransactions(txns: readonly Transaction[], state: Project, firstBatch: number): HistoryBatch[] {
  const byActor = new Map<string, HistoryBatch>();
  for (const t of txns) {
    const key = JSON.stringify(t.actor);
    let b = byActor.get(key);
    if (!b) {
      b = { batch: 0, from: t.at, to: t.at, actor: t.actor, changes: [] };
      byActor.set(key, b);
    }
    b.to = t.at;
    for (const text of describe(t, state, txns)) b.changes.push({ text, ...(t.why ? { why: t.why } : {}) });
  }
  return [...byActor.values()].map((b, i) => ({ ...b, batch: firstBatch + i }));
}
