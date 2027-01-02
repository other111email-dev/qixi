/**
 * The other people on this cell (D0524): their selections and pointers over the schematic and the 2D layout, in one
 * colour each with their name. With nobody else here none of this draws, listens or sends anything.
 */
import type { Events, PersonHere, PointerAt, SessionClient } from "@zhinu/core";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { PeopleHere, personColour } from "@qixi/workbench";
import type { View } from "./draw.ts";
import type { Located } from "./overlays.ts";

type Pt = { x: number; y: number };
type Pointer = { person: string; at: PointerAt };

export const others = (people: PersonHere[]) => people.filter((p) => !p.you);

/** How often a moving pointer is sent at most: 20 a second looks continuous and is far less than the browser's own rate. */
const POINTER_MS = 50;

/**
 * Send this window's pointer while others are here: at once, then at most every POINTER_MS with the newest place last.
 * `undefined`: it left the window.
 */
export function usePointerOut(client: SessionClient | undefined, on: boolean): (at: PointerAt | undefined) => void {
  const st = useRef<{ timer?: ReturnType<typeof setTimeout>; next?: PointerAt | null; shown?: boolean }>({});
  const send = useMemo(() => {
    const s = st.current;
    const go = (at: PointerAt | null) => {
      s.shown = !!at;
      void client?.call("pointer.set", { at }).catch(() => undefined);
    };
    const tick = () => {
      delete s.timer;
      if (s.next === undefined) return;
      const at = s.next;
      delete s.next;
      go(at);
      s.timer = setTimeout(tick, POINTER_MS);
    };
    return (at: PointerAt | undefined) => {
      if (!client || !on || (!at && !s.shown)) return;
      s.next = at ?? null;
      if (!s.timer) tick();
    };
  }, [client, on]);
  useEffect(() => {
    if (!on) return;
    // Another tab or a minimised window in front: no pointer here.
    const hide = () => document.visibilityState === "hidden" && send(undefined);
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      send(undefined);
      clearTimeout(st.current.timer);
      st.current = {};
    };
  }, [on, send]);
  return send;
}

/** The others' pointers, newest per person; those who left the cell go with the list. */
export function usePointers(client: SessionClient | undefined, people: PersonHere[]): Pointer[] {
  const [all, setAll] = useState<Pointer[]>([]);
  const on = people.length > 0;
  useEffect(() => {
    if (!client || !on) return setAll((was) => (was.length ? [] : was));
    return client.on("pointer", ({ person, at }: Events["pointer"]) => setAll((was) => [...was.filter((p) => p.person !== person), ...(at ? [{ person, at }] : [])]));
  }, [client, on]);
  return useMemo(() => all.filter((p) => people.some((x) => x.person === p.person && !x.you)), [all, people]);
}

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
        return (
          <div key={person} className="person-pointer" data-person-pointer={person} style={{ ...colourOf(p), ...move(px(at, view)) }}>
            <svg viewBox="0 0 16 20"><path d="M1 1v14l4-3.4 2.6 6.2 2.6-1.1-2.6-6.1 5.2-.5z" /></svg>
            <span className="person-tag">{person}</span>
          </div>
        );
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
        return at && (at.view === "layout" ? "on the layout" : `on sheet ${sheetName(at.path)}`);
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
