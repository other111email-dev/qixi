/**
 * What stands in the chat's message box, and whether it is on its way. Outside the box, since that is drawn anew when the
 * page changes between the computer's and the phone's layout (Q0126): the box that comes after shows the same words, and
 * loses them too once they are sent.
 * Kept over a reload of the page by chat-kept.ts.
 * The @ that the box fills in (Qixi Q0450, at-call.ts) isn't in the words: only whether the person took it out (`plain`).
 */
let text = "", plain = false, sending = false;
const fns = new Set<() => void>();
const tell = () => { for (const f of [...fns]) f(); };
export const boxText = {
  get: (): string => text,
  /** The filled-in @ was taken out: what stands here is a note, or calls another AI itself. Until it was sent. */
  plain: (): boolean => plain,
  /** What stands there is on its way. */
  sending: (): boolean => sending,
  set(next: string | ((t: string) => string)): void {
    const t = typeof next === "string" ? next : next(text);
    if (t === text) return;
    text = t;
    tell();
  },
  /** The words, and whether the filled-in @ stands before them. */
  put(t: string, without: boolean): void {
    if (t === text && without === plain) return;
    text = t;
    plain = without;
    tell();
  },
  /** What is left when a message has gone. The filled-in @ comes back only once nothing is: else a note's end would call somebody. */
  left(t: string): void {
    boxText.put(t, !!t.trim() && plain);
  },
  /** Words from elsewhere (a code that was scanned), after what stands there. */
  add(words: string): void {
    boxText.set((t) => `${t}${t && !/\s$/.test(t) ? " " : ""}${words} `);
  },
  /** Sends what stands there; a second time only once the answer to the first is in. False: it wasn't sent, and stays. */
  async send(go: (t: string) => boolean | Promise<boolean>): Promise<boolean> {
    if (sending) return false;
    const sent = text;
    sending = true;
    tell();
    try {
      if (!await go(sent)) return false;
      // Only what was sent: what the person typed meanwhile stays, and stays a note if it was one.
      boxText.left(text.startsWith(sent) ? text.slice(sent.length) : text);
      return true;
    } finally {
      sending = false;
      tell();
    }
  },
  subscribe(f: () => void): () => void {
    fns.add(f);
    return () => void fns.delete(f);
  },
};
