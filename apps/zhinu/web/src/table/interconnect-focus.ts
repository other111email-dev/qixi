/**
 * Which connection the Interconnect table opens at (b14, D0513): a schematic line's card or right-click asks for the
 * rows of that line (A1.J1 ↔ W1.J1), and the table, when open or opened next, selects the connection whose ends match.
 * Ben, 2026-12-11: "what's that interconnect rows button? haven't been able click it …". Plain code, no AI (D0009).
 */
export interface InterconnectFocus {
  /** The line's ends: block ref and its pin (the connector's name on the block). */
  ends: { ref: string; pin: string }[];
  /** Bumped per ask, so asking for the same line again reselects it. */
  n: number;
}

let current: InterconnectFocus | undefined;
let askedAt = 0;
let n = 0;
const listeners = new Set<(f: InterconnectFocus) => void>();
/** An ask no table took this long after it is dropped (batch 33 X review): a table opened later starts at its top. */
const STALE_MS = 10_000;

export function focusInterconnect(ends: { ref: string; pin: string }[]): void {
  current = { ends, n: ++n };
  askedAt = Date.now();
  for (const l of listeners) l(current);
}

/** The latest ask not yet taken and not stale, then none (a table opened later starts at its top as before). */
export function takeInterconnectFocus(): InterconnectFocus | undefined {
  const f = current && Date.now() - askedAt < STALE_MS ? current : undefined;
  current = undefined;
  return f;
}

export function onInterconnectFocus(l: (f: InterconnectFocus) => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** The connection a line's ends name, in the table's terms: an end is `ref` + connector, on either side or a cable between. */
export function matchConnection<C extends { key: string; near: { ref: string; connector: string }; far: { ref: string; connector: string }; via: string[] }>(conns: C[], ends: { ref: string; pin: string }[]): C | undefined {
  const at = (c: C, e: { ref: string; pin: string }) => (c.near.ref === e.ref && c.near.connector === e.pin) || (c.far.ref === e.ref && c.far.connector === e.pin);
  const touches = (c: C, e: { ref: string; pin: string }) => at(c, e) || c.via.includes(e.ref);
  // Best: every end is on the connection; else one end's connector is on it and the rest are its cables.
  return conns.find((c) => ends.every((e) => at(c, e))) ?? conns.find((c) => ends.some((e) => at(c, e)) && ends.every((e) => touches(c, e)));
}
