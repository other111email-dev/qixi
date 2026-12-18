/**
 * Which net the Netlist window opens at (batch 35 n4, D0518): right-click a net › Show in Netlist asks for that
 * net's row, and the window, when open or opened next, groups by net in this cell and selects it.
 * The same shape as `interconnect-focus.ts` (b14). Plain code, no AI (D0009).
 */
export interface NetlistFocus {
  net: string;
  /** Bumped per ask, so asking for the same net again reselects it. */
  n: number;
}

let current: NetlistFocus | undefined;
let askedAt = 0;
let n = 0;
const listeners = new Set<(f: NetlistFocus) => void>();
/** An ask no window took this long after it is dropped: a window opened later starts at its top. */
const STALE_MS = 10_000;

export function focusNetlistNet(net: string): void {
  current = { net, n: ++n };
  askedAt = Date.now();
  for (const l of listeners) l(current);
}

/** The latest ask not yet taken and not stale, then none. */
export function takeNetlistFocus(): NetlistFocus | undefined {
  const f = current && Date.now() - askedAt < STALE_MS ? current : undefined;
  current = undefined;
  return f;
}

export function onNetlistFocus(l: (f: NetlistFocus) => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}
