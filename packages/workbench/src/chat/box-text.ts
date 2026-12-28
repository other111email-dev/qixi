/**
 * What stands in the chat's message box, and whether it is on its way. Outside the box, since that is drawn anew when the
 * page changes between the computer's and the phone's layout (Q0126): the box that comes after shows the same words, and
 * loses them too once they are sent.
 */
let text = "", sending = false;
const fns = new Set<() => void>();
export const boxText = {
  get: (): string => text,
  set(next: string | ((t: string) => string)): void {
    const t = typeof next === "string" ? next : next(text);
    if (t === text) return;
    text = t;
    for (const f of [...fns]) f();
  },
  /** Sends what stands there; a second time only once the answer to the first is in. False: it wasn't sent, and stays. */
  async send(go: (t: string) => boolean | Promise<boolean>): Promise<boolean> {
    if (sending) return false;
    const sent = text;
    sending = true;
    try {
      if (!await go(sent)) return false;
      // Only what was sent: what the person typed meanwhile stays.
      boxText.set((t) => (t.startsWith(sent) ? t.slice(sent.length) : t));
      return true;
    } finally {
      sending = false;
    }
  },
  subscribe(f: () => void): () => void {
    fns.add(f);
    return () => void fns.delete(f);
  },
};
