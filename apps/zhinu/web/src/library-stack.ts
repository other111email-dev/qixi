/**
 * The part library stack's edits (D0206, D0214, D0239), shared by the Library view's Library column
 * (LibraryStack.tsx's StackTools, ＋ Add library) and the New library form (LibraryAuthor.tsx), so the rules
 * live in one place: the arithmetic is pure (library-stack.test.ts); each edit is sent as one
 * `libraries.setStack` command (one undo step, D0004). The generic library always stays in the stack: it can
 * move and become a fallback, never "never", never out.
 */
import { GENERIC_LIBRARY, KICAD_LIBRARY, type LibraryPolicy, type SessionClient, type StackEntry } from "@zhinu/core";

export const POLICIES: { id: LibraryPolicy; label: string; title: string }[] = [
  { id: "prefer", label: "prefer", title: "Agents take parts from here first (in stack order)" },
  { id: "fallback", label: "fallback", title: "Only when no preferred library has the part; the release check flags these parts" },
  { id: "never", label: "never", title: "Agents never take parts from here" },
];

/** The policies a library may have: the generic library can't be "never" (D0214). */
export const policiesFor = (library: string) => POLICIES.filter((p) => !(library === GENERIC_LIBRARY && p.id === "never"));

/** Swap entry `i` with its neighbour `d` (-1 up, +1 down); the same stack when that's past an end. */
export function moved(stack: StackEntry[], i: number, d: -1 | 1): StackEntry[] {
  const j = i + d;
  if (i < 0 || i >= stack.length || j < 0 || j >= stack.length) return stack;
  const next = [...stack];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** Entry `i` with policy `p` (the generic library never becomes "never"). */
export const withPolicy = (stack: StackEntry[], i: number, p: LibraryPolicy): StackEntry[] =>
  stack[i]?.library === GENERIC_LIBRARY && p === "never" ? stack : stack.map((e, k) => (k === i ? { ...e, policy: p } : e));

/** Entry `i` out of the stack (the folder stays); the generic library stays in. */
export const without = (stack: StackEntry[], i: number): StackEntry[] => (stack[i]?.library === GENERIC_LIBRARY ? stack : stack.filter((_, k) => k !== i));

/**
 * `library` added as *prefer*: above the generic library when that is last (so it's tried first), else at the
 * end. KiCad 9's installed library, when it is the last entry, stays last (D0335: after the person's own
 * libraries and the generic one), so "last" and "the end" are counted before it. Already in the stack: unchanged.
 */
export function withLibrary(stack: StackEntry[], library: string): StackEntry[] {
  if (stack.some((e) => e.library === library)) return stack;
  const end = stack.at(-1)?.library === KICAD_LIBRARY ? stack.length - 1 : stack.length;
  const g = stack.findIndex((e) => e.library === GENERIC_LIBRARY);
  const next = [...stack];
  next.splice(g >= 0 && g === end - 1 ? g : end, 0, { library, policy: "prefer" });
  return next;
}

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** Send a new stack as one `libraries.setStack` command (one undo step). Errors are toasted; true when it went. */
export async function setStack(client: SessionClient, next: StackEntry[], why: string): Promise<boolean> {
  try {
    await client.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: next } } as never, why });
    return true;
  } catch (e) {
    toast((e as Error).message);
    return false;
  }
}

/** The stack's edits as commands, each with its reason for the history. */
export function stackEdits(client: SessionClient, stack: StackEntry[]) {
  const name = (i: number) => stack[i]!.library;
  return {
    move: (i: number, d: -1 | 1) => setStack(client, moved(stack, i, d), `move library ${name(i)} ${d < 0 ? "up" : "down"}`),
    policy: (i: number, p: LibraryPolicy) => setStack(client, withPolicy(stack, i, p), `library ${name(i)}: ${p}`),
    remove: (i: number) => setStack(client, without(stack, i), `remove library ${name(i)} from the stack`),
    add: (library: string, why = `add library ${library} to the stack`) => setStack(client, withLibrary(stack, library), why),
  };
}
