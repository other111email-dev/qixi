/**
 * Find as pills (batch 25 c12, D0458). Ben, 2026-12-03: "each thing i enter in that search bar, there will be a pill in
 * the search bar (with x to close out) and that will display multiple pointers on the schematic. and when i click on
 * the pill, i can configure what probe color to use to point to it, or other opeions like circle, arrow, etc. it
 * should be same tool ai agent used to show user".
 *
 * Pills belong to a cell, not a window: every window on the same cell (its schematic and its layout) shows the same
 * pills and markers; a window on another cell has its own ("C1 on one cell might be different from C1 in another
 * cell"). They are the person's, for this page's session: kept in the page, not in the design (a kept one is later,
 * L2's "keep this"). The markers are drawn as the agent's overlays are (D0005 anchors; probe, arrow, region, highlight).
 */
import { onCellRenamed } from "./cell-renames.ts";
import { type Anchor, type Overlay, probeLabel, type Project, stepOfGroup } from "@zhinu/core";
import { useSyncExternalStore } from "react";

export type PillMarker = "probe" | "circle" | "arrow" | "highlight" | "note";
/** The theme's overlay colours (OverlayColor, without "auto" / "muted"). */
export type PillColor = "attention" | "info" | "good" | "warn";
export const PILL_COLORS: PillColor[] = ["attention", "info", "good", "warn"];
export const PILL_MARKERS: { id: PillMarker; label: string }[] = [
  { id: "probe", label: "Probe" },
  { id: "circle", label: "Circle" },
  { id: "arrow", label: "Arrow" },
  { id: "highlight", label: "Highlight" },
  { id: "note", label: "Note" },
];

export interface Pill {
  id: string;
  /** What resolveTarget understands ("C1", "C1.1", "net:GND"). */
  target: string;
  kind: "part" | "pin" | "net";
  /** As shown in the pill ("C1 pin 1"). */
  text: string;
  marker: PillMarker;
  color: PillColor;
  /** A probe's colour: red (where to probe) or black (its reference, usually ground), as the agent's (D0067). Default red. */
  polarity?: "red" | "black";
  /** Made from right-click › Mark ▸ (n3, D0518) rather than typed in Find; both are the person's marks. */
  from?: "find" | "mark";
  /** An optional note shown with the marker. */
  label?: string;
  /** Where it shows. */
  schematic: boolean;
  layout: boolean;
}

/** Colours go round so two pills in a row don't look the same. */
const NEXT: Record<string, number> = {};

let all = new Map<string, Pill[]>();
const fns = new Set<() => void>();
const EMPTY: Pill[] = [];
const set = (cell: string, list: Pill[]) => {
  all = new Map(all).set(cell, list);
  for (const f of fns) f();
};

export const findPills = {
  get: (cell: string): Pill[] => all.get(cell) ?? EMPTY,
  all: () => all,
  subscribe(f: () => void) {
    fns.add(f);
    return () => void fns.delete(f);
  },
  /** Add a find (or, when the same target is there, leave it). Returns the pill. */
  add(cell: string, hit: { target: string; kind: Pill["kind"]; text: string }): Pill {
    const list = findPills.get(cell);
    const had = list.find((p) => p.target === hit.target);
    if (had) return had;
    const n = (NEXT[cell] = (NEXT[cell] ?? -1) + 1);
    // A pin gets a probe (where do I probe, as the agent's, D0067, D0340); a part or a net a highlight.
    const pill: Pill = { id: `pill-${Date.now().toString(36)}-${n}`, ...hit, marker: hit.kind === "pin" ? "probe" : "highlight", color: PILL_COLORS[n % PILL_COLORS.length]!, schematic: true, layout: true };
    set(cell, [...list, pill]);
    return pill;
  },
  update(cell: string, id: string, patch: Partial<Omit<Pill, "id" | "target">>) {
    set(cell, findPills.get(cell).map((p) => (p.id === id ? { ...p, ...patch } : p)));
  },
  remove(cell: string, id: string) {
    set(cell, findPills.get(cell).filter((p) => p.id !== id));
  },
  clear(cell: string) {
    set(cell, []);
  },
  /**
   * Right-click › Mark ▸ (batch 35 n3, D0518): mark a part, pin or net with one marker. Several marks at once, each in
   * its own colour; marking the same thing with the same marker again leaves the one there (a second, different
   * marker on it is a mark of its own). Returns the pill.
   */
  mark(cell: string, hit: { target: string; kind: Pill["kind"]; text: string }, marker: PillMarker, extra: { polarity?: "red" | "black"; label?: string } = {}): Pill {
    const list = findPills.get(cell);
    const had = list.find((p) => p.target === hit.target && p.marker === marker && (marker !== "probe" || (p.polarity ?? "red") === (extra.polarity ?? "red")));
    if (had) return had;
    const n = (NEXT[cell] = (NEXT[cell] ?? -1) + 1);
    const pill: Pill = {
      id: `pill-${Date.now().toString(36)}-${n}`, ...hit, marker, from: "mark", schematic: true, layout: true,
      // The next colour round (a black probe's glyph is black whatever its colour, D0067; the colour is its pill's).
      color: PILL_COLORS[n % PILL_COLORS.length]!,
      ...(extra.polarity ? { polarity: extra.polarity } : {}), ...(extra.label ? { label: extra.label } : {}),
    };
    set(cell, [...list, pill]);
    return pill;
  },
  /**
   * A window showing the cell holds its marks (D0518: "lasts only while cell is open"): when the last window on a cell
   * lets go (closed, or moved to another cell), its marks go. Not at once: a window that re-mounts (dragged to another
   * dock group, a page switch) takes hold again within the grace and keeps them.
   */
  hold(cell: string): () => void {
    HELD.set(cell, (HELD.get(cell) ?? 0) + 1);
    const t = DROP.get(cell);
    if (t) (clearTimeout(t), DROP.delete(cell));
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const n = (HELD.get(cell) ?? 1) - 1;
      if (n > 0) return void HELD.set(cell, n);
      HELD.delete(cell);
      DROP.set(cell, setTimeout(() => {
        DROP.delete(cell);
        if (!HELD.get(cell) && findPills.get(cell).length) findPills.clear(cell);
      }, RELEASE_GRACE_MS));
    };
  },
  /** Ask the window in front on `cell` to open a pill's form (Mark ▸ Note…: type the note there). */
  openForm(cell: string, id: string) {
    formWanted = { cell, id };
    for (const f of formFns) f();
  },
  /** The form asked for (once): the find field on that cell takes it. */
  takeForm(cell: string): string | undefined {
    if (formWanted?.cell !== cell) return undefined;
    const id = formWanted.id;
    formWanted = undefined;
    return id;
  },
  onForm(f: () => void) {
    formFns.add(f);
    return () => void formFns.delete(f);
  },
};

/** How long a cell's marks wait, after its last window let go, before they go (ms). */
export const RELEASE_GRACE_MS = 1500;
const HELD = new Map<string, number>();
const DROP = new Map<string, ReturnType<typeof setTimeout>>();
let formWanted: { cell: string; id: string } | undefined;
// The same cell under its new id (Qixi Q0084): its marks stay; its windows take hold under the new one.
onCellRenamed(({ from, to }) => {
  const list = all.get(from);
  if (formWanted?.cell === from) formWanted = { ...formWanted, cell: to };
  if (!list?.length) return;
  NEXT[to] = NEXT[from] ?? -1;
  delete NEXT[from];
  all.delete(from);
  set(to, list);
});
const formFns = new Set<() => void>();

/** What Mark ▸ offers (D0518), in the words of Find's pill form: the marker and, for a probe, its colour. */
export const MARK_CHOICES: { label: string; marker: PillMarker; polarity?: "red" | "black"; askNote?: boolean }[] = [
  { label: "Highlight", marker: "highlight" },
  { label: "Probe (red)", marker: "probe", polarity: "red" },
  { label: "Probe (black)", marker: "probe", polarity: "black" },
  { label: "Circle", marker: "circle" },
  { label: "Arrow", marker: "arrow" },
  { label: "Note…", marker: "note", askNote: true },
];

/** Mark ▸'s items for one part, pin or net of `cell` (schematic and layout share them; n4 puts the entry in its menus). */
export function markMenu(cell: string, hit: { target: string; kind: Pill["kind"]; text: string }, after?: (p: Pill) => void): { label: string; run(): void; items: { label: string; run(): void }[] } {
  return {
    label: "Mark",
    run: () => undefined,
    items: MARK_CHOICES.map((c) => ({
      label: c.label,
      run: () => {
        const p = findPills.mark(cell, hit, c.marker, c.polarity ? { polarity: c.polarity } : {});
        if (c.askNote) findPills.openForm(cell, p.id);
        after?.(p);
      },
    })),
  };
}

/** The Find / Mark target of an anchor on the schematic ("R1", "R1.2", "net:GND") and its words, or undefined. */
export function markTarget(project: Project, a: Anchor): { target: string; kind: Pill["kind"]; text: string } | undefined {
  if (a.type === "net") return { target: `net:${a.name}`, kind: "net", text: a.name };
  if (a.type !== "symbol" && a.type !== "pin") return undefined;
  let ref: string | undefined;
  for (const doc of Object.values(project.sheets)) {
    const s = doc.symbols.find((x) => x.uuid === a.id);
    if (s) {
      ref = (("path" in a && a.path ? s.annotations.find((x) => x.path === a.path) : undefined) ?? s.annotations[0])?.reference ?? s.fields["Reference"];
      break;
    }
  }
  if (!ref || ref.startsWith("#")) return undefined;
  return a.type === "pin" ? { target: `${ref}.${a.pin}`, kind: "pin", text: `${ref} pin ${a.pin}` } : { target: ref, kind: "part", text: ref };
}

/** The Mark target of what was right-clicked on the layout: a pad is its pin, a part's body the part, a track its net. */
export function layoutMarkTarget(hit: { refdes?: string; pad?: string; net?: string }): { target: string; kind: Pill["kind"]; text: string } | undefined {
  if (hit.refdes && hit.pad) return { target: `${hit.refdes}.${hit.pad}`, kind: "pin", text: `${hit.refdes} pin ${hit.pad}` };
  if (hit.refdes) return { target: hit.refdes, kind: "part", text: hit.refdes };
  if (hit.net) return { target: `net:${hit.net}`, kind: "net", text: hit.net };
  return undefined;
}

export function usePills(cell: string | undefined): Pill[] {
  return useSyncExternalStore(findPills.subscribe, () => (cell ? findPills.get(cell) : EMPTY));
}

/** The pills of every cell, in words for the agent (what the person is looking at, D0458): "C1 pin 1 (probe, red)". */
export function pillsInWords(cell: string): string[] {
  return findPills.get(cell).map((p) => `${p.text} (${p.marker}${p.label ? `: "${p.label}"` : ""})`);
}

/* ---------- the agent's marks as pills (D0491, e10) ---------- */

/**
 * Ben, 2026-12-07: "even for probes that agent placed, it will show up in the search bar, just
 * like the green LED probe that i manually placed. so user also can manually from search bar pill close out the probe
 * or edit the appearance". Every probe, arrow, circle (region) or highlight an agent showed on the cell is a pill too,
 * marked AI. It is the overlay itself, read from the cell (not a copy kept in step): its × removes the overlay
 * (`overlay.remove`), its form changes the overlay (`overlay.update`), so the schematic and the layout follow.
 */
export interface AgentPill {
  /** The overlay's uuid. */
  id: string;
  /** As shown ("R1.1 · DC V 2.6–3.4 V"). */
  text: string;
  marker: PillMarker;
  /** The overlay's colour name ("auto": red / black for a probe, the agent's colour otherwise). */
  color: PillColor | "auto";
  label?: string;
  /** Whether the marker can become a probe (only an overlay made as a probe carries the probe's reading). */
  canProbe: boolean;
  /** Its step group (`step:<plan>:<n>`), when it is one of a step's marks. */
  group?: string;
}

/** Overlay kinds shown as pills, and the pill marker of each. */
const MARKER_OF: Partial<Record<Overlay["kind"], PillMarker>> = { probe: "probe", region: "circle", arrow: "arrow", highlight: "highlight" };
/** The overlay kind for a pill marker. */
export const KIND_OF: Record<PillMarker, Overlay["kind"]> = { probe: "probe", circle: "region", arrow: "arrow", highlight: "highlight", note: "callout" };

/** Where an anchor is, in a pill's words ("R1.1", "R1", "GND"). */
function anchorWords(p: Project, a: Anchor): string {
  const ref = (id: string) => Object.values(p.sheets).flatMap((s) => s.symbols).find((x) => x.uuid === id)?.annotations[0]?.reference ?? id.slice(0, 8);
  if (a.type === "pin") return `${ref(a.id)}.${a.pin}`;
  if (a.type === "symbol") return ref(a.id);
  if (a.type === "net") return a.name;
  if (a.type === "pad") return a.key;
  return a.type;
}

/** The agent's marks on a cell as pills, in the order they were made (D0491). */
export function agentPills(project: Project): AgentPill[] {
  const out: AgentPill[] = [];
  for (const o of Object.values(project.overlays)) {
    const marker = MARKER_OF[o.kind];
    // The agent's marks, and a step card's marks whoever pressed Where to probe (batch 28 e9, D0493: a step's marks are pills).
    if (!marker || (project.provenance[o.uuid]?.createdBy.kind !== "agent" && !stepOfGroup(o.group))) continue;
    const note = o.label || (o.probe ? probeLabel(o.probe) : o.text);
    const color = o.color === "auto" || o.color === "muted" ? "auto" : o.color;
    out.push({
      id: o.uuid, text: `${anchorWords(project, o.anchor)}${note ? ` · ${note}` : ""}`, marker, color, canProbe: !!o.probe,
      ...(o.label ? { label: o.label } : {}), ...(stepOfGroup(o.group) ? { group: o.group! } : {}),
    });
  }
  const t = (id: string) => project.provenance[id]?.createdAt ?? "";
  return out.sort((a, b) => t(a.id).localeCompare(t(b.id)));
}

/** A step group's name in the find bar: "Step 2". */
export const stepGroupName = (group: string): string => `Step ${stepOfGroup(group)?.n ?? "?"}`;
