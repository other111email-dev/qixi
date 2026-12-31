/**
 * What somebody typed on this page and a reload would lose (Zhinü D0534): the fields that were typed in, as long as they
 * are open and hold it. A field that was closed, sent or emptied holds nothing. It used to be one yes for the whole page,
 * which stayed until the next reload: a name saved in the morning held the page back in the evening (Ben, 2026-12-31).
 *
 * In doubt it holds:
 * - **A field out of the page isn't closed yet.** The dock takes a hidden tab's elements out and keeps them. React marks an
 *   element of its own as long as it is mounted (`__reactFiber$…`, taken away in its `detachDeletedInstance`; tried with
 *   19.3): only a field whose element had that mark and lost it, or that its parent no longer has, is closed. Should React
 *   call the mark something else one day, such a field holds the page as before.
 * - **A field drawn anew** (a dialog that moves to another window, a layout that changes) is another element with the same
 *   words, which nobody typed there: a field of the same kind and name with the same words goes on holding them.
 * - A tick or a choice may have been saved at once. That can't be seen here, so it holds while its field is open.
 *
 * Not seen here: words that a window keeps somewhere else while no field shows them. Those say so (`holder` in reconnect.ts).
 */

type Field = HTMLElement & { value?: string; checked?: boolean; type?: string };
interface Typed {
  el: Field;
  /** What it held before; undefined: not known, so anything in it counts as typed. */
  before: string | undefined;
  /** React's nearest element around it (or itself), when it was typed in. */
  owner: Element | undefined;
}

const fields = new Map<Element, Typed>(), frames = new Set<Element>();
/** What a field held when somebody went into it. */
const rest = new WeakMap<Element, string>();
/** Closed with words in it, by its kind and name: for the same field drawn anew. */
const closed = new Map<string, string>();

const up = (el: Element): Element | null => el.parentElement ?? (el.getRootNode() as Partial<ShadowRoot>).host ?? null;
const isReacts = (el: Element) => Object.keys(el).some((k) => k.startsWith("__reactFiber$"));
const ticks = (el: Field) => el.type === "checkbox" || el.type === "radio";
const chosen = (el: Field) => ticks(el) || el.tagName === "SELECT" || el.type === "range" || el.type === "color";
const says = (el: Field): string => (ticks(el) ? String(!!el.checked) : el.value ?? el.textContent ?? "");

/** The field an event is about: an input, or the whole of a text that can be edited. */
function fieldOf(e: { target: EventTarget | null; composedPath?(): EventTarget[] }): Field | undefined {
  let el = (e.composedPath?.()[0] ?? e.target) as Field | null | undefined;
  if (!el?.closest) return undefined;
  const input = el.closest<Field>("input, textarea, select") ?? (el.closest("label") as HTMLLabelElement | null)?.control;
  if (input) return input as Field;
  if (!el.isContentEditable) return undefined;
  while (el.parentElement?.isContentEditable) el = el.parentElement as Field;
  return el;
}
/** The same field when it is drawn anew. */
const kindOf = (el: Field) => [el.tagName, el.type ?? "", ...["name", "aria-label", "placeholder"].map((a) => el.getAttribute(a) ?? "")].join("\n");

function there(t: Typed): boolean {
  if (t.el.isConnected) {
    const win = t.el.ownerDocument.defaultView;
    return !!win && !win.closed;
  }
  if (!t.owner) return true;
  if (!isReacts(t.owner)) return false;
  for (let el: Element | null = t.el; el; el = up(el)) if (el === t.owner) return true;
  return false;
}
function unsaved({ el, before }: Typed): boolean {
  const now = says(el);
  return now !== before && (chosen(el) || !!now.trim());
}

/** Somebody goes into a field: what it holds is what they found. Not while it holds words of theirs. */
export function wentInto(e: Event): void {
  const el = fieldOf(e), t = el && fields.get(el);
  if (el && !(t && unsaved(t))) {
    fields.delete(el);
    rest.set(el, says(el));
  }
}
/** The last moment before the first key, for a field nobody was seen going into. */
export function beforeTyping(e: Event): void {
  const el = fieldOf(e);
  if (el && !rest.has(el)) rest.set(el, says(el));
}
export function typedIn(e: Event): void {
  const el = fieldOf(e);
  if (!el || fields.has(el)) return;
  tidy();
  let owner: Element | null = el;
  while (owner && !isReacts(owner)) owner = up(owner);
  fields.set(el, { el, before: rest.get(el), owner: owner ?? undefined });
}
/** Somebody went into a page shown inside this one: what they type there can't be seen. */
export const wentIntoFrame = (el: Element): void => void frames.add(el);

/** Lets go of what is closed, and keeps its words in case it is drawn anew. */
function tidy(gone?: (words: string) => void): void {
  for (const [el, t] of fields) {
    if (there(t)) continue;
    fields.delete(el);
    if (unsaved(t) && !chosen(t.el)) (closed.set(kindOf(t.el), says(t.el)), gone?.(says(t.el)));
  }
  for (const f of frames) if (!f.isConnected) frames.delete(f);
}

/** What is still typed and not saved in one of these windows, with the field's name where it has one. `gone` hears of the words of a field that has closed since the last look. */
export function stillTyped(windows: Iterable<Window>, kept: string, gone?: (words: string) => void): { name?: string } | undefined {
  tidy(gone);
  let found = [...fields.values()].find(unsaved)?.el;
  if (!found && closed.size) for (const w of windows) {
    for (const el of w.document.querySelectorAll<Field>("input, textarea, [contenteditable]"))
      if (!el.closest(kept) && closed.get(kindOf(el)) === says(el)) { found = el; break; }
    if (found) break;
  }
  if (!found) return frames.size ? {} : undefined;
  const name = (found.getAttribute("aria-label") ?? (found as Partial<HTMLInputElement>).labels?.[0]?.textContent ?? found.getAttribute("placeholder") ?? "").trim();
  return name ? { name: name.length > 60 ? `${name.slice(0, 60)}…` : name } : {};
}
