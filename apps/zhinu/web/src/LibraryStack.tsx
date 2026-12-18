/**
 * The design's part library stack editor (D0206, D0214; since D0239 in the Library view's Library column, no
 * longer in the session map): which libraries agents may take parts from, in priority order, each *prefer*,
 * *fallback* or *never*. Reorder, add or remove a library, change a policy. Every change is one
 * `libraries.setStack` command (one undo step, in the history, D0004); the generic library is always in the
 * stack (it can move and become a fallback, not leave: no "never", no ×). Offline the stack is read-only.
 *
 * The edits themselves are in library-stack.ts (pure, unit-tested); `StackTools` draws one stacked library's
 * controls with them.
 */
import { GENERIC_LIBRARY, type SessionClient, type StackEntry } from "@zhinu/core";
import { policiesFor, stackEdits } from "./library-stack.ts";

/** One stacked library's controls: its policy chips, ↑ ↓ and × (not for the generic library). */
export function StackTools({ client, stack, index }: { client: SessionClient; stack: StackEntry[]; index: number }) {
  const e = stack[index];
  if (!e) return null;
  const edit = stackEdits(client, stack);
  const generic = e.library === GENERIC_LIBRARY;
  return (
    <span className="lib-tools" role="group" aria-label={`${e.library} in the stack`} data-policy={e.policy}>
      {policiesFor(e.library).map((p) => (
        <button key={p.id} className={`chip${e.policy === p.id ? " on" : ""}`} aria-pressed={e.policy === p.id} title={p.title} onClick={() => e.policy !== p.id && void edit.policy(index, p.id)}>{p.label}</button>
      ))}
      <button className="mini" disabled={index === 0} onClick={() => void edit.move(index, -1)} title="Try this library earlier" aria-label={`Move ${e.library} up`}>↑</button>
      <button className="mini" disabled={index === stack.length - 1} onClick={() => void edit.move(index, 1)} title="Try this library later" aria-label={`Move ${e.library} down`}>↓</button>
      {!generic && <button className="mini" onClick={() => void edit.remove(index)} title="Take this library out of the cell's stack (the folder stays)" aria-label={`Remove ${e.library}`}>×</button>}
    </span>
  );
}
