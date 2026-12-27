/**
 * The layout's selection card (e6, D0492): the schematic's info card (InfoPanel, D0032 / D0210) for what is picked on
 * the layout: a part, a pad, a track, a via, a polygon or pour, a text, or several. It opens when something is picked
 * and closes when nothing is, and sits where the schematic's card sits (top right of the drawing). It's there in view
 * only too (e3: picking there is for exactly this); its inputs are then disabled.
 *
 * A part that is on the schematic shows as the schematic's card does (fields, pins, Ask about R1, the Knowledge link:
 * only the basics, Qixi Q0047), with the
 * layout's own rows under the essentials: where it is (x, y, rotation, typed and Enter moves it), its side and size.
 * A pour carries its net, Refill and Filled / Outlines only, and its fill rules (pour-tool.tsx).
 */
import type { InfoSection } from "@zhinu/core";
import { type Instance, topCell } from "@zhinu/board";
import { useMemo, useState } from "react";
import type { ChatRef } from "../../ask-about.tsx";
import { useZhinu } from "../../context.tsx";
import { type Info, InfoPanel } from "../../InfoPanel.tsx";
import { useSettings } from "../../settings.ts";
import { layoutCard, subjectOf, type CardModel } from "./layout-card.ts";
import { measurementCard } from "./measure-tool.tsx";
import { type EditorStore, useEditor, useEditorStore } from "./store.ts";
import { layoutCardRows } from "./tools.ts";
import type { ToolContext } from "./tools.ts";

/** Nothing picked any more: the card closes. */
export const clearPick = (store: EditorStore) => {
  store.set({ selected: [], shapes: [], texts: [], vias: [], zone: undefined, pad: undefined, measureSel: [] });
  store.viewer.highlight([]);
};

export function LayoutCard({ ctx, readOnly }: { ctx: ToolContext; readOnly: boolean }) {
  const z = useZhinu();
  const s = useEditor();
  const store = useEditorStore();
  const [settings, setSettings] = useSettings();
  const [open, setOpen] = useState<Set<InfoSection>>(new Set());
  const db = s.layout;
  const u = ctx.unit();
  // A kept measurement picked (e11, D0495): its own card (value, Δx / Δy, both ends, who kept it; Remove).
  const measured = useMemo(() => measurementCard(ctx, s.measures, s.measureSel), [s.measures, s.measureSel, u.name]);
  const card = useMemo(() => measured ?? (db ? layoutCard(db, { selected: s.selected, shapes: s.shapes, texts: s.texts ?? [], vias: s.vias ?? [], ...(s.zone !== undefined ? { zone: s.zone } : {}), ...(s.pad ? { pad: s.pad } : {}) }, u) : undefined), [db, s.selected, s.shapes, s.texts, s.vias, s.zone, s.pad, u.name, measured]);
  const project = z.project;
  const info = useMemo(() => (card && project ? infoOf(card, project, z.netOfPin) : undefined), [card, project, z.netOfPin]);
  if (!card || !info || !project || !db) return null;
  const ask: ChatRef | undefined = card.kind === "part" && info.kind === "symbol" ? undefined
    : card.net && card.kind !== "several" ? { id: `layout:${card.kind}:${card.title}`, kind: "item", label: `${card.title} (net ${card.net})`, text: `On the layout: ${card.title}, ${card.lines.join(", ")}.` }
    : { id: `layout:${card.kind}:${card.title}`, kind: "item", label: card.title, text: `On the layout: ${card.title}, ${card.lines.join(", ")}.` };
  const askSubject = subjectOf(card, project);
  const rows = layoutCardRows().map((r) => r.render(card, ctx, readOnly)).filter(Boolean);
  return (
    <div className="layout-card" data-card={card.kind}>
      <InfoPanel
        label={`Selected: ${card.title}`}
        info={info}
        project={project}
        open={open}
        onToggle={(sec) => setOpen((o) => {
          const n = new Set(o);
          if (n.has(sec)) n.delete(sec);
          else n.add(sec);
          return n;
        })}
        onClose={() => clearPick(store)}
        settings={settings}
        onSettings={setSettings}
        {...(ask ? { ask } : {})}
        {...(askSubject ? { askSubject } : {})}
      >
        {card.kind === "part" && <PartRows ctx={ctx} name={card.part!} readOnly={readOnly} />}
        {card.kind === "pad" && <button className="link info-line" onClick={() => store.set({ pad: undefined })} title="The part this pad belongs to">{card.part} (the part) ↗</button>}
        {rows}
      </InfoPanel>
    </div>
  );
}

/** The card's Info (InfoPanel's input): a part that is on the schematic is the schematic's part; the rest are words. */
function infoOf(card: CardModel, project: NonNullable<ReturnType<typeof useZhinu>["project"]>, netOfPin: Map<string, string>): Info {
  if (card.kind === "part") {
    const ref = card.part!;
    const syms = Object.values(project.sheets).flatMap((d) => d.symbols.filter((x) => x.annotations.some((a) => a.reference === ref)).map((x) => ({ x, d })));
    const first = syms[0];
    if (first) {
      const ids = new Set(syms.map((y) => y.x.uuid));
      const lib = first.d.libSymbols[first.x.libId];
      const pins = (lib?.pins ?? []).filter((p, i, all) => all.findIndex((q) => q.number === p.number) === i);
      return {
        kind: "symbol",
        title: ref,
        fields: [...Object.entries(first.x.fields).filter(([k]) => k !== "Reference"), ["Library", first.x.libId]] as [string, string][],
        lines: card.block ? card.lines : card.lines.slice(1),
        ...(card.block ? { block: true } : {}),
        pins: pins.map((p) => ({ pin: p.number, name: p.name, net: netOfPin.get(`${ref}.${p.number}`) ?? "" })).sort((a, b) => a.pin.localeCompare(b.pin, undefined, { numeric: true })),
        ids: [...ids],
      };
    }
  }
  // What's known about a track, via, pour or pad is its net's page in the Knowledge wiki (Qixi Q0047).
  const net = card.kind !== "several" ? card.net : undefined;
  return {
    kind: "other",
    title: card.title,
    fields: [],
    lines: card.lines,
    pins: [],
    ids: [],
    ...(net ? { wikiPage: `net:${net}` } : {}),
  };
}

/** A part's position, typed: Enter moves it there (move_to, as the side panel's Selected did). */
function PartRows({ ctx, name, readOnly }: { ctx: ToolContext; name: string; readOnly: boolean }) {
  const s = useEditor();
  const i = s.layout ? topCell(s.layout).instances.find((x) => x.name === name) : undefined;
  if (!i) return null;
  const u = ctx.unit();
  const f = (nm: number) => +((nm / 1e6) * u.perMm).toFixed(4);
  const num = (key: "x" | "y" | "r", v: number) => (
    <input key={`${i.name}${key}${v}`} type="number" step={key === "r" ? 90 : u.name === "mm" ? 0.1 : 0.005} defaultValue={v} aria-label={`${i.name} ${key === "r" ? "rotation" : key}`} disabled={readOnly || !!i.locked}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        const n = parseFloat((e.target as HTMLInputElement).value);
        if (!Number.isFinite(n)) return;
        const at = key === "r" ? i.at : { x: key === "x" ? Math.round((n / u.perMm) * 1e6) : i.at.x, y: key === "y" ? Math.round((n / u.perMm) * 1e6) : i.at.y };
        void ctx.edit([{ op: "move_to", name: i.name, at, ...(key === "r" ? { rotation: n } : {}) }], "typed in the layout's card");
      }} />
  );
  return (
    <div className="layout-kv info-line" data-part={i.name}>
      <label>x {num("x", f(i.at.x))}</label>
      <label>y {num("y", f(i.at.y))}</label>
      <label>° {num("r", (i as Instance).rotation ?? 0)}</label>
      <span className="muted">{u.name}</span>
      {i.locked && <span className="chip layout-locked" title="Locked: L unlocks">locked</span>}
    </div>
  );
}
