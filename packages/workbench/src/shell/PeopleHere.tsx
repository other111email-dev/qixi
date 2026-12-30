/**
 * Who else is on this cell (Zhinü D0524), in both apps' top bars: nothing at all while one person is here alone; else
 * "2 here" with a dot in each one's colour (on a phone one dot and the number, so the bar's windows stay), and on a click the list. `where` says more about one of them (Zhinü: the
 * sheet their pointer is on).
 */
import { type CSSProperties, useEffect, useRef, useState } from "react";
import type { PeopleEvents, PeopleMethods, PersonHere } from "@zhinu/core";

export interface PeopleClient {
  call(method: "people.list", params: PeopleMethods["people.list"]["params"]): Promise<PersonHere[]>;
  on(event: "people", fn: (p: PeopleEvents["people"]) => void): () => void;
}

/** Empty while nobody else is here, so what draws from it draws nothing. */
const several = (list: PersonHere[]) => (list.some((p) => !p.you) ? list : []);
const NOBODY: PersonHere[] = [];

/** The people on this window's cell, live; empty for one person alone (and with no server). */
export function usePeopleHere(client: PeopleClient | undefined): PersonHere[] {
  const [people, setPeople] = useState<PersonHere[]>(NOBODY);
  useEffect(() => {
    if (!client) return setPeople(NOBODY);
    let on = true;
    const set = (list: PersonHere[]) => on && setPeople((was) => (several(list).length ? list : was.length ? NOBODY : was));
    const off = client.on("people", set);
    client.call("people.list", {}).then(set, () => undefined);
    return () => {
      on = false;
      off();
    };
  }, [client]);
  return people;
}

/** A person's colour, as CSS (a theme variable: light and dark). */
export const personColour = (colour: number): string => `var(--person-${colour})`;
const dot = (p: PersonHere) => <i key={p.person} className="person-dot" aria-hidden style={{ "--person": personColour(p.colour) } as CSSProperties} />;

export function PeopleHere({ people, where }: { people: PersonHere[]; where?(p: PersonHere): string | undefined }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const doc = box.current?.ownerDocument ?? document;
    const away = (e: Event) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    doc.addEventListener("pointerdown", away, true);
    doc.addEventListener("keydown", esc, true);
    return () => {
      doc.removeEventListener("pointerdown", away, true);
      doc.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  if (!people.length) return null;
  return (
    <span className="people-here" ref={box}>
      <button type="button" aria-label={`${people.length} here`} className={`conn-pill${open ? " on" : ""}`} aria-expanded={open} aria-haspopup="true" title={`On this cell now: ${people.map((p) => (p.you ? `${p.person} (you)` : p.person)).join(", ")}`} onClick={() => setOpen(!open)}>
        {people.map(dot)}{people.length}<span className="people-word"> here</span>
      </button>
      {open && (
        <div className="people-pop" role="group" aria-label="Who is here">
          <ul>
            {people.map((p) => {
              const more = [p.you ? "you" : where?.(p), p.level === "viewer" ? "viewer" : undefined].filter(Boolean).join(", ");
              return <li key={p.person}>{dot(p)}<span>{p.person}</span>{more && <span className="muted">{more}</span>}</li>;
            })}
          </ul>
        </div>
      )}
    </span>
  );
}
