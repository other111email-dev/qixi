/** Somebody went to Google's page for a key: a phone may let go of Qixi's page meanwhile, and then the two steps open again by themselves (Q0210). */
const FOR_MS = 60 * 60_000;

/** A mark under a name of its own, for each place the steps can stand in. */
export const awayMark = (key: string) => ({
  went(now = Date.now()): void {
    try { localStorage.setItem(key, String(now)); } catch { /* then the steps are behind the AI's name */ }
  },
  /** Went there within the hour. */
  out(now = Date.now()): boolean {
    try {
      const at = Number(localStorage.getItem(key) ?? NaN);
      return now >= at && now - at < FOR_MS;
    } catch {
      return false;
    }
  },
  done(): void {
    try { localStorage.removeItem(key); } catch { /* it ends by itself */ }
  },
});
/** From the chat's own list. */
export const geminiAway = awayMark("qixi.gemini-away");
