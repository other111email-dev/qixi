/**
 * The other people on this cell (D0524): their selections and pointers over the schematic and the 2D layout, in one
 * colour each with their name. With nobody else here none of this draws, listens or sends anything.
 */
import type { Events, PersonHere, SessionClient } from "@zhinu/core";
import { type CSSProperties, useMemo } from "react";
import { PeopleHere, personColour, PointerMark, usePointers } from "@qixi/workbench";
import type { View } from "./draw.ts";
import type { Located } from "./overlays.ts";

type Pt = { x: number; y: number };

export const others = (people: PersonHere[]) => people.filter((p) => !p.you);

const px = (p: Pt, v: View) => ({ x: p.x * v.scale + v.ox, y: p.y * v.scale + v.oy });
const colourOf = (p: PersonHere) => ({ "--person": personColour(p.colour) }) as CSSProperties;
/** How far outside a part its outline is, sheet mm (half a grid step). */
const PAD = 0.635;
const n = (v: number) => Math.round(v * 1000) / 1000;

/** What one person has selected, as one outline path and one net path in sheet mm, and where their name goes. */
export function selectionPaths(found: Located[]): { box: string; net: string; at?: Pt } {
  let box = "", net = "", at: Pt | undefined;
  for (const l of found) {
    const b = l.box;
    if (l.segments.length) net += l.segments.map(([a, c]) => `M${n(a.x)} ${n(a.y)}L${n(c.x)} ${n(c.y)}`).join("");
    else if (b) box += `M${n(b.min.x - PAD)} ${n(b.min.y - PAD)}H${n(b.max.x + PAD)}V${n(b.max.y + PAD)}H${n(b.min.x - PAD)}Z`;
    const first = l.segments[0]?.[0] ?? (b ? { x: b.min.x - PAD, y: b.min.y - PAD } : undefined);
    at ??= first;
  }
  return { box, net, ...(at ? { at } : {}) };
}

/** Over the schematic: the others' selections and pointers on this sheet. */
export function PeopleLayer({ client, people, view, path, find }: { client: SessionClient | undefined; people: PersonHere[]; view: View; path: string; find(p: PersonHere): Located[] }) {
  const pointers = usePointers(client, people);
  // Worked out when the drawing or a selection changes (find's identity), not on every pan or pointer move.
  const sels = useMemo(() => others(people).flatMap((p) => {
    const s = selectionPaths(p.selection ? find(p) : []);
    return s.at ? [{ p, ...s, at: s.at }] : [];
  }), [people, find]);
  if (!people.length) return null;
  const move = (q: Pt, up = 0) => ({ transform: `translate(${Math.round(q.x)}px, ${Math.round(q.y - up)}px)` });
  return (
    <div className="people-layer" aria-hidden>
      <svg>
        <g transform={`translate(${view.ox} ${view.oy}) scale(${view.scale})`}>
          {sels.map((s) => (
            <g key={s.p.person} style={colourOf(s.p)} data-person-selection={s.p.person}>
              {s.box && <path d={s.box} vectorEffect="non-scaling-stroke" />}
              {s.net && <path className="net" d={s.net} vectorEffect="non-scaling-stroke" />}
            </g>
          ))}
        </g>
      </svg>
      {sels.map((s) => <span key={s.p.person} className="person-tag" style={{ ...colourOf(s.p), ...move(px(s.at, view), 19) }}>{s.p.person}</span>)}
      {pointers.map(({ person, at }) => {
        const p = people.find((x) => x.person === person);
        if (!p || at.view !== "schematic" || at.path !== path) return null;
        return <PointerMark key={person} person={p} style={move(px(at, view))} />;
      })}
    </div>
  );
}

/** Who is here, in the top bar; where each one is comes from their pointer (its own component: pointers move often). */
export function ZhinuPeople({ client, people, sheetName }: { client: SessionClient | undefined; people: PersonHere[]; sheetName(path: string): string }) {
  const pointers = usePointers(client, people);
  return (
    <PeopleHere
      people={people}
      where={(p) => {
        const at = pointers.find((x) => x.person === p.person)?.at;
        return at && at.view !== "window" ? (at.view === "layout" ? "on the layout" : `on sheet ${sheetName(at.path)}`) : undefined;
      }}
    />
  );
}

/** The line someone gets when another person moved what they had moved (the later move stays). */
export function movedText(m: Events["movedAfterYou"]): string {
  const who = m.agent ? `${m.by}'s agent` : m.by;
  const parts = m.parts.length > 3 ? `${m.parts.slice(0, 3).join(", ")} and ${m.parts.length - 3} more` : m.parts.length > 1 ? `${m.parts.slice(0, -1).join(", ")} and ${m.parts.at(-1)}` : m.parts[0]!;
  return `${who} moved ${parts}${m.view === "layout" ? " on the layout" : ""} after you did. ${m.parts.length > 1 ? "They are" : "It is"} where ${who} put ${m.parts.length > 1 ? "them" : "it"}.`;
}
