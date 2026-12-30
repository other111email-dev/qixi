/** A window that holds something unsaved is asked before a person closes it: its Close button and its tab's × (D0534). */
const asks = new Map<string, () => boolean>();

/** `ask` answers whether this panel may close (it may put the question to the person). Undone by what it returns. */
export function askBeforeClose(panelId: string, ask: () => boolean): () => void {
  asks.set(panelId, ask);
  return () => void (asks.get(panelId) === ask && asks.delete(panelId));
}
/** Whether this window holds, or may hold, something unsaved: none that closes by itself. */
export const asksBeforeClose = (panelId: string): boolean => asks.has(panelId);
/** Close a panel as a person does. */
export function closePanel(p: { id: string; api: { close(): void } } | undefined): void {
  if (p && (asks.get(p.id)?.() ?? true)) p.api.close();
}
