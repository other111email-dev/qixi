/**
 * Chat commands asked for from elsewhere in the app (Zhinü: the info card's Why?, a blocked export, a
 * hotkey; D0137). The chat opens and runs them as if the person had typed them; until it is up they wait
 * here. Questions for the model work the same way (Simulate's "Ask", D0158): the chat opens and sends the
 * prepared question as the person's message. Shared in batch 9 (D0227); the app says how its chat opens.
 */
export const chatQueue: string[] = [];
export const askQueue: string[] = [];

const listeners = new Set<() => void>();
let open: () => void = () => undefined;

/** How this app shows its chat (Zhinü: the chat window comes up). */
export function setChatOpener(fn: () => void): void {
  open = fn;
}
/** Brings the chat up. */
export const showChat = (): void => open();
/** The chat listens here to take what was queued (once it's up). */
export function onChatQueued(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function runInChat(text: string): void {
  chatQueue.push(text);
  open();
  for (const f of [...listeners]) f();
}

/** Send a prepared question to the chat's model, as if the person had typed it. Only when a model is chosen (callers check). */
export function askInChat(text: string): void {
  askQueue.push(text);
  open();
  for (const f of [...listeners]) f();
}
